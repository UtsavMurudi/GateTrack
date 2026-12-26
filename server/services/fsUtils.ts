import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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
  const fd = options?.mode !== undefined
    ? fs.openSync(tmpPath, openFlags, options.mode)
    : fs.openSync(tmpPath, openFlags);
  try {
    fs.writeFileSync(fd, content, 'utf-8');
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some Windows virtual filesystems reject fsync on handles; keep atomic rename intact.
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}
