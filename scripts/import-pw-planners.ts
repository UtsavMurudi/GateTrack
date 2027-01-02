import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  importPwPlanners,
  type PlannerFixture,
} from '../server/services/plannerImport.js';
import {
  ensureTimetableInitialized,
  recalculateFutureOnly,
} from '../server/services/scheduler.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultDataDir = path.resolve(scriptDir, '..', 'server', 'data');
const fixturePath = path.resolve(scriptDir, '..', 'server', 'fixtures', 'pwPlanners2026.json');

function normPath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function resolveTargetDataDir(envDataDir = process.env.GCC_DATA_DIR): string {
  return envDataDir ? path.resolve(envDataDir) : defaultDataDir;
}

async function assertServerStoppedIfDefaultDataDir(): Promise<void> {
  const targetDataDir = resolveTargetDataDir();
  if (normPath(targetDataDir) !== normPath(defaultDataDir)) return;
  if (process.argv.includes('--force')) return;

  const port = Number(process.env.PORT || 3001);
  const healthUrl = `http://127.0.0.1:${port}/api/health`;
  let liveRunning = false;
  try {
    const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
    if (res.ok) {
      const health = (await res.json()) as { ok?: unknown; service?: unknown };
      if (health && health.ok === true && health.service === 'gate-command-center') {
        liveRunning = true;
      }
    }
  } catch {
    // Server not reachable; safe to mutate db.json directly.
  }
  if (liveRunning) {
    console.error(
      `Aborting: live GateTrack server is running on http://127.0.0.1:${port}. ` +
        'Stop the server before importing directly into db.json (or pass --force / set an isolated GCC_DATA_DIR).',
    );
    process.exit(1);
  }
}

async function main(): Promise<void> {
  await assertServerStoppedIfDefaultDataDir();
  // Ensure server/store.ts resolves DATA_DIR relative to this script's repo root
  // even when invoked directly from another working directory without GCC_DATA_DIR.
  if (!process.env.GCC_DATA_DIR) {
    process.env.GCC_DATA_DIR = defaultDataDir;
  }
  const { createBackup, getTodayLocal, loadDatabase, mutateDatabase } = await import(
    '../server/store.js'
  );
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as PlannerFixture;

  loadDatabase();
  const backup = createBackup('pre-pw-planner-import');
  const summary = mutateDatabase((db) => {
    const result = importPwPlanners(db, fixture);
    const today = getTodayLocal(db.settings.timezoneOffset);
    ensureTimetableInitialized(db, today, 14);
    recalculateFutureOnly(db, today, 13);
    return result;
  });

  console.log(
    JSON.stringify(
      {
        backup: backup.filename,
        fixture: path.relative(process.cwd(), fixturePath),
        totalTargetHours: summary.totalTargetHours,
        createdSubjects: summary.createdSubjects,
        addedChapters: summary.addedChapters,
        addedLectures: summary.addedLectures,
        addedDpps: summary.addedDpps,
        addedPlannedTests: summary.addedPlannedTests,
        preservedLectures: summary.preservedLectures,
        subjects: summary.subjects.map((subject) => ({
          id: subject.subjectId,
          name: subject.subjectName,
          added: `${subject.addedLectures} lec / ${subject.addedDpps} DPP / ${subject.addedPlannedTests} tests`,
          totalLectures: subject.lectureCount,
          targetHours: subject.targetHours,
        })),
      },
      null,
      2,
    ),
  );
}

const isMain =
  Boolean(process.argv[1]) &&
  normPath(path.resolve(process.argv[1])) === normPath(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
