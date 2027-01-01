import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatBlockDetailTime,
  formatBlockPrimaryTime,
  localDateTimeToUtcIso,
  parseDurationMinutes,
} from '../src/utils/format.js';
import type { ScheduledBlock } from '../server/types.js';

function makeBlock(overrides: Partial<ScheduledBlock> = {}): ScheduledBlock {
  return {
    id: 'blk-1',
    type: 'lecture',
    subjectId: 'sub-os',
    subjectCode: 'OS',
    subjectName: 'Operating Systems',
    title: 'Deadlock — Lecture 3',
    plannedMinutes: 90,
    adjustedMinutes: 83,
    status: 'pending',
    locked: false,
    order: 1,
    ...overrides,
  };
}

test('parseDurationMinutes supports plain minutes and shorthand within 1..1440', () => {
  assert.equal(parseDurationMinutes('75'), 75);
  assert.equal(parseDurationMinutes('75m'), 75);
  assert.equal(parseDurationMinutes('1h'), 60);
  assert.equal(parseDurationMinutes('1.5h'), 90);
  assert.equal(parseDurationMinutes('1h 15m'), 75);
  assert.equal(parseDurationMinutes('1h15m'), 75);
  assert.equal(parseDurationMinutes('1:15'), 75);
  assert.equal(parseDurationMinutes('1440'), 1440);
  assert.equal(parseDurationMinutes('24h'), 1440);

  // Invalid / out-of-range inputs
  assert.equal(parseDurationMinutes(''), null);
  assert.equal(parseDurationMinutes('   '), null);
  assert.equal(parseDurationMinutes('0'), null);
  assert.equal(parseDurationMinutes('-10'), null);
  assert.equal(parseDurationMinutes('1:65'), null);
  assert.equal(parseDurationMinutes('1441'), null);
  assert.equal(parseDurationMinutes('25h'), null);
  assert.equal(parseDurationMinutes('abc'), null);
});

test('localDateTimeToUtcIso converts local date/time with timezone offset', () => {
  assert.equal(
    localDateTimeToUtcIso('2027-01-01', '18:30', '+0530'),
    '2027-01-01T13:00:00.000Z',
  );
  // Early-morning IST rolls back to prior UTC calendar date.
  assert.equal(
    localDateTimeToUtcIso('2027-01-02', '00:30', '+0530'),
    '2027-01-01T19:00:00.000Z',
  );
  assert.equal(localDateTimeToUtcIso('2027-01-01', '25:00', '+0530'), null);
  assert.equal(localDateTimeToUtcIso('bad-date', '09:00', '+0530'), null);
});

test('formatBlockPrimaryTime and formatBlockDetailTime reflect logged pending and actual completed timings', () => {
  const pendingDefault = makeBlock();
  assert.equal(formatBlockPrimaryTime(pendingDefault), '90m');
  assert.equal(formatBlockDetailTime(pendingDefault), '90m planned · 83m pace-adj');

  const pendingLogged = makeBlock({ actualMinutes: 55 });
  assert.equal(formatBlockPrimaryTime(pendingLogged), '90m · 55m logged');
  assert.equal(formatBlockDetailTime(pendingLogged), '90m planned · 55m logged · 83m pace-adj');

  const completedActual = makeBlock({ status: 'completed', actualMinutes: 72 });
  assert.equal(formatBlockPrimaryTime(completedActual), '72m actual');
  assert.equal(formatBlockDetailTime(completedActual), '90m planned · 72m actual (pace-adj)');
});
