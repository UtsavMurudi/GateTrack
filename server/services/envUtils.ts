import fs from 'node:fs';
import path from 'node:path';
import { writeFileDurable } from './fsUtils.js';

export function getEnvFilePath(rootDir?: string): string {
  if (!rootDir && process.env.GCC_ENV_FILE) {
    return path.resolve(process.env.GCC_ENV_FILE);
  }
  return path.join(rootDir ?? process.cwd(), 'server', '.env');
}

export function readEnvValue(key: string, rootDir?: string): string | null {
  const fromEnv = process.env[key];
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const envPath = getEnvFilePath(rootDir);
  if (!fs.existsSync(envPath)) return null;
  const content = fs.readFileSync(envPath, 'utf-8');
  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(.*)\\s*$`);
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(re);
    if (m) {
      const value = m[1].replace(/^['"]|['"]$/g, '').trim();
      if (value) return value;
    }
  }
  return null;
}

/**
 * Safely writes/updates a single-line key in server/.env without touching other entries.
 * Never returns the value.
 */
export function writeEnvValue(key: string, value: string, rootDir?: string): string {
  const clean = value.trim();
  if (/[\r\n]/.test(clean)) {
    throw new Error(`${key} must be a single line with no newline characters.`);
  }
  const envPath = getEnvFilePath(rootDir);
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  const existingLines = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)
    : [];

  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`);
  let updated = false;
  const out = existingLines
    .filter((line) => line.length > 0)
    .map((line) => {
      if (re.test(line)) {
        updated = true;
        return `${key}=${clean}`;
      }
      return line;
    });

  if (!updated) {
    out.push(`${key}=${clean}`);
  }
  writeFileDurable(envPath, `${out.join('\n')}\n`, { mode: 0o600 });
  process.env[key] = clean;
  return envPath;
}

/**
 * Safely removes a key from server/.env and process.env without touching other entries.
 */
export function deleteEnvValue(key: string, rootDir?: string): void {
  delete process.env[key];
  const envPath = getEnvFilePath(rootDir);
  if (!fs.existsSync(envPath)) return;
  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`);
  const lines = fs
    .readFileSync(envPath, 'utf-8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0 && !re.test(line));
  writeFileDurable(envPath, lines.length > 0 ? `${lines.join('\n')}\n` : '', {
    mode: 0o600,
  });
}
