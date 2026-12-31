import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeIntegrityDiagnostics,
  createEmptyDatabase,
  readLogTail,
  selectGfsBackupsToKeep,
} from '../server/store.js';
import { acquireExclusiveLockFile } from '../server/services/fsUtils.js';

test('selectGfsBackupsToKeep retains recent, daily, weekly, and monthly tiers', () => {
  const dayMs = 86_400_000;
  const base = Date.UTC(2026, 11, 24, 12, 0, 0);
  const files = [
    // 10 rapid snapshots today
    ...Array.from({ length: 10 }, (_, i) => ({
      name: `rapid-${i}.json`,
      mtime: base - i * 60_000,
    })),
    // Daily snapshots over past 12 days
    ...Array.from({ length: 12 }, (_, d) => ({
      name: `day-${d + 1}.json`,
      mtime: base - (d + 1) * dayMs,
    })),
    // Older monthly snapshots across 6 months
    ...Array.from({ length: 6 }, (_, m) => ({
      name: `month-${m + 1}.json`,
      mtime: base - (m + 2) * 32 * dayMs,
    })),
  ];

  const { keep, tiers } = selectGfsBackupsToKeep(files);

  // Newest 5 rapid snapshots preserved
  for (let i = 0; i < 5; i += 1) {
    assert.equal(keep.has(`rapid-${i}.json`), true);
    assert.equal(tiers.get(`rapid-${i}.json`), 'recent');
  }
  // Older rapid snapshots on same day should be pruned
  assert.equal(keep.has('rapid-9.json'), false);

  // Recent monthly backups preserved
  assert.equal(keep.has('month-1.json'), true);
  assert.equal(keep.has('month-6.json'), true);
  assert.equal(tiers.get('month-6.json'), 'monthly');

  // Local timezone grouping: 2026-12-24 02:00 IST (Dec 23 20:30Z) and 23:00 IST (Dec 24 17:30Z) share the same local day
  const sameIstDay = [
    ...Array.from({ length: 6 }, (_, i) => ({
      name: `r-${i}.json`,
      mtime: Date.parse('2026-12-25T10:00:00Z') - i * 60_000,
    })),
    { name: 'ist-late.json', mtime: Date.parse('2026-12-24T17:30:00Z') },
    { name: 'ist-early.json', mtime: Date.parse('2026-12-23T20:30:00Z') },
  ];
  const istKeep = selectGfsBackupsToKeep(sameIstDay, '+0530');
  assert.equal(istKeep.keep.has('ist-late.json'), true);
  assert.equal(istKeep.keep.has('ist-early.json'), false);

  // Local week grouping: Monday 2026-12-21 02:00 IST (2026-12-20 20:30Z, Sunday UTC)
  // belongs to the week of Dec 21–27 IST, not the prior UTC week.
  const istWeekBoundary = [
    ...Array.from({ length: 7 }, (_, i) => ({
      name: `d-${i}.json`,
      mtime: Date.parse('2026-12-30T10:00:00Z') - i * dayMs,
    })),
    { name: 'ist-mon-early.json', mtime: Date.parse('2026-12-20T20:30:00Z') }, // Mon Dec 21 02:00 IST
    { name: 'ist-sun-late.json', mtime: Date.parse('2026-12-20T17:30:00Z') },  // Sun Dec 20 23:00 IST
    { name: 'ist-mon-noon.json', mtime: Date.parse('2026-12-21T06:30:00Z') },  // Mon Dec 21 12:00 IST
  ];
  const weekKeep = selectGfsBackupsToKeep(istWeekBoundary, '+0530');
  // Dec 21 12:00 IST holds the weekly slot for Dec 21–27; Dec 21 02:00 IST shares that week
  // and must NOT steal the Dec 14–20 weekly slot from Dec 20 23:00 IST.
  assert.equal(weekKeep.keep.has('ist-sun-late.json'), true);
  assert.equal(weekKeep.keep.has('ist-mon-early.json'), false);
});

test('computeIntegrityDiagnostics detects orphaned revisions, blocks, and study sessions', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-1',
      code: 'OS',
      name: 'Operating System',
      order: 1,
      chapters: [
        { id: 'ch-1', subjectId: 'subj-1', title: 'Scheduling', order: 1, lectures: [] },
      ],
      dpps: [],
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
    },
  ];
  db.revisions = [
    {
      id: 'r-ok',
      subjectId: 'subj-1',
      subjectName: 'OS',
      chapterId: 'ch-1',
      chapterTitle: 'Scheduling',
      stageIndex: 0,
      intervalDays: 3,
      lastRevisedDate: '2026-12-20',
      nextDueDate: '2026-12-23',
      confidence: 'medium',
      totalRevisions: 1,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [],
    },
    {
      id: 'r-orphan',
      subjectId: 'subj-missing',
      subjectName: 'Ghost',
      stageIndex: 0,
      intervalDays: 3,
      chapterTitle: 'Lost',
      lastRevisedDate: '2026-12-20',
      nextDueDate: '2026-12-23',
      confidence: 'low',
      totalRevisions: 1,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [],
    },
  ];
  db.timetable = {
    '2026-12-24': {
      date: '2026-12-24',
      frozen: false,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        {
          id: 'b-orphan',
          type: 'lecture',
          subjectId: 'subj-missing',
          subjectCode: 'XX',
          subjectName: 'Ghost',
          title: 'Missing',
          plannedMinutes: 60,
          adjustedMinutes: 60,
          status: 'pending',
          locked: false,
          order: 1,
        },
      ],
    },
  };
  db.studySessions = [
    {
      id: 'sw-orphan',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Ghost focus',
      startTime: '2026-12-24T10:00:00+0530',
      endTime: '2026-12-24T10:30:00+0530',
      durationMinutes: 30,
      date: '2026-12-24',
      subjectId: 'subj-missing',
    },
  ];

  const report = computeIntegrityDiagnostics(db);
  assert.equal(report.counts.subjects, 1);
  assert.equal(report.counts.chapters, 1);
  assert.equal(report.counts.studySessions, 1);
  assert.equal(report.orphans.revisions, 1);
  assert.equal(report.orphans.timetableBlocks, 1);
  assert.equal(report.orphans.studySessions, 1);
  assert.ok(Array.isArray(report.logTails.autostart));
  assert.ok(Array.isArray(report.logTails.server));
  assert.ok(Array.isArray(report.logTails.serverErr));
});

test('readLogTail returns trailing lines capped by line count and byte limit', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-log-tail-'));
  try {
    const missing = path.join(tmpDir, 'nope.log');
    assert.deepEqual(readLogTail(missing), []);

    const logFile = path.join(tmpDir, 'sample.log');
    const lines = Array.from({ length: 80 }, (_, i) => `line-${i + 1}`);
    fs.writeFileSync(logFile, `${lines.join('\n')}\n`, 'utf8');

    const tail = readLogTail(logFile, 5);
    assert.deepEqual(tail, ['line-76', 'line-77', 'line-78', 'line-79', 'line-80']);

    const capped = readLogTail(logFile, 50, 40);
    assert.ok(capped.length > 0 && capped.length < 10);
    assert.equal(capped[capped.length - 1], 'line-80');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('acquireExclusiveLockFile reclaims stale lock cleanly without leaving tombstones', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-lock-test-'));
  try {
    const lockPath = path.join(tmpDir, 'update.lock');
    assert.equal(acquireExclusiveLockFile(lockPath, 'first', 1000), true);
    assert.equal(acquireExclusiveLockFile(lockPath, 'second', 1000), false);

    // Backdate mtime to simulate a crashed stale holder.
    const oldTime = new Date(Date.now() - 5000);
    fs.utimesSync(lockPath, oldTime, oldTime);
    assert.equal(acquireExclusiveLockFile(lockPath, 'reclaimed', 1000), true);
    assert.equal(fs.readFileSync(lockPath, 'utf8'), 'reclaimed');
    assert.deepEqual(fs.readdirSync(tmpDir), ['update.lock']);

    // A fresh .reclaim guard prevents competing reclaimers from touching lockPath.
    fs.utimesSync(lockPath, oldTime, oldTime);
    const reclaimPath = `${lockPath}.reclaim`;
    fs.writeFileSync(reclaimPath, 'other-pid\n', 'utf8');
    assert.equal(acquireExclusiveLockFile(lockPath, 'blocked', 1000), false);
    assert.equal(fs.readFileSync(lockPath, 'utf8'), 'reclaimed');

    // A stale .reclaim guard is safely reclaimed alongside the stale lock.
    fs.utimesSync(reclaimPath, oldTime, oldTime);
    assert.equal(acquireExclusiveLockFile(lockPath, 'after-stale-reclaim', 1000), true);
    assert.equal(fs.readFileSync(lockPath, 'utf8'), 'after-stale-reclaim');
    assert.deepEqual(fs.readdirSync(tmpDir), ['update.lock']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createEmptyDatabase applies normalized tzOffset to settings.timezoneOffset', () => {
  const est = createEmptyDatabase('-05:00');
  assert.equal(est.settings.timezoneOffset, '-0500');

  const neg = createEmptyDatabase('-0500');
  assert.equal(neg.settings.timezoneOffset, '-0500');

  const fallback = createEmptyDatabase('invalid-tz');
  assert.equal(fallback.settings.timezoneOffset, '+0530');
});

test('mutateDatabase leaves cachedDb untouched on throw and restoreBackup rejects bad revisions/studySessions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-store-atomic-'));
  try {
    const script = [
      "import assert from 'node:assert/strict';",
      "import { getDatabase, mutateDatabase, restoreBackup } from './server/store.js';",
      'const initial = getDatabase();',
      'assert.equal(initial.subjects.length, 0);',
      'assert.throws(() => mutateDatabase((db) => {',
      "  db.subjects.push({ id: 'ghost', code: 'GH', name: 'Ghost', order: 1, chapters: [], dpps: [], pyqTarget: 0, pyqSolved: 0, pyqLogs: [] });",
      "  throw new Error('boom');",
      '}), /boom/);',
      'assert.equal(getDatabase().subjects.length, 0);',
      'assert.throws(() => restoreBackup({ data: { subjects: [], revisions: [{}] } }), /revisions\\[0\\]/);',
      "assert.throws(() => restoreBackup({ data: { subjects: [], studySessions: [{ id: 's1', startTime: 'bad', endTime: 'bad' }] } }), /studySessions\\[0\\]/);",
    ].join('\n');
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, GCC_DATA_DIR: tmpDir },
      stdio: 'pipe',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('restoreBackup migrates legacy TickTick stopwatch sessions once and strips legacy fields', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-tt-mig-'));
  try {
    const script = [
      "import assert from 'node:assert/strict';",
      "import { restoreBackup, getDatabase } from './server/store.js';",
      'const legacy = {',
      '  subjects: [{ id: "sub-os", code: "OS", name: "OS", order: 1, chapters: [], dpps: [], pyqTarget: 0, pyqSolved: 0, pyqLogs: [] }],',
      '  revisions: [],',
      '  timetable: {},',
      '  settings: { ticktickTaskSync: { enabled: true, autoSync: true, horizonDays: 7, includeSkipped: false } },',
      '  meta: { schemaVersion: 1, isDemo: false, lastDateOpened: "2026-12-26", currentPaceFactor: 1, paceHistory: [], setupDismissed: true, lastTickTickSyncAt: "2026-12-26T10:00:00Z" },',
      '  studySessions: [{ id: "sw-dup", source: "stopwatch", kind: "lecture", title: "Already here", startTime: "2026-12-26T05:00:00.000Z", endTime: "2026-12-26T05:30:00.000Z", durationMinutes: 30, date: "2026-12-26" }],',
      '  ticktickCache: {',
      '    taskTitles: {},',
      '    sessions: [',
      '      { id: "t1", type: 1, title: "OS Focus", taskTitle: "OS Paging", subjectId: "sub-os", startTime: "2026-12-26T08:00:00.000Z", endTime: "2026-12-26T09:00:00.000Z", durationMinutes: 60, date: "2026-12-26", tags: [], cachedAt: "2026-12-26T09:00:00.000Z" },',
      '      { id: "t-pomo", type: 0, title: "Ignored Pomo", startTime: "2026-12-26T06:00:00.000Z", endTime: "2026-12-26T06:25:00.000Z", durationMinutes: 25, date: "2026-12-26", tags: [], cachedAt: "2026-12-26T06:25:00.000Z" },',
      '      { id: "t-dup", type: 1, title: "Dup Time", startTime: "2026-12-26T05:00:00.000Z", endTime: "2026-12-26T05:30:00.000Z", durationMinutes: 30, date: "2026-12-26", tags: [], cachedAt: "2026-12-26T05:30:00.000Z" },',
      '      { id: "t-orphan", type: 1, title: "Orphan Sub", subjectId: "gone", startTime: "2026-12-26T10:00:00.000Z", endTime: "2026-12-26T10:20:00.000Z", durationMinutes: 20, date: "2026-12-26", tags: [], cachedAt: "2026-12-26T10:20:00.000Z" },',
      '    ]',
      '  }',
      '};',
      'restoreBackup({ data: legacy });',
      'const db = getDatabase();',
      'assert.equal("ticktickCache" in db, false);',
      'assert.equal("ticktickTaskSync" in db.settings, false);',
      'assert.equal("lastTickTickSyncAt" in db.meta, false);',
      'assert.equal(db.studySessions.length, 3);',
      'const os = db.studySessions.find((s) => s.id === "tt-mig-t1");',
      'assert.ok(os);',
      'assert.equal(os.title, "OS Paging");',
      'assert.equal(os.subjectCode, "OS");',
      'const orphan = db.studySessions.find((s) => s.id === "tt-mig-t-orphan");',
      'assert.ok(orphan);',
      'assert.equal(orphan.subjectId, undefined);',
    ].join('\n');
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, GCC_DATA_DIR: tmpDir },
      stdio: 'pipe',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
