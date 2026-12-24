import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Subject } from '../server/types.js';
import { mergeSubjectTemplate } from '../scripts/seed-subjects.js';

const templatePath = path.join(process.cwd(), 'server', 'fixtures', 'subjectsTemplate.json');
const template = JSON.parse(fs.readFileSync(templatePath, 'utf-8')) as {
  schemaVersion: number;
  subjects: Subject[];
};

test('subjectsTemplate.json contains syllabus structure only with zero personal progress', () => {
  assert.equal(template.schemaVersion, 1);
  assert.ok(template.subjects.length > 0);

  for (const subj of template.subjects) {
    assert.equal(subj.pyqSolved, 0, `${subj.code} pyqSolved must be 0`);
    assert.deepEqual(subj.pyqLogs, [], `${subj.code} pyqLogs must be empty`);
    assert.equal(subj.pyqAccuracyPct, undefined, `${subj.code} must not include pyqAccuracyPct`);
    assert.equal(subj.syllabusCheckpoints, undefined, `${subj.code} must not include checkpoints`);
    assert.equal(subj.mockStats, undefined, `${subj.code} must not include mockStats`);
    assert.equal(subj.lastSyncedAt, undefined, `${subj.code} must not include lastSyncedAt`);
    assert.equal(subj.sourceBinding?.sourceUrl, undefined, `${subj.code} must not include sourceUrl`);

    for (const ch of subj.chapters) {
      assert.equal(ch.notes, undefined, `${ch.title} must not include personal notes`);
      assert.equal(ch.autoAddedToRevision, undefined);
      for (const lec of ch.lectures) {
        assert.equal(lec.completed, false, `${lec.title} must be incomplete`);
        assert.equal(lec.completedAt, undefined);
        assert.equal(lec.actualMinutes, undefined);
        assert.equal(lec.notes, undefined);
        assert.equal(lec.notesUrl, undefined);
        assert.ok(lec.durationMinutes > 0, `${lec.title} must have positive durationMinutes`);
      }
    }

    for (const dpp of subj.dpps) {
      assert.equal(dpp.completed, false, `${dpp.title} must be incomplete`);
      assert.equal(dpp.completedAt, undefined);
      assert.equal(dpp.actualMinutes, undefined);
      assert.equal(dpp.solvedCount, undefined);
      assert.equal(dpp.notes, undefined);
    }

    for (const t of subj.plannedTests ?? []) {
      assert.equal(t.completed, false, `${t.title} must be incomplete`);
      assert.equal(t.completedAt, undefined);
      assert.equal(t.notes, undefined);
    }
  }
});

test('mergeSubjectTemplate adds missing subjects and never overwrites existing progress', () => {
  const existing: Subject[] = [
    {
      ...structuredClone(template.subjects[0]),
      pyqSolved: 17,
    },
  ];
  const first = mergeSubjectTemplate(existing, template.subjects);
  assert.equal(first.skippedSubjects, 1);
  assert.equal(first.addedSubjects, template.subjects.length - 1);
  assert.equal(existing[0].pyqSolved, 17);

  const second = mergeSubjectTemplate(existing, template.subjects);
  assert.equal(second.addedSubjects, 0);
  assert.equal(second.skippedSubjects, template.subjects.length);
});
