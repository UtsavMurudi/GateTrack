import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createBackup,
  getTodayLocal,
  loadDatabase,
  mutateDatabase,
} from '../server/store.js';
import {
  importPwPlanners,
  type PlannerFixture,
} from '../server/services/plannerImport.js';
import {
  ensureTimetableInitialized,
  recalculateFutureOnly,
} from '../server/services/scheduler.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.resolve(scriptDir, '..', 'server', 'fixtures', 'pwPlanners2026.json');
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
