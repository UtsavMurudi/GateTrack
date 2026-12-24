import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Subject } from '../server/types.js';
import { createBackup, loadDatabase, mutateDatabase } from '../server/store.js';

interface SubjectsTemplateFile {
  schemaVersion: number;
  description?: string;
  subjects: Subject[];
}

export function mergeSubjectTemplate(existing: Subject[], template: Subject[]): {
  addedSubjects: number;
  skippedSubjects: number;
} {
  const existingIds = new Set(existing.map((s) => s.id));
  let addedSubjects = 0;
  let skippedSubjects = 0;

  for (const subj of template) {
    if (existingIds.has(subj.id)) {
      skippedSubjects += 1;
      continue;
    }
    existing.push(structuredClone(subj));
    existingIds.add(subj.id);
    addedSubjects += 1;
  }
  return { addedSubjects, skippedSubjects };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const templatePath = path.resolve(scriptDir, '..', 'server', 'fixtures', 'subjectsTemplate.json');
  const template = JSON.parse(fs.readFileSync(templatePath, 'utf-8')) as SubjectsTemplateFile;

  loadDatabase();
  const backup = createBackup('pre-subject-seed');
  const result = mutateDatabase((db) => mergeSubjectTemplate(db.subjects, template.subjects));

  console.log(
    JSON.stringify(
      {
        backup: backup.filename,
        addedSubjects: result.addedSubjects,
        skippedSubjects: result.skippedSubjects,
        totalTemplateSubjects: template.subjects.length,
      },
      null,
      2,
    ),
  );
}
