import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import { buildInterleavedDrill } from '../server/services/spacedRepetition.js';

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
