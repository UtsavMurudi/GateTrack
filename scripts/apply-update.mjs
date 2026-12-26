#!/usr/bin/env node
/**
 * Detached self-updater worker for GATE Command Center.
 *
 * Spawned by the running server from a temporary copy outside appRoot so files
 * under appRoot (including scripts/ and node_modules/) are never locked during
 * replacement. Never modifies server/data/ or server/.env.
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PORTABLE_FOLDERS = [
  'dist',
  'dist-server',
  'extension',
  'node_modules',
  'scripts',
  path.join('server', 'fixtures'),
];

export const PORTABLE_FILES = [
  'package.json',
  'package-lock.json',
  'start.bat',
  'README.md',
  'LICENSE',
];

const DOWNLOAD_TIMEOUT_MS = 120_000;
const EXIT_WAIT_TIMEOUT_MS = 20_000;
const HEALTH_WAIT_TIMEOUT_MS = 60_000;

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function appendLog(logPath, message) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const ts = new Date().toISOString();
    fs.appendFileSync(logPath, `[${ts}] ${message}\n`, 'utf8');
  } catch {
    // Ignore log write failures
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isProcessAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

async function waitForExit(pid, timeoutMs = EXIT_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      // Give Windows a brief moment to release TCP sockets & file handles.
      await sleep(750);
      return true;
    }
    await sleep(250);
  }
  return false;
}

export function verifyFileSha256(filePath, expectedDigest) {
  if (!expectedDigest || !expectedDigest.startsWith('sha256:')) return true;
  const expectedHex = expectedDigest.slice('sha256:'.length).trim().toLowerCase();
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  const actualHex = hash.digest('hex').toLowerCase();
  return actualHex === expectedHex;
}

export function validateStagedPortableDir(stageDir) {
  const required = [
    path.join(stageDir, 'dist', 'index.html'),
    path.join(stageDir, 'dist-server', 'index.js'),
    path.join(stageDir, 'package.json'),
  ];
  for (const reqPath of required) {
    if (!fs.existsSync(reqPath)) {
      throw new Error(`Downloaded archive is missing required file: ${path.relative(stageDir, reqPath)}`);
    }
  }
}

function moveOrCopy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.renameSync(src, dst);
  } catch {
    fs.cpSync(src, dst, { recursive: true, force: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

/**
 * Replaces app folders & files from stageDir into appRoot while backing up
 * replaced paths to backupDir so any mid-swap error can roll back cleanly.
 * Never touches server/data or server/.env.
 */
export function replacePortableTree(appRoot, stageDir, backupDir) {
  validateStagedPortableDir(stageDir);
  fs.mkdirSync(backupDir, { recursive: true });

  const applied = [];
  try {
    for (const rel of PORTABLE_FOLDERS) {
      const src = path.join(stageDir, rel);
      const dst = path.join(appRoot, rel);
      if (!fs.existsSync(src)) continue;

      const bak = path.join(backupDir, rel);
      const hadExisting = fs.existsSync(dst);
      if (hadExisting) {
        moveOrCopy(dst, bak);
      }
      applied.push({ rel, isDir: true, hadExisting });
      moveOrCopy(src, dst);
    }

    for (const rel of PORTABLE_FILES) {
      const src = path.join(stageDir, rel);
      const dst = path.join(appRoot, rel);
      if (!fs.existsSync(src)) continue;

      const bak = path.join(backupDir, rel);
      const hadExisting = fs.existsSync(dst);
      if (hadExisting) {
        fs.mkdirSync(path.dirname(bak), { recursive: true });
        fs.copyFileSync(dst, bak);
      }
      applied.push({ rel, isDir: false, hadExisting });
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
  } catch (err) {
    // Roll back in reverse order.
    for (const entry of applied.reverse()) {
      const dst = path.join(appRoot, entry.rel);
      const bak = path.join(backupDir, entry.rel);
      try {
        if (fs.existsSync(dst)) {
          fs.rmSync(dst, { recursive: true, force: true });
        }
        if (entry.hadExisting && fs.existsSync(bak)) {
          moveOrCopy(bak, dst);
        }
      } catch {
        // Best-effort rollback
      }
    }
    throw err;
  }
}

async function downloadFile(url, destPath) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'gate-command-center-updater',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to download update archive (HTTP ${res.status}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error('Downloaded update archive was empty.');
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
  } finally {
    clearTimeout(timer);
  }
}

function escapePsSingle(str) {
  return String(str).replace(/'/g, "''");
}

function extractArchive(zipPath, stageDir) {
  fs.mkdirSync(stageDir, { recursive: true });
  if (process.platform === 'win32') {
    const cmd = `Expand-Archive -LiteralPath '${escapePsSingle(zipPath)}' -DestinationPath '${escapePsSingle(stageDir)}' -Force`;
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cmd],
      { stdio: 'pipe', timeout: 120_000 },
    );
    return;
  }
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', stageDir], {
    stdio: 'pipe',
    timeout: 120_000,
  });
}

function runShellCommand(command, args, cwd, timeout = 300_000) {
  execFileSync(command, args, {
    cwd,
    stdio: 'pipe',
    encoding: 'utf8',
    timeout,
  });
}

function applyGitUpdate(job, setStatus) {
  const { appRoot, logPath } = job;
  setStatus('pulling', 'Fetching and fast-forwarding latest changes from origin/main…');
  appendLog(logPath, 'git fetch origin --prune');
  const prevHead = runGitStdout(appRoot, ['rev-parse', 'HEAD']);
  runShellCommand('git', ['fetch', 'origin', '--prune'], appRoot, 60_000);
  const remoteHead = runGitStdout(appRoot, ['rev-parse', 'origin/main']);

  if (remoteHead && prevHead !== remoteHead) {
    appendLog(logPath, `git merge --ff-only origin/main (${prevHead.slice(0, 7)} -> ${remoteHead.slice(0, 7)})`);
    runShellCommand('git', ['merge', '--ff-only', 'origin/main'], appRoot, 60_000);
  }

  const changedFiles =
    remoteHead && prevHead !== remoteHead
      ? runGitStdout(appRoot, ['diff', '--name-only', prevHead, remoteHead])
          .split(/\r?\n/)
          .filter(Boolean)
      : [];

  const needsInstall =
    !fs.existsSync(path.join(appRoot, 'node_modules')) ||
    changedFiles.includes('package-lock.json') ||
    changedFiles.includes('package.json');

  if (needsInstall) {
    setStatus('installing', 'Installing updated dependencies…');
    appendLog(logPath, 'Running npm install');
    if (process.platform === 'win32') {
      runShellCommand('cmd.exe', ['/c', 'npm install'], appRoot, 300_000);
    } else {
      runShellCommand('npm', ['install'], appRoot, 300_000);
    }
  }

  setStatus('building', 'Rebuilding client and server bundles…');
  appendLog(logPath, 'Running npm run build');
  if (process.platform === 'win32') {
    runShellCommand('cmd.exe', ['/c', 'npm run build'], appRoot, 300_000);
  } else {
    runShellCommand('npm', ['run', 'build'], appRoot, 300_000);
  }
}

function runGitStdout(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000,
  }).trim();
}

function relaunchServer(job) {
  const { appRoot, dataDir, logPath, nodePath } = job;
  const vbsPath = path.join(appRoot, 'scripts', 'launch-hidden.vbs');
  if (process.platform === 'win32' && fs.existsSync(vbsPath)) {
    const wscriptExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
    appendLog(logPath, `Relaunching via ${wscriptExe} "${vbsPath}"`);
    const child = spawn(wscriptExe, [vbsPath], {
      detached: true,
      stdio: 'ignore',
      cwd: appRoot,
      windowsHide: true,
    });
    child.unref();
    return;
  }

  const distEntry = path.join(appRoot, 'dist-server', 'index.js');
  const outLog = path.join(dataDir, 'server.log');
  const errLog = path.join(dataDir, 'server.err.log');
  fs.mkdirSync(dataDir, { recursive: true });
  const outFd = fs.openSync(outLog, 'a');
  const errFd = fs.openSync(errLog, 'a');
  appendLog(logPath, `Relaunching via ${nodePath || process.execPath} ${distEntry}`);
  const child = spawn(nodePath || process.execPath, [distEntry], {
    detached: true,
    stdio: ['ignore', outFd, errFd],
    cwd: appRoot,
    windowsHide: true,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(job.port || 3001),
      NODE_ENV: 'production',
    },
  });
  child.unref();
  try { fs.closeSync(outFd); } catch {}
  try { fs.closeSync(errFd); } catch {}
}

async function waitForHealth(port, expectedVersion, timeoutMs = HEALTH_WAIT_TIMEOUT_MS) {
  const url = `http://127.0.0.1:${port}/api/health`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        const body = await res.json();
        if (body && body.ok === true && body.service === 'gate-command-center') {
          if (!expectedVersion || String(body.version || '').replace(/^v/i, '') === expectedVersion) {
            return { ok: true, version: body.version };
          }
          // Server responded with a different version (e.g. rollback/source ahead)
          return { ok: true, version: body.version };
        }
      }
    } catch {
      // Wait for startup
    }
    await sleep(500);
  }
  return { ok: false };
}

export async function runUpdateJob(job) {
  const {
    appRoot,
    statusPath,
    logPath,
    parentPid,
    port,
    mode,
    currentVersion,
    targetVersion,
    assetUrl,
    assetDigest,
    startedAt,
  } = job;

  const setStatus = (state, message, extra = {}) => {
    const payload = {
      state,
      mode,
      currentVersion,
      targetVersion,
      message,
      startedAt,
      updatedAt: new Date().toISOString(),
      ...extra,
    };
    writeJsonAtomic(statusPath, payload);
  };

  let tempRoot = null;
  let updateSucceeded = false;

  try {
    appendLog(logPath, `=== Update started: mode=${mode} v${currentVersion} -> v${targetVersion} ===`);
    setStatus('waiting_exit', 'Stopping current server…');
    await waitForExit(parentPid);

    if (mode === 'git') {
      applyGitUpdate(job, setStatus);
    } else {
      if (!assetUrl) {
        throw new Error('Missing release download URL.');
      }
      tempRoot = path.join(os.tmpdir(), `gcc-update-work-${crypto.randomBytes(4).toString('hex')}`);
      const zipPath = path.join(tempRoot, job.assetName || 'update.zip');
      const stageDir = path.join(tempRoot, 'stage');
      const backupDir = path.join(tempRoot, 'backup');

      setStatus('downloading', `Downloading v${targetVersion}…`);
      appendLog(logPath, `Downloading ${assetUrl}`);
      await downloadFile(assetUrl, zipPath);

      if (assetDigest) {
        setStatus('verifying', 'Verifying archive checksum…');
        if (!verifyFileSha256(zipPath, assetDigest)) {
          throw new Error('Downloaded archive failed SHA-256 checksum verification.');
        }
        appendLog(logPath, 'SHA-256 checksum verified.');
      }

      setStatus('extracting', 'Extracting release files…');
      appendLog(logPath, `Extracting to ${stageDir}`);
      extractArchive(zipPath, stageDir);

      setStatus('installing', 'Replacing app files (preserving server/data & .env)…');
      appendLog(logPath, `Swapping files into ${appRoot}`);
      replacePortableTree(appRoot, stageDir, backupDir);
    }

    setStatus('restarting', `Restarting GATE Command Center v${targetVersion}…`);
    relaunchServer(job);
    const health = await waitForHealth(port || 3001, targetVersion);
    if (!health.ok) {
      throw new Error('Updated files were installed, but the restarted server did not answer /api/health in time.');
    }

    updateSucceeded = true;
    const completedAt = new Date().toISOString();
    appendLog(logPath, `=== Update complete: running v${health.version || targetVersion} ===`);
    setStatus('done', `Updated to v${health.version || targetVersion}!`, { completedAt });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appendLog(logPath, `ERROR: ${message}`);
    setStatus('error', `Update failed: ${message}`, { error: message });
    // Always attempt to bring the server back up so the user isn't stranded.
    try {
      relaunchServer(job);
      await waitForHealth(port || 3001, null, 20_000);
    } catch {
      appendLog(logPath, 'WARN: Could not automatically relaunch server after failure.');
    }
  } finally {
    if (tempRoot && fs.existsSync(tempRoot)) {
      try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
    }
    if (job.jobFilePath && fs.existsSync(job.jobFilePath)) {
      try { fs.rmSync(job.jobFilePath, { force: true }); } catch {}
    }
    if (job.selfScriptPath && fs.existsSync(job.selfScriptPath)) {
      try { fs.rmSync(job.selfScriptPath, { force: true }); } catch {}
    }
  }

  return updateSucceeded;
}

const isMain =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const jobFile = process.argv[2];
  if (!jobFile || !fs.existsSync(jobFile)) {
    process.exit(1);
  }
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  runUpdateJob(job).then((ok) => {
    process.exit(ok ? 0 : 1);
  });
}
