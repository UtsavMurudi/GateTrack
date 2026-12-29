import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function sleepSync(ms: number): void {
  const buf = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buf), 0, 0, ms);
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

    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        fs.renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        const code = err && typeof err === 'object' ? (err as NodeJS.ErrnoException).code : undefined;
        if (!code || !RETRYABLE_RENAME_CODES.has(code) || attempt === maxAttempts - 1) {
          throw err;
        }
        sleepSync(50 * (attempt + 1));
      }
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw err;
  }
}

/**
 * Atomically create an exclusive lockfile ('wx'), reclaiming it once if older
 * than `staleMs`. Returns null when another live holder owns the lock.
 */
export function acquireExclusiveLockFile(
  lockPath: string,
  payload: string,
  staleMs: number,
): boolean {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, payload, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      const code = err && typeof err === 'object' ? (err as NodeJS.ErrnoException).code : undefined;
      if (code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs >= staleMs && attempt === 0) {
          const tombstone = `${lockPath}.${process.pid}.${randomUUID().slice(0, 8)}.stale`;
          try {
            fs.renameSync(lockPath, tombstone);
          } catch {
            continue;
          }
          try {
            const movedStat = fs.statSync(tombstone);
            if (Date.now() - movedStat.mtimeMs < staleMs) {
              // Another process replaced the stale lock before our rename; restore without overwriting.
              try { fs.linkSync(tombstone, lockPath); } catch {}
              try { fs.rmSync(tombstone, { force: true }); } catch {}
              return false;
            }
          } catch {}
          try { fs.rmSync(tombstone, { force: true }); } catch {}
          continue;
        }
      } catch {
        if (attempt === 0) continue;
      }
      return false;
    }
  }
  return false;
}
