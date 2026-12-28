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

  it('matches server contracts for audit-fixed demo routes', async () => {
    await handleDemoRequest('POST', '/sync/demo/load');
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');

    // 1. Revision restore accepts row directly and historyDateUpdate persists.
    const revBefore = await handleDemoRequest<{ rows: EnrichedRevisionRow[] }>('GET', '/revision');
    const victim = revBefore.rows.find((r) => r.history.length > 0) ?? revBefore.rows[0];
    await handleDemoRequest('DELETE', `/revision/${victim.id}`);
    const restored = await handleDemoRequest<{ row: EnrichedRevisionRow }>('POST', '/revision/restore', victim);
    assert.equal(restored.row.id, victim.id);
    if (victim.history.length > 0) {
      const updated = await handleDemoRequest<{ row: EnrichedRevisionRow }>('PATCH', `/revision/${victim.id}`, {
        historyDateUpdate: { index: 0, date: '2026-01-15' },
      });
      assert.equal(updated.row.history[0].date, '2026-01-15');
    }

    // 2. Defer reads `toDate` instead of `targetDate`.
    const deferBlock = boot.todayPlan!.blocks.find(
      (blk) => blk.status !== 'completed' && (blk.type === 'lecture' || blk.type === 'dpp' || blk.type === 'revision' || blk.type === 'test'),
    )!;
    const targetDay = boot.futurePlans[2].date;
    const deferred = await handleDemoRequest<{ toPlan: { date: string; blocks: Array<{ title: string }> } }>(
      'POST',
      `/timetable/days/${boot.today}/blocks/${deferBlock.id}/defer`,
      { toDate: targetDay },
    );
    assert.equal(deferred.toPlan.date, targetDay);
    assert.ok(deferred.toPlan.blocks.some((blk) => blk.title === deferBlock.title));

    // 3. List mapping updates subjectId.
    const list = boot.gateGrindSnapshot!.lists[0];
    const targetSubj = boot.subjects[0];
    const mapped = await handleDemoRequest<{ list: { subjectId?: string; subjectName?: string } }>(
      'PATCH',
      `/sync/gategrind/lists/${encodeURIComponent(list.id)}`,
      { subjectId: targetSubj.id },
    );
    assert.equal(mapped.list.subjectId, targetSubj.id);
    assert.equal(mapped.list.subjectName, targetSubj.name);

    // 4. Stopwatch rejects <60s, deduplicates retries, and reports exceedsSixHours.
    await assert.rejects(
      () =>
        handleDemoRequest('POST', '/ticktick/study-sessions', {
          startTime: '2026-12-20T10:00:00.000Z',
          endTime: '2026-12-20T10:00:30.000Z',
          title: 'Too short',
        }),
      /60 seconds/i,
    );
    const swPayload = {
      startTime: '2026-12-20T04:00:00.000Z',
      endTime: '2026-12-20T11:00:00.000Z',
      title: 'Long Marathon',
    };
    const sw1 = await handleDemoRequest<{ session: { id: string }; exceedsSixHours: boolean }>(
      'POST',
      '/ticktick/study-sessions',
      swPayload,
    );
    const sw2 = await handleDemoRequest<{ session: { id: string }; exceedsSixHours: boolean }>(
      'POST',
      '/ticktick/study-sessions',
      swPayload,
    );
    assert.equal(sw1.exceedsSixHours, true);
    assert.equal(sw2.session.id, sw1.session.id);

    // 5. Settings validates numeric bounds and keeps 13 future days (14 total).
    await assert.rejects(
      () => handleDemoRequest('PATCH', '/settings', { weekdayCapacityMinutes: 5 }),
      /weekdayCapacityMinutes/i,
    );
    await handleDemoRequest('PATCH', '/settings', { weekdayCapacityMinutes: 300 });
    const afterSettings = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.equal(afterSettings.futurePlans.length, 13);

    // 6. Curriculum chapter rename/delete & subject delete prune timetable blocks.
    const subj = boot.subjects[0];
    const ch = subj.chapters[0];
    const renamed = await handleDemoRequest<{ chapter: { title: string } }>(
      'PATCH',
      `/curriculum/subjects/${subj.id}/chapters/${ch.id}`,
      { title: 'Renamed Chapter' },
    );
    assert.equal(renamed.chapter.title, 'Renamed Chapter');
    const sourceUpdated = await handleDemoRequest<{ subject: { sourceBinding?: { kind: string } } }>(
      'PATCH',
      `/curriculum/subjects/${subj.id}/source`,
      { kind: 'khazana', facultyName: 'Test Faculty' },
    );
    assert.equal(sourceUpdated.subject.sourceBinding?.kind, 'khazana');
    await handleDemoRequest('DELETE', `/curriculum/subjects/${subj.id}/chapters/${ch.id}`);
    const afterSubjDel = await handleDemoRequest<{ deleted: boolean }>('DELETE', `/curriculum/subjects/${subj.id}`);
    assert.equal(afterSubjDel.deleted, true);
    const afterDelBoot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.ok(!afterDelBoot.todayPlan!.blocks.some((blk) => blk.subjectId === subj.id));
    assert.ok(!(afterDelBoot.settings.activeSubjectIds ?? []).includes(subj.id));
  });
});
