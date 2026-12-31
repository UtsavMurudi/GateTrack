import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  BRANCH_ORDER,
  getBranchSyllabus,
} from '../server/fixtures/branchSyllabi/index.js';
import { classifyGaTopic } from '../server/fixtures/branchSyllabi/ga.js';
import {
  applyBranchSyllabus,
  buildSubjectsForBranches,
  listBranchSummaries,
} from '../server/services/branchSyllabus.js';
import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import {
  DM_SUBJECT_ID,
  EM_SUBJECT_ID,
  needsDiscreteMathSplit,
  splitDiscreteMathFromEm,
} from '../server/services/pyqMigrations.js';
import type { GateBranchCode, Subject } from '../server/types.js';

test('all 8 official branch templates + OTHER are defined with General Aptitude', () => {
  const summaries = listBranchSummaries();
  assert.equal(summaries.length, 9);
  assert.deepEqual(
    summaries.map((s) => s.code),
    BRANCH_ORDER,
  );
  for (const code of BRANCH_ORDER) {
    const tpl = getBranchSyllabus(code);
    assert.ok(tpl.name.length > 0);
    assert.ok(tpl.subjects.length >= 1);
    const hasGa = tpl.subjects.some((s) => s.isGeneralAptitude);
    assert.equal(hasGa, true, `${code} must include General Aptitude`);
    if (code !== 'OTHER') {
      assert.ok(tpl.subjects.length >= 7, `${code} should have full core subjects`);
    }
  }
});

test('dual-paper CSE + DA merges without duplicating General Aptitude', () => {
  const combined = buildSubjectsForBranches('CSE', 'DA');
  const gaCount = combined.filter((s) => /aptitude/i.test(s.name)).length;
  assert.equal(gaCount, 1);
  assert.ok(combined.some((s) => s.id === 'gg-cs-os'));
  assert.ok(combined.some((s) => s.id === 'br-da-ml'));
  assert.ok(combined.some((s) => s.id === 'br-da-ai'));
  const uniqueIds = new Set(combined.map((s) => s.id));
  assert.equal(uniqueIds.size, combined.length);
  const uniqueCodes = new Set(combined.map((s) => s.code.toUpperCase()));
  assert.equal(uniqueCodes.size, combined.length);
});

test('applyBranchSyllabus merge and replace preserve user progress', () => {
  const db = createEmptyDatabase();
  const existingOs: Subject = {
    id: 'gg-cs-os',
    code: 'OS',
    name: 'Operating System',
    order: 1,
    chapters: [
      {
        id: 'os-ch-1',
        subjectId: 'gg-cs-os',
        title: 'CPU Scheduling',
        order: 1,
        lectures: [
          { id: 'lec-1', title: 'Lec 1', order: 1, durationMinutes: 60, completed: true },
        ],
      },
    ],
    dpps: [],
    pyqTarget: 100,
    pyqSolved: 12,
    pyqLogs: [],
  };
  const emptyCustom: Subject = {
    id: 'empty-sub',
    code: 'TMP',
    name: 'Temp Empty Subject',
    order: 2,
    chapters: [],
    dpps: [],
    pyqTarget: 0,
    pyqSolved: 0,
    pyqLogs: [],
  };
  db.subjects = [existingOs, emptyCustom];

  const mergeRes = applyBranchSyllabus(db, {
    primaryBranch: 'CSE',
    mode: 'merge',
  });
  assert.equal(mergeRes.preservedSubjects, 2);
  assert.ok(mergeRes.addedSubjects >= 10);
  assert.equal(db.settings.examBranch, 'CSE');
  assert.equal(db.subjects.find((s) => s.id === 'gg-cs-os')?.pyqSolved, 12);

  const replaceRes = applyBranchSyllabus(db, {
    primaryBranch: 'DA' as GateBranchCode,
    secondaryBranch: 'CSE',
    mode: 'replace',
  });
  assert.equal(replaceRes.preservedSubjects, 1); // only OS has progress
  assert.ok(replaceRes.replacedSubjects >= 1);
  assert.equal(db.settings.examBranch, 'DA');
  assert.equal(db.settings.secondaryBranch, 'CSE');
  assert.ok(db.subjects.some((s) => s.id === 'gg-cs-os' && s.pyqSolved === 12));
  assert.ok(!db.subjects.some((s) => s.id === 'empty-sub'));
  assert.ok(db.subjects.some((s) => s.id === 'br-da-ml'));
});

test('applyBranchSyllabus replace cleans up orphaned revisions, timetable blocks, and session refs', () => {
  const db = createEmptyDatabase();
  db.subjects = [
    {
      id: 'empty-sub',
      code: 'TMP',
      name: 'Temp Empty Subject',
      order: 1,
      chapters: [],
      dpps: [],
      pyqTarget: 0,
      pyqSolved: 0,
      pyqLogs: [],
    },
  ];
  db.settings.activeSubjectIds = ['empty-sub'];
  db.settings.subjectTargetDates = { 'empty-sub': '2027-01-20' };
  db.revisions.push({
    id: 'rev-orphan',
    subjectId: 'empty-sub',
    subjectName: 'Temp Empty Subject',
    chapterTitle: 'Old Topic',
    stageIndex: 0,
    intervalDays: 3,
    lastRevisedDate: '2026-12-20',
    nextDueDate: '2026-12-23',
    confidence: 'medium',
    totalRevisions: 0,
    autoAdded: false,
    actionMethod: 'Recall',
    history: [],
  });
  db.timetable['2026-12-31'] = {
    date: '2026-12-31',
    frozen: true,
    closed: false,
    capacityMinutes: 240,
    plannedMinutes: 60,
    adjustedMinutes: 60,
    blocks: [
      {
        id: 'blk-tmp-1',
        type: 'revision',
        subjectId: 'empty-sub',
        subjectCode: 'TMP',
        subjectName: 'Temp Empty Subject',
        revisionId: 'rev-orphan',
        title: 'Revise: Old Topic',
        plannedMinutes: 60,
        adjustedMinutes: 60,
        status: 'pending',
        locked: false,
        order: 1,
      },
    ],
  };
  db.ticktickCache.sessions.push({
    id: 'tt-1',
    type: 1,
    title: 'TMP study',
    tags: [],
    startTime: '2026-12-30T10:00:00Z',
    endTime: '2026-12-30T10:30:00Z',
    durationMinutes: 30,
    date: '2026-12-30',
    subjectId: 'empty-sub',
    manualAssignment: true,
    cachedAt: '2026-12-30T10:30:00Z',
  });
  db.studySessions = [
    {
      id: 'sw-1',
      source: 'stopwatch',
      subjectId: 'empty-sub',
      subjectCode: 'TMP',
      kind: 'revision',
      title: 'TMP session',
      startTime: '2026-12-30T10:00:00Z',
      endTime: '2026-12-30T10:30:00Z',
      durationMinutes: 30,
      date: '2026-12-30',
    },
  ];

  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'replace' });
  assert.equal(db.revisions.length, 0);
  assert.equal(db.timetable['2026-12-31'].blocks.length, 0);
  assert.equal(db.ticktickCache.sessions[0].subjectId, undefined);
  assert.equal(db.studySessions[0].subjectId, undefined);
  assert.equal(db.studySessions[0].subjectCode, undefined);
  assert.deepEqual(db.settings.activeSubjectIds, []);
  assert.equal('empty-sub' in (db.settings.subjectTargetDates ?? {}), false);
});

test('classifyGaTopic reclassifies valid GA topics and quarantines out-of-syllabus tags', () => {
  assert.equal(classifyGaTopic('Digital Image Processing', 'GA').quarantined, true);
  assert.equal(classifyGaTopic('Number Representation', 'GA').quarantined, true);
  assert.equal(classifyGaTopic('Paper Folding and Cubes', 'GA').category, 'spatial');
  assert.equal(classifyGaTopic('Reading Comprehension', 'GA').category, 'verbal');
  assert.equal(classifyGaTopic('Syllogisms and Deduction', 'GA').category, 'analytical');
  assert.equal(classifyGaTopic('Permutations and Combinations', 'GA').category, 'quantitative');
});

test('splitDiscreteMathFromEm is idempotent, keeps DM inactive, and preserves EM targetDate', () => {
  const db = createEmptyDatabase();
  db.subjects = [
    {
      id: EM_SUBJECT_ID,
      code: 'EM',
      name: 'Engineering Mathematics',
      order: 1,
      chapters: [
        { id: 'em-1', subjectId: EM_SUBJECT_ID, title: 'Linear Algebra', order: 1, lectures: [] },
        { id: 'pwpl-discrete-mathematics-ch-1', subjectId: EM_SUBJECT_ID, title: 'GRAPH THEORY', order: 2, lectures: [] },
        { id: 'pwpl-discrete-mathematics-ch-2', subjectId: EM_SUBJECT_ID, title: 'Mathematical Logic', order: 3, lectures: [] },
      ],
      dpps: [
        { id: 'em-dpp-1', subjectId: EM_SUBJECT_ID, title: 'LA DPP', estimatedMinutes: 45, completed: false },
        { id: 'pwpl-discrete-mathematics-dpp-1', subjectId: EM_SUBJECT_ID, chapterTag: 'GRAPH THEORY', title: 'GT DPP', estimatedMinutes: 45, completed: false },
      ],
      plannedTests: [
        { id: 'em-test-1', subjectId: EM_SUBJECT_ID, title: 'LA Test', kind: 'weekly', plannedDate: '2026-05-01', syllabus: 'Linear Algebra' },
        { id: 'pwpl-discrete-mathematics-test-1', subjectId: EM_SUBJECT_ID, title: 'GT Test', kind: 'weekly', plannedDate: '2026-06-01', syllabus: 'GRAPH THEORY', chapterTitles: ['GRAPH THEORY'] },
      ],
      planSections: [
        { id: 'engineering-mathematics', label: 'Engineering Mathematics', targetHours: 70, chapterIds: ['em-1'] },
        { id: 'discrete-mathematics', label: 'Discrete Mathematics', targetHours: 92, chapterIds: ['pwpl-discrete-mathematics-ch-1', 'pwpl-discrete-mathematics-ch-2'] },
      ],
      pyqTarget: 0,
      pyqSolved: 0,
      pyqLogs: [],
    },
  ];
  db.settings.activeSubjectIds = [EM_SUBJECT_ID];
  db.settings.subjectTargetDates = { [EM_SUBJECT_ID]: '2026-10-01' };
  db.revisions.push({
    id: 'rev-gt',
    subjectId: EM_SUBJECT_ID,
    subjectName: 'Engineering Mathematics',
    chapterId: 'pwpl-discrete-mathematics-ch-1',
    chapterTitle: 'GRAPH THEORY',
    stageIndex: 0,
    intervalDays: 3,
    lastRevisedDate: '2026-12-01',
    nextDueDate: '2026-12-04',
    confidence: 'medium',
    totalRevisions: 1,
    autoAdded: false,
    actionMethod: 'manual',
    history: [],
  });

  assert.equal(needsDiscreteMathSplit(db), true);
  const first = splitDiscreteMathFromEm(db);
  assert.equal(first.applied, true);
  assert.equal(first.movedChapters, 2);
  assert.equal(first.movedDpps, 1);
  assert.equal(first.movedTests, 1);
  assert.equal(first.reassignedRevisions, 1);
  assert.equal(needsDiscreteMathSplit(db), false);

  const em = db.subjects.find((s) => s.id === EM_SUBJECT_ID)!;
  const dm = db.subjects.find((s) => s.id === DM_SUBJECT_ID)!;
  assert.equal(em.chapters.length, 1);
  assert.equal(em.targetLectureMinutes, 70 * 60);
  assert.equal(dm.chapters.length, 2);
  assert.equal(dm.targetLectureMinutes, 92 * 60);
  assert.equal(db.settings.subjectTargetDates?.[EM_SUBJECT_ID], '2026-10-01');
  assert.ok(!db.settings.activeSubjectIds?.includes(DM_SUBJECT_ID));
  assert.equal(db.revisions[0].subjectId, DM_SUBJECT_ID);

  // Idempotent on second run
  const second = splitDiscreteMathFromEm(db);
  assert.equal(second.applied, false);
});

test('store normalizeLoadedDb strips legacy Gate Grind fields and remaps source to import', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-legacy-strip-'));
  const prevDir = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  try {
    const db = createEmptyDatabase();
    db.subjects = [
      {
        id: 'gg-cs-os',
        code: 'OS',
        name: 'Operating System',
        order: 1,
        chapters: [],
        dpps: [],
        pyqTarget: 157,
        pyqSolved: 15,
        pyqAccuracyPct: 80,
        source: 'import',
        pyqLogs: [
          { id: 'l1', subjectId: 'gg-cs-os', date: '2026-10-01', count: 5, source: 'import' },
          { id: 'l2', subjectId: 'gg-cs-os', date: '2026-11-01', count: 10, source: 'gateoverflow' },
        ],
      },
    ];
    const raw = JSON.parse(JSON.stringify(db)) as Record<string, unknown>;
    raw.gateGrindSnapshot = { capturedAt: '2026-10-01T00:00:00Z', routesScanned: [], aptitude: { topics: [] }, lists: [], tests: [] };
    raw.syncAuditLog = [{ id: 'a1', at: '2026-10-01T00:00:00Z', source: 'gategrind', added: 1, updated: 0, kept: 0, warnings: [] }];
    (raw.meta as Record<string, unknown>).lastGateGrindSyncAt = '2026-10-01T00:00:00Z';
    const rawSubj = (raw.subjects as Array<Record<string, unknown>>)[0];
    rawSubj.source = 'gategrind';
    ((rawSubj.pyqLogs as Array<Record<string, unknown>>)[0]).source = 'gategrind';

    fs.writeFileSync(path.join(tmpDir, 'db.json'), JSON.stringify(raw));
    const store = await import(`../server/store.ts?t=${Date.now()}-legacy`);
    const loaded = store.loadDatabase() as unknown as Record<string, unknown>;
    assert.equal('gateGrindSnapshot' in loaded, false);
    assert.equal('syncAuditLog' in loaded, false);
    assert.equal('lastGateGrindSyncAt' in (loaded.meta as Record<string, unknown>), false);

    const subj = (loaded.subjects as Subject[])[0];
    assert.equal(subj.source, 'import');
    assert.equal(subj.pyqSolved, 15);
    assert.equal(subj.pyqLogs.length, 2);
    assert.equal(subj.pyqLogs[0].source, 'import');
    assert.equal(subj.pyqLogs[1].source, 'gateoverflow');
  } finally {
    if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('store normalizeLoadedDb preserves all pyq* and examBranch fields across save/load', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-pyq-store-'));
  const prevDir = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  try {
    const store = await import(`../server/store.ts?t=${Date.now()}`);
    const db = store.loadDatabase();
    db.settings.examBranch = 'DA';
    db.settings.secondaryBranch = 'CSE';
    db.settings.pyqSettings = {
      includeSolutionsPdfs: true,
      showQuarantinedGa: true,
      dailyChallengeEnabled: true,
      dailyChallengeAutoPin: true,
      dailyChallengeMinutes: 45,
      dailyChallengeUntimed: false,
      includePartialPapers: true,
      customPresets: [{ id: 'p1', name: 'Quick 20', count: 20 }],
    };
    db.pyqBookmarks = ['go:123', 'go:456'];
    db.pyqAnswerOverrides = {
      'go:123': { answerKey: 'B', updatedAt: '2026-12-31T00:00:00Z' },
    };
    db.pyqTests = [
      {
        id: 't1',
        title: 'Mock 1',
        mode: 'regular_mock',
        status: 'in_progress',
        durationMinutes: 180,
        elapsedSeconds: 42,
        totalMarks: 100,
        startedAt: '2026-12-31T00:00:00Z',
        updatedAt: '2026-12-31T00:00:42Z',
        items: [],
      },
    ];
    store.saveDatabase(db);
    const reloaded = store.loadDatabase();
    assert.equal(reloaded.settings.examBranch, 'DA');
    assert.equal(reloaded.settings.secondaryBranch, 'CSE');
    assert.equal(reloaded.settings.pyqSettings?.includeSolutionsPdfs, true);
    assert.equal(reloaded.settings.pyqSettings?.dailyChallengeMinutes, 45);
    assert.equal(reloaded.settings.pyqSettings?.customPresets.length, 1);
    assert.deepEqual(reloaded.pyqBookmarks, ['go:123', 'go:456']);
    assert.equal(reloaded.pyqAnswerOverrides?.['go:123']?.answerKey, 'B');
    assert.equal(reloaded.pyqTests?.length, 1);
  } finally {
    if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
