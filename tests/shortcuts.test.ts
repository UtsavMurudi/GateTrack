import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORD_NAV_MAP, resolveChordTab } from '../src/hooks/useGlobalShortcuts.ts';

test('resolveChordTab maps all g-nav chords case-insensitively and ignores unknown keys', () => {
  for (const [k, tab] of Object.entries(CHORD_NAV_MAP)) {
    assert.equal(resolveChordTab(k), tab);
    assert.equal(resolveChordTab(k.toUpperCase()), tab);
  }
  assert.equal(resolveChordTab('z'), null);
  assert.equal(resolveChordTab('Enter'), null);
});
