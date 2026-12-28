#!/usr/bin/env node
/**
 * Checks whether the detached live server on 127.0.0.1:3001 matches current git HEAD.
 * Exits non-zero if unreachable or running a stale/mismatched commit.
 */
import { execFileSync } from 'node:child_process';

const HEALTH_URL = process.env.GCC_HEALTH_URL || 'http://127.0.0.1:3001/api/health';

async function main() {
  const headFull = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim().toLowerCase();

  let health;
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) {
      console.error(`Live server returned HTTP ${res.status} from ${HEALTH_URL}`);
      process.exit(1);
    }
    health = await res.json();
  } catch (err) {
    console.error(`Live server unreachable at ${HEALTH_URL}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  if (!health || typeof health !== 'object' || health.ok !== true || health.service !== 'gate-command-center') {
    console.error(`Unexpected health payload from ${HEALTH_URL}`);
    process.exit(1);
  }

  const liveSha = typeof health.gitSha === 'string' ? health.gitSha.trim().toLowerCase() : '';
  const shaMatches =
    liveSha.length >= 7 &&
    (headFull === liveSha || headFull.startsWith(liveSha) || liveSha.startsWith(headFull));

  if (!shaMatches) {
    console.error(
      `Stale live server: running gitSha=${health.gitSha ?? 'unknown'}, HEAD=${headFull.slice(0, 7)} (distServerMtime=${health.distServerMtime ?? 'unknown'})`,
    );
    process.exit(1);
  }

  console.log(
    `Live server matches HEAD (${liveSha}), distServerMtime=${health.distServerMtime ?? 'unknown'}, startedAt=${health.startedAt ?? 'unknown'}`,
  );
}

main();
