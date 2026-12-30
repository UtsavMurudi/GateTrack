import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  checkForUpdates,
  clearUpdateCheckCache,
  dismissUpdateJobStatus,
  getUpdateLockPath,
  getUpdateStatusPath,
  isNewerVersion,
  isUpdateJobActive,
  normalizeVersionTag,
  parseSemver,
  readEffectiveUpdateJobStatus,
  readUpdateJobStatus,
  RELEASES_PAGE_URL,
  triggerSelfUpdate,
} from '../server/services/updateCheck.js';
// @ts-expect-error ESM helper script has no .d.ts declaration
import { buildRelaunchEnv, replacePortableTree, shouldUseHiddenLauncher, validateStagedPortableDir, verifyFileSha256, waitForHealth } from '../scripts/apply-update.mjs';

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
    assert.equal(isNewerVersion('1.2.0-alpha.10', '1.2.0-alpha.2'), true);
    assert.equal(isNewerVersion('1.2.0-alpha.2', '1.2.0-alpha.10'), false);
    assert.equal(isNewerVersion('1.2.0-alpha', '1.2.0-1'), true);
    assert.equal(isNewerVersion('1.2.0-alpha.1', '1.2.0-alpha'), true);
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

  it('suppresses updateAvailable in git mode when HEAD already contains the release tag', async () => {
    const appDir = makeTempPortableApp('2.0.0', 'git-ahead');
    try {
      const fakeFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v2.0.1',
            name: 'GateTrack v2.0.1',
            html_url: 'https://github.com/UtsavMurudi/GateTrack/releases/tag/v2.0.1',
            assets: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

      const contained = await checkForUpdates({
        repoRoot: appDir,
        currentVersion: '2.0.0',
        installMode: 'git',
        fetchImpl: fakeFetch,
        disableNetwork: false,
        isTagInHead: (_root, tag) => tag === 'v2.0.1',
      });
      assert.equal(contained.latestVersion, '2.0.1');
      assert.equal(contained.updateAvailable, false);

      const behind = await checkForUpdates({
        repoRoot: appDir,
        currentVersion: '2.0.0',
        installMode: 'git',
        fetchImpl: fakeFetch,
        disableNetwork: false,
        isTagInHead: () => false,
      });
      assert.equal(behind.updateAvailable, true);

      const portable = await checkForUpdates({
        repoRoot: appDir,
        currentVersion: '2.0.0',
        installMode: 'portable',
        fetchImpl: fakeFetch,
        disableNetwork: false,
        isTagInHead: () => true,
      });
      assert.equal(portable.updateAvailable, true);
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
                    digest: `sha256:${'b'.repeat(64)}`,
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

      const jobPayload = JSON.parse(fs.readFileSync(spawnedJob, 'utf8')) as {
        gccDataDir?: string | null;
        gccEnvFile?: string | null;
      };
      assert.equal('gccDataDir' in jobPayload, true);
      assert.equal('gccEnvFile' in jobPayload, true);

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

  it('converts stale active update states into error and supports dismissing terminal states', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-stale-update-'));
    try {
      const statusPath = getUpdateStatusPath(tmpDir);
      const staleIso = new Date(Date.parse('2026-12-26T10:00:00Z')).toISOString();
      const nowMs = Date.parse('2026-12-26T10:20:00Z'); // 20 min later (> 10 min stale cutoff)

      fs.writeFileSync(
        statusPath,
        JSON.stringify({
          state: 'downloading',
          targetVersion: '1.5.0',
          startedAt: staleIso,
          updatedAt: staleIso,
        }),
        'utf8',
      );

      const effective = readEffectiveUpdateJobStatus(tmpDir, nowMs);
      assert.equal(effective.state, 'error');
      assert.match(effective.error ?? '', /timed out|interrupted/i);

      // Fresh active state must NOT be dismissible (409)
      const freshMs = Date.parse('2026-12-26T10:02:00Z');
      const blockedDismiss = dismissUpdateJobStatus(tmpDir, freshMs);
      assert.equal(blockedDismiss.ok, false);
      assert.equal(blockedDismiss.httpStatus, 409);
      assert.equal(fs.existsSync(statusPath), true);

      // Stale active state or error state CAN be dismissed cleanly
      const okDismiss = dismissUpdateJobStatus(tmpDir, nowMs);
      assert.equal(okDismiss.ok, true);
      assert.equal(okDismiss.httpStatus, 200);
      assert.equal(okDismiss.status.state, 'idle');
      assert.equal(fs.existsSync(statusPath), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('blocks portable auto-update when release asset lacks a valid SHA-256 digest', async () => {
    const appDir = makeTempPortableApp('1.2.0', 'old');
    const dataDir = path.join(appDir, 'server', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    let workerCalled = false;
    const missingDigestFetch: typeof fetch = async () =>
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
      );

    try {
      const check = await checkForUpdates({
        repoRoot: appDir,
        currentVersion: '1.2.0',
        installMode: 'portable',
        fetchImpl: missingDigestFetch,
        disableNetwork: false,
      });
      assert.equal(check.assetDigest, null);
      assert.equal(check.autoUpdateSupported, false);
      assert.match(check.autoUpdateReason ?? '', /SHA-256/i);

      const trigger = await triggerSelfUpdate({
        repoRoot: appDir,
        dataDir,
        port: 3001,
        checkOptions: {
          currentVersion: '1.2.0',
          installMode: 'portable',
          disableNetwork: false,
          fetchImpl: missingDigestFetch,
        },
        spawnWorker: () => {
          workerCalled = true;
        },
      });
      assert.equal(trigger.httpStatus, 400);
      assert.equal(trigger.shouldExitServer, false);
      assert.equal(workerCalled, false);
      assert.match(String(trigger.body.error ?? ''), /SHA-256/i);
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('dismissUpdateJobStatus refuses to delete an active update.lock during preflight', async () => {
    const appDir = makeTempPortableApp('1.2.0', 'old');
    const dataDir = path.join(appDir, 'server', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const lockPath = getUpdateLockPath(dataDir);
    let releaseFetch!: () => void;
    let fetchStarted!: () => void;
    const fetchStartedPromise = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });

    try {
      const triggerPromise = triggerSelfUpdate({
        repoRoot: appDir,
        dataDir,
        port: 3001,
        checkOptions: {
          currentVersion: '1.2.0',
          installMode: 'portable',
          disableNetwork: false,
          fetchImpl: async () => {
            fetchStarted();
            await new Promise<void>((resolve) => {
              releaseFetch = resolve;
            });
            return new Response(
              JSON.stringify({
                tag_name: 'v1.2.0',
                html_url: 'https://github.com/UtsavMurudi/GateTrack/releases/tag/v1.2.0',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          },
        },
      });

      await fetchStartedPromise;
      assert.equal(fs.existsSync(lockPath), true);

      const dismissDuringFetch = dismissUpdateJobStatus(dataDir);
      assert.equal(dismissDuringFetch.ok, false);
      assert.equal(dismissDuringFetch.httpStatus, 409);
      assert.equal(fs.existsSync(lockPath), true);

      releaseFetch();
      await triggerPromise;
      assert.equal(fs.existsSync(lockPath), false);

      // Fresh standalone update.lock (without update-status.json) must also block dismiss
      fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid }), 'utf8');
      const blockedByLock = dismissUpdateJobStatus(dataDir, Date.now());
      assert.equal(blockedByLock.ok, false);
      assert.equal(blockedByLock.httpStatus, 409);
      assert.equal(fs.existsSync(lockPath), true);

      // Expired update.lock (> 10 min) can be dismissed cleanly
      const futureMs = Date.now() + 15 * 60 * 1000;
      const cleared = dismissUpdateJobStatus(dataDir, futureMs);
      assert.equal(cleared.ok, true);
      assert.equal(cleared.httpStatus, 200);
      assert.equal(fs.existsSync(lockPath), false);
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });

  it('triggerSelfUpdate waits for spawn event and returns 500 without exiting on async spawn error', async () => {
    const appDir = makeTempPortableApp('1.2.0', 'old');
    const dataDir = path.join(appDir, 'server', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const lockPath = getUpdateLockPath(dataDir);
    let capturedScript = '';
    let capturedJob = '';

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
                    digest: `sha256:${'c'.repeat(64)}`,
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        },
        spawnChild: ((_cmd: string, args: readonly string[]) => {
          capturedScript = args[0] ?? '';
          capturedJob = args[1] ?? '';
          const fakeChild = new EventEmitter() as EventEmitter & { unref: () => void };
          fakeChild.unref = () => {};
          setImmediate(() => fakeChild.emit('error', new Error('spawn EACCES')));
          return fakeChild as unknown as ReturnType<typeof import('node:child_process').spawn>;
        }) as typeof import('node:child_process').spawn,
      });

      assert.equal(res.httpStatus, 500);
      assert.equal(res.shouldExitServer, false);
      assert.match(String(res.body.error ?? ''), /EACCES/);
      assert.equal(fs.existsSync(lockPath), false);
      assert.equal(capturedScript ? fs.existsSync(capturedScript) : false, false);
      assert.equal(capturedJob ? fs.existsSync(capturedJob) : false, false);
      assert.equal(readUpdateJobStatus(dataDir).state, 'error');
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });
});

describe('apply-update helpers', () => {
  it('waitForHealth rejects mismatched version instead of reporting false success', async () => {
    const result = await waitForHealth(3001, '1.5.0', 2000, {
      pollIntervalMs: 10,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            service: 'gate-command-center',
            version: '1.2.0',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(result.ok, false);
    assert.equal(result.versionMismatch, true);
    assert.equal(result.version, '1.2.0');
  });

  it('waitForHealth retries relaunch when server is initially unreachable', async () => {
    let clock = 0;
    let retries = 0;
    let up = false;
    const result = await waitForHealth(3001, '1.5.0', 25_000, {
      nowImpl: () => clock,
      sleepImpl: async (ms: number) => {
        clock += ms;
      },
      pollIntervalMs: 2000,
      retryAfterMs: 6000,
      retryIntervalMs: 6000,
      onRetryRelaunch: () => {
        retries += 1;
        up = true;
      },
      fetchImpl: async () => {
        if (!up) throw new TypeError('connection refused');
        return new Response(
          JSON.stringify({
            ok: true,
            service: 'gate-command-center',
            version: 'v1.5.0',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    assert.equal(retries, 1);
    assert.equal(result.ok, true);
    assert.equal(result.version, 'v1.5.0');
  });

  it('verifies expectedSha in git mode and retains version check in portable mode', async () => {
    const okSha = await waitForHealth(3001, null, 2000, {
      expectedSha: 'a05bc47',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            service: 'gate-command-center',
            version: '2.0.0',
            gitSha: 'a05bc47',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(okSha.ok, true);
    assert.equal(okSha.gitSha, 'a05bc47');

    const badSha = await waitForHealth(3001, null, 2000, {
      expectedSha: 'a05bc47',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            service: 'gate-command-center',
            version: '2.0.1',
            gitSha: '6a2f561',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(badSha.ok, false);
    assert.equal(badSha.shaMismatch, true);
    assert.equal(badSha.gitSha, '6a2f561');
    assert.equal(badSha.expectedSha, 'a05bc47');

    const missingSha = await waitForHealth(3001, null, 2000, {
      expectedSha: 'a05bc47',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            service: 'gate-command-center',
            version: '2.0.1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(missingSha.ok, false);
    assert.equal(missingSha.shaMismatch, true);

    const badVersion = await waitForHealth(3001, '2.0.1', 2000, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            service: 'gate-command-center',
            version: '2.0.0',
            gitSha: 'a05bc47',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(badVersion.ok, false);
    assert.equal(badVersion.versionMismatch, true);
    assert.equal(badVersion.version, '2.0.0');
    assert.equal(badVersion.expectedVersion, '2.0.1');
  });

  it('skips hidden launcher and preserves env overrides for custom PORT / GCC_DATA_DIR / GCC_ENV_FILE', () => {
    const appDir = makeTempPortableApp('1.2.0', 'OLD');
    try {
      fs.writeFileSync(path.join(appDir, 'scripts', 'launch-hidden.vbs'), '// vbs stub', 'utf8');
      assert.equal(
        shouldUseHiddenLauncher({ appRoot: appDir, port: 3001, gccDataDir: null, gccEnvFile: null }, 'win32'),
        true,
      );
      assert.equal(
        shouldUseHiddenLauncher({ appRoot: appDir, port: 4000, gccDataDir: null, gccEnvFile: null }, 'win32'),
        false,
      );
      assert.equal(
        shouldUseHiddenLauncher({ appRoot: appDir, port: 3001, gccDataDir: 'C:\\temp\\data', gccEnvFile: null }, 'win32'),
        false,
      );
      assert.equal(
        shouldUseHiddenLauncher({ appRoot: appDir, port: 3001, gccDataDir: null, gccEnvFile: 'C:\\temp\\.env' }, 'win32'),
        false,
      );

      const env = buildRelaunchEnv(
        { port: 4123, gccDataDir: 'C:\\custom\\data', gccEnvFile: 'C:\\custom\\.env' },
        { PATH: 'C:\\Windows' },
      );
      assert.equal(env.HOST, '127.0.0.1');
      assert.equal(env.PORT, '4123');
      assert.equal(env.NODE_ENV, 'production');
      assert.equal(env.GCC_DATA_DIR, 'C:\\custom\\data');
      assert.equal(env.GCC_ENV_FILE, 'C:\\custom\\.env');
    } finally {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  });
  it('verifies SHA-256 checksums accurately', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-sha-test-'));
    try {
      const file = path.join(tmp, 'test.zip');
      const data = Buffer.from('hello gate track');
      fs.writeFileSync(file, data);
      const expected = `sha256:${crypto.createHash('sha256').update(data).digest('hex')}`;
      assert.equal(verifyFileSha256(file, expected), true);
      assert.equal(verifyFileSha256(file, `sha256:${'0'.repeat(64)}`), false);
      assert.equal(verifyFileSha256(file, null), false);
      assert.equal(verifyFileSha256(file, 'sha512:deadbeef'), false);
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

  it('POST /api/settings/update/dismiss clears persisted error state and rejects active updates', async () => {
    const statusPath = getUpdateStatusPath(tempDir);
    fs.writeFileSync(
      statusPath,
      JSON.stringify({
        state: 'error',
        targetVersion: '1.5.0',
        error: 'Simulated failure',
        updatedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const beforeDismiss = await (await fetch(`${baseUrl}/api/settings/update/status`)).json() as { state: string };
    assert.equal(beforeDismiss.state, 'error');

    const dismissed = await fetch(`${baseUrl}/api/settings/update/dismiss`, { method: 'POST' });
    assert.equal(dismissed.status, 200);
    const dismissedBody = (await dismissed.json()) as { state: string };
    assert.equal(dismissedBody.state, 'idle');

    const afterDismiss = await (await fetch(`${baseUrl}/api/settings/update/status`)).json() as { state: string };
    assert.equal(afterDismiss.state, 'idle');

    // Stale active job is reported as error on GET /update/status
    const staleIso = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    fs.writeFileSync(
      statusPath,
      JSON.stringify({
        state: 'downloading',
        targetVersion: '1.6.0',
        startedAt: staleIso,
        updatedAt: staleIso,
      }),
      'utf8',
    );
    const staleRes = await (await fetch(`${baseUrl}/api/settings/update/status`)).json() as { state: string };
    assert.equal(staleRes.state, 'error');
    const clearStale = await fetch(`${baseUrl}/api/settings/update/dismiss`, { method: 'POST' });
    assert.equal(clearStale.status, 200);

    // Fresh active job cannot be dismissed
    const freshIso = new Date().toISOString();
    fs.writeFileSync(
      statusPath,
      JSON.stringify({
        state: 'downloading',
        targetVersion: '1.6.0',
        startedAt: freshIso,
        updatedAt: freshIso,
      }),
      'utf8',
    );
    const blocked = await fetch(`${baseUrl}/api/settings/update/dismiss`, { method: 'POST' });
    assert.equal(blocked.status, 409);
    fs.rmSync(statusPath, { force: true });
  });
});
