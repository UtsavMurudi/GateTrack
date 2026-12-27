import type { Subject } from '../server/types.js';
import { loadDatabase } from '../server/store.js';
import {
  indexGateResources,
  parseIncludeList,
  readConfiguredIncludeList,
  readConfiguredResourcesDir,
} from '../server/services/gateResources.js';

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const reindex = args.includes('--reindex');
  const includeArg = args.find((a) => a.startsWith('--include='));
  const dirArg = args.find((a) => a.startsWith('--dir='));

  const sourceDir = dirArg ? dirArg.slice('--dir='.length) : readConfiguredResourcesDir() ?? '';
  const includeEntries = includeArg
    ? parseIncludeList(includeArg.slice('--include='.length))
    : readConfiguredIncludeList();

  let subjects: Subject[] = [];
  try {
    subjects = loadDatabase().subjects;
  } catch {
    subjects = [];
  }

  console.log(`[PYQ Indexer] Mode: ${dryRun ? 'DRY RUN (zero network/writes)' : reindex ? 'REINDEX' : 'INCREMENTAL'}`);
  console.log(`[PYQ Indexer] Source (strictly read-only): ${sourceDir || '(unset)'}`);
  console.log(`[PYQ Indexer] Include allowlist: ${includeEntries.join(' ; ')}`);

  const result = await indexGateResources({
    sourceDir,
    includeEntries,
    subjects,
    dryRun,
    reindex,
    trigger: 'cli',
  });

  if (dryRun) {
    const bySubject = new Map<string, { count: number; bytes: number }>();
    for (const c of result.candidates) {
      const prev = bySubject.get(c.subjectCode) ?? { count: 0, bytes: 0 };
      bySubject.set(c.subjectCode, { count: prev.count + 1, bytes: prev.bytes + c.sizeBytes });
    }
    const skipCounts = new Map<string, number>();
    for (const s of result.skipped) {
      skipCounts.set(s.reason, (skipCounts.get(s.reason) ?? 0) + 1);
    }
    console.log('\nAllowlisted files by subject tag:');
    for (const [code, info] of [...bySubject.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const mb = (info.bytes / (1024 * 1024)).toFixed(1);
      console.log(`  ${code.padEnd(8)} ${String(info.count).padStart(4)} file(s)  ${mb.padStart(6)} MB raw`);
    }
    if (skipCounts.size > 0) {
      console.log('\nSkipped summary:');
      for (const [reason, count] of [...skipCounts.entries()].sort((a, b) => b[1] - a[1])) {
        console.log(`  ${reason.padEnd(26)} ${count}`);
      }
    }
  }

  console.log(`\n[PYQ Indexer] ${result.run.status.toUpperCase()}: ${result.run.message}`);
  if (!dryRun && (result.run.status === 'error' || result.run.status === 'offline')) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[PYQ Indexer] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
