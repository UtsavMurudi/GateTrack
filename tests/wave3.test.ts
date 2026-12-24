import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  buildInterleavedDrill,
  computeActivePrereqWarnings,
  computeRecommendedSubjectOrder,
} from '../server/services/prereqs.js';
import { buildTimetableIcs } from '../server/services/icsExport.js';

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

test('buildTimetableIcs emits valid RFC 5545 calendar with tests and study plan blocks', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'os',
      code: 'OS',
      name: 'Operating System',
      order: 1,
      chapters: [],
      dpps: [],
      pyqTarget: 50,
      pyqSolved: 0,
      pyqLogs: [],
      plannedTests: [
        { id: 't1', subjectId: 'os', title: 'Weekly Test 1', kind: 'weekly', plannedDate: '2026-12-28', syllabus: 'Scheduling, Sync' },
      ],
    },
  ];
  db.timetable['2026-12-25'] = {
    date: '2026-12-25',
    frozen: false,
    closed: false,
    capacityMinutes: 240,
    plannedMinutes: 60,
    adjustedMinutes: 60,
    blocks: [
      { id: 'b1', type: 'lecture', subjectId: 'os', subjectCode: 'OS', subjectName: 'OS', title: 'Paging', plannedMinutes: 60, adjustedMinutes: 60, status: 'pending', locked: false, order: 1 },
    ],
  };

  const ics = buildTimetableIcs(db, '2026-12-24');
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /SUMMARY:\[TEST\] OS · Weekly Test 1/);
  assert.match(ics, /SUMMARY:GATE Study Plan \(1 blocks · 60m\)/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});
