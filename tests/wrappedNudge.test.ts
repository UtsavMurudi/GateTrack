import assert from 'node:assert/strict';
import test from 'node:test';
import { getWrappedNudgeMonth } from '../src/utils/format.js';

test('getWrappedNudgeMonth triggers on last 3 days and first 3 days of each month', () => {
  assert.equal(getWrappedNudgeMonth('2026-12-28'), null);
  assert.deepEqual(getWrappedNudgeMonth('2026-12-29'), { key: '2026-12', label: 'December' });
  assert.deepEqual(getWrappedNudgeMonth('2026-12-31'), { key: '2026-12', label: 'December' });
  assert.deepEqual(getWrappedNudgeMonth('2027-01-01'), { key: '2026-12', label: 'December' });
  assert.deepEqual(getWrappedNudgeMonth('2027-01-03'), { key: '2026-12', label: 'December' });
  assert.equal(getWrappedNudgeMonth('2027-01-04'), null);

  // Non-leap February (28 days)
  assert.equal(getWrappedNudgeMonth('2027-02-25'), null);
  assert.deepEqual(getWrappedNudgeMonth('2027-02-26'), { key: '2027-02', label: 'February' });

  // Leap February (29 days)
  assert.equal(getWrappedNudgeMonth('2028-02-26'), null);
  assert.deepEqual(getWrappedNudgeMonth('2028-02-27'), { key: '2028-02', label: 'February' });
  assert.deepEqual(getWrappedNudgeMonth('2028-03-02'), { key: '2028-02', label: 'February' });

  // Invalid input
  assert.equal(getWrappedNudgeMonth('bad-date'), null);
});
