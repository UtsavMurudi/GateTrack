#!/usr/bin/env node
/**
 * Checks whether the detached live server on 127.0.0.1:3001 matches current git HEAD.
 * Exits non-zero if unreachable or running a stale/mismatched commit.
 */
import { execFileSync } from 'node:child_process';

const HEALTH_URL = process.env.GCC_HEALTH_URL || 'http://127.0.0.1:3001/api/health';

async function main() {
  const headSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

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

  if (health.gitSha !== headSha) {
    console.error(
      `Stale live server: running gitSha=${health.gitSha ?? 'unknown'}, HEAD=${headSha} (distServerMtime=${health.distServerMtime ?? 'unknown'})`,
    );
    process.exit(1);
  }

  console.log(
    `Live server matches HEAD (${headSha}), distServerMtime=${health.distServerMtime ?? 'unknown'}, startedAt=${health.startedAt ?? 'unknown'}`,
  );
}

main();
