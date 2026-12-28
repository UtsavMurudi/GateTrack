import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DEMO_QUICK_TOUR, WALKTHROUGHS } from '../src/data/walkthroughs.js';

const ROOT = process.cwd();

function collectSourceFiles(dir: string): string[] {
  const full = path.join(ROOT, dir);
  const out: string[] = [];
  const stack = [full];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const next = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(next);
      else if (/\.(tsx|ts)$/.test(entry.name)) out.push(next);
    }
  }
  return out;
}

test('every walkthrough step target matches an existing data-tour anchor in src/', () => {
  const files = collectSourceFiles('src');
  const anchors = new Set<string>();
  const re = /data-tour="([^"]+)"/g;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      anchors.add(match[1]);
    }
  }

  const missing: string[] = [];
  const ids = new Set<string>();
  for (const wt of WALKTHROUGHS) {
    assert.ok(!ids.has(wt.id), `Duplicate walkthrough id: ${wt.id}`);
    ids.add(wt.id);
    assert.ok(wt.steps.length >= 2, `Walkthrough ${wt.id} should have at least 2 steps`);
    for (const step of wt.steps) {
      if (!anchors.has(step.target)) {
        missing.push(`${wt.id}/${step.id} -> missing data-tour="${step.target}"`);
      }
    }
  }

  assert.deepEqual(missing, []);
});

test('walkthrough catalog covers every primary app tab', () => {
  const coveredTabs = new Set(WALKTHROUGHS.flatMap((w) => w.steps.map((s) => s.tab)));
  for (const tab of ['dashboard', 'curriculum', 'timetable', 'pyq', 'revision', 'ticktick', 'settings'] as const) {
    assert.ok(coveredTabs.has(tab), `Expected walkthrough coverage for tab "${tab}"`);
  }
});

test('DEMO_QUICK_TOUR is concise, covers core modules, and targets valid data-tour anchors', () => {
  const files = collectSourceFiles('src');
  const anchors = new Set<string>();
  const re = /data-tour="([^"]+)"/g;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      anchors.add(match[1]);
    }
  }

  assert.ok(DEMO_QUICK_TOUR.steps.length >= 5 && DEMO_QUICK_TOUR.steps.length <= 8);
  assert.ok(
    DEMO_QUICK_TOUR.steps.some((s) => s.target === 'tt-goal-panel' && s.expandGoalPlanner === true),
    'Expected DEMO_QUICK_TOUR to include the auto-expanding Goal Planner step',
  );
  const tabs = new Set(DEMO_QUICK_TOUR.steps.map((s) => s.tab));
  for (const tab of ['dashboard', 'timetable', 'curriculum', 'pyq', 'revision', 'reports'] as const) {
    assert.ok(tabs.has(tab), `Expected DEMO_QUICK_TOUR to cover "${tab}"`);
  }
  const missing = DEMO_QUICK_TOUR.steps
    .filter((s) => !anchors.has(s.target))
    .map((s) => `${s.id} -> missing data-tour="${s.target}"`);
  assert.deepEqual(missing, []);
});
