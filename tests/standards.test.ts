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
  const allFiles = [...srcFiles, ...serverFiles, ...scriptFiles];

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
    if (
      rel !== 'server/store.ts' && // Exempted only to strip/remap legacy db.json fields on load
      (/gategrind|gate grind|thegategrind/i.test(content) ||
        /gategrind|gate grind|thegategrind/i.test(rel))
    ) {
      violations.push(`${rel}: references removed Gate Grind integration`);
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

test('package.json and package-lock.json versions stay in sync', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    version?: string;
  };
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')) as {
    version?: string;
    packages?: Record<string, { version?: string }>;
  };
  assert.ok(pkg.version && pkg.version.trim(), 'package.json must define a version');
  assert.equal(lock.version, pkg.version, 'package-lock.json root version must match package.json');
  assert.equal(
    lock.packages?.['']?.version,
    pkg.version,
    'package-lock.json packages[""].version must match package.json',
  );
});

test('revision UI contracts and installer SHA-256 verification stay intact', () => {
  const revView = fs.readFileSync(path.join(ROOT, 'src/components/RevisionView.tsx'), 'utf8');
  const revDetails = fs.readFileSync(
    path.join(ROOT, 'src/components/revision/RevisionRowDetails.tsx'),
    'utf8',
  );
  const activeCard = fs.readFileSync(
    path.join(ROOT, 'src/components/revision/ActiveRevisionCard.tsx'),
    'utf8',
  );
  const installer = fs.readFileSync(path.join(ROOT, 'scripts/install.ps1'), 'utf8');

  // Batch grade must send `date`, matching POST /revision/:id/review.
  const batchBlock = /const handleBatchGrade[\s\S]*?catch \(err\)/.exec(revView)?.[0] ?? '';
  assert.ok(batchBlock.includes('date: effectiveToday'), 'handleBatchGrade must send date: effectiveToday');
  assert.ok(!batchBlock.includes('reviewDate:'), 'handleBatchGrade must not send unused reviewDate key');

  // Expanded details colSpan must match the <thead> <th> count.
  const thead = /<thead>([\s\S]*?)<\/thead>/.exec(revView)?.[1] ?? '';
  const thCount = (thead.match(/<th\b/g) ?? []).length;
  const colSpanMatch = /colSpan=\{(\d+)\}/.exec(revDetails);
  assert.ok(colSpanMatch, 'RevisionRowDetails must declare numeric colSpan');
  assert.equal(Number(colSpanMatch[1]), thCount, 'RevisionRowDetails colSpan must match RevisionView columns');

  // ActiveRevisionCard High button must also reflect saved high confidence.
  assert.ok(
    activeCard.includes("const isHighSelected = nextDueRow.confidence === 'high';"),
    'ActiveRevisionCard must highlight previous high confidence',
  );

  // Portable installer must verify SHA-256 before Expand-Archive.
  const hashIdx = installer.indexOf('Get-FileHash');
  const expandIdx = installer.indexOf('Expand-Archive');
  assert.ok(hashIdx > -1 && expandIdx > hashIdx, 'install.ps1 must verify SHA-256 before Expand-Archive');
  assert.ok(installer.includes('sha256:'), 'install.ps1 must enforce sha256:<hex> digest format');
});

test('all CSS custom properties referenced via var(--...) are defined in src/', () => {
  const cssFiles = listFiles('src', /\.css$/);
  const codeFiles = listFiles('src', /\.(ts|tsx|css)$/);

  const defined = new Set<string>();
  for (const file of cssFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
      defined.add(match[1]);
    }
  }
  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) {
      defined.add(match[1]);
    }
    for (const match of content.matchAll(/['"](--[a-zA-Z0-9_-]+)['"]\s*:/g)) {
      defined.add(match[1]);
    }
  }

  const undefinedRefs: string[] = [];
  for (const file of codeFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of content.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
      if (!defined.has(match[1])) {
        undefinedRefs.push(`${rel}: ${match[1]}`);
      }
    }
  }

  assert.deepEqual([...new Set(undefinedRefs)].sort(), []);
});
