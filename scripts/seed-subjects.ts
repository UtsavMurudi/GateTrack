import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackup, getDatabase, loadDatabase, mutateDatabase } from '../server/store.js';
import {
  countNewTemplateSubjects,
  loadSubjectsTemplate,
  mergeSubjectTemplate,
} from '../server/services/subjectSeed.js';

export { mergeSubjectTemplate };

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

function normPath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function main(): Promise<void> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultDataDir = path.resolve(scriptDir, '..', 'server', 'data');
  const targetDataDir = process.env.GCC_DATA_DIR
    ? path.resolve(process.env.GCC_DATA_DIR)
    : defaultDataDir;
  const isDefaultDataDir = normPath(targetDataDir) === normPath(defaultDataDir);

  if (isDefaultDataDir) {
    const port = Number(process.env.PORT || 3001);
    const baseUrl = `http://127.0.0.1:${port}`;
    let liveRunning = false;
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        const health = (await res.json()) as { ok?: unknown; service?: unknown };
        if (health && health.ok === true && health.service === 'gate-command-center') {
          liveRunning = true;
        }
      }
    } catch {
      // Server not reachable; fall back to direct file mutation.
    }
    if (liveRunning) {
      const res = await fetch(`${baseUrl}/api/sync/seed-subjects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(15_000),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(
          typeof body?.error === 'string'
            ? body.error
            : `POST /api/sync/seed-subjects failed (HTTP ${res.status}).`,
        );
      }
      console.log(
        JSON.stringify(
          {
            via: 'api',
            addedSubjects: body.addedSubjects,
            skippedSubjects: body.skippedSubjects,
            totalTemplateSubjects: body.totalTemplateSubjects,
          },
          null,
          2,
        ),
      );
      return;
    }
  }

  const template = loadSubjectsTemplate();

  loadDatabase();
  const pendingAdditions = countNewTemplateSubjects(getDatabase().subjects, template.subjects);
  const backup = pendingAdditions > 0 ? createBackup('pre-subject-seed') : null;
  const result = mutateDatabase((db) => mergeSubjectTemplate(db.subjects, template.subjects));

  console.log(
    JSON.stringify(
      {
        via: 'direct',
        backup: backup?.filename ?? null,
        addedSubjects: result.addedSubjects,
        skippedSubjects: result.skippedSubjects,
        totalTemplateSubjects: template.subjects.length,
      },
      null,
      2,
    ),
  );
}

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
