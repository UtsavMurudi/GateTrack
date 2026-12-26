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

  for (const file of serverFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (
      rel !== 'server/services/fsUtils.ts' &&
      /\bfs\.(?:writeFileSync|renameSync|fsyncSync)\s*\(/.test(content)
    ) {
      violations.push(`${rel}: calls fs write/rename/fsync directly instead of server/services/fsUtils.ts`);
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
      /window\.(?:localStorage|sessionStorage)|\b(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem|clear|key|length)\b/.test(content)
    ) {
      violations.push(`${rel}: accesses browser storage directly instead of reusing src/utils helpers`);
    }
    if (rel !== 'src/utils/format.ts' && /\.toLocale(?:Date|Time)?String\s*\(/.test(content)) {
      violations.push(`${rel}: calls toLocale*String() directly instead of reusing src/utils/format.ts`);
    }
  }

  assert.deepEqual(violations, []);
});

test('version parity across package.json, extension manifest, and userscript generator', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8')) as { version: string };
  const generator = fs.readFileSync(path.join(ROOT, 'scripts/build-extension-core.mjs'), 'utf8');
  const match = /@version\s+(\d+\.\d+\.\d+)/.exec(generator);
  assert.ok(match, 'Missing @version in scripts/build-extension-core.mjs');
  assert.equal(manifest.version, pkg.version, 'extension/manifest.json version mismatch');
  assert.equal(match[1], pkg.version, 'userscript @version mismatch');
});

test('verify-ui.mjs NAV_KEYS stays in sync with src/App.tsx NAV_KEYS', () => {
  const extractKeys = (source: string): string[] => {
    const match = /const NAV_KEYS(?::\s*NavKey\[\])?\s*=\s*\[([\s\S]*?)\]/.exec(source);
    assert.ok(match, 'Could not locate NAV_KEYS array');
    return [...match[1].matchAll(/['"]([a-z0-9_-]+)['"]/g)].map((m) => m[1]).sort();
  };
  const appSource = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const verifierSource = fs.readFileSync(path.join(ROOT, 'scripts/verify-ui.mjs'), 'utf8');
  assert.deepEqual(extractKeys(verifierSource), extractKeys(appSource));
});
