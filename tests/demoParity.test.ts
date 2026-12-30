import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { handleDemoRequest } from '../src/demo/demoApi.js';

const ROOT = process.cwd();

interface RouteEntry {
  method: string;
  route: string;
  source: string;
}

function resolveTsImport(fromFile: string, specifier: string): string | null {
  const base = path.resolve(path.dirname(fromFile), specifier.replace(/\.js$/, '.ts'));
  if (fs.existsSync(base)) return base;
  return null;
}

function parseRouterImports(source: string, fromFile: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const target = resolveTsImport(fromFile, match[2]);
    if (!target) continue;
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) map.set(name, target);
    }
  }
  return map;
}

function collectRoutesFromFile(
  filePath: string,
  routerVar: string,
  prefix: string,
  visited: Set<string>,
  out: RouteEntry[],
): void {
  const visitKey = `${filePath}:${routerVar}:${prefix}`;
  if (visited.has(visitKey)) return;
  visited.add(visitKey);

  const source = fs.readFileSync(filePath, 'utf8');
  const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
  const imports = parseRouterImports(source, filePath);

  const escaped = routerVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const methodRe = new RegExp(`\\b${escaped}\\.(get|post|put|patch|delete)\\(\\s*['"\`]([^'"\`]+)['"\`]`, 'g');
  for (const match of source.matchAll(methodRe)) {
    const sub = match[2] === '/' ? '' : match[2];
    const full = `${prefix}${sub}`.replace(/^\/api(?=\/|$)/, '') || '/';
    out.push({ method: match[1].toUpperCase(), route: full, source: rel });
  }

  // Follow mounted sub-routers: router.use(subRouter) or router.use('/sub', subRouter)
  const useRe = new RegExp(
    `\\b${escaped}\\.use\\(\\s*(?:['"\`]([^'"\`]+)['"\`]\\s*,\\s*)?([A-Za-z0-9_]+Router)\\s*\\)`,
    'g',
  );
  for (const match of source.matchAll(useRe)) {
    const subPrefix = match[1] ? `${prefix}${match[1] === '/' ? '' : match[1]}` : prefix;
    const childVar = match[2];
    const childFile = imports.get(childVar);
    if (childFile) {
      collectRoutesFromFile(childFile, childVar, subPrefix, visited, out);
    }
  }
}

function discoverServerEndpoints(): RouteEntry[] {
  const indexFile = path.join(ROOT, 'server/index.ts');
  const indexSource = fs.readFileSync(indexFile, 'utf8');
  const imports = parseRouterImports(indexSource, indexFile);
  const visited = new Set<string>();
  const out: RouteEntry[] = [];

  for (const match of indexSource.matchAll(/\bapp\.(get|post|put|patch|delete)\(\s*['"`](\/api\/[^'"`]+)['"`]/g)) {
    out.push({
      method: match[1].toUpperCase(),
      route: match[2].replace(/^\/api(?=\/|$)/, '') || '/',
      source: 'server/index.ts',
    });
  }

  for (const match of indexSource.matchAll(/\bapp\.use\(\s*['"`](\/api\/[^'"`]+)['"`]\s*,\s*([A-Za-z0-9_]+Router)\s*\)/g)) {
    const routerFile = imports.get(match[2]);
    assert.ok(routerFile, `Could not resolve import file for ${match[2]} in server/index.ts`);
    collectRoutesFromFile(routerFile, match[2], match[1], visited, out);
  }

  return out;
}

function toProbePath(route: string): string {
  return route
    .split('/')
    .map((seg) => {
      if (!seg.startsWith(':')) return seg;
      return /date/i.test(seg) ? '2026-12-30' : 'demo-parity-probe-id';
    })
    .join('/');
}

test('every server/routes endpoint and HTTP method is handled by src/demo/demoApi', async () => {
  const endpoints = discoverServerEndpoints();
  assert.ok(endpoints.length >= 80, `Expected >=80 discovered server endpoints, got ${endpoints.length}`);

  const unimplemented: string[] = [];
  await handleDemoRequest('POST', '/sync/demo/load');
  try {
    for (const ep of endpoints) {
      const probePath = toProbePath(ep.route);
      try {
        await handleDemoRequest(ep.method, probePath, {});
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('Demo endpoint not implemented:')) {
          unimplemented.push(`${ep.method} ${ep.route} (${ep.source})`);
        }
      }
    }
  } finally {
    await handleDemoRequest('POST', '/sync/demo/load');
  }

  assert.deepEqual(
    unimplemented,
    [],
    `Server endpoints missing from src/demo:\n${unimplemented.join('\n')}`,
  );
});
