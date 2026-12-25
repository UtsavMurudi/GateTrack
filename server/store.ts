import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppDatabase,
  AppSettings,
  BackupInfo,
  BackupVerificationResult,
  DiagnosticsReport,
  Subject,
} from './types.js';
import { DEFAULT_MASTERY_WEIGHTS } from './services/mastery.js';
import { addDays, createRevisionRow } from './services/spacedRepetition.js';
import { clampDesiredRetention, initFsrsStateFromLegacy } from './services/fsrs.js';
import { ensureTimetableInitialized } from './services/scheduler.js';
import { toLocalDateString } from './services/ticktick.js';

export const DATA_DIR = process.env.GCC_DATA_DIR
  ? path.resolve(process.env.GCC_DATA_DIR)
  : path.join(process.cwd(), 'server', 'data');
export const DB_PATH = path.join(DATA_DIR, 'db.json');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

/** Read up to the last `maxLines` non-empty lines from the trailing `maxBytes` of a log file. */
export function readLogTail(filePath: string, maxLines = 50, maxBytes = 16 * 1024): string[] {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return [];
    const readSize = Math.min(stat.size, maxBytes);
    const start = stat.size - readSize;
    const buffer = Buffer.alloc(readSize);
    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, readSize, start);
    const raw = buffer.toString('utf8');
    // Drop the potentially truncated leading line when we started mid-file.
    const trimmed = start > 0 ? raw.slice(raw.indexOf('\n') + 1) : raw;
    const lines = trimmed.split(/\r?\n/).filter((line) => line.length > 0);
    return lines.slice(-maxLines);
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}
const GFS_RECENT_KEEP = 5;
const GFS_DAILY_KEEP = 7;
const GFS_WEEKLY_KEEP = 4;
const GFS_MONTHLY_KEEP = 12;

function writeFileDurable(filePath: string, content: string): void {
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf-8');
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some Windows virtual filesystems reject fsync on handles; keep atomic rename intact.
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}

function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Pure Grandfather-Father-Son (7d / 4w / 12m) backup retention selector.
 * Always keeps the newest `GFS_RECENT_KEEP` files so rapid pre-wipe/pre-demo snapshots remain safe.
 */
export function selectGfsBackupsToKeep(
  files: Array<{ name: string; mtime: number }>,
  tzOffset = '+0530',
): { keep: Set<string>; tiers: Map<string, 'recent' | 'daily' | 'weekly' | 'monthly'> } {
  const sorted = [...files].sort((a, b) => b.mtime - a.mtime);
  const keep = new Set<string>();
  const tiers = new Map<string, 'recent' | 'daily' | 'weekly' | 'monthly'>();
  const seenDays = new Set<string>();
  const seenWeeks = new Set<string>();
  const seenMonths = new Set<string>();

  for (let i = 0; i < sorted.length; i += 1) {
    const f = sorted[i];
    const d = new Date(f.mtime);
    const dayKey = toLocalDateString(d.toISOString(), tzOffset);
    const weekKey = isoWeekKey(d);
    const monthKey = dayKey.slice(0, 7);

    if (i < GFS_RECENT_KEEP) {
      keep.add(f.name);
      tiers.set(f.name, 'recent');
    }
    if (!seenDays.has(dayKey) && seenDays.size < GFS_DAILY_KEEP) {
      seenDays.add(dayKey);
      keep.add(f.name);
      if (!tiers.has(f.name)) tiers.set(f.name, 'daily');
    }
    if (!seenWeeks.has(weekKey) && seenWeeks.size < GFS_WEEKLY_KEEP) {
      seenWeeks.add(weekKey);
      keep.add(f.name);
      if (!tiers.has(f.name)) tiers.set(f.name, 'weekly');
    }
    if (!seenMonths.has(monthKey) && seenMonths.size < GFS_MONTHLY_KEEP) {
      seenMonths.add(monthKey);
      keep.add(f.name);
      if (!tiers.has(f.name)) tiers.set(f.name, 'monthly');
    }
  }
  return { keep, tiers };
}

export function getTodayLocal(tzOffset = '+0530'): string {
  return toLocalDateString(new Date().toISOString(), tzOffset);
}

export function createDefaultSettings(): AppSettings {
  return {
    examDate: '2028-02-05',
    timezoneOffset: '+0530',
    weekdayCapacityMinutes: 240,
    weekendCapacityMinutes: 360,
    parallelSubjectsCap: 3,
    dppDefaultMinutes: 45,
    pyqBlockMinutes: 60,
    revisionBlockMinutes: 40,
    masteryWeights: { ...DEFAULT_MASTERY_WEIGHTS },
    paceEwmaAlpha: 0.35,
    themeMode: 'auto',
    dailyEffortTargetMinutes: 240,
    weeklyEffortTargetMinutes: 1680,
    autoApplyGateGrindApi: false,
    activeSubjectIds: [],
    subjectTargetDates: {},
    srDesiredRetention: 0.9,
    timetableGoal: {
      mode: 'hours_per_day',
      includeDpps: true,
      includePyqs: false,
      includeRevisions: true,
    },
  };
}

export function createEmptyDatabase(tzOffset = '+0530'): AppDatabase {
  const today = getTodayLocal(tzOffset);
  return {
    meta: {
      schemaVersion: 1,
      isDemo: false,
      prepStartDate: today,
      lastDateOpened: today,
      currentPaceFactor: 1.0,
      paceHistory: [],
      setupDismissed: false,
    },
    settings: createDefaultSettings(),
    subjects: [],
    revisions: [],
    timetable: {},
    aliases: [],
    ticktickCache: {
      sessions: [],
      taskTitles: {},
    },
  };
}

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

function assertValidSubjectArray(subjects: unknown): Subject[] {
  if (!Array.isArray(subjects)) {
    throw new Error('Invalid backup schema: "subjects" must be an array.');
  }
  for (let i = 0; i < subjects.length; i += 1) {
    const s = subjects[i] as Record<string, unknown> | null;
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || typeof s.name !== 'string') {
      throw new Error(`Invalid backup schema: subjects[${i}] must have string id and name.`);
    }
    if (!Array.isArray(s.chapters) || !Array.isArray(s.dpps)) {
      throw new Error(`Invalid backup schema: subjects[${i}] must contain chapters and dpps arrays.`);
    }
    if (s.pyqLogs !== undefined && !Array.isArray(s.pyqLogs)) {
      throw new Error(`Invalid backup schema: subjects[${i}].pyqLogs must be an array.`);
    }
    for (let j = 0; j < s.chapters.length; j += 1) {
      const ch = s.chapters[j] as Record<string, unknown> | null;
      if (!ch || typeof ch !== 'object' || !Array.isArray(ch.lectures)) {
        throw new Error(`Invalid backup schema: subjects[${i}].chapters[${j}] must contain a lectures array.`);
      }
    }
  }
  return subjects as Subject[];
}

function normalizeLoadedDb(raw: Partial<AppDatabase>, strict = false): AppDatabase {
  const base = createEmptyDatabase(raw.settings?.timezoneOffset);
  if (strict) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Invalid backup JSON: expected a top-level object.');
    }
    if (raw.subjects !== undefined) {
      assertValidSubjectArray(raw.subjects);
    } else {
      throw new Error('Invalid backup schema: missing "subjects" array.');
    }
  }
  const restSettings = { ...(raw.settings ?? {}) } as Record<string, unknown>;
  delete restSettings.showScrews;
  delete restSettings.ticktickPomodoroEnabled;
  delete restSettings.ticktickStopwatchEnabled;
  const rawSubjects: Subject[] = Array.isArray(raw.subjects)
    ? raw.subjects.map((s) => ({
        ...s,
        chapters: Array.isArray(s.chapters) ? s.chapters : [],
        dpps: Array.isArray(s.dpps) ? s.dpps : [],
        pyqLogs: Array.isArray(s.pyqLogs) ? s.pyqLogs : [],
        pyqTarget: typeof s.pyqTarget === 'number' && Number.isFinite(s.pyqTarget) ? s.pyqTarget : 0,
        pyqSolved: typeof s.pyqSolved === 'number' && Number.isFinite(s.pyqSolved) ? s.pyqSolved : 0,
        order: typeof s.order === 'number' && Number.isFinite(s.order) ? s.order : 0,
      }))
    : [];
  const validSubjectIds = new Set(rawSubjects.map((s) => s.id));
  const rawActiveIds = Array.isArray(raw.settings?.activeSubjectIds)
    ? raw.settings!.activeSubjectIds
    : [];
  const activeSubjectIds = [...new Set(rawActiveIds.filter((id) => validSubjectIds.has(id)))];
  const rawTargetDates =
    raw.settings?.subjectTargetDates && typeof raw.settings.subjectTargetDates === 'object'
      ? raw.settings.subjectTargetDates
      : {};
  const subjectTargetDates: Record<string, string> = {};
  for (const [subjId, dateVal] of Object.entries(rawTargetDates)) {
    if (validSubjectIds.has(subjId) && typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      subjectTargetDates[subjId] = dateVal;
    }
  }
  const rawGoal = raw.settings?.timetableGoal;
  const goalMode: 'hours_per_day' | 'active_in_days' | 'syllabus_in_days' =
    rawGoal?.mode === 'active_in_days' || rawGoal?.mode === 'syllabus_in_days'
      ? rawGoal.mode
      : 'hours_per_day';
  const timetableGoal = {
    mode: goalMode,
    targetDate:
      typeof rawGoal?.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawGoal.targetDate)
        ? rawGoal.targetDate
        : undefined,
    includeDpps: rawGoal?.includeDpps !== false,
    includePyqs: Boolean(rawGoal?.includePyqs),
    includeRevisions: rawGoal?.includeRevisions !== false,
  };

  return {
    meta: { ...base.meta, ...(raw.meta ?? {}) },
    settings: {
      ...base.settings,
      ...(restSettings as Partial<AppSettings>),
      masteryWeights: {
        ...base.settings.masteryWeights,
        ...(raw.settings?.masteryWeights ?? {}),
      },
      activeSubjectIds,
      subjectTargetDates,
      timetableGoal,
      srDesiredRetention: clampDesiredRetention(raw.settings?.srDesiredRetention),
    },
    subjects: rawSubjects,
    revisions: Array.isArray(raw.revisions)
      ? raw.revisions.map((r) =>
          r.fsrs
            ? r
            : {
                ...r,
                fsrs: initFsrsStateFromLegacy(
                  r.intervalDays || 3,
                  r.confidence || 'medium',
                  r.totalRevisions || 0,
                ),
              },
        )
      : [],
    timetable:
      raw.timetable && typeof raw.timetable === 'object' && !Array.isArray(raw.timetable)
        ? Object.fromEntries(
            Object.entries(raw.timetable).filter(
              ([, plan]) => Boolean(plan && typeof plan === 'object' && Array.isArray(plan.blocks)),
            ),
          )
        : {},
    aliases: Array.isArray(raw.aliases) ? raw.aliases : [],
    ticktickCache: {
      sessions: Array.isArray(raw.ticktickCache?.sessions) ? raw.ticktickCache!.sessions : [],
      taskTitles:
        raw.ticktickCache?.taskTitles && typeof raw.ticktickCache.taskTitles === 'object'
          ? raw.ticktickCache.taskTitles
          : {},
      lastSyncedAt: raw.ticktickCache?.lastSyncedAt,
    },
    gateGrindSnapshot:
      raw.gateGrindSnapshot && typeof raw.gateGrindSnapshot === 'object'
        ? raw.gateGrindSnapshot
        : undefined,
    mistakes: Array.isArray(raw.mistakes) ? raw.mistakes : [],
    mockPostMortems: Array.isArray(raw.mockPostMortems) ? raw.mockPostMortems : [],
    syncAuditLog: Array.isArray(raw.syncAuditLog) ? raw.syncAuditLog : [],
  };
}

let cachedDb: AppDatabase | null = null;

function cleanupStaleTempFiles(): void {
  try {
    for (const file of fs.readdirSync(DATA_DIR)) {
      if (file.startsWith('db.json.') && file.endsWith('.tmp')) {
        try {
          fs.unlinkSync(path.join(DATA_DIR, file));
        } catch {
          // ignore locked or transient temp files
        }
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

export function loadDatabase(): AppDatabase {
  ensureDirs();
  cleanupStaleTempFiles();
  if (!fs.existsSync(DB_PATH)) {
    const empty = createEmptyDatabase();
    saveDatabase(empty);
    return empty;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8')) as Partial<AppDatabase>;
    cachedDb = normalizeLoadedDb(raw);
    return cachedDb;
  } catch (err) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const corruptCopy = `${DB_PATH}.corrupt.${stamp}`;
    try {
      fs.copyFileSync(DB_PATH, corruptCopy);
    } catch {
      // ignore if unreadable
    }
    console.error(`[GCC] Failed to load ${DB_PATH} (saved copy to ${corruptCopy}):`, err);

    // Try latest valid backup if primary db.json is corrupted
    const backups = listBackups();
    for (const b of backups) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(path.join(BACKUPS_DIR, b.filename), 'utf-8'),
        ) as Partial<AppDatabase>;
        cachedDb = normalizeLoadedDb(raw);
        saveDatabase(cachedDb);
        console.warn(`[GCC] Recovered database from backup: ${b.filename}`);
        return cachedDb;
      } catch {
        // continue checking older backup
      }
    }
    throw new Error(
      `Database file ${DB_PATH} could not be parsed and no valid backup was found. Preserved original at ${corruptCopy}.`,
    );
  }
}

export function getDatabase(): AppDatabase {
  if (!cachedDb) return loadDatabase();
  return cachedDb;
}

/**
 * Atomic, fsync-flushed write using temp file + rename so db.json is never half-written.
 */
export function saveDatabase(db: AppDatabase): void {
  ensureDirs();
  const payload = JSON.stringify(db, null, 2);
  writeFileDurable(DB_PATH, payload);
  cachedDb = db;
}

export function mutateDatabase<T>(fn: (db: AppDatabase) => T): T {
  const db = getDatabase();
  const result = fn(db);
  saveDatabase(db);
  return result;
}

export function createBackup(label = 'auto'): BackupInfo {
  ensureDirs();
  const db = getDatabase();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'backup';
  const filename = `gcc-${safeLabel}-${stamp}.json`;
  const fullPath = path.join(BACKUPS_DIR, filename);
  const content = JSON.stringify(db, null, 2);
  writeFileDurable(fullPath, content);
  db.meta.lastBackupAt = new Date().toISOString();
  saveDatabase(db);

  // GFS rolling backup retention (5 recent + 7 daily + 4 weekly + 12 monthly)
  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({
      name: f,
      mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  const { keep } = selectGfsBackupsToKeep(files, db.settings.timezoneOffset);
  for (const candidate of files) {
    if (keep.has(candidate.name)) continue;
    try {
      fs.unlinkSync(path.join(BACKUPS_DIR, candidate.name));
    } catch {
      // ignore cleanup errors
    }
  }

  return {
    filename,
    createdAt: new Date().toISOString(),
    sizeBytes: Buffer.byteLength(content, 'utf-8'),
    retentionTier: 'recent',
  };
}

export function listBackups(): BackupInfo[] {
  ensureDirs();
  const entries = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((filename) => {
      const stat = fs.statSync(path.join(BACKUPS_DIR, filename));
      return {
        name: filename,
        mtime: stat.mtimeMs,
        createdAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
      };
    })
    .sort((a, b) => b.mtime - a.mtime);

  const tzOffset = cachedDb?.settings.timezoneOffset ?? '+0530';
  const { tiers } = selectGfsBackupsToKeep(entries, tzOffset);
  return entries.map((e) => ({
    filename: e.name,
    createdAt: e.createdAt,
    sizeBytes: e.sizeBytes,
    retentionTier: tiers.get(e.name),
  }));
}

export function verifyBackupFile(filename: string): BackupVerificationResult {
  ensureDirs();
  const safeName = path.basename(filename);
  const fullPath = path.join(BACKUPS_DIR, safeName);
  const checkedAt = new Date().toISOString();
  if (!fs.existsSync(fullPath)) {
    return {
      filename: safeName,
      valid: false,
      checkedAt,
      sizeBytes: 0,
      error: `Backup file not found: ${safeName}`,
    };
  }
  const sizeBytes = fs.statSync(fullPath).size;
  try {
    const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Partial<AppDatabase>;
    const normalized = normalizeLoadedDb(raw, true);
    const lecturesCount = normalized.subjects.reduce(
      (sum, s) => sum + s.chapters.reduce((cs, ch) => cs + ch.lectures.length, 0),
      0,
    );
    return {
      filename: safeName,
      valid: true,
      checkedAt,
      sizeBytes,
      subjectsCount: normalized.subjects.length,
      lecturesCount,
      revisionsCount: normalized.revisions.length,
    };
  } catch (err) {
    return {
      filename: safeName,
      valid: false,
      checkedAt,
      sizeBytes,
      error: err instanceof Error ? err.message : 'Failed to parse backup JSON.',
    };
  }
}

export function verifyLatestBackup(): BackupVerificationResult | null {
  const backups = listBackups();
  if (backups.length === 0) return null;
  return verifyBackupFile(backups[0].filename);
}

export function computeIntegrityDiagnostics(db: AppDatabase = getDatabase()): DiagnosticsReport {
  ensureDirs();
  const subjectIds = new Set(db.subjects.map((s) => s.id));
  const chapterIds = new Set(db.subjects.flatMap((s) => s.chapters.map((c) => c.id)));

  let chapters = 0;
  let lectures = 0;
  let dpps = 0;
  let pyqLogs = 0;
  let plannedTests = 0;
  for (const s of db.subjects) {
    chapters += s.chapters.length;
    for (const ch of s.chapters) lectures += ch.lectures.length;
    dpps += s.dpps.length;
    pyqLogs += s.pyqLogs.length;
    plannedTests += s.plannedTests?.length ?? 0;
  }

  let orphanedRevisions = 0;
  for (const r of db.revisions) {
    if (!subjectIds.has(r.subjectId) || (r.chapterId && !chapterIds.has(r.chapterId))) {
      orphanedRevisions += 1;
    }
  }
  let orphanedBlocks = 0;
  for (const plan of Object.values(db.timetable)) {
    for (const b of plan.blocks) {
      if (!subjectIds.has(b.subjectId)) orphanedBlocks += 1;
    }
  }
  const orphanedAliases = db.aliases.filter((a) => !subjectIds.has(a.subjectId)).length;
  const orphanedTickTickSessions = db.ticktickCache.sessions.filter(
    (s) => Boolean(s.subjectId && !subjectIds.has(s.subjectId)),
  ).length;

  let dbSizeBytes = 0;
  try {
    dbSizeBytes = fs.statSync(DB_PATH).size;
  } catch {
    dbSizeBytes = 0;
  }
  const backups = listBackups();

  return {
    generatedAt: new Date().toISOString(),
    schemaVersion: db.meta.schemaVersion,
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    dbSizeBytes,
    backupCount: backups.length,
    retentionPolicy: `GFS (${GFS_RECENT_KEEP} recent + ${GFS_DAILY_KEEP}d / ${GFS_WEEKLY_KEEP}w / ${GFS_MONTHLY_KEEP}m)`,
    latestBackup: verifyLatestBackup(),
    counts: {
      subjects: db.subjects.length,
      chapters,
      lectures,
      dpps,
      pyqLogs,
      revisions: db.revisions.length,
      plannedTests,
      dayPlans: Object.keys(db.timetable).length,
      aliases: db.aliases.length,
      ticktickSessions: db.ticktickCache.sessions.filter((s) => s.type === 1).length,
      gateGrindTests: db.gateGrindSnapshot?.tests?.length ?? 0,
    },
    orphans: {
      revisions: orphanedRevisions,
      timetableBlocks: orphanedBlocks,
      aliases: orphanedAliases,
      ticktickSessions: orphanedTickTickSessions,
    },
    syncFreshness: {
      lastGateGrindSyncAt: db.meta.lastGateGrindSyncAt,
      lastTickTickSyncAt: db.ticktickCache.lastSyncedAt ?? db.meta.lastTickTickSyncAt,
      lastBackupAt: db.meta.lastBackupAt,
    },
    logTails: {
      autostart: readLogTail(path.join(DATA_DIR, 'autostart.log')),
      server: readLogTail(path.join(DATA_DIR, 'server.log')),
      serverErr: readLogTail(path.join(DATA_DIR, 'server.err.log')),
    },
  };
}

export function restoreBackup(input: { filename?: string; data?: Partial<AppDatabase> }): AppDatabase {
  ensureDirs();
  // Take safety snapshot of current state before restoring
  if (fs.existsSync(DB_PATH)) {
    createBackup('pre-restore');
  }

  let parsed: Partial<AppDatabase>;
  if (input.filename) {
    const safeName = path.basename(input.filename);
    const fullPath = path.join(BACKUPS_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Backup file not found: ${safeName}`);
    }
    parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Partial<AppDatabase>;
  } else if (input.data) {
    parsed = input.data;
  } else {
    throw new Error('Provide either a backup filename or JSON database payload.');
  }

  const next = normalizeLoadedDb(parsed, true);
  saveDatabase(next);
  return next;
}

/**
 * Clearly-badged optional demo workspace so the user can explore every module immediately,
 * with one-click wipe back to a clean empty workspace.
 */
export function loadDemoWorkspace(): AppDatabase {
  const today = getTodayLocal('+0530');
  const nowIso = new Date().toISOString();
  const db = createEmptyDatabase('+0530');
  db.meta.isDemo = true;
  db.meta.setupDismissed = true;
  db.meta.currentPaceFactor = 1.08;
  db.meta.lastPwSyncAt = nowIso;
  db.meta.lastGateGrindSyncAt = nowIso;
  db.meta.lastTickTickSyncAt = nowIso;
  db.meta.paceHistory = [
    {
      date: addDays(today, -3),
      plannedMinutes: 180,
      actualMinutes: 195,
      dailyFactor: 1.083,
      ewmaAfter: 1.029,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
    {
      date: addDays(today, -2),
      plannedMinutes: 210,
      actualMinutes: 225,
      dailyFactor: 1.071,
      ewmaAfter: 1.044,
      completedBlocks: 3,
      rolledOverBlocks: 1,
    },
    {
      date: addDays(today, -1),
      plannedMinutes: 195,
      actualMinutes: 224,
      dailyFactor: 1.149,
      ewmaAfter: 1.08,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
  ];

  const subjects: Subject[] = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      accent: 'amber',
      order: 1,
      pyqTarget: 120,
      pyqSolved: 54,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 2, total: 5, averageScore: 68.5, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-os-1', subjectId: 'subj-os', date: addDays(today, -4), count: 24, correctCount: 19, source: 'gategrind', note: 'CPU Scheduling PYQs' },
        { id: 'pyq-os-2', subjectId: 'subj-os', date: addDays(today, -1), count: 30, correctCount: 23, source: 'gategrind', note: 'Deadlocks & Sync' },
      ],
      chapters: [
        {
          id: 'ch-os-1',
          subjectId: 'subj-os',
          title: 'Processes & CPU Scheduling',
          order: 1,
          autoAddedToRevision: true,
          lectures: [
            { id: 'lec-os-1', title: 'Process States & Fork()', order: 1, durationMinutes: 85, actualMinutes: 90, completed: true, completedAt: addDays(today, -9), source: 'pw' },
            { id: 'lec-os-2', title: 'FCFS, SJF & SRTF', order: 2, durationMinutes: 95, actualMinutes: 102, completed: true, completedAt: addDays(today, -8), source: 'pw' },
            { id: 'lec-os-3', title: 'Round Robin & MLFQ', order: 3, durationMinutes: 80, actualMinutes: 84, completed: true, completedAt: addDays(today, -7), source: 'pw' },
          ],
        },
        {
          id: 'ch-os-2',
          subjectId: 'subj-os',
          title: 'Memory Management & Paging',
          order: 2,
          lectures: [
            { id: 'lec-os-4', title: 'Paging & TLB Access Time', order: 1, durationMinutes: 95, completed: false, source: 'pw' },
            { id: 'lec-os-5', title: 'Multi-Level Paging', order: 2, durationMinutes: 90, completed: false, source: 'pw' },
            { id: 'lec-os-6', title: 'Page Replacement Algorithms', order: 3, durationMinutes: 105, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-os-1', subjectId: 'subj-os', chapterTag: 'Scheduling', title: 'OS DPP 01 · Scheduling', questionCount: 15, solvedCount: 15, estimatedMinutes: 45, completed: true, completedAt: addDays(today, -6), source: 'pw' },
        { id: 'dpp-os-2', subjectId: 'subj-os', chapterTag: 'Sync', title: 'OS DPP 02 · Semaphores', questionCount: 15, estimatedMinutes: 45, completed: false, source: 'pw' },
        { id: 'dpp-os-3', subjectId: 'subj-os', chapterTag: 'Paging', title: 'OS DPP 03 · Address Translation', questionCount: 18, estimatedMinutes: 50, completed: false, source: 'pw' },
      ],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'Database Management Systems',
      accent: 'olive',
      order: 2,
      pyqTarget: 110,
      pyqSolved: 38,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 1, total: 4, averageScore: 62, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-dbms-1', subjectId: 'subj-dbms', date: addDays(today, -5), count: 20, correctCount: 15, source: 'gategrind', note: 'ER & Normalization' },
        { id: 'pyq-dbms-2', subjectId: 'subj-dbms', date: addDays(today, -2), count: 18, correctCount: 14, source: 'gategrind', note: 'Relational Algebra' },
      ],
      chapters: [
        {
          id: 'ch-dbms-1',
          subjectId: 'subj-dbms',
          title: 'Normalization & FD Closure',
          order: 1,
          autoAddedToRevision: true,
          lectures: [
            { id: 'lec-dbms-1', title: 'Functional Dependencies & Keys', order: 1, durationMinutes: 90, actualMinutes: 94, completed: true, completedAt: addDays(today, -15), source: 'pw' },
            { id: 'lec-dbms-2', title: '1NF, 2NF, 3NF & BCNF', order: 2, durationMinutes: 100, actualMinutes: 108, completed: true, completedAt: addDays(today, -13), source: 'pw' },
          ],
        },
        {
          id: 'ch-dbms-2',
          subjectId: 'subj-dbms',
          title: 'Transactions & Concurrency',
          order: 2,
          lectures: [
            { id: 'lec-dbms-3', title: 'Conflict Serializability', order: 1, durationMinutes: 85, completed: false, source: 'pw' },
            { id: 'lec-dbms-4', title: '2PL & Timestamp Ordering', order: 2, durationMinutes: 95, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-dbms-1', subjectId: 'subj-dbms', chapterTag: 'Normalization', title: 'DBMS DPP 01 · BCNF Proofs', questionCount: 12, solvedCount: 12, estimatedMinutes: 40, completed: true, completedAt: addDays(today, -11), source: 'pw' },
        { id: 'dpp-dbms-2', subjectId: 'subj-dbms', chapterTag: 'Transactions', title: 'DBMS DPP 02 · Schedules', questionCount: 15, estimatedMinutes: 45, completed: false, source: 'pw' },
      ],
    },
    {
      id: 'subj-algo',
      code: 'ALGO',
      name: 'Algorithms',
      accent: 'cobalt',
      order: 3,
      pyqTarget: 100,
      pyqSolved: 22,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 1, total: 4, averageScore: 59, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-algo-1', subjectId: 'subj-algo', date: addDays(today, -3), count: 22, correctCount: 15, source: 'gategrind', note: 'Asymptotics & Recurrences' },
      ],
      chapters: [
        {
          id: 'ch-algo-1',
          subjectId: 'subj-algo',
          title: 'Asymptotic Analysis & Recurrences',
          order: 1,
          autoAddedToRevision: true,
          lectures: [
            { id: 'lec-algo-1', title: 'Master Theorem Edge Cases', order: 1, durationMinutes: 75, actualMinutes: 80, completed: true, completedAt: addDays(today, -6), source: 'pw' },
          ],
        },
        {
          id: 'ch-algo-2',
          subjectId: 'subj-algo',
          title: 'Greedy & Graph Algorithms',
          order: 2,
          lectures: [
            { id: 'lec-algo-2', title: 'Dijkstra & Bellman-Ford', order: 1, durationMinutes: 90, completed: false, source: 'pw' },
            { id: 'lec-algo-3', title: 'MST: Kruskal & Prim', order: 2, durationMinutes: 80, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-algo-1', subjectId: 'subj-algo', chapterTag: 'Recurrences', title: 'ALGO DPP 01 · Time Complexity', questionCount: 14, estimatedMinutes: 45, completed: false, source: 'pw' },
      ],
    },
  ];

  db.subjects = subjects;

  db.aliases = [
    { id: 'alias-os-1', pattern: 'OS Morning', matchType: 'contains', source: 'ticktick', subjectId: 'subj-os', createdAt: nowIso },
    { id: 'alias-os-2', pattern: '[OS]', matchType: 'contains', source: 'any', subjectId: 'subj-os', createdAt: nowIso },
    { id: 'alias-dbms-1', pattern: '#DBMS', matchType: 'contains', source: 'ticktick', subjectId: 'subj-dbms', createdAt: nowIso },
    { id: 'alias-algo-1', pattern: 'DAA', matchType: 'exact', source: 'gategrind', subjectId: 'subj-algo', createdAt: nowIso },
  ];

  db.revisions = [
    createRevisionRow({
      id: 'rev-demo-1',
      subjectId: 'subj-dbms',
      subjectName: 'Database Management Systems',
      chapterId: 'ch-dbms-1',
      chapterTitle: 'Normalization & FD Closure',
      date: addDays(today, -15),
      stageIndex: 2, // 14d -> overdue by 1 day!
      confidence: 'low',
      autoAdded: true,
    }),
    createRevisionRow({
      id: 'rev-demo-2',
      subjectId: 'subj-os',
      subjectName: 'Operating Systems',
      chapterId: 'ch-os-1',
      chapterTitle: 'Processes & CPU Scheduling',
      date: addDays(today, -7),
      stageIndex: 1, // 7d -> due today!
      confidence: 'medium',
      autoAdded: true,
    }),
    createRevisionRow({
      id: 'rev-demo-3',
      subjectId: 'subj-algo',
      subjectName: 'Algorithms',
      chapterId: 'ch-algo-1',
      chapterTitle: 'Asymptotic Analysis & Recurrences',
      date: addDays(today, -2),
      stageIndex: 0, // 3d -> upcoming
      confidence: 'high',
      autoAdded: true,
    }),
  ];
  // Flag first row as step-back example visually
  db.revisions[0].lastStepBack = true;
  db.revisions[0].actionMethod = 'Low Step-Back Repair: Re-read weak subtopic notes -> solve 5-10 guided examples -> re-test in short interval';

  db.ticktickCache = {
    lastSyncedAt: nowIso,
    taskTitles: {
      'tt-task-1': 'OS Morning Lecture Notes',
      'tt-task-2': 'DBMS PYQ Sprint',
    },
    sessions: [
      {
        id: 'tt-demo-1',
        type: 1,
        title: 'OS Morning Lecture Notes',
        taskId: 'tt-task-1',
        taskTitle: 'OS Morning Lecture Notes',
        tags: ['OS'],
        startTime: `${today}T07:00:00+0530`,
        endTime: `${today}T08:35:00+0530`,
        durationMinutes: 95,
        date: today,
        subjectId: 'subj-os',
        autoMatchedBy: 'alias_contains',
        manualAssignment: false,
        cachedAt: nowIso,
      },
      {
        id: 'tt-demo-2',
        type: 1,
        title: 'DBMS PYQ Sprint',
        taskId: 'tt-task-2',
        taskTitle: 'DBMS PYQ Sprint',
        tags: ['#DBMS'],
        startTime: `${today}T10:15:00+0530`,
        endTime: `${today}T11:05:00+0530`,
        durationMinutes: 50,
        date: today,
        subjectId: 'subj-dbms',
        autoMatchedBy: 'alias_contains',
        manualAssignment: false,
        cachedAt: nowIso,
      },
      {
        id: 'tt-demo-3',
        type: 1,
        title: 'Unassigned Revision Drill',
        tags: [],
        startTime: `${today}T14:00:00+0530`,
        endTime: `${today}T14:35:00+0530`,
        durationMinutes: 35,
        date: today,
        manualAssignment: false,
        cachedAt: nowIso,
      },
      {
        id: 'tt-demo-4',
        type: 1,
        title: 'ALGO Master Theorem',
        tags: ['ALGO'],
        startTime: `${addDays(today, -1)}T09:00:00+0530`,
        endTime: `${addDays(today, -1)}T11:10:00+0530`,
        durationMinutes: 130,
        date: addDays(today, -1),
        subjectId: 'subj-algo',
        autoMatchedBy: 'subject_code',
        manualAssignment: false,
        cachedAt: nowIso,
      },
    ],
  };

  ensureTimetableInitialized(db, today, 14);
  saveDatabase(db);
  return db;
}

export function wipeDemoWorkspace(): AppDatabase {
  const tz = getDatabase().settings.timezoneOffset || '+0530';
  const fresh = createEmptyDatabase(tz);
  saveDatabase(fresh);
  return fresh;
}
