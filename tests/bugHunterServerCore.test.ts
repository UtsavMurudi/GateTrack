import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import { applyBranchSyllabus } from '../server/services/branchSyllabus.js';
import {
  importPwPlanners,
  rebalanceSubjectDurations,
  type PlannerFixture,
} from '../server/services/plannerImport.js';
import { acquireExclusiveLockFile } from '../server/services/fsUtils.js';
import {
  clearUpdateCheckCache,
  triggerSelfUpdate,
} from '../server/services/updateCheck.js';
import type { AppDatabase, Lecture, Subject } from '../server/types.js';

const ORIGINAL_DATA_DIR = process.env.GCC_DATA_DIR;
let tempDir = '';
let server: http.Server;
let baseUrl = '';
let storeMod: typeof import('../server/store.js');

async function req(
  urlPath: string,
  init: RequestInit = {},
): Promise<{ status: number; json: () => unknown; text: string }> {
  const res = await fetch(`${baseUrl}${urlPath}`, init);
  const text = await res.text();
  return {
    status: res.status,
    text,
    json: () => JSON.parse(text) as unknown,
  };
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMinimalSubject(overrides: Partial<Subject> = {}): Subject {
  return {
    id: overrides.id ?? 'sub-1',
    code: overrides.code ?? 'S1',
    name: overrides.name ?? 'Custom Subject',
    order: overrides.order ?? 1,
    chapters: overrides.chapters ?? [],
    dpps: overrides.dpps ?? [],
    pyqTarget: overrides.pyqTarget ?? 0,
    pyqSolved: overrides.pyqSolved ?? 0,
    pyqLogs: overrides.pyqLogs ?? [],
    ...overrides,
  };
}

describe('Batch 2 — Server Core & Curriculum bug-hunter regressions', () => {
  before(async () => {
    tempDir = makeTempDir('gcc-bh-b2-');
    process.env.GCC_DATA_DIR = tempDir;
    storeMod = await import('../server/store.js');
    const { createApp } = await import('../server/index.js');
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (ORIGINAL_DATA_DIR === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = ORIGINAL_DATA_DIR;
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('SRV-C1-001: loadDatabase does not mutate cachedDb/dbEpoch or fall back to older backups when saving recovered backup fails', async () => {
    const dir = makeTempDir('gcc-srv-c1-001-');
    const prevDir = process.env.GCC_DATA_DIR;
    const origRename = fs.renameSync;
    process.env.GCC_DATA_DIR = dir;
    try {
      const backupsDir = path.join(dir, 'backups');
      fs.mkdirSync(backupsDir, { recursive: true });
      const older = createEmptyDatabase('+0530');
      older.subjects = [makeMinimalSubject({ id: 'older', name: 'Older' })];
      const newer = createEmptyDatabase('+0530');
      newer.subjects = [makeMinimalSubject({ id: 'newer', name: 'Newer' })];

      const olderPath = path.join(backupsDir, 'gcc-older.json');
      const newerPath = path.join(backupsDir, 'gcc-newer.json');
      fs.writeFileSync(olderPath, JSON.stringify(older), 'utf8');
      fs.writeFileSync(newerPath, JSON.stringify(newer), 'utf8');
      const nowSec = Date.now() / 1000;
      fs.utimesSync(olderPath, nowSec - 600, nowSec - 600);
      fs.utimesSync(newerPath, nowSec - 60, nowSec - 60);

      const dbPath = path.join(dir, 'db.json');
      fs.writeFileSync(dbPath, JSON.stringify(createEmptyDatabase('+0530')), 'utf8');

      const isoStore = await import(`../server/store.ts?t=${Date.now()}-c1001`);
      isoStore.loadDatabase();
      const epochBefore = isoStore.getDbEpoch();
      const subjectsBefore = isoStore.getDatabase().subjects.map((s: Subject) => s.id);

      // Corrupt primary db.json
      fs.writeFileSync(dbPath, '{not-valid-json', 'utf8');

      // Fail all 5 renameFileDurable attempts for the newest backup write; if recovery mistakenly
      // continued to the older backup, the 6th attempt would succeed and silently overwrite with 'older'.
      let failCount = 0;
      fs.renameSync = ((src: fs.PathLike, dest: fs.PathLike) => {
        if (String(dest) === dbPath && failCount < 5) {
          failCount += 1;
          const err = new Error('Simulated EBUSY lock') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        return origRename(src, dest);
      }) as typeof fs.renameSync;

      assert.throws(() => isoStore.loadDatabase(), /Simulated EBUSY lock/);
      assert.equal(isoStore.getDbEpoch(), epochBefore);
      assert.deepEqual(isoStore.getDatabase().subjects.map((s: Subject) => s.id), subjectsBefore);

      // Now retry cleanly: must recover the newest valid backup, not the older one.
      fs.renameSync = origRename;
      const recovered = isoStore.loadDatabase();
      assert.deepEqual(recovered.subjects.map((s: Subject) => s.id), ['newer']);
      assert.equal(isoStore.getDbEpoch(), epochBefore + 1);
    } finally {
      fs.renameSync = origRename;
      if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
      else process.env.GCC_DATA_DIR = prevDir;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('SRV-C1-002: applyBranchSyllabus replace preserves manual lectures, plannedTests progress, and mockStats', () => {
    const db = createEmptyDatabase('+0530');
    db.subjects = [
      makeMinimalSubject({
        id: 'keep-manual-lec',
        code: 'MLC',
        name: 'Manual Lec Subj',
        chapters: [
          {
            id: 'ch-ml',
            subjectId: 'keep-manual-lec',
            title: 'Ch 1',
            order: 1,
            lectures: [
              { id: 'lec-m', title: 'Custom', order: 1, durationMinutes: 60, completed: false, source: 'manual' },
            ],
          },
        ],
      }),
      makeMinimalSubject({
        id: 'keep-test-done',
        code: 'TSD',
        name: 'Test Done Subj',
        plannedTests: [
          {
            id: 't-1',
            subjectId: 'keep-test-done',
            title: 'Imported Test',
            kind: 'weekly',
            plannedDate: '2026-12-30',
            syllabus: 'Ch 1',
            source: 'import',
            completed: true,
          },
        ],
      }),
      makeMinimalSubject({
        id: 'keep-test-manual',
        code: 'TSM',
        name: 'Test Manual Subj',
        plannedTests: [
          {
            id: 't-2',
            subjectId: 'keep-test-manual',
            title: 'My Test',
            kind: 'weekly',
            plannedDate: '2026-12-30',
            syllabus: 'Ch 1',
            source: 'manual',
            completed: false,
          },
        ],
      }),
      makeMinimalSubject({
        id: 'keep-test-mins',
        code: 'TSL',
        name: 'Test Logged Subj',
        plannedTests: [
          {
            id: 't-3',
            subjectId: 'keep-test-mins',
            title: 'Logged Test',
            kind: 'weekly',
            plannedDate: '2026-12-30',
            syllabus: 'Ch 1',
            source: 'import',
            completed: false,
            actualMinutes: 45,
          },
        ],
      }),
      makeMinimalSubject({
        id: 'keep-mock',
        code: 'MCK',
        name: 'Mock Subj',
        mockStats: { total: 5, completed: 2 },
      }),
      makeMinimalSubject({
        id: 'drop-empty',
        code: 'DRP',
        name: 'Empty Subj',
      }),
    ];

    const res = applyBranchSyllabus(db, { primaryBranch: 'DA', mode: 'replace' });
    assert.equal(res.preservedSubjects, 5);
    assert.equal(res.replacedSubjects, 1);
    const ids = new Set(db.subjects.map((s) => s.id));
    assert.ok(ids.has('keep-manual-lec'));
    assert.ok(ids.has('keep-test-done'));
    assert.ok(ids.has('keep-test-manual'));
    assert.ok(ids.has('keep-test-mins'));
    assert.ok(ids.has('keep-mock'));
    assert.ok(!ids.has('drop-empty'));
  });

  it('SRV-C1-003: strict restore rejects non-object pyqLogs entries and non-strict load filters them out', async () => {
    const dir = makeTempDir('gcc-srv-c1-003-');
    const prevDir = process.env.GCC_DATA_DIR;
    process.env.GCC_DATA_DIR = dir;
    try {
      const badPayload = {
        subjects: [{ id: 's1', name: 'OS', chapters: [], dpps: [], pyqLogs: [null] }],
      };
      const restoreRes = await req('/api/sync/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: badPayload }),
      });
      assert.equal(restoreRes.status, 400);
      assert.match((restoreRes.json() as { error: string }).error, /pyqLogs\[0\] must be an object/i);

      const db = createEmptyDatabase('+0530');
      const raw = JSON.parse(JSON.stringify(db)) as Record<string, unknown>;
      raw.subjects = [
        {
          id: 's1',
          code: 'OS',
          name: 'OS',
          order: 1,
          chapters: [],
          dpps: [],
          pyqTarget: 0,
          pyqSolved: 0,
          pyqLogs: [
            null,
            'bad',
            [],
            { id: 'ok', subjectId: 's1', date: '2026-12-01', count: 3, source: 'gategrind' },
          ],
        },
      ];
      fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(raw), 'utf8');
      const isoStore = await import(`../server/store.ts?t=${Date.now()}-c1003`);
      const loaded = isoStore.loadDatabase();
      assert.equal(loaded.subjects[0].pyqLogs.length, 1);
      assert.equal(loaded.subjects[0].pyqLogs[0].source, 'import');
    } finally {
      if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
      else process.env.GCC_DATA_DIR = prevDir;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('SRV-C1-004: timezoneOffset is validated in strict restore and normalized to ±HHMM', async () => {
    const invalidRes = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { subjects: [], settings: { timezoneOffset: 'INVALID' } } }),
    });
    assert.equal(invalidRes.status, 400);
    assert.match((invalidRes.json() as { error: string }).error, /timezoneOffset/i);

    const validRes = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { subjects: [], settings: { timezoneOffset: '+05:30' } } }),
    });
    assert.equal(validRes.status, 200);
    assert.equal(storeMod.getDatabase().settings.timezoneOffset, '+0530');

    // Non-strict loadDatabase falls back to '+0530' for an invalid stored value.
    const dir = makeTempDir('gcc-srv-c1-004-');
    const prevDir = process.env.GCC_DATA_DIR;
    process.env.GCC_DATA_DIR = dir;
    try {
      const db = createEmptyDatabase('+0530') as unknown as Record<string, unknown>;
      (db.settings as Record<string, unknown>).timezoneOffset = 'BAD';
      fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db), 'utf8');
      const isoStore = await import(`../server/store.ts?t=${Date.now()}-c1004`);
      assert.equal(isoStore.loadDatabase().settings.timezoneOffset, '+0530');
    } finally {
      if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
      else process.env.GCC_DATA_DIR = prevDir;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('SRV-C1-005: Express error middleware returns 413 for oversized JSON bodies instead of 500', async () => {
    const huge = JSON.stringify({ data: { blob: 'x'.repeat(5 * 1024 * 1024 + 1024) } });
    const res = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge,
    });
    assert.equal(res.status, 413);
    assert.match((res.json() as { error: string }).error, /maximum allowed size/i);
  });

  it('SRV-C1-006: importPwPlanners and default rebalance preserve durationOverride on incomplete lectures', () => {
    const db = createEmptyDatabase('+0530');
    db.subjects = [
      makeMinimalSubject({
        id: 'pw-custom-os',
        code: 'OS',
        name: 'Operating System',
        chapters: [
          {
            id: 'ch-os-1',
            subjectId: 'pw-custom-os',
            title: 'Scheduling',
            order: 1,
            lectures: [
              {
                id: 'lec-override',
                title: 'Lecture 1',
                order: 1,
                durationMinutes: 45,
                completed: false,
                durationOverride: true,
              },
              {
                id: 'lec-auto',
                title: 'Lecture 2',
                order: 2,
                durationMinutes: 90,
                completed: false,
              },
            ],
          },
        ],
      }),
    ];

    const fixture: PlannerFixture = {
      version: 1,
      source: 'test',
      totalTargetHours: 3,
      subjects: [
        {
          subjectId: 'pw-custom-os',
          subjectName: 'Operating System',
          subjectCode: 'OS',
          sections: [
            {
              id: 'sec-os',
              label: 'OS',
              targetHours: 3, // 180m total: 45m fixed override -> 135m for Lecture 2
              chapters: [
                {
                  title: 'Scheduling',
                  lectures: [
                    { title: 'Lecture 1', plannedDate: '2026-12-01' },
                    { title: 'Lecture 2', plannedDate: '2026-12-02' },
                  ],
                },
              ],
              dpps: [],
              tests: [],
            },
          ],
        },
      ],
    };

    importPwPlanners(db, fixture);
    const [lec1, lec2] = db.subjects[0].chapters[0].lectures as Lecture[];
    assert.equal(lec1.durationMinutes, 45);
    assert.equal(lec1.durationOverride, true);
    assert.equal(lec2.durationMinutes, 135);

    // Explicit manual rebalance (markOverride: true) still overwrites as confirmed by UI.
    const manual = rebalanceSubjectDurations(db.subjects[0], { markOverride: true });
    assert.equal(manual.changedLectures, 2);
    assert.equal(lec1.durationMinutes, 90);
    assert.equal(lec2.durationMinutes, 90);
  });

  it('SRV-C1-007: GET /api/bootstrap does not mutate live cachedDb when saveDatabase fails', async () => {
    storeMod.mutateDatabase((db) => {
      db.subjects = [
        makeMinimalSubject({
          id: 'bs-sub',
          code: 'OS',
          name: 'OS',
          chapters: [
            {
              id: 'bs-ch',
              subjectId: 'bs-sub',
              title: 'Intro',
              order: 1,
              lectures: [{ id: 'bs-l1', title: 'L1', order: 1, durationMinutes: 60, completed: false }],
            },
          ],
        }),
      ];
      db.settings.activeSubjectIds = ['bs-sub'];
      db.timetable = {};
    });

    const dbPath = path.join(tempDir, 'db.json');
    const origRename = fs.renameSync;
    fs.renameSync = ((src: fs.PathLike, dest: fs.PathLike) => {
      if (String(dest) === dbPath) {
        const err = new Error('Simulated disk full') as NodeJS.ErrnoException;
        err.code = 'EPERM';
        throw err;
      }
      return origRename(src, dest);
    }) as typeof fs.renameSync;

    try {
      const res = await req('/api/bootstrap');
      assert.equal(res.status, 500);
      assert.equal(Object.keys(storeMod.getDatabase().timetable).length, 0);
    } finally {
      fs.renameSync = origRename;
    }

    const okRes = await req('/api/bootstrap');
    assert.equal(okRes.status, 200);
    assert.ok(Object.keys(storeMod.getDatabase().timetable).length > 0);
  });

  it('SRV-C1-008: acquireExclusiveLockFile preserves a freshly replaced reclaim guard on inode mismatch', () => {
    const dir = makeTempDir('gcc-srv-c1-008-');
    const origRename = fs.renameSync;
    try {
      const lockPath = path.join(dir, 'update.lock');
      const reclaimPath = `${lockPath}.reclaim`;
      fs.writeFileSync(lockPath, 'old-lock', 'utf8');
      fs.writeFileSync(reclaimPath, 'old-reclaim', 'utf8');
      const oldSec = Date.now() / 1000 - 120;
      fs.utimesSync(lockPath, oldSec, oldSec);
      fs.utimesSync(reclaimPath, oldSec, oldSec);

      // Simulate another process replacing reclaimPath with a fresh guard right before our rename.
      let replaced = false;
      fs.renameSync = ((src: fs.PathLike, dest: fs.PathLike) => {
        if (String(src) === reclaimPath && !replaced) {
          replaced = true;
          fs.rmSync(reclaimPath, { force: true });
          fs.writeFileSync(reclaimPath, '99999:other-holder\n', 'utf8');
        }
        return origRename(src, dest);
      }) as typeof fs.renameSync;

      const acquired = acquireExclusiveLockFile(lockPath, 'new-lock', 5_000);
      assert.equal(acquired, false);
      assert.equal(fs.readFileSync(reclaimPath, 'utf8'), '99999:other-holder\n');
    } finally {
      fs.renameSync = origRename;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('SRV-C3-008: triggerSelfUpdate cleans up temp updater and job files when writing status fails', async () => {
    const appDir = makeTempDir('gcc-srv-c3-008-app-');
    const dataDir = makeTempDir('gcc-srv-c3-008-data-');
    const prefix = 'gatetrack-update-';
    const beforeTmp = new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(prefix)));
    try {
      fs.mkdirSync(path.join(appDir, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(appDir, 'dist'), { recursive: true });
      fs.mkdirSync(path.join(appDir, 'dist-server'), { recursive: true });
      fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
      fs.writeFileSync(path.join(appDir, 'scripts', 'apply-update.mjs'), '// stub', 'utf8');
      // Make update-status.json a directory so writeFileDurable fails on rename.
      fs.mkdirSync(path.join(dataDir, 'update-status.json'), { recursive: true });

      clearUpdateCheckCache();
      const fakeFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v2.0.0',
            name: 'GateTrack v2.0.0',
            html_url: 'https://github.com/UtsavMurudi/GateTrack/releases/tag/v2.0.0',
            published_at: '2026-12-20T10:00:00Z',
            body: 'Release notes',
            assets: [
              {
                name: 'GateTrack-v2.0.0-win-portable.zip',
                browser_download_url:
                  'https://github.com/UtsavMurudi/GateTrack/releases/download/v2.0.0/GateTrack-v2.0.0-win-portable.zip',
                digest: `sha256:${'b'.repeat(64)}`,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

      const res = await triggerSelfUpdate({
        repoRoot: appDir,
        dataDir,
        port: 3001,
        checkOptions: {
          installMode: 'portable',
          currentVersion: '1.0.0',
          fetchImpl: fakeFetch,
          disableNetwork: false,
        },
      });

      assert.equal(res.httpStatus, 500);
      assert.equal(res.shouldExitServer, false);
      assert.equal(fs.existsSync(path.join(dataDir, 'update.lock')), false);
      const afterTmp = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(prefix) && !beforeTmp.has(f));
      assert.deepEqual(afterTmp, []);
    } finally {
      clearUpdateCheckCache();
      fs.rmSync(appDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('SRV-C4-005: POST /api/sync/seed-subjects with empty or blank subjectIds is a no-op', async () => {
    storeMod.mutateDatabase((db) => {
      db.subjects = [];
    });
    const backupsBefore = ((await req('/api/sync/backups')).json() as { backups: unknown[] }).backups.length;

    const emptyRes = await req('/api/sync/seed-subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectIds: [] }),
    });
    assert.equal(emptyRes.status, 200);
    const emptyBody = emptyRes.json() as { addedSubjects: number; skippedSubjects: number; addedIds: string[] };
    assert.equal(emptyBody.addedSubjects, 0);
    assert.equal(emptyBody.skippedSubjects, 0);
    assert.deepEqual(emptyBody.addedIds, []);
    assert.equal(storeMod.getDatabase().subjects.length, 0);

    const blankRes = await req('/api/sync/seed-subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectIds: ['   ', ''] }),
    });
    assert.equal(blankRes.status, 200);
    assert.equal((blankRes.json() as { addedSubjects: number }).addedSubjects, 0);
    assert.equal(storeMod.getDatabase().subjects.length, 0);

    const backupsAfter = ((await req('/api/sync/backups')).json() as { backups: unknown[] }).backups.length;
    assert.equal(backupsAfter, backupsBefore);
  });

  it('SRV-C4-006: POST /api/revision/restore reschedules the restored due revision into future timetable plans', async () => {
    const today = storeMod.getTodayLocal(storeMod.getDatabase().settings.timezoneOffset);
    storeMod.mutateDatabase((db: AppDatabase) => {
      db.subjects = [makeMinimalSubject({ id: 'rev-sub', code: 'RS', name: 'Rev Sub' })];
      db.settings.activeSubjectIds = ['rev-sub'];
      db.settings.timetableGoal = {
        mode: 'hours_per_day',
        includeDpps: false,
        includePyqs: false,
        includeRevisions: true,
        includeTests: false,
      };
      db.revisions = [
        {
          id: 'rev-undo-1',
          subjectId: 'rev-sub',
          subjectName: 'Rev Sub',
          chapterTitle: 'Deadlocks',
          stageIndex: 0,
          intervalDays: 3,
          lastRevisedDate: '2026-01-01',
          nextDueDate: today,
          confidence: 'medium',
          totalRevisions: 0,
          autoAdded: false,
          actionMethod: 'Recall',
          history: [],
        },
      ];
      db.timetable = {};
    });

    const delRes = await req('/api/revision/rev-undo-1', { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const hasRevAfterDelete = Object.values(storeMod.getDatabase().timetable).some((plan) =>
      plan.blocks.some((b) => b.revisionId === 'rev-undo-1'),
    );
    assert.equal(hasRevAfterDelete, false);

    const restoreRes = await req('/api/revision/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'rev-undo-1',
        subjectId: 'rev-sub',
        subjectName: 'Rev Sub',
        chapterTitle: 'Deadlocks',
        stageIndex: 0,
        intervalDays: 3,
        lastRevisedDate: '2026-01-01',
        nextDueDate: today,
        confidence: 'medium',
        totalRevisions: 0,
        autoAdded: false,
        actionMethod: 'Recall',
        history: [],
      }),
    });
    assert.equal(restoreRes.status, 201);
    const hasRevAfterRestore = Object.values(storeMod.getDatabase().timetable).some((plan) =>
      plan.blocks.some((b) => b.revisionId === 'rev-undo-1'),
    );
    assert.equal(hasRevAfterRestore, true);
  });

  it('SRV-C4-007: POST and PATCH planned-tests recalculate future timetable when includeTests is enabled', async () => {
    storeMod.mutateDatabase((db: AppDatabase) => {
      db.subjects = [makeMinimalSubject({ id: 'pt-sub', code: 'PT', name: 'Test Sub', plannedTests: [] })];
      db.settings.activeSubjectIds = ['pt-sub'];
      db.settings.weekdayCapacityMinutes = 120;
      db.settings.weekendCapacityMinutes = 120;
      db.settings.timetableGoal = {
        mode: 'hours_per_day',
        includeDpps: false,
        includePyqs: false,
        includeRevisions: false,
        includeTests: true,
      };
      db.timetable = {};
    });

    // Seed initial plans via bootstrap
    assert.equal((await req('/api/bootstrap')).status, 200);

    const createA = await req('/api/curriculum/subjects/pt-sub/planned-tests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test A', kind: 'weekly', plannedDate: '2027-02-10' }),
    });
    assert.equal(createA.status, 201);
    const testA = (createA.json() as { test: { id: string } }).test;

    const createB = await req('/api/curriculum/subjects/pt-sub/planned-tests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test B', kind: 'weekly', plannedDate: '2027-02-20' }),
    });
    assert.equal(createB.status, 201);
    const testB = (createB.json() as { test: { id: string } }).test;

    const futureTestIds = () =>
      Object.entries(storeMod.getDatabase().timetable)
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([, plan]) => plan.blocks.filter((b) => b.type === 'test').map((b) => b.testId));

    assert.deepEqual(futureTestIds(), [testA.id, testB.id]);

    // Move Test B earlier than Test A: future timetable must reorder automatically.
    const patchRes = await req(`/api/curriculum/subjects/pt-sub/planned-tests/${testB.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plannedDate: '2027-02-01' }),
    });
    assert.equal(patchRes.status, 200);
    assert.deepEqual(futureTestIds(), [testB.id, testA.id]);

    // Move Test A to same date with a title sorting before Test B: future timetable must update title & order.
    const patchTitleRes = await req(`/api/curriculum/subjects/pt-sub/planned-tests/${testA.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plannedDate: '2027-02-01', title: 'Alpha Test' }),
    });
    assert.equal(patchTitleRes.status, 200);
    assert.deepEqual(futureTestIds(), [testA.id, testB.id]);
    const scheduledAlpha = Object.values(storeMod.getDatabase().timetable)
      .flatMap((p) => p.blocks)
      .find((b) => b.testId === testA.id);
    assert.equal(scheduledAlpha?.title, 'Alpha Test');
  });
});
