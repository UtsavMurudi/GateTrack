import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyGitUpdate,
  restorePortableBackup,
  runUpdateJob,
  stopServerBeforeRollback,
  // @ts-expect-error ESM script has no .d.ts declaration
} from '../scripts/apply-update.mjs';
import {
  cleanupTempDir,
  connectCdp,
  terminateProcess,
  // @ts-expect-error ESM script has no .d.ts declaration
} from '../scripts/verify-ui.mjs';
import { resolveTargetDataDir } from '../scripts/import-pw-planners.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

class FakeWebSocket extends EventTarget {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 0;
  sent: string[] = [];

  constructor(_url: string) {
    super();
  }

  emitOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  emitClose(code = 1006, reason = 'crash'): void {
    this.readyState = FakeWebSocket.CLOSED;
    const evt = Object.assign(new Event('close'), { code, reason });
    this.dispatchEvent(evt);
  }

  emitError(message = 'socket dropped'): void {
    const evt = Object.assign(new Event('error'), { message });
    this.dispatchEvent(evt);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.emitClose(1000, 'client');
  }
}

describe('bug-hunter batch 4: scripts', () => {
  it('SCR-C1-001: stopServerBeforeRollback locates and kills hidden-launcher listener on port, skipping non-GateTrack PIDs', async () => {
    const tempDir = makeTempDir('gcc-scr-001-');
    const logPath = path.join(tempDir, 'update.log');
    const killed: number[] = [];
    const waited: number[] = [];
    let sleptMs = 0;

    try {
      const stopped = await stopServerBeforeRollback(
        {
          lastSpawnedPid: null,
          port: 3001,
          appRoot: tempDir,
          logPath,
          useHiddenLauncher: true,
        },
        {
          isProcessAlive: () => true,
          findListeningPidsOnPort: () => [2222, 3333],
          isGateTrackPortListener: async (_port: number, pid: number) => pid === 3333,
          killPid: (pid: number) => {
            killed.push(pid);
          },
          waitForExit: async (pid: number) => {
            waited.push(pid);
            return true;
          },
          sleepImpl: async (ms: number) => {
            sleptMs += ms;
          },
        },
      );

      assert.equal(stopped, true);
      assert.deepEqual(killed, [3333]);
      assert.deepEqual(waited, [3333]);
      assert.ok(sleptMs >= 1000, 'Expected post-exit settle sleep for hidden supervisor mutex');
      const log = fs.readFileSync(logPath, 'utf8');
      assert.match(log, /Skipping non-GateTrack listener pid=2222/);
      assert.match(log, /Stopping rejected server pid=3333/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('SCR-C1-001: runUpdateJob stops hidden-launcher server before rollback and verifies currentVersion on recovery', async () => {
    const tempDir = makeTempDir('gcc-scr-001-job-');
    const statusPath = path.join(tempDir, 'update-status.json');
    const logPath = path.join(tempDir, 'update.log');
    const order: string[] = [];
    const healthChecks: Array<{ expectedVersion: string | null; expectedSha: string | null }> = [];
    let parentAlive = true;

    try {
      const ok = await runUpdateJob(
        {
          appRoot: tempDir,
          dataDir: tempDir,
          statusPath,
          logPath,
          parentPid: 999999,
          port: 3001,
          mode: 'portable',
          currentVersion: '1.2.0',
          targetVersion: '1.3.0',
          assetUrl: 'https://example.invalid/update.zip',
          assetDigest: `sha256:${'a'.repeat(64)}`,
          startedAt: new Date().toISOString(),
        },
        {
          waitForExit: async () => {
            parentAlive = false;
            return true;
          },
          isProcessAlive: () => parentAlive,
          shouldUseHiddenLauncher: () => true,
          downloadFile: async (_url: string, zipPath: string) => {
            fs.mkdirSync(path.dirname(zipPath), { recursive: true });
            fs.writeFileSync(zipPath, 'stub', 'utf8');
          },
          verifyFileSha256: () => true,
          extractArchive: (_zip: string, stageDir: string) => {
            fs.mkdirSync(stageDir, { recursive: true });
          },
          replacePortableTree: () => [{ rel: 'dist', isDir: true, hadExisting: true, backupComplete: true }],
          relaunchServer: () => undefined,
          waitForHealth: async (
            _port: number,
            expectedVersion: string | null,
            _timeout: number,
            opts: { expectedSha?: string | null },
          ) => {
            healthChecks.push({ expectedVersion, expectedSha: opts?.expectedSha ?? null });
            if (healthChecks.length === 1) {
              return { ok: false, versionMismatch: true, version: '1.3.0', expectedVersion: '1.3.0' };
            }
            return { ok: true, version: '1.2.0' };
          },
          stopServerBeforeRollback: async () => {
            order.push('stop');
            return true;
          },
          restorePortableBackup: () => {
            order.push('restore');
            return { ok: true, failed: [] };
          },
          sleepImpl: async () => {},
        },
      );

      assert.equal(ok, false);
      assert.deepEqual(order, ['stop', 'restore']);
      assert.equal(healthChecks.length, 2);
      assert.equal(healthChecks[0].expectedVersion, '1.3.0');
      assert.equal(healthChecks[1].expectedVersion, '1.2.0');
      const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
      assert.equal(status.state, 'error');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('SCR-C1-002: runUpdateJob rolls back git HEAD and build outputs on post-restart shaMismatch and cleans up distBackupDir', async () => {
    const tempDir = makeTempDir('gcc-scr-002-');
    const distBackupDir = makeTempDir('gcc-scr-002-bak-');
    const statusPath = path.join(tempDir, 'update-status.json');
    const logPath = path.join(tempDir, 'update.log');
    const events: string[] = [];
    const healthChecks: Array<{ expectedSha: string | null }> = [];
    let parentAlive = true;

    try {
      const ok = await runUpdateJob(
        {
          appRoot: tempDir,
          dataDir: tempDir,
          statusPath,
          logPath,
          parentPid: 999999,
          port: 3001,
          mode: 'git',
          currentVersion: '2.0.0',
          targetVersion: '2.1.0',
          startedAt: new Date().toISOString(),
        },
        {
          waitForExit: async () => {
            parentAlive = false;
            return true;
          },
          isProcessAlive: () => parentAlive,
          shouldUseHiddenLauncher: () => false,
          applyGitUpdate: () => ({
            targetSha: 'newsha1',
            prevHead: 'oldsha1111111111',
            remoteHead: 'newsha1111111111',
            merged: true,
            bundlesTouched: true,
            distBackupDir,
            backedUpTargets: ['dist', 'dist-server'],
          }),
          relaunchServer: () => 55555,
          waitForHealth: async (
            _port: number,
            _expectedVersion: string | null,
            _timeout: number,
            opts: { expectedSha?: string | null },
          ) => {
            healthChecks.push({ expectedSha: opts?.expectedSha ?? null });
            if (healthChecks.length === 1) {
              return { ok: false, shaMismatch: true, gitSha: 'wrong99', expectedSha: 'newsha1' };
            }
            return { ok: true, gitSha: 'oldsha1' };
          },
          stopServerBeforeRollback: async () => {
            events.push('stop');
            return true;
          },
          rollbackGitUpdate: (_appRoot: string, state: { prevHead: string }) => {
            events.push(`rollback:${state.prevHead}`);
            return { ok: true, failed: [] };
          },
          sleepImpl: async () => {},
        },
      );

      assert.equal(ok, false);
      assert.deepEqual(events, ['stop', 'rollback:oldsha1111111111']);
      assert.equal(healthChecks[0].expectedSha, 'newsha1');
      assert.equal(healthChecks[1].expectedSha, 'oldsha1111111111');
      assert.equal(fs.existsSync(distBackupDir), false, 'distBackupDir should be cleaned up in runUpdateJob finally');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
      fs.rmSync(distBackupDir, { recursive: true, force: true });
    }
  });

  it('SCR-C1-003: applyGitUpdate backs up dist before merge and leaves no leaked backup dir when backup cpSync throws', () => {
    const tempDir = makeTempDir('gcc-scr-003-');
    const logPath = path.join(tempDir, 'update.log');
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'dist-server'), { recursive: true });
    const cmds: string[] = [];
    const createdBackups: string[] = [];

    try {
      assert.throws(
        () =>
          applyGitUpdate(
            { appRoot: tempDir, logPath },
            () => {},
            {
              runGitStdout: (_cwd: string, args: string[]) => {
                if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'aaaaaaa1111111';
                if (args[0] === 'rev-parse' && args[1] === 'origin/main') return 'bbbbbbb2222222';
                return '';
              },
              runShellCommand: (cmd: string, args: string[]) => {
                cmds.push(`${cmd} ${args.join(' ')}`);
              },
              cpSync: (_src: string, dst: string) => {
                createdBackups.push(path.dirname(dst));
                throw new Error('ENOSPC: no space left on device');
              },
            },
          ),
        /ENOSPC/,
      );

      assert.equal(cmds.some((c) => c.includes('merge')), false, 'merge must not run before backup completes');
      assert.equal(cmds.some((c) => c.includes('reset')), false, 'reset must not run when merge never happened');
      for (const bakDir of createdBackups) {
        assert.equal(fs.existsSync(bakDir), false, `Backup dir leaked: ${bakDir}`);
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('SCR-C1-004: restorePortableBackup logs errors, returns failure list, and runUpdateJob preserves backupDir', async () => {
    const tempDir = makeTempDir('gcc-scr-004-');
    const backupDir = path.join(tempDir, 'backup');
    const appRoot = path.join(tempDir, 'app');
    const logPath = path.join(tempDir, 'update.log');
    const statusPath = path.join(tempDir, 'update-status.json');
    fs.mkdirSync(path.join(backupDir, 'parent'), { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'parent', 'child.txt'), 'old-data', 'utf8');
    // Place a regular file where parent directory must be created so restore fails deterministically.
    fs.mkdirSync(appRoot, { recursive: true });
    fs.writeFileSync(path.join(appRoot, 'parent'), 'blocking-file', 'utf8');

    const seenErrors: string[] = [];
    let capturedBackupDir = '';
    let parentAlive = true;

    try {
      const res = restorePortableBackup(
        appRoot,
        backupDir,
        [{ rel: path.join('parent', 'child.txt'), isDir: false, hadExisting: true, backupComplete: true }],
        {
          logPath,
          onError: (rel: string) => seenErrors.push(rel),
        },
      );
      assert.equal(res.ok, false);
      assert.equal(res.failed.length, 1);
      assert.deepEqual(seenErrors, [path.join('parent', 'child.txt')]);
      assert.match(fs.readFileSync(logPath, 'utf8'), /WARN: Failed to restore parent/);

      const ok = await runUpdateJob(
        {
          appRoot,
          dataDir: tempDir,
          statusPath,
          logPath,
          parentPid: 999999,
          port: 3001,
          mode: 'portable',
          currentVersion: '1.0.0',
          targetVersion: '1.1.0',
          assetUrl: 'https://example.invalid/update.zip',
          assetDigest: `sha256:${'b'.repeat(64)}`,
          startedAt: new Date().toISOString(),
        },
        {
          waitForExit: async () => {
            parentAlive = false;
            return true;
          },
          isProcessAlive: () => parentAlive,
          shouldUseHiddenLauncher: () => false,
          downloadFile: async (_url: string, zipPath: string) => {
            fs.mkdirSync(path.dirname(zipPath), { recursive: true });
            fs.writeFileSync(zipPath, 'stub', 'utf8');
          },
          verifyFileSha256: () => true,
          extractArchive: (_zip: string, stageDir: string) => {
            fs.mkdirSync(stageDir, { recursive: true });
          },
          replacePortableTree: (_root: string, _stage: string, bak: string) => {
            capturedBackupDir = bak;
            fs.mkdirSync(bak, { recursive: true });
            fs.writeFileSync(path.join(bak, 'keep.txt'), 'preserve-me', 'utf8');
            return [{ rel: 'dist', isDir: true, hadExisting: true, backupComplete: true }];
          },
          relaunchServer: () => 44444,
          waitForHealth: async () => ({ ok: false }),
          stopServerBeforeRollback: async () => true,
          restorePortableBackup: () => ({ ok: false, failed: [{ rel: 'dist', error: 'EBUSY' }] }),
          sleepImpl: async () => {},
        },
      );

      assert.equal(ok, false);
      assert.ok(capturedBackupDir && fs.existsSync(capturedBackupDir), 'backupDir must be preserved when rollback fails');
      const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
      assert.equal(status.rollbackFailed, true);
      assert.match(status.error, /Rollback had 1 error/);
    } finally {
      if (capturedBackupDir) {
        fs.rmSync(path.dirname(capturedBackupDir), { recursive: true, force: true });
      }
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('SCR-C1-005: import-pw-planners resolves default data dir relative to script repo root even from another cwd', () => {
    const repoDir = makeTempDir('gcc-scr-005-repo-');
    const otherCwd = makeTempDir('gcc-scr-005-cwd-');
    try {
      const repoRootExpected = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
      assert.equal(
        resolveTargetDataDir(undefined).toLowerCase(),
        path.join(repoRootExpected, 'server', 'data').toLowerCase(),
      );

      const scriptsDir = path.join(repoDir, 'scripts');
      const servicesDir = path.join(repoDir, 'server', 'services');
      const fixturesDir = path.join(repoDir, 'server', 'fixtures');
      fs.mkdirSync(scriptsDir, { recursive: true });
      fs.mkdirSync(servicesDir, { recursive: true });
      fs.mkdirSync(fixturesDir, { recursive: true });

      fs.copyFileSync(
        path.join(repoRootExpected, 'scripts', 'import-pw-planners.ts'),
        path.join(scriptsDir, 'import-pw-planners.ts'),
      );
      fs.writeFileSync(
        path.join(repoDir, 'server', 'store.ts'),
        [
          "import fs from 'node:fs';",
          "import path from 'node:path';",
          "export const DATA_DIR = process.env.GCC_DATA_DIR ? path.resolve(process.env.GCC_DATA_DIR) : path.join(process.cwd(), 'server', 'data');",
          "export function loadDatabase() { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(path.join(DATA_DIR, 'resolved.txt'), DATA_DIR, 'utf8'); }",
          "export function createBackup() { return { filename: 'bak.json' }; }",
          "export function getTodayLocal() { return '2026-01-01'; }",
          "export function mutateDatabase(fn) { return fn({ settings: { timezoneOffset: 0 } }); }",
        ].join('\n'),
        'utf8',
      );
      fs.writeFileSync(
        path.join(servicesDir, 'plannerImport.ts'),
        'export type PlannerFixture = Record<string, unknown>; export function importPwPlanners() { return { totalTargetHours: 0, createdSubjects: 0, addedChapters: 0, addedLectures: 0, addedDpps: 0, addedPlannedTests: 0, preservedLectures: 0, subjects: [] }; }',
        'utf8',
      );
      fs.writeFileSync(
        path.join(servicesDir, 'scheduler.ts'),
        'export function ensureTimetableInitialized() {} export function recalculateFutureOnly() {}',
        'utf8',
      );
      fs.writeFileSync(path.join(fixturesDir, 'pwPlanners2026.json'), '{}', 'utf8');

      const env = { ...process.env };
      delete env.GCC_DATA_DIR;
      const tsxLoader = import.meta.resolve('tsx');
      const run = spawnSync(
        process.execPath,
        ['--import', tsxLoader, path.join(scriptsDir, 'import-pw-planners.ts'), '--force'],
        { cwd: otherCwd, env, encoding: 'utf8' },
      );
      assert.equal(run.status, 0, run.stderr || run.stdout);
      assert.equal(fs.existsSync(path.join(otherCwd, 'server', 'data')), false, 'must not write to caller cwd');
      const resolved = fs.readFileSync(path.join(repoDir, 'server', 'data', 'resolved.txt'), 'utf8');
      assert.equal(resolved.toLowerCase(), path.join(repoDir, 'server', 'data').toLowerCase());
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(otherCwd, { recursive: true, force: true });
    }
  });

  it('SCR-C1-006: connectCdp rejects in-flight and future send() calls on close, post-open error, and timeout', async () => {
    let instance!: FakeWebSocket;
    class CapturingWs extends FakeWebSocket {
      constructor(url: string) {
        super(url);
        instance = this;
      }
    }

    const connPromise = connectCdp('ws://127.0.0.1:9999/devtools', {
      WebSocketImpl: CapturingWs,
      commandTimeoutMs: 40,
    });
    instance.emitOpen();
    const cdp = await connPromise;

    // 1. Timeout rejects stuck command
    await assert.rejects(() => cdp.send('Page.enable'), /timed out/i);

    // 2. Close rejects in-flight command and subsequent send() calls
    const inFlight = cdp.send('Runtime.evaluate', { expression: '1' });
    instance.emitClose(1006, 'browser crashed');
    await assert.rejects(() => inFlight, /closed/i);
    await assert.rejects(() => cdp.send('Log.enable'), /not open/i);

    // 3. Post-open error rejects in-flight command
    const connPromise2 = connectCdp('ws://127.0.0.1:9999/devtools', {
      WebSocketImpl: CapturingWs,
      commandTimeoutMs: 5000,
    });
    instance.emitOpen();
    const cdp2 = await connPromise2;
    const inFlight2 = cdp2.send('Page.navigate', { url: 'about:blank' });
    instance.emitError('connection reset');
    await assert.rejects(() => inFlight2, /connection reset/i);
  });

  it('SCR-C1-007: terminateProcess kills process trees on Windows and cleanupTempDir warns instead of throwing', async () => {
    const proc = new EventEmitter() as EventEmitter & {
      pid: number;
      exitCode: number | null;
      signalCode: string | null;
      kill: () => void;
    };
    proc.pid = 43210;
    proc.exitCode = null;
    proc.signalCode = null;
    let killCalled = false;
    proc.kill = () => {
      killCalled = true;
      proc.exitCode = 1;
      proc.emit('exit', 1);
    };

    const calls: Array<{ cmd: string; args: string[] }> = [];
    await terminateProcess(proc, {
      platform: 'win32',
      waitMs: 200,
      execFileSyncImpl: (cmd: string, args: string[]) => {
        calls.push({ cmd, args });
        proc.exitCode = 1;
        setImmediate(() => proc.emit('exit', 1));
      },
    });
    assert.deepEqual(calls, [{ cmd: 'taskkill', args: ['/PID', '43210', '/T', '/F'] }]);
    assert.equal(killCalled, false);

    // Fallback to proc.kill() when taskkill fails
    const proc2 = new EventEmitter() as typeof proc;
    proc2.pid = 43211;
    proc2.exitCode = null;
    proc2.signalCode = null;
    let fallbackKill = false;
    proc2.kill = () => {
      fallbackKill = true;
      proc2.exitCode = 1;
      setImmediate(() => proc2.emit('exit', 1));
    };
    await terminateProcess(proc2, {
      platform: 'win32',
      waitMs: 200,
      execFileSyncImpl: () => {
        throw new Error('taskkill failed');
      },
    });
    assert.equal(fallbackKill, true);

    // cleanupTempDir swallows rmSync error and warns instead of throwing
    const warnings: string[] = [];
    const ok = cleanupTempDir('C:\\fake\\temp\\dir', {
      rmSyncImpl: () => {
        throw new Error('EBUSY: resource busy');
      },
      warnImpl: (msg: string) => warnings.push(msg),
    });
    assert.equal(ok, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /EBUSY/);
  });
});
