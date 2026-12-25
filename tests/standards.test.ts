import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();

function listFiles(dir: string, exts: RegExp): string[] {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  const out: string[] = [];
  const stack = [full];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.name === 'data' || entry.name === 'fixtures' || entry.name === 'node_modules') {
        continue;
      }
      const next = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(next);
      else if (exts.test(entry.name)) out.push(next);
    }
  }
  return out;
}

const CODE_EXT = /\.(ts|tsx|js|mjs|css|html)$/;

test('mechanical coding standards: no removed themes, Pomodoro UI labels, pw.live scrapers, or bypassed shared helpers', () => {
  const srcFiles = listFiles('src', CODE_EXT);
  const serverFiles = listFiles('server', CODE_EXT);
  const scriptFiles = listFiles('scripts', CODE_EXT);
  const extensionFiles = listFiles('extension', CODE_EXT);
  const allFiles = [...srcFiles, ...serverFiles, ...scriptFiles, ...extensionFiles];

  const violations: string[] = [];

  for (const file of allFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');

    if (/industrial-hardware|ambient-calm/i.test(content) || /industrial-hardware|ambient-calm/i.test(rel)) {
      violations.push(`${rel}: references removed theme name`);
    }
    if (/pw\.live|playwright/i.test(content)) {
      violations.push(`${rel}: references pw.live or Playwright launcher`);
    }
  }

  for (const file of srcFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (/\bpomodoro\b|type\s*=\s*0\b/i.test(content)) {
      violations.push(`${rel}: contains banned Pomodoro or type=0 UI copy`);
    }
    if (
      !rel.startsWith('src/utils/') &&
      /window\.localStorage|\blocalStorage\.(?:getItem|setItem|removeItem|clear|key|length)\b/.test(content)
    ) {
      violations.push(`${rel}: accesses localStorage directly instead of reusing src/utils helpers`);
    }
    if (rel !== 'src/utils/format.ts' && /\.toLocaleDateString\s*\(/.test(content)) {
      violations.push(`${rel}: calls toLocaleDateString() directly instead of reusing src/utils/format.ts`);
    }
  }

  assert.deepEqual(violations, []);
});
