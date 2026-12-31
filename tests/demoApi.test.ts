import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../server/services/dateUtils.js';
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
    assert.equal(loaded.subjectCount, 12);

    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.equal(boot.meta.isDemo, true);
    assert.equal(boot.subjects.length, 12);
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
    assert.ok(revCsv.startsWith('Subject,Chapter,Days Since Revision,Stage'));
    const revTsv = await handleDemoRequest<string>('GET', '/revision/export-csv?format=tsv');
    assert.ok(revTsv.startsWith('Subject\tChapter\tDays Since Revision\tStage'));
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

  it('covers demo-routes bug-hunter regression fixes', async () => {
    await handleDemoRequest('POST', '/sync/demo/load');
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');

    // BUG-1: Confidence-only PATCH updates completed revision block and revision row.
    const revBlock = boot.todayPlan!.blocks.find((blk) => blk.type === 'revision');
    if (revBlock) {
      await handleDemoRequest('PATCH', `/timetable/days/${boot.today}/blocks/${revBlock.id}`, {
        status: 'completed',
      });
      const updated = await handleDemoRequest<{ block: { confidence?: string } }>(
        'PATCH',
        `/timetable/days/${boot.today}/blocks/${revBlock.id}`,
        { confidence: 'low' },
      );
      assert.equal(updated.block.confidence, 'low');
    }

    // BUG-2: Marking a block 'skipped' does not overwrite matching block on another day to 'skipped'.
    const lecSubj = boot.subjects.find((s) =>
      s.chapters.some((c) => c.lectures.some((l) => !l.completed)),
    )!;
    const lecCh = lecSubj.chapters.find((c) => c.lectures.some((l) => !l.completed))!;
    const lec = lecCh.lectures.find((l) => !l.completed)!;
    const day1 = boot.futurePlans[0].date;
    const day2 = boot.futurePlans[1].date;
    const b1 = await handleDemoRequest<{ block: { id: string } }>(
      'POST',
      `/timetable/days/${day1}/blocks`,
      { type: 'lecture', subjectId: lecSubj.id, chapterId: lecCh.id, lectureId: lec.id },
    );
    await handleDemoRequest(
      'POST',
      `/timetable/days/${day2}/blocks`,
      { type: 'lecture', subjectId: lecSubj.id, chapterId: lecCh.id, lectureId: lec.id },
    );
    await handleDemoRequest('PATCH', `/timetable/days/${day1}/blocks/${b1.block.id}`, {
      status: 'skipped',
    });
    const afterSkip = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const day2Block = afterSkip.futurePlans
      .find((p) => p.date === day2)!
      .blocks.find((blk) => blk.lectureId === lec.id)!;
    assert.equal(day2Block.status, 'pending');

    // BUG-4: Planned test PATCH persists title, kind, plannedDate, and syllabus.
    const testSubj = boot.subjects[0];
    const createdTest = await handleDemoRequest<{ test: { id: string } }>(
      'POST',
      `/curriculum/subjects/${testSubj.id}/planned-tests`,
      { title: 'Initial Test', kind: 'weekly', plannedDate: '2026-12-30', syllabus: 'Ch 1' },
    );
    const patchedTest = await handleDemoRequest<{
      test: { title: string; kind: string; plannedDate: string; syllabus: string };
    }>(
      'PATCH',
      `/curriculum/subjects/${testSubj.id}/planned-tests/${createdTest.test.id}`,
      { title: 'Updated Test', kind: 'full_syllabus', plannedDate: '2027-01-10', syllabus: 'All' },
    );
    assert.equal(patchedTest.test.title, 'Updated Test');
    assert.equal(patchedTest.test.kind, 'full_syllabus');
    assert.equal(patchedTest.test.plannedDate, '2027-01-10');
    assert.equal(patchedTest.test.syllabus, 'All');

    // BUG-5: DPP PATCH persists metadata fields sent by CurriculumView.
    const createdDpp = await handleDemoRequest<{ dpp: { id: string } }>(
      'POST',
      `/curriculum/subjects/${testSubj.id}/dpps`,
      { title: 'DPP 1', estimatedMinutes: 30 },
    );
    const patchedDpp = await handleDemoRequest<{
      dpp: { chapterTag?: string; plannedDate?: string; syllabus?: string; questionCount?: number; notes?: string };
    }>('PATCH', `/curriculum/subjects/${testSubj.id}/dpps/${createdDpp.dpp.id}`, {
      chapterTag: 'Graphs',
      plannedDate: '2027-01-05',
      syllabus: 'BFS/DFS',
      questionCount: 15,
      notes: 'Focus on edge cases',
    });
    assert.equal(patchedDpp.dpp.chapterTag, 'Graphs');
    assert.equal(patchedDpp.dpp.plannedDate, '2027-01-05');
    assert.equal(patchedDpp.dpp.syllabus, 'BFS/DFS');
    assert.equal(patchedDpp.dpp.questionCount, 15);
    assert.equal(patchedDpp.dpp.notes, 'Focus on edge cases');

    // BUG-6 & BUG-8: Completing last lecture auto-enrolls revision; deleting it clears flag.
    const createdCh = await handleDemoRequest<{ chapter: { id: string } }>(
      'POST',
      `/curriculum/subjects/${testSubj.id}/chapters`,
      { title: 'Auto Enroll Test Chapter' },
    );
    const createdLec = await handleDemoRequest<{ lecture: { id: string } }>(
      'POST',
      `/curriculum/subjects/${testSubj.id}/chapters/${createdCh.chapter.id}/lectures`,
      { title: 'Only Lecture', durationMinutes: 45 },
    );
    const lecDone = await handleDemoRequest<{ autoAddedRevision: boolean }>(
      'PATCH',
      `/curriculum/subjects/${testSubj.id}/chapters/${createdCh.chapter.id}/lectures/${createdLec.lecture.id}`,
      { completed: true },
    );
    assert.equal(lecDone.autoAddedRevision, true);
    const revsAfterAdd = await handleDemoRequest<{ rows: EnrichedRevisionRow[] }>('GET', '/revision');
    const autoRow = revsAfterAdd.rows.find((r) => r.chapterId === createdCh.chapter.id)!;
    assert.ok(autoRow);
    await handleDemoRequest('DELETE', `/revision/${autoRow.id}`);
    const afterDelRev = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const chAfterDel = afterDelRev.subjects
      .find((s) => s.id === testSubj.id)!
      .chapters.find((c) => c.id === createdCh.chapter.id)!;
    assert.equal(chAfterDel.autoAddedToRevision, false);

    // BUG-7: PYQ POST rejects NaN and supports negative adjustment counts.
    await assert.rejects(
      () => handleDemoRequest('POST', `/curriculum/subjects/${testSubj.id}/pyqs`, { count: 'abc' }),
      /PYQ count/i,
    );
    const beforePyq = afterDelRev.subjects.find((s) => s.id === testSubj.id)!.pyqSolved;
    await handleDemoRequest('POST', `/curriculum/subjects/${testSubj.id}/pyqs`, { count: 5 });
    const dec = await handleDemoRequest<{ subject: { pyqSolved: number } }>(
      'POST',
      `/curriculum/subjects/${testSubj.id}/pyqs`,
      { count: -2 },
    );
    assert.equal(dec.subject.pyqSolved, beforePyq + 3);

    // BUG-9 & BUG-13: Revision review validates inputs; historyDateUpdate propagates lastRevisedDate.
    const targetRev = revsAfterAdd.rows.find((r) => r.id !== autoRow.id)!;
    await assert.rejects(
      () => handleDemoRequest('POST', `/revision/${targetRev.id}/review`, { confidence: 'invalid' }),
      /Confidence/i,
    );
    await assert.rejects(
      () => handleDemoRequest('POST', `/revision/${targetRev.id}/review`, { confidence: 'high', date: 'bad-date' }),
      /YYYY-MM-DD/i,
    );
    await handleDemoRequest('POST', `/revision/${targetRev.id}/review`, {
      confidence: 'high',
      date: '2026-12-20',
    });
    const revHistAfter = await handleDemoRequest<{ rows: EnrichedRevisionRow[] }>('GET', '/revision');
    const revRow = revHistAfter.rows.find((r) => r.id === targetRev.id)!;
    const lastIdx = revRow.history.length - 1;
    const patchedRev = await handleDemoRequest<{ row: EnrichedRevisionRow }>(
      'PATCH',
      `/revision/${targetRev.id}`,
      { historyDateUpdate: { index: lastIdx, date: '2026-12-22' } },
    );
    assert.equal(patchedRev.row.lastRevisedDate, '2026-12-22');
    assert.equal(typeof patchedRev.row.daysSinceRevision, 'number');

    // BUG-14, BUG-15, BUG-16, BUG-19: Sync audit dedupe, preview mode, reset clears previews, key delete returns status.
    const auditBefore = await handleDemoRequest<{ entries: unknown[] }>('GET', '/sync/audit');
    const previewRes = await handleDemoRequest<{ synced: boolean; autoApplied: boolean; preview: SyncPreviewResult }>(
      'POST',
      '/sync/gategrind/pull',
      { mode: 'preview' },
    );
    assert.equal(previewRes.synced, true);
    assert.equal(previewRes.autoApplied, false);
    assert.ok(previewRes.preview.previewId);

    const pullRes = await handleDemoRequest<{ synced: boolean; autoApplied: boolean; preview: SyncPreviewResult }>(
      'POST',
      '/sync/gategrind/pull',
    );
    assert.equal(pullRes.synced, true);
    assert.equal(pullRes.autoApplied, true);
    assert.ok(pullRes.preview);
    const auditAfter = await handleDemoRequest<{ entries: unknown[] }>('GET', '/sync/audit');
    assert.equal(auditAfter.entries.length, Math.min(40, auditBefore.entries.length + 1));

    const delKey = await handleDemoRequest<{ ok: boolean; status: { configured: boolean } }>(
      'DELETE',
      '/sync/gategrind/key',
    );
    assert.equal(delKey.ok, true);
    assert.equal(delKey.status.configured, false);

    await handleDemoRequest('POST', '/sync/demo/wipe');
    const pendingAfterWipe = await handleDemoRequest<{ previews: unknown[] }>('GET', '/sync/pending-previews');
    assert.equal(pendingAfterWipe.previews.length, 0);

    // BUG-17: Malformed percent-encoding yields 400 DemoHttpError instead of URIError.
    await assert.rejects(
      () => handleDemoRequest('GET', '/revision/%E0%A4%A'),
      /Malformed URL path segment/i,
    );

    // BUG-18: Invalid dates on ticktick focus/clock fall back cleanly; assign rejects invalid date.
    const focusRes = await handleDemoRequest<{ date: string }>('GET', '/ticktick/focus?date=not-a-date');
    assert.match(focusRes.date, /^\d{4}-\d{2}-\d{2}$/);
    const clockRes = await handleDemoRequest<{ date: string }>('GET', '/ticktick/clock?date=not-a-date');
    assert.match(clockRes.date, /^\d{4}-\d{2}-\d{2}$/);
    await assert.rejects(
      () => handleDemoRequest('POST', '/ticktick/assign', { sessionId: 'x', date: 'bad-date' }),
      /YYYY-MM-DD/i,
    );
  });

  it('matches server timetable horizon, reopen freeze, manual pin dedupe, and seed-subjects code dedupe', async () => {
    await handleDemoRequest('POST', '/sync/demo/load');
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');

    // Recalculate returns 13 future days (14 total including today).
    const recalc = await handleDemoRequest<{ futurePlans: Array<{ date: string }> }>(
      'POST',
      '/timetable/recalculate',
    );
    assert.equal(recalc.futurePlans.length, 13);

    // Pinning tomorrow's lecture onto today removes the duplicate from tomorrow.
    const tomorrow = boot.futurePlans[0];
    const tomorrowLec = tomorrow.blocks.find((blk) => blk.type === 'lecture' && blk.lectureId && blk.chapterId);
    if (tomorrowLec) {
      await handleDemoRequest('POST', `/timetable/days/${boot.today}/blocks`, {
        type: 'lecture',
        subjectId: tomorrowLec.subjectId,
        chapterId: tomorrowLec.chapterId,
        lectureId: tomorrowLec.lectureId,
      });
      const afterPin = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
      const nextTomorrow = afterPin.futurePlans.find((p) => p.date === tomorrow.date)!;
      assert.ok(
        !nextTomorrow.blocks.some((blk) => blk.lectureId === tomorrowLec.lectureId && blk.status === 'pending'),
        'Pinning tomorrow lecture onto today must drop pending duplicate on tomorrow',
      );
    }

    // Reopening a past closed day preserves Frozen Today's block list.
    const pastBoot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const pastDay = addDays(pastBoot.today, -1);
    const closedPast = await handleDemoRequest<{ closedDate: string }>('POST', '/timetable/close-day', {
      date: pastDay,
    });
    assert.equal(closedPast.closedDate, pastDay);
    const todayBeforeReopen = pastBoot.todayPlan!.blocks.map((blk) => blk.id);
    await handleDemoRequest('POST', `/timetable/days/${pastDay}/reopen`);
    const afterReopen = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.deepEqual(
      afterReopen.todayPlan!.blocks.map((blk) => blk.id),
      todayBeforeReopen,
    );

    // Demo seed-subjects skips template subjects whose code already exists with a different id.
    await handleDemoRequest('POST', '/sync/demo/wipe');
    await handleDemoRequest('POST', '/curriculum/subjects', { name: 'Operating Systems Custom', code: 'OS' });
    const tpl = await handleDemoRequest<{ subjects: Array<{ id: string; code: string }> }>(
      'GET',
      '/sync/subjects-template',
    );
    const osTpl = tpl.subjects.find((s) => s.code.toUpperCase() === 'OS')!;
    assert.ok(osTpl, 'Template must contain an OS subject');
    const seeded = await handleDemoRequest<{ addedSubjects: number; skippedSubjects: number }>(
      'POST',
      '/sync/seed-subjects',
      { subjectIds: [osTpl.id] },
    );
    assert.equal(seeded.addedSubjects, 0);
    assert.equal(seeded.skippedSubjects, 1);
  });

  it('covers 2026-12-30 demo-routes bug-hunter fixes (BUG-1..BUG-11, keeping BUG-12)', async () => {
    await handleDemoRequest('POST', '/sync/demo/load');
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const subj = boot.subjects[0];
    const ch = subj.chapters[0];

    // BUG-1: POST /dpps persists chapterTag, questionCount, plannedDate, syllabus & rejects empty/bad fields.
    await assert.rejects(
      () => handleDemoRequest('POST', `/curriculum/subjects/${subj.id}/dpps`, { title: '   ' }),
      /DPP title is required/i,
    );
    const createdDpp = await handleDemoRequest<{
      dpp: { id: string; chapterTag?: string; questionCount?: number; plannedDate?: string; syllabus?: string };
    }>('POST', `/curriculum/subjects/${subj.id}/dpps`, {
      title: 'DPP Metadata Test',
      chapterTag: 'Sorting',
      questionCount: 18,
      plannedDate: '2027-01-12',
      syllabus: 'QuickSort, MergeSort',
      estimatedMinutes: 35,
    });
    assert.equal(createdDpp.dpp.chapterTag, 'Sorting');
    assert.equal(createdDpp.dpp.questionCount, 18);
    assert.equal(createdDpp.dpp.plannedDate, '2027-01-12');
    assert.equal(createdDpp.dpp.syllabus, 'QuickSort, MergeSort');

    // BUG-6: POST /lectures allows 5-min duration, persists notes/plannedDate, rejects empty title / NaN duration.
    await assert.rejects(
      () => handleDemoRequest('POST', `/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, { title: '  ' }),
      /Lecture title is required/i,
    );
    await assert.rejects(
      () =>
        handleDemoRequest('POST', `/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, {
          title: 'Bad Duration',
          durationMinutes: 'abc',
        }),
      /durationMinutes/i,
    );
    const shortLec = await handleDemoRequest<{
      lecture: { id: string; durationMinutes: number; notes?: string; plannedDate?: string };
    }>('POST', `/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, {
      title: 'Short Recap',
      durationMinutes: 5,
      notes: 'Quick review',
      plannedDate: '2027-01-15',
    });
    assert.equal(shortLec.lecture.durationMinutes, 5);
    assert.equal(shortLec.lecture.notes, 'Quick review');
    assert.equal(shortLec.lecture.plannedDate, '2027-01-15');

    // BUG-8: PATCH /subjects rejects NaN numeric fields and invalid accent values are ignored.
    await assert.rejects(
      () => handleDemoRequest('PATCH', `/curriculum/subjects/${subj.id}`, { pyqTarget: 'abc' }),
      /finite numbers/i,
    );
    await assert.rejects(
      () => handleDemoRequest('PATCH', `/curriculum/subjects/${subj.id}`, { pyqAccuracyPct: 'bad' }),
      /finite numbers/i,
    );
    const origAccent = subj.accent;
    const patchedSubj = await handleDemoRequest<{ subject: { accent: string } }>(
      'PATCH',
      `/curriculum/subjects/${subj.id}`,
      { accent: 'neon-pink' },
    );
    assert.equal(patchedSubj.subject.accent, origAccent);

    // BUG-11: PATCH /plan rejects non-object sections and deduplicates chapterIds.
    await assert.rejects(
      () => handleDemoRequest('PATCH', `/curriculum/subjects/${subj.id}/plan`, { sections: [null] }),
      /must be an object/i,
    );
    const patchedPlan = await handleDemoRequest<{ subject: { planSections?: Array<{ id: string; chapterIds: string[] }> } }>(
      'PATCH',
      `/curriculum/subjects/${subj.id}/plan`,
      { sections: [{ id: ' sec-dedupe ', label: 'Core', targetHours: 10, chapterIds: [ch.id, ch.id] }] },
    );
    const addedSec = patchedPlan.subject.planSections?.find((s) => s.id === 'sec-dedupe');
    assert.ok(addedSec);
    assert.deepEqual(addedSec.chapterIds, [ch.id]);

    // BUG-2 & BUG-7: PATCH /timetable/goal clears targetDate on hours_per_day and validates targetDays/subjectTargetDates.
    await assert.rejects(
      () => handleDemoRequest('PATCH', '/timetable/goal', { targetDays: Number.NaN }),
      /targetDays/i,
    );
    await assert.rejects(
      () => handleDemoRequest('PATCH', '/timetable/goal', { subjectTargetDates: ['bad'] }),
      /object map/i,
    );
    await handleDemoRequest('PATCH', '/timetable/goal', { mode: 'active_in_days', targetDays: 30 });
    const clearedGoal = await handleDemoRequest<{ settings: { timetableGoal?: { mode: string; targetDate?: string }; subjectTargetDates?: Record<string, string> } }>(
      'PATCH',
      '/timetable/goal',
      { mode: 'hours_per_day', subjectTargetDates: { 'nonexistent-subj': '2027-02-01', [subj.id]: 'not-a-date' } },
    );
    assert.equal(clearedGoal.settings.timetableGoal?.targetDate, undefined);
    assert.equal(clearedGoal.settings.subjectTargetDates?.['nonexistent-subj'], undefined);
    assert.notEqual(clearedGoal.settings.subjectTargetDates?.[subj.id], 'not-a-date');

    // BUG-5: DELETE block recalculates future plans so a removed pending lecture is rescheduled forward.
    const removableLec = boot.todayPlan!.blocks.find((blk) => blk.status !== 'completed' && blk.type === 'lecture' && blk.lectureId);
    if (removableLec) {
      await handleDemoRequest('DELETE', `/timetable/days/${boot.today}/blocks/${removableLec.id}`);
      const afterDel = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
      assert.equal(afterDel.futurePlans.length, 13);
      assert.ok(
        afterDel.futurePlans.some((p) => p.blocks.some((blk) => blk.lectureId === removableLec.lectureId)),
        'Removed pending lecture should be rescheduled into futurePlans after DELETE',
      );
    }

    // BUG-4: sync preview/apply validate user-supplied payloads (while empty {} still runs sample sync).
    await assert.rejects(
      () => handleDemoRequest('POST', '/sync/preview/gategrind', { subjects: [null] }),
      /object|subject|invalid/i,
    );
    await assert.rejects(
      () =>
        handleDemoRequest('POST', '/sync/preview/gategrind', {
          subjects: [{ name: 'OS', pyqSolved: 1 }],
          accessToken: 'secret-token-value',
        }),
      /forbidden|credential/i,
    );
    await assert.rejects(
      () => handleDemoRequest('POST', '/sync/apply/gategrind', { payload: { subjects: [null] } }),
      /object|subject|invalid/i,
    );
    const samplePreview = await handleDemoRequest<SyncPreviewResult>('POST', '/sync/preview/gategrind', {});
    assert.equal(samplePreview.kind, 'gategrind');

    // BUG-9: POST /revision validates stageIndex, confidence, and date fields.
    await assert.rejects(
      () => handleDemoRequest('POST', '/revision', { chapterTitle: 'OS', stageIndex: 'bad' }),
      /stageIndex/i,
    );
    await assert.rejects(
      () => handleDemoRequest('POST', '/revision', { chapterTitle: 'OS', date: 'not-a-date' }),
      /YYYY-MM-DD/i,
    );
    await assert.rejects(
      () => handleDemoRequest('POST', '/revision', { chapterTitle: 'OS', confidence: 'extreme' }),
      /Confidence/i,
    );

    // BUG-10: POST /revision/restore rejects malformed history entries and drops out-of-range fsrs values.
    await assert.rejects(
      () =>
        handleDemoRequest('POST', '/revision/restore', {
          id: 'rev-bad-hist',
          chapterTitle: 'OS',
          lastRevisedDate: '2026-12-20',
          history: [null],
        }),
      /history entry/i,
    );
    const restoredBounds = await handleDemoRequest<{ row: { fsrs?: unknown } }>('POST', '/revision/restore', {
      id: 'rev-bad-fsrs',
      chapterTitle: 'OS',
      lastRevisedDate: '2026-12-20',
      fsrs: { stability: 99999, difficulty: 999, reps: 1, lapses: 0, desiredRetention: 0.9 },
    });
    assert.equal(restoredBounds.row.fsrs, undefined);

    // BUG-12 intentionally kept as is: export-csv returns subjects summary CSV.
    const csv = await handleDemoRequest<string>('GET', '/sync/export-csv?scope=revisions');
    assert.ok(csv.startsWith('Code,Subject,Lectures Done'));
  });

  it('supports personal browser workspace wipe (onboarding open) and JSON restore', async () => {
    await handleDemoRequest('POST', '/sync/demo/load');
    const exportedJson = await handleDemoRequest<string>('GET', '/sync/export-json');
    const snapshot = JSON.parse(exportedJson) as Record<string, unknown>;

    const wiped = await handleDemoRequest<{ wiped: boolean; isDemo: boolean; subjectCount: number }>(
      'POST',
      '/sync/demo/wipe',
    );
    assert.equal(wiped.wiped, true);
    assert.equal(wiped.isDemo, false);
    assert.equal(wiped.subjectCount, 0);

    const afterWipe = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.equal(afterWipe.meta.isDemo, false);
    assert.equal(afterWipe.meta.setupDismissed, false);

    // Disk filename restore stays local-only in browser mode.
    await assert.rejects(
      () => handleDemoRequest('POST', '/sync/restore', { filename: 'backup.json' }),
      /local installs/i,
    );

    // Invalid payload is rejected cleanly.
    await assert.rejects(
      () => handleDemoRequest('POST', '/sync/restore', { data: { broken: true } }),
      /Invalid GateTrack JSON/i,
    );

    // Full JSON backup restores state cleanly.
    const restored = await handleDemoRequest<{
      restored: boolean;
      isDemo: boolean;
      subjectsCount: number;
    }>('POST', '/sync/restore', { data: snapshot });
    assert.equal(restored.restored, true);
    assert.ok(restored.subjectsCount > 0);
  });
});
