import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCloseDayOverrides } from '../src/utils/closeDay.js';

test('buildCloseDayOverrides omits actualMinutes on unfinished blocks', () => {
  const blocks = [
    { id: 'done-tracked', plannedMinutes: 90, actualMinutes: 102 },
    { id: 'done-untracked', plannedMinutes: 60 },
    { id: 'pending', plannedMinutes: 90 },
  ];
  const done = { 'done-tracked': true, 'done-untracked': true, pending: false };
  const mins = { 'done-tracked': '105', 'done-untracked': '55', pending: '90' };

  assert.deepEqual(buildCloseDayOverrides(blocks, done, mins, false), [
    { blockId: 'done-tracked', actualMinutes: 102, completed: true },
    { blockId: 'done-untracked', completed: true },
    { blockId: 'pending', completed: false },
  ]);

  assert.deepEqual(buildCloseDayOverrides(blocks, done, mins, true), [
    { blockId: 'done-tracked', actualMinutes: 105, completed: true },
    { blockId: 'done-untracked', actualMinutes: 55, completed: true },
    { blockId: 'pending', completed: false },
  ]);
});
