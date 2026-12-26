import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  checkForUpdates,
  clearUpdateCheckCache,
  isNewerVersion,
  normalizeVersionTag,
  parseSemver,
  RELEASES_PAGE_URL,
} from '../server/services/updateCheck.js';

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

  it('reports update available from a valid GitHub release payload and sanitizes releaseUrl', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.4.0',
          name: 'GateTrack v1.4.0',
          html_url: 'https://evil.example/phish',
          published_at: '2026-12-20T10:00:00Z',
          body: 'Highlights\n- Better updates',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const status = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: fakeFetch,
      disableNetwork: false,
      now: () => Date.parse('2026-12-26T12:00:00Z'),
    });

    assert.equal(status.updateAvailable, true);
    assert.equal(status.latestVersion, '1.4.0');
    assert.equal(status.currentVersion, '1.2.0');
    assert.equal(status.releaseUrl, RELEASES_PAGE_URL);
    assert.equal(status.releaseName, 'GateTrack v1.4.0');
    assert.equal(status.source, 'live');
  });

  it('keeps valid GitHub repository release URLs and reports up-to-date when versions match', async () => {
    const releaseUrl = 'https://github.com/UtsavMurudi/GateTrack/releases/tag/v1.2.0';
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.2.0',
          html_url: releaseUrl,
          body: '',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const status = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: fakeFetch,
      disableNetwork: false,
    });

    assert.equal(status.updateAvailable, false);
    assert.equal(status.latestVersion, '1.2.0');
    assert.equal(status.releaseUrl, releaseUrl);
    assert.equal(status.releaseNotes, null);
    assert.equal(status.source, 'live');
  });

  it('returns graceful error payloads on network failure, 404, and rate limits', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const offline = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: offlineFetch,
      disableNetwork: false,
    });
    assert.equal(offline.source, 'error');
    assert.equal(offline.updateAvailable, false);
    assert.equal(offline.latestVersion, null);
    assert.ok(offline.error);

    const rateLimitedFetch: typeof fetch = async () =>
      new Response('rate limited', { status: 403 });
    const rateLimited = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: rateLimitedFetch,
      disableNetwork: false,
    });
    assert.equal(rateLimited.source, 'error');
    assert.match(rateLimited.error ?? '', /rate limit/i);

    const notFoundFetch: typeof fetch = async () =>
      new Response('missing', { status: 404 });
    const notFound = await checkForUpdates({
      currentVersion: '1.2.0',
      fetchImpl: notFoundFetch,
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
});

describe('GET /api/settings/update-check route', () => {
  const ORIGINAL_DATA_DIR = process.env.GCC_DATA_DIR;
  const ORIGINAL_ENV_FILE = process.env.GCC_ENV_FILE;
  const ORIGINAL_DISABLE = process.env.GCC_DISABLE_UPDATE_CHECK;
  let tempDir = '';
  let server: http.Server;
  let baseUrl = '';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-update-check-test-'));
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

  it('returns HTTP 200 with structured payload when disabled', async () => {
    const res = await fetch(`${baseUrl}/api/settings/update-check`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      currentVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      source: string;
      releaseUrl: string;
    };
    assert.ok(body.currentVersion);
    assert.equal(body.latestVersion, null);
    assert.equal(body.updateAvailable, false);
    assert.equal(body.source, 'error');
    assert.equal(body.releaseUrl, RELEASES_PAGE_URL);
  });
});
