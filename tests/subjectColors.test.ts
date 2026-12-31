import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSubjectColorMap, SUBJECT_COLOR_COUNT } from '../src/utils/subjectColors.ts';

test('buildSubjectColorMap assigns a unique color per subject beyond the base palette', () => {
  const subjects = Array.from({ length: 24 }, (_, i) => ({ id: `subj-${i}` }));
  const map = buildSubjectColorMap(subjects);
  const values = subjects.map((s) => map[s.id]);
  assert.equal(new Set(values).size, subjects.length);
  assert.equal(values[0], 'var(--subj-color-0)');
  assert.equal(values[SUBJECT_COLOR_COUNT - 1], `var(--subj-color-${SUBJECT_COLOR_COUNT - 1})`);
  assert.match(values[SUBJECT_COLOR_COUNT], /^hsl\(\d+, 62%, 52%\)$/);
});

test('subject indicator palette hex codes are unique and absent from all other CSS tokens', () => {
  const stylesDir = path.resolve(process.cwd(), 'src/styles');
  const workbenchPath = path.join(stylesDir, 'themes/workbench.css');
  const workbench = fs.readFileSync(workbenchPath, 'utf8');

  const subjHexes: string[] = [];
  const otherHexes = new Set<string>();

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.css')) {
        const text = fs.readFileSync(full, 'utf8');
        for (const line of text.split(/\r?\n/)) {
          const isSubjVar = /--subj-color-\d+:/.test(line);
          for (const m of line.matchAll(/#[0-9a-fA-F]{6}/g)) {
            const hex = m[0].toLowerCase();
            if (isSubjVar) subjHexes.push(hex);
            else otherHexes.add(hex);
          }
        }
      }
    }
  };
  walk(stylesDir);

  assert.equal(subjHexes.length, SUBJECT_COLOR_COUNT * 2);
  assert.equal(new Set(subjHexes).size, subjHexes.length, 'subject palette hexes must be unique across dark & light');
  for (const hex of subjHexes) {
    assert.equal(otherHexes.has(hex), false, `subject color ${hex} collides with another site color`);
  }
  assert.ok(workbench.includes('--subj-color-0:'));
  assert.ok(workbench.includes(`--subj-color-${SUBJECT_COLOR_COUNT - 1}:`));
});
