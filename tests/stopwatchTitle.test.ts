import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDocumentTitle } from '../src/hooks/useStopwatchTitle.ts';

test('formatDocumentTitle shows current page name when stopwatch is not running', () => {
  assert.equal(formatDocumentTitle(false, 0, 'OS', 'Dashboard'), 'Dashboard | GateTrack');
  assert.equal(formatDocumentTitle(false, 325, 'OS', 'Timetable'), 'Timetable | GateTrack');
  assert.equal(
    formatDocumentTitle(false, 0, undefined, 'Reports & Effort'),
    'Reports & Effort | GateTrack',
  );
  assert.equal(formatDocumentTitle(false, 0, 'Focus', '   '), 'GateTrack');
  assert.equal(formatDocumentTitle(false, 0, 'Focus'), 'GateTrack');
});

test('formatDocumentTitle shows elapsed time and label while stopwatch is running', () => {
  assert.equal(formatDocumentTitle(true, 65, 'OS', 'Timetable'), '01:05 · OS | GateTrack');
  assert.equal(formatDocumentTitle(true, 3661, '   ', 'Dashboard'), '1:01:01 · Focus | GateTrack');
  assert.equal(
    formatDocumentTitle(true, 12, 'Operating Systems Deadlocks Extra Long', 'Reports & Effort'),
    '00:12 · Operating Systems Deadlo | GateTrack',
  );
});
