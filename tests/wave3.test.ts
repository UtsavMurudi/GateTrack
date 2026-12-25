import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  buildInterleavedDrill,
  computeActivePrereqWarnings,
  computeRecommendedSubjectOrder,
} from '../server/services/prereqs.js';

test('prereq graph sorts DL before COA and warns when active subject lacks prerequisites', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    { id: 'coa', code: 'COA', name: 'Computer Org', order: 1, chapters: [{ id: 'c1', subjectId: 'coa', title: 'Cache', order: 1, lectures: [{ id: 'l1', title: 'L1', order: 1, durationMinutes: 60, completed: false }] }], dpps: [], pyqTarget: 50, pyqSolved: 0, pyqLogs: [] },
    { id: 'dl', code: 'DL', name: 'Digital Logic', order: 2, chapters: [{ id: 'c2', subjectId: 'dl', title: 'Gates', order: 1, lectures: [{ id: 'l2', title: 'L2', order: 1, durationMinutes: 60, completed: false }] }], dpps: [], pyqTarget: 50, pyqSolved: 0, pyqLogs: [] },
  ];
  db.settings.activeSubjectIds = ['coa'];

  const ordered = computeRecommendedSubjectOrder(db.subjects);
  assert.deepEqual(ordered.map((s) => s.code), ['DL', 'COA']);

  const warnings = computeActivePrereqWarnings(db);
  assert.equal(warnings.length, 1);
  assert.deepEqual(warnings[0].missingPrereqCodes, ['DL']);
});

test('buildInterleavedDrill mixes distinct subjects and distributes quota evenly', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    { id: 's1', code: 'OS', name: 'OS', order: 1, chapters: [{ id: 'c1', subjectId: 's1', title: 'CPU', order: 1, lectures: [] }], dpps: [], pyqTarget: 50, pyqSolved: 5, pyqLogs: [] },
    { id: 's2', code: 'DBMS', name: 'DBMS', order: 2, chapters: [{ id: 'c2', subjectId: 's2', title: 'SQL', order: 1, lectures: [] }], dpps: [], pyqTarget: 50, pyqSolved: 5, pyqLogs: [] },
    { id: 's3', code: 'CN', name: 'CN', order: 3, chapters: [{ id: 'c3', subjectId: 's3', title: 'TCP', order: 1, lectures: [] }], dpps: [], pyqTarget: 50, pyqSolved: 5, pyqLogs: [] },
  ];
  const drill = buildInterleavedDrill(db, '2026-12-24', 15);
  assert.equal(drill.length, 3);
  assert.equal(drill.reduce((a, b) => a + b.questionQuota, 0), 15);
});
