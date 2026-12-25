import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackup, loadDatabase, mutateDatabase } from '../server/store.js';
import {
  loadSubjectsTemplate,
  mergeSubjectTemplate,
} from '../server/services/subjectSeed.js';

export { mergeSubjectTemplate };

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const template = loadSubjectsTemplate();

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
