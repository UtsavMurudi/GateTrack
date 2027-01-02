import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function sleepSync(ms: number): void {
  const buf = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buf), 0, 0, ms);
}

/**
 * Windows-safe atomic rename with brief retry backoff for transient AV/indexer locks.
 */
export function renameFileDurable(srcPath: string, destPath: string): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const maxAttempts = 5;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      fs.renameSync(srcPath, destPath);
      return;
    } catch (err) {
      const code = err && typeof err === 'object' ? (err as NodeJS.ErrnoException).code : undefined;
      if (!code || !RETRYABLE_RENAME_CODES.has(code) || attempt === maxAttempts - 1) {
        throw err;
      }
      sleepSync(50 * (attempt + 1));
    }
  }
}

/**
 * Atomic, fsync-flushed write using a sibling temp file + rename so files are
 * never left truncated or half-written on crash.
 */
export function writeFileDurable(
  filePath: string,
  content: string,
  options?: { mode?: number },
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const openFlags = 'w';
  let fd: number | null = null;
  try {
    fd = options?.mode !== undefined
      ? fs.openSync(tmpPath, openFlags, options.mode)
      : fs.openSync(tmpPath, openFlags);
    fs.writeFileSync(fd, content, 'utf-8');
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some Windows virtual filesystems reject fsync on handles; keep atomic rename intact.
    }
    fs.closeSync(fd);
    fd = null;
    renameFileDurable(tmpPath, filePath);
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw err;
  }
}

function tryCreateLockFileWithIno(lockPath: string, payload: string): bigint | null {
  try {
    const fd = fs.openSync(lockPath, 'wx');
    let ino = 0n;
    try {
      fs.writeFileSync(fd, payload, 'utf8');
      try {
        ino = fs.fstatSync(fd, { bigint: true }).ino;
      } catch {
        ino = 0n;
      }
    } catch (writeErr) {
      fs.closeSync(fd);
      try { fs.rmSync(lockPath, { force: true }); } catch {}
      throw writeErr;
    }
    fs.closeSync(fd);
    return ino;
  } catch (err) {
    const code = err && typeof err === 'object' ? (err as NodeJS.ErrnoException).code : undefined;
    if (code === 'EEXIST') return null;
    throw err;
  }
}

function tryCreateLockFile(lockPath: string, payload: string): boolean {
  return tryCreateLockFileWithIno(lockPath, payload) !== null;
}

function acquireReclaimGuard(reclaimPath: string, reclaimStaleMs: number): (() => void) | null {
  const token = `${process.pid}:${randomUUID()}\n`;
  const makeReleaser = (expectedIno: bigint) => () => {
    try {
      const currentStat = fs.statSync(reclaimPath, { bigint: true });
      const inodeMismatch =
        expectedIno !== 0n && currentStat.ino !== 0n && currentStat.ino !== expectedIno;
      if (inodeMismatch) return;
      if (fs.readFileSync(reclaimPath, 'utf8') !== token) return;
      fs.rmSync(reclaimPath, { force: true });
    } catch {
      // Guard already removed or replaced.
    }
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const createdIno = tryCreateLockFileWithIno(reclaimPath, token);
    if (createdIno !== null) {
      return makeReleaser(createdIno);
    }
    try {
      const stat = fs.statSync(reclaimPath, { bigint: true });
      if (attempt === 0 && Date.now() - Number(stat.mtimeMs) >= reclaimStaleMs) {
        const staleReclaim = `${reclaimPath}.${process.pid}.${randomUUID().slice(0, 8)}.stale`;
        try {
          fs.renameSync(reclaimPath, staleReclaim);
          try {
            const movedStat = fs.statSync(staleReclaim, { bigint: true });
            const identityChanged =
              stat.ino !== 0n && movedStat.ino !== 0n && movedStat.ino !== stat.ino;
            if (Date.now() - Number(movedStat.mtimeMs) < reclaimStaleMs || identityChanged) {
              try { fs.linkSync(staleReclaim, reclaimPath); } catch {}
              try { fs.rmSync(staleReclaim, { force: true }); } catch {}
              return null;
            }
          } catch {}
          try { fs.rmSync(staleReclaim, { force: true }); } catch {}
          continue;
        } catch {
          return null;
        }
      }
    } catch {
      if (attempt === 0) continue;
    }
    return null;
  }
  return null;
}

/**
 * Atomically create an exclusive lockfile ('wx'), reclaiming it once if older
 * than `staleMs`. Returns false when another live holder owns the lock.
 */
export function acquireExclusiveLockFile(
  lockPath: string,
  payload: string,
  staleMs: number,
): boolean {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  if (tryCreateLockFile(lockPath, payload)) return true;

  let stat: fs.Stats;
  try {
    stat = fs.statSync(lockPath);
  } catch {
    return tryCreateLockFile(lockPath, payload);
  }
  if (Date.now() - stat.mtimeMs < staleMs) return false;

  // Serialize stale-lock reclamation so two reclaimers cannot rename away a freshly acquired lock.
  const reclaimPath = `${lockPath}.reclaim`;
  const reclaimStaleMs = Math.min(Math.max(staleMs, 1_000), 30_000);
  const releaseReclaimGuard = acquireReclaimGuard(reclaimPath, reclaimStaleMs);
  if (!releaseReclaimGuard) return false;

  try {
    let currentStat: fs.BigIntStats;
    try {
      currentStat = fs.statSync(lockPath, { bigint: true });
    } catch {
      return tryCreateLockFile(lockPath, payload);
    }
    if (Date.now() - Number(currentStat.mtimeMs) < staleMs) return false;

    const tombstone = `${lockPath}.${process.pid}.${randomUUID().slice(0, 8)}.stale`;
    try {
      fs.renameSync(lockPath, tombstone);
    } catch {
      return tryCreateLockFile(lockPath, payload);
    }
    try {
      const movedStat = fs.statSync(tombstone, { bigint: true });
      const identityChanged =
        currentStat.ino !== 0n && movedStat.ino !== 0n && movedStat.ino !== currentStat.ino;
      if (Date.now() - Number(movedStat.mtimeMs) < staleMs || identityChanged) {
        // Another process replaced the lock before our rename; restore without overwriting.
        try { fs.linkSync(tombstone, lockPath); } catch {}
        try { fs.rmSync(tombstone, { force: true }); } catch {}
        return false;
      }
    } catch {}
    try { fs.rmSync(tombstone, { force: true }); } catch {}
    return tryCreateLockFile(lockPath, payload);
  } finally {
    releaseReclaimGuard();
  }
}
