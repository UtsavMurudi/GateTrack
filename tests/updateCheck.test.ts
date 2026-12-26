import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  checkForUpdates,
  clearUpdateCheckCache,
  isNewerVersion,
  isUpdateJobActive,
  normalizeVersionTag,
  parseSemver,
  readUpdateJobStatus,
  RELEASES_PAGE_URL,
  triggerSelfUpdate,
} from '../server/services/updateCheck.js';
// @ts-expect-error ESM helper script has no .d.ts declaration
import { replacePortableTree, validateStagedPortableDir, verifyFileSha256 } from '../scripts/apply-update.mjs';

function makeTempPortableApp(version: string, marker: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-portable-test-'));
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'dist-server'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), `<html>${marker}</html>`, 'utf8');
  fs.writeFileSync(path.join(dir, 'dist-server', 'index.js'), `// ${marker}`, 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }), 'utf8');
  fs.writeFileSync(path.join(dir, 'scripts', 'apply-update.mjs'), '// updater stub', 'utf8');
  return dir;
}

describe('updateCheck service', () => {
  it('parses and compares semantic versions accurately', () => {
    assert.equal(normalizeVersionTag('v1.2.3'), '1.2.3');
    assert.equal(normalizeVersionTag(' V2.0.0 '), '2.0.0');
    assert.deepEqual(parseSemver('v1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: null });
    assert.deepEqual(parseSemver('1.2.3-beta.1+build.4'), {
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: 'beta.1',
    });
    assert.equal(parseSemver('not-a-version'), null);

    assert.equal(isNewerVersion('v1.3.0', '1.2.0'), true);
    assert.equal(isNewerVersion('v2.0.0', '1.9.9'), true);
    assert.equal(isNewerVersion('v1.2.1', '1.2.0'), true);
    assert.equal(isNewerVersion('v1.2.0', '1.2.0'), false);
    assert.equal(isNewerVersion('v1.1.9', '1.2.0'), false);
    assert.equal(isNewerVersion('1.2.0', '1.2.0-beta.1'), true);
    assert.equal(isNewerVersion('1.2.0-beta.1', '1.2.0'), false);
    assert.equal(isNewerVersion('invalid', '1.2.0'), false);
  });

  it('reports update available, extracts portable asset digest, and sanitizes URLs', async () => {
    const validDownloadUrl =
      'https://github.com/UtsavMurudi/GateTrack/releases/download/v1.4.0/GateTrack-v1.4.0-win-portable.zip';
    const digest = `sha256:${'a'.repeat(64)}`;
    const appDir = makeTempPortableApp('1.2.0', 'old');
    try {
      const fakeFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v1.4.0',
            name: 'GateTrack v1.4.0',
            html_url: 'https://evil.example/phish',
            published_at: '2026-12-20T10:00:00Z',
            body: 'Highlights\n- Better updates',
            assets: [
              {
                name: 'GateTrack-v1.4.0-win-portable.zip',
                browser_download_url: validDownloadUrl,
                digest,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

      const status = await checkForUpdates({
        repoRoot: appDir,
        currentVersion: '1.2.0',
        installMode: 'portable',
        fetchImpl: fakeFetch,
        disableNetwork: false,
        now: () => Date.parse('2026-12-26T12:00:00Z'),
      });

      assert.equal(status.updateAvailable, true);
      assert.equal(status.latestVersion, '1.4.0');
      assert.equal(status.releaseUrl, RELEASES_PAGE_URL);
      assert.equal(status.assetUrl, validDownloadUrl);
      assert.equal(status.assetDigest, digest);
      assert.equal(status.autoUpdateSupported, true);
      assert.equal(status.installMode, 'portable');
      assert.equal(status.source, 'live');
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('rejects untrusted asset download URLs for portable auto-update', async () => {
    const appDir = makeTempPortableApp('1.2.0', 'old');
    try {
      const fakeFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v1.4.0',
            html_url: 'https://github.com/UtsavMurudi/GateTrack/releases/tag/v1.4.0',
            assets: [
              {
                name: 'GateTrack-v1.4.0-win-portable.zip',
                browser_download_url: 'https://evil.example/GateTrack-v1.4.0-win-portable.zip',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

      const status = await checkForUpdates({
        repoRoot: appDir,
        currentVersion: '1.2.0',
        installMode: 'portable',
        fetchImpl: fakeFetch,
        disableNetwork: false,
      });

      assert.equal(status.assetUrl, null);
      assert.equal(status.autoUpdateSupported, false);
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('returns graceful error payloads on network failure, 404, and rate limits', async () => {
    const offline = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
      disableNetwork: false,
    });
    assert.equal(offline.source, 'error');
    assert.equal(offline.updateAvailable, false);
    assert.ok(offline.error);

    const rateLimited = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: async () => new Response('rate limited', { status: 403 }),
      disableNetwork: false,
    });
    assert.equal(rateLimited.source, 'error');
    assert.match(rateLimited.error ?? '', /rate limit/i);

    const notFound = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: async () => new Response('missing', { status: 404 }),
      disableNetwork: false,
    });
    assert.equal(notFound.source, 'error');
    assert.match(notFound.error ?? '', /No published GitHub release/i);
  });

  it('caches default-mode results and bypasses cache when force=true', async () => {
    clearUpdateCheckCache();
    const originalFetch = globalThis.fetch;
    const originalDisable = process.env.GCC_DISABLE_UPDATE_CHECK;
    delete process.env.GCC_DISABLE_UPDATE_CHECK;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          tag_name: `v9.${calls}.0`,
          html_url: `https://github.com/UtsavMurudi/GateTrack/releases/tag/v9.${calls}.0`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const first = await checkForUpdates();
      const second = await checkForUpdates();
      const forced = await checkForUpdates({ force: true });

      assert.equal(calls, 2);
      assert.equal(first.source, 'live');
      assert.equal(first.latestVersion, '9.1.0');
      assert.equal(second.source, 'cache');
      assert.equal(second.latestVersion, '9.1.0');
      assert.equal(forced.source, 'live');
      assert.equal(forced.latestVersion, '9.2.0');
    } finally {
      globalThis.fetch = originalFetch;
      if (originalDisable === undefined) delete process.env.GCC_DISABLE_UPDATE_CHECK;
      else process.env.GCC_DISABLE_UPDATE_CHECK = originalDisable;
      clearUpdateCheckCache();
    }
  });

  it('triggerSelfUpdate stages detached worker and blocks concurrent or up-to-date runs', async () => {
    const appDir = makeTempPortableApp('1.2.0', 'old');
    const dataDir = path.join(appDir, 'server', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    let spawnedScript = '';
    let spawnedJob = '';

    try {
      const res = await triggerSelfUpdate({
        repoRoot: appDir,
        dataDir,
        port: 3001,
        checkOptions: {
          currentVersion: '1.2.0',
          installMode: 'portable',
          disableNetwork: false,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                tag_name: 'v1.5.0',
                html_url: 'https://github.com/UtsavMurudi/GateTrack/releases/tag/v1.5.0',
                assets: [
                  {
                    name: 'GateTrack-v1.5.0-win-portable.zip',
                    browser_download_url:
                      'https://github.com/UtsavMurudi/GateTrack/releases/download/v1.5.0/GateTrack-v1.5.0-win-portable.zip',
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        },
        spawnWorker: (script, job) => {
          spawnedScript = script;
          spawnedJob = job;
        },
      });

      assert.equal(res.httpStatus, 202);
      assert.equal(res.shouldExitServer, true);
      assert.ok(spawnedScript);
      assert.ok(spawnedJob);
      assert.ok(fs.existsSync(spawnedScript));
      assert.ok(fs.existsSync(spawnedJob));
      assert.ok(!spawnedScript.startsWith(appDir), 'updater script must run outside appRoot');

      const status = readUpdateJobStatus(dataDir);
      assert.equal(status.state, 'starting');
      assert.equal(status.targetVersion, '1.5.0');
      assert.equal(isUpdateJobActive(status), true);

      // Second trigger while active must return 409 Conflict
      const conflict = await triggerSelfUpdate({
        repoRoot: appDir,
        dataDir,
        port: 3001,
      });
      assert.equal(conflict.httpStatus, 409);
      assert.equal(conflict.shouldExitServer, false);
    } finally {
      if (spawnedScript) fs.rmSync(spawnedScript, { force: true });
      if (spawnedJob) fs.rmSync(spawnedJob, { force: true });
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });
});

describe('apply-update helpers', () => {
  it('verifies SHA-256 checksums accurately', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-sha-test-'));
    try {
      const file = path.join(tmp, 'test.zip');
      const data = Buffer.from('hello gate track');
      fs.writeFileSync(file, data);
      const expected = `sha256:${crypto.createHash('sha256').update(data).digest('hex')}`;
      assert.equal(verifyFileSha256(file, expected), true);
      assert.equal(verifyFileSha256(file, `sha256:${'0'.repeat(64)}`), false);
      assert.equal(verifyFileSha256(file, null), true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('replaces portable app folders while preserving server/data and server/.env', () => {
    const appDir = makeTempPortableApp('1.2.0', 'OLD_BUILD');
    const stageDir = makeTempPortableApp('1.3.0', 'NEW_BUILD');
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-bak-test-'));

    try {
      const dataDir = path.join(appDir, 'server', 'data');
      fs.mkdirSync(dataDir, { recursive: true });
      const dbPath = path.join(dataDir, 'db.json');
      const envPath = path.join(appDir, 'server', '.env');
      fs.writeFileSync(dbPath, '{"keep":"user-progress"}', 'utf8');
      fs.writeFileSync(envPath, 'TICKTICK_TOKEN=secret-123', 'utf8');

      replacePortableTree(appDir, stageDir, backupDir);

      assert.equal(
        fs.readFileSync(path.join(appDir, 'dist', 'index.html'), 'utf8'),
        '<html>NEW_BUILD</html>',
      );
      assert.equal(
        fs.readFileSync(path.join(appDir, 'dist-server', 'index.js'), 'utf8'),
        '// NEW_BUILD',
      );
      assert.equal(
        JSON.parse(fs.readFileSync(dbPath, 'utf8')).keep,
        'user-progress',
      );
      assert.equal(fs.readFileSync(envPath, 'utf8'), 'TICKTICK_TOKEN=secret-123');
      assert.throws(() => validateStagedPortableDir(backupDir.replace(/$/, '-missing')));
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
      fs.rmSync(stageDir, { recursive: true, force: true });
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });
});

describe('update HTTP routes', () => {
  const ORIGINAL_DATA_DIR = process.env.GCC_DATA_DIR;
  const ORIGINAL_ENV_FILE = process.env.GCC_ENV_FILE;
  const ORIGINAL_DISABLE = process.env.GCC_DISABLE_UPDATE_CHECK;
  let tempDir = '';
  let server: http.Server;
  let baseUrl = '';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-update-routes-test-'));
    process.env.GCC_DATA_DIR = tempDir;
    process.env.GCC_ENV_FILE = path.join(tempDir, '.env');
    process.env.GCC_DISABLE_UPDATE_CHECK = '1';
    const { createApp } = await import('../server/index.js');
    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (ORIGINAL_DATA_DIR === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = ORIGINAL_DATA_DIR;
    if (ORIGINAL_ENV_FILE === undefined) delete process.env.GCC_ENV_FILE;
    else process.env.GCC_ENV_FILE = ORIGINAL_ENV_FILE;
    if (ORIGINAL_DISABLE === undefined) delete process.env.GCC_DISABLE_UPDATE_CHECK;
    else process.env.GCC_DISABLE_UPDATE_CHECK = ORIGINAL_DISABLE;
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('GET /api/settings/update-check returns HTTP 200 when disabled', async () => {
    const res = await fetch(`${baseUrl}/api/settings/update-check`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      currentVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      source: string;
      releaseUrl: string;
      autoUpdateSupported: boolean;
    };
    assert.ok(body.currentVersion);
    assert.equal(body.latestVersion, null);
    assert.equal(body.updateAvailable, false);
    assert.equal(body.autoUpdateSupported, false);
    assert.equal(body.source, 'error');
    assert.equal(body.releaseUrl, RELEASES_PAGE_URL);
  });

  it('GET /api/settings/update/status returns idle when no update has run', async () => {
    const res = await fetch(`${baseUrl}/api/settings/update/status`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { state: string };
    assert.equal(body.state, 'idle');
  });

  it('POST /api/settings/update/apply returns 503 cleanly when checks are disabled', async () => {
    const res = await fetch(`${baseUrl}/api/settings/update/apply`, { method: 'POST' });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /disabled/i);
  });
});
