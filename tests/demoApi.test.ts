import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  AppBootstrapResponse,
  EnrichedRevisionRow,
  SyncApplyResult,
  SyncPreviewResult,
} from '../server/types.js';
import { handleDemoRequest } from '../src/demo/demoApi.js';

describe('demoApi (in-browser static demo adapter)', () => {
  it('bootstraps demo workspace, supports CRUD + Sample Sync + reset', async () => {
    // Reset to clean deterministic demo workspace first.
    const loaded = await handleDemoRequest<{ loaded: boolean; isDemo: boolean; subjectCount: number }>(
      'POST',
      '/sync/demo/load',
    );
    assert.equal(loaded.loaded, true);
    assert.equal(loaded.isDemo, true);
    assert.equal(loaded.subjectCount, 11);

    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.equal(boot.meta.isDemo, true);
    assert.equal(boot.subjects.length, 11);
    assert.ok(boot.revisions.length >= 8);
    assert.ok(boot.todayPlan && boot.todayPlan.blocks.length >= 1);
    assert.ok(boot.gateGrindSnapshot);

    // Toggle an incomplete lecture to completed.
    const targetSubj = boot.subjects.find((s) =>
      s.chapters.some((ch) => ch.lectures.some((l) => !l.completed)),
    )!;
    const targetCh = targetSubj.chapters.find((ch) => ch.lectures.some((l) => !l.completed))!;
    const targetLec = targetCh.lectures.find((l) => !l.completed)!;
    await handleDemoRequest(
      'PATCH',
      `/curriculum/subjects/${targetSubj.id}/chapters/${targetCh.id}/lectures/${targetLec.id}`,
      { completed: true },
    );

    // Review a due revision row via FSRS.
    const revBefore = await handleDemoRequest<{ rows: EnrichedRevisionRow[] }>('GET', '/revision');
    const dueRow = revBefore.rows[0];
    const reviewed = await handleDemoRequest<{ row: { totalRevisions: number } }>(
      'POST',
      `/revision/${dueRow.id}/review`,
      { confidence: 'high' },
    );
    assert.equal(reviewed.row.totalRevisions, dueRow.totalRevisions + 1);

    // Sample Sync preview & apply flows through real syncDiff engine.
    const preview = await handleDemoRequest<SyncPreviewResult>('POST', '/sync/preview/gategrind', {});
    assert.equal(preview.kind, 'gategrind');
    assert.ok(preview.counts.added + preview.counts.updated > 0);
    const applied = await handleDemoRequest<SyncApplyResult>('POST', '/sync/apply/gategrind', {
      previewId: preview.previewId,
    });
    assert.equal(applied.applied, true);

    // Exports return non-empty CSV/JSON strings.
    const jsonExport = await handleDemoRequest<string>('GET', '/sync/export-json');
    assert.ok(jsonExport.includes('"isDemo": true'));
    const revCsv = await handleDemoRequest<string>('GET', '/revision/export-csv');
    assert.ok(revCsv.startsWith('Subject,Chapter,Stage'));
    const subjCsv = await handleDemoRequest<string>('GET', '/sync/export-csv');
    assert.ok(subjCsv.startsWith('Code,Subject,Lectures Done'));

    // Settings canary response matches GateGrindSyncCard contract.
    const canary = await handleDemoRequest<{
      healthy: boolean;
      checks: Array<{ name: string; ok: boolean; detail: string }>;
      driftWarnings: string[];
    }>('GET', '/sync/gategrind/canary');
    assert.equal(canary.healthy, true);
    assert.ok(Array.isArray(canary.checks) && canary.checks.length >= 4);
    assert.deepEqual(canary.driftWarnings, []);

    // Local-only updater endpoint reports no update cleanly; token endpoint shows friendly notice.
    const updateCheck = await handleDemoRequest<{ updateAvailable: boolean }>(
      'GET',
      '/settings/update-check',
    );
    assert.equal(updateCheck.updateAvailable, false);
    await assert.rejects(
      () => handleDemoRequest('POST', '/ticktick/token', { token: 'fake-token-12345' }),
      /Demo Mode/i,
    );
  });
});
