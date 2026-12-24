import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPendingPreviews,
  deletePendingPreview,
  getPendingPreview,
  listPendingPreviews,
  storePendingPreview,
} from '../server/services/previewQueue.js';
import {
  detectAuthWall,
  detectCaptchaWall,
  mergeScannedSubjects,
  scanGateGrindAllRoutes,
} from '../server/services/pwSyncWorker.js';
import { applyPwSync, previewPwSync } from '../server/services/syncDiff.js';
import { isSafeRegexPattern } from '../server/services/aliasMapper.js';
import { maybeAutoAddChapterToRevision } from '../server/services/spacedRepetition.js';
import { createEmptyDatabase } from '../server/store.js';

describe('previewQueue lifecycle', () => {
  it('stores, lists, retrieves, and deletes pending previews', () => {
    clearPendingPreviews();
    const db = createEmptyDatabase('2026-12-23');
    const payload = {
      source: 'pw.live',
      subjects: [
        {
          name: 'Algorithms',
          chapters: [
            { title: 'Dynamic Programming', lectures: [{ title: 'DP L1', durationMinutes: 90 }] },
          ],
        },
      ],
    };
    const preview = previewPwSync(db, payload);
    const summary = storePendingPreview('pw', payload, preview);

    assert.equal(summary.previewId, preview.previewId);
    assert.equal(summary.kind, 'pw');
    assert.equal(summary.counts.added, 3);
    assert.deepEqual(summary.subjectNames, ['Algorithms']);

    const list = listPendingPreviews();
    assert.equal(list.length, 1);
    assert.equal(getPendingPreview(preview.previewId)?.preview.previewId, preview.previewId);

    assert.equal(deletePendingPreview(preview.previewId), true);
    assert.equal(listPendingPreviews().length, 0);
    assert.equal(getPendingPreview(preview.previewId), undefined);
  });
});

describe('pwSyncWorker pure guards & merging', () => {
  it('detects login/OTP walls and CAPTCHA challenges cleanly', () => {
    assert.equal(detectAuthWall('Enter your mobile number to get OTP', 'https://www.pw.live/study'), true);
    assert.equal(detectAuthWall('Sign in page', 'https://www.pw.live/login'), true);
    assert.equal(detectAuthWall('Profile', 'https://thegategrind.online/sign-in'), true);
    assert.equal(detectAuthWall('Algorithms · Dynamic Programming · 95m', 'https://www.pw.live/study/batches/abc'), false);

    assert.equal(detectCaptchaWall('Verify you are human — Cloudflare Turnstile'), true);
    assert.equal(detectCaptchaWall('Too many attempts, try again later'), true);
    assert.equal(detectCaptchaWall('Lecture 12: Shortest Paths 1h 20m'), false);
  });

  it('rejects automated GATE Grind worker scans and points to the logged-in API extractor', async () => {
    await assert.rejects(
      () => scanGateGrindAllRoutes({} as never),
      /Automated GATE Grind scanning is disabled/i,
    );
  });

  it('merges and deduplicates multi-chapter traversal results preserving originTag', () => {
    const merged = mergeScannedSubjects([
      {
        name: 'Algorithms',
        originTag: 'Khazana · Khaleel Sir',
        chapters: [
          {
            title: 'Graph Algorithms',
            lectures: [
              { title: 'BFS & DFS', durationMinutes: 95 },
              { title: 'BFS & DFS', durationMinutes: 95 },
            ],
          },
        ],
        dpps: [{ title: 'DPP 01' }],
      },
      {
        name: 'algorithms',
        originTag: 'Khazana · Khaleel Sir',
        chapters: [
          {
            title: 'Graph Algorithms',
            lectures: [{ title: 'Dijkstra', durationMinutes: 85 }],
          },
        ],
        dpps: [{ title: 'dpp 01' }, { title: 'DPP 02' }],
      },
    ]);

    assert.equal(merged.length, 1);
    assert.equal(merged[0].chapters.length, 1);
    assert.equal(merged[0].chapters[0].lectures.length, 2);
    assert.equal(merged[0].chapters[0].originTag, 'Khazana · Khaleel Sir');
    assert.equal(merged[0].dpps?.length, 2);
  });
});

describe('Khazana per-subject source pinning & safe faculty switching', () => {
  it('skips Khazana-pinned subjects during batch scans', () => {
    const db = createEmptyDatabase('2026-12-23');
    db.subjects.push({
      id: 'subj-algo',
      code: 'ALGO',
      name: 'Algorithms',
      order: 1,
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-algo',
          title: 'DP (Khazana)',
          order: 1,
          originTag: 'Khazana · Khaleel Sir',
          lectures: [{ id: 'l-1', title: 'DP L1', order: 1, durationMinutes: 90, completed: true }],
        },
      ],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 10,
      pyqLogs: [],
      sourceBinding: {
        kind: 'khazana',
        sourceUrl: 'https://www.pw.live/khazana/algo-khaleel',
        facultyName: 'Khaleel Sir',
        switchMode: 'merge_keep_progress',
      },
    });

    const batchPayload = {
      source: 'pw.live',
      scanMode: 'batch' as const,
      respectPinnedKhazana: true,
      subjects: [
        {
          name: 'Algorithms',
          chapters: [{ title: 'Batch Greedy', lectures: [{ title: 'Greedy 1', durationMinutes: 80 }] }],
        },
        {
          name: 'Operating Systems',
          chapters: [{ title: 'Scheduling', lectures: [{ title: 'OS L1', durationMinutes: 95 }] }],
        },
      ],
    };

    const preview = previewPwSync(db, batchPayload);
    const skipItem = preview.items.find((i) => i.resolvedSubjectId === 'subj-algo');
    assert.ok(skipItem);
    assert.match(skipItem.summary, /pinned to Khazana/i);

    applyPwSync(db, batchPayload, '2026-12-23');
    const algo = db.subjects.find((s) => s.id === 'subj-algo')!;
    assert.equal(algo.chapters.length, 1);
    assert.equal(algo.chapters[0].title, 'DP (Khazana)');
    assert.ok(db.subjects.some((s) => s.name === 'Operating Systems'));
  });

  it('archives uncompleted old-faculty chapters on switch_archive_old while keeping completed history', () => {
    const db = createEmptyDatabase('2026-12-23');
    db.subjects.push({
      id: 'subj-ds',
      code: 'DS',
      name: 'Data Structures',
      order: 1,
      chapters: [
        {
          id: 'ch-done',
          subjectId: 'subj-ds',
          title: 'Arrays',
          order: 1,
          originTag: 'Main Batch',
          lectures: [{ id: 'l-done', title: 'Arrays L1', order: 1, durationMinutes: 60, completed: true }],
        },
        {
          id: 'ch-todo',
          subjectId: 'subj-ds',
          title: 'Trees (Old Sir)',
          order: 2,
          originTag: 'Main Batch',
          lectures: [{ id: 'l-todo', title: 'Trees L1', order: 1, durationMinutes: 90, completed: false }],
        },
      ],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    });

    applyPwSync(
      db,
      {
        source: 'pw.live',
        scanMode: 'pinned_subject',
        subjects: [
          {
            name: 'Data Structures',
            originTag: 'Khazana · Pankaj Sir',
            sourceBinding: {
              kind: 'khazana',
              sourceUrl: 'https://www.pw.live/khazana/ds-pankaj',
              facultyName: 'Pankaj Sir',
              switchMode: 'switch_archive_old',
            },
            chapters: [
              {
                title: 'Trees (Pankaj Sir)',
                lectures: [{ title: 'Binary Trees L1', durationMinutes: 100 }],
              },
            ],
          },
        ],
      },
      '2026-12-23',
      { switchMode: 'switch_archive_old' },
    );

    const ds = db.subjects.find((s) => s.id === 'subj-ds')!;
    assert.equal(ds.sourceBinding?.facultyName, 'Pankaj Sir');
    assert.deepEqual(
      ds.chapters.map((c) => c.title),
      ['Arrays', 'Trees (Pankaj Sir)'],
    );
    assert.deepEqual(
      ds.archivedChapters?.map((c) => c.title),
      ['Trees (Old Sir)'],
    );
  });

  it('keeps both faculties side-by-side tagged with originTag in supplementary mode', () => {
    const db = createEmptyDatabase('2026-12-23');
    db.subjects.push({
      id: 'subj-algo',
      code: 'ALGO',
      name: 'Algorithms',
      order: 1,
      chapters: [
        {
          id: 'ch-b',
          subjectId: 'subj-algo',
          title: 'Dynamic Programming',
          order: 1,
          originTag: 'Main Batch',
          lectures: [{ id: 'lb-1', title: 'DP L1', order: 1, durationMinutes: 90, completed: false }],
        },
      ],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    });

    applyPwSync(
      db,
      {
        source: 'pw.live',
        scanMode: 'pinned_subject',
        subjects: [
          {
            name: 'Algorithms',
            originTag: 'Khazana · Khaleel Sir',
            chapters: [
              {
                title: 'Dynamic Programming',
                lectures: [{ title: 'DP Knapsack', durationMinutes: 95 }],
              },
            ],
          },
        ],
      },
      '2026-12-23',
      { switchMode: 'supplementary' },
    );

    const algo = db.subjects.find((s) => s.id === 'subj-algo')!;
    assert.equal(algo.chapters.length, 2);
    assert.deepEqual(
      algo.chapters.map((c) => c.originTag),
      ['Main Batch', 'Khazana · Khaleel Sir'],
    );
  });
});

describe('audit regression guards', () => {
  it('rejects nested-quantifier / oversized regex alias patterns', () => {
    assert.equal(isSafeRegexPattern('^OS\\b'), true);
    assert.equal(isSafeRegexPattern('(a+)+$'), false);
    assert.equal(isSafeRegexPattern('x'.repeat(150)), false);
  });

  it('auto-adds completed chapter via shared helper and respects reset flag', () => {
    const db = createEmptyDatabase('2026-12-23');
    const subj = {
      id: 's1',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      chapters: [
        {
          id: 'c1',
          subjectId: 's1',
          title: 'Deadlocks',
          order: 1,
          lectures: [{ id: 'l1', title: 'L1', order: 1, durationMinutes: 60, completed: true }],
        },
      ],
      dpps: [],
      pyqTarget: 50,
      pyqSolved: 0,
      pyqLogs: [],
    };
    db.subjects.push(subj);

    assert.equal(maybeAutoAddChapterToRevision(db, subj, subj.chapters[0], '2026-12-23'), true);
    assert.equal(db.revisions.length, 1);
    assert.equal(maybeAutoAddChapterToRevision(db, subj, subj.chapters[0], '2026-12-23'), false);

    // Simulating DELETE /api/revision/:id resetting the chapter flag
    db.revisions = [];
    subj.chapters[0].autoAddedToRevision = false;
    assert.equal(maybeAutoAddChapterToRevision(db, subj, subj.chapters[0], '2026-12-23'), true);
    assert.equal(db.revisions.length, 1);
  });
});
