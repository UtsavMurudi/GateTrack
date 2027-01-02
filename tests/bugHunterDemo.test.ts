import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { AppBootstrapResponse, AppDatabase, DayPlan, EnrichedRevisionRow } from '../server/types.js';
import { handleDemoRequest } from '../src/demo/demoApi.js';
import {
  DEMO_STORAGE_KEY,
  clearLastDemoSaveError,
  getDemoDatabase,
  getLastDemoSaveError,
  isValidDemoDatabase,
  onDemoSaveError,
  restoreDemoDatabase,
  saveDemoDatabase,
} from '../src/demo/demoStore.js';
import { DemoHttpError } from '../src/demo/routes/shared.js';

function createMockStorage() {
  const store = new Map<string, string>();
  let setCalls = 0;
  let throwOnSet: Error | null = null;
  const mock: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      setCalls += 1;
      if (throwOnSet) throw throwOnSet;
      store.set(key, value);
    },
  };
  return {
    mock,
    store,
    getSetCalls: () => setCalls,
    resetSetCalls: () => {
      setCalls = 0;
    },
    setThrowOnSet: (err: Error | null) => {
      throwOnSet = err;
    },
  };
}

async function expectDemoStatus(
  fn: () => Promise<unknown>,
  expectedStatus: number,
): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof DemoHttpError, `Expected DemoHttpError, got ${String(err)}`);
    assert.equal(err.status, expectedStatus);
    return true;
  });
}

describe('bug-hunter Batch 6: src/demo regression suite', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let mockStorage: ReturnType<typeof createMockStorage>;

  beforeEach(async () => {
    mockStorage = createMockStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: mockStorage.mock,
    });
    clearLastDemoSaveError();
    await handleDemoRequest('POST', '/sync/demo/load');
  });

  afterEach(() => {
    clearLastDemoSaveError();
    if (originalLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('DMO-C1-001: DELETE /revision/:id prunes revision blocks from unclosed plans and recalculates future', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const revRow = boot.revisions[0];
    const futureDate = boot.futurePlans[0].date;

    await handleDemoRequest('POST', `/timetable/days/${futureDate}/blocks`, {
      type: 'revision',
      subjectId: revRow.subjectId,
      chapterId: revRow.chapterId,
      revisionId: revRow.id,
    });

    const before = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    assert.ok(
      before.futurePlans.some((p) => p.blocks.some((b) => b.revisionId === revRow.id)),
      'expected revision block scheduled on future plan before delete',
    );

    const res = await handleDemoRequest<{ deleted: boolean }>('DELETE', `/revision/${revRow.id}`);
    assert.equal(res.deleted, true);

    const after = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const allUnclosed = [after.todayPlan, ...after.futurePlans].filter((p): p is DayPlan => Boolean(p && !p.closed));
    assert.ok(
      !allUnclosed.some((p) => p.blocks.some((b) => b.revisionId === revRow.id)),
      'expected deleted revision blocks to be pruned from all unclosed plans',
    );
  });

  it('DMO-C1-002: POST /revision/:id/review recalculates future unclosed timetable plans', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const revRes = await handleDemoRequest<{ rows: EnrichedRevisionRow[] }>('GET', '/revision');
    const dueRow = revRes.rows.find((r) => r.isDue) ?? revRes.rows[0];
    assert.ok(dueRow);

    // Put a future revision block for this row on tomorrow's plan
    const tomorrow = boot.futurePlans[0].date;
    await handleDemoRequest('POST', `/timetable/days/${tomorrow}/blocks`, {
      type: 'revision',
      subjectId: dueRow.subjectId,
      chapterId: dueRow.chapterId,
      revisionId: dueRow.id,
    });
    const db = getDemoDatabase();
    const tomorrowPlan = db.timetable[tomorrow];
    const blk = tomorrowPlan.blocks.find((b) => b.revisionId === dueRow.id);
    assert.ok(blk);
    blk.locked = false;
    saveDemoDatabase(db);

    const reviewed = await handleDemoRequest<{ row: EnrichedRevisionRow }>(
      'POST',
      `/revision/${dueRow.id}/review`,
      { confidence: 'high' },
    );
    assert.ok(reviewed.row.nextDueDate > tomorrow, 'expected high-confidence review to push nextDueDate past tomorrow');

    const after = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const updatedTomorrow = after.futurePlans.find((p) => p.date === tomorrow)!;
    assert.ok(
      !updatedTomorrow.blocks.some((b) => b.revisionId === dueRow.id),
      'expected recalculateFutureOnly to remove stale future revision block after review',
    );
  });

  it('DMO-C1-003: POST /curriculum/subjects/:subjectId/rebalance syncs changed lecture durations to scheduled blocks', async () => {
    const db = getDemoDatabase();
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');

    // Find an incomplete lecture block scheduled on today's frozen plan
    const lecBlock = boot.todayPlan!.blocks.find(
      (b) => b.type === 'lecture' && b.status !== 'completed' && b.lectureId,
    );
    assert.ok(lecBlock, 'expected an incomplete lecture block on todayPlan');
    const subj = db.subjects.find((s) => s.id === lecBlock.subjectId)!;
    const ch = subj.chapters.find((c) => c.lectures.some((l) => l.id === lecBlock.lectureId))!;
    const lec = ch.lectures.find((l) => l.id === lecBlock.lectureId)!;

    // Configure a planSection targeting a drastically different total hours
    const targetHours = 500;
    subj.planSections = [
      {
        id: 'sec-test',
        label: 'Test Section',
        targetHours,
        chapterIds: [ch.id],
      },
    ];
    const prevDur = lec.durationMinutes;
    saveDemoDatabase(db);

    const rebalanced = await handleDemoRequest<{ subject: { chapters: Array<{ lectures: Array<{ id: string; durationMinutes: number }> }> } }>(
      'POST',
      `/curriculum/subjects/${subj.id}/rebalance`,
      { confirm: true },
    );
    const updatedLec = rebalanced.subject.chapters
      .flatMap((c) => c.lectures)
      .find((l) => l.id === lec.id)!;
    assert.notEqual(updatedLec.durationMinutes, prevDur);

    const after = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const syncedBlk = after.todayPlan!.blocks.find((b) => b.id === lecBlock.id)!;
    assert.equal(syncedBlk.plannedMinutes, updatedLec.durationMinutes);
  });

  it('DMO-C1-004: POST /curriculum/subjects/:subjectId/pyqs records clamped appliedDelta in pyqLogs', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const subj = boot.subjects[0];
    await handleDemoRequest('PATCH', `/curriculum/subjects/${subj.id}`, { pyqSolved: 5 });

    const res = await handleDemoRequest<{
      log: { count: number };
      subject: { pyqSolved: number };
    }>('POST', `/curriculum/subjects/${subj.id}/pyqs`, { count: -20 });

    assert.equal(res.subject.pyqSolved, 0);
    assert.equal(res.log.count, -5);
  });

  it('DMO-C1-005: POST /curriculum/subjects/:subjectId/planned-tests validates title, plannedDate, and estimatedMinutes', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const subjId = boot.subjects[0].id;

    await expectDemoStatus(
      () => handleDemoRequest('POST', `/curriculum/subjects/${subjId}/planned-tests`, { title: '   ', plannedDate: '2027-02-01' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', `/curriculum/subjects/${subjId}/planned-tests`, { title: 'Mock', plannedDate: 'not-a-date' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', `/curriculum/subjects/${subjId}/planned-tests`, { title: 'Mock', plannedDate: '2027-02-01', estimatedMinutes: 'abc' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', `/curriculum/subjects/${subjId}/planned-tests`, { title: 'Mock', plannedDate: '2027-02-01', estimatedMinutes: 5 }),
      400,
    );

    const created = await handleDemoRequest<{ test: { title: string; plannedDate: string; estimatedMinutes?: number } }>(
      'POST',
      `/curriculum/subjects/${subjId}/planned-tests`,
      { title: 'Valid Mock', plannedDate: '2027-02-01', estimatedMinutes: 120 },
    );
    assert.equal(created.test.title, 'Valid Mock');
    assert.equal(created.test.plannedDate, '2027-02-01');
    assert.equal(created.test.estimatedMinutes, 120);
  });

  it('DMO-C1-006: POST /curriculum/subjects validates pyqTarget and constrains accent', async () => {
    await expectDemoStatus(
      () => handleDemoRequest('POST', '/curriculum/subjects', { name: 'Bad Target', pyqTarget: 'xyz' }),
      400,
    );

    const res = await handleDemoRequest<{ subject: { accent: string; pyqTarget: number } }>(
      'POST',
      '/curriculum/subjects',
      { name: 'Valid Subj', accent: 'neon-pink', pyqTarget: 50 },
    );
    assert.ok(['amber', 'olive', 'cobalt', 'red'].includes(res.subject.accent));
    assert.equal(res.subject.pyqTarget, 50);
  });

  it('DMO-C1-007: PATCH /curriculum/subjects/:subjectId/dpps/:dppId recalculates future plans when completed changes', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const futureDppBlk = boot.futurePlans
      .flatMap((p) => p.blocks.map((b) => ({ date: p.date, block: b })))
      .find(({ block }) => block.type === 'dpp' && block.status !== 'completed' && block.dppId && !block.locked);
    assert.ok(futureDppBlk, 'expected an unlocked incomplete DPP block on a future plan');

    await handleDemoRequest(
      'PATCH',
      `/curriculum/subjects/${futureDppBlk.block.subjectId}/dpps/${futureDppBlk.block.dppId}`,
      { completed: true },
    );

    const after = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const afterFutureBlock = after.futurePlans
      .find((p) => p.date === futureDppBlk.date)!
      .blocks.find((b) => b.dppId === futureDppBlk.block.dppId);
    assert.ok(
      !afterFutureBlock || afterFutureBlock.status === 'completed',
      'expected completed DPP to be removed or marked completed on future plan',
    );
  });

  it('DMO-C1-008: PATCH /curriculum/subjects/:subjectId/planned-tests/:testId recalculates future plans', async () => {
    const createdSubj = await handleDemoRequest<{ subject: { id: string } }>(
      'POST',
      '/curriculum/subjects',
      { name: 'Test Recalc Subject', pyqTarget: 0 },
    );
    const subjId = createdSubj.subject.id;
    await handleDemoRequest('PATCH', '/timetable/goal', {
      includeTests: true,
      includeDpps: false,
      includePyqs: false,
      includeRevisions: false,
      activeSubjectIds: [subjId],
    });
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');

    // Fill today's capacity with an earlier test so Recalc Test lands on a future plan.
    await handleDemoRequest('POST', `/curriculum/subjects/${subjId}/planned-tests`, {
      title: 'Blocker Test',
      plannedDate: boot.futurePlans[0].date,
      estimatedMinutes: 360,
    });
    const created = await handleDemoRequest<{ test: { id: string } }>(
      'POST',
      `/curriculum/subjects/${subjId}/planned-tests`,
      { title: 'Recalc Test', plannedDate: boot.futurePlans[1].date, estimatedMinutes: 90 },
    );

    const before = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const testPlan = before.futurePlans.find((p) => p.blocks.some((b) => b.testId === created.test.id));
    assert.ok(testPlan, 'expected planned test block to be scheduled on a future plan when includeTests=true');

    await handleDemoRequest(
      'PATCH',
      `/curriculum/subjects/${subjId}/planned-tests/${created.test.id}`,
      { completed: true },
    );

    const after = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const updatedBlock = after.futurePlans
      .flatMap((p) => p.blocks)
      .find((b) => b.testId === created.test.id);
    assert.ok(
      !updatedBlock || updatedBlock.status === 'completed',
      'expected completed planned test to be updated/cleared from future plan',
    );
  });

  it('DMO-C1-009: isValidDemoDatabase rejects malformed nested shapes and normalizes optional fields', () => {
    const valid = structuredClone(getDemoDatabase()) as unknown as Record<string, unknown>;
    assert.equal(isValidDemoDatabase(valid), true);

    assert.equal(isValidDemoDatabase({ ...valid, settings: [] }), false);
    assert.equal(isValidDemoDatabase({ ...valid, meta: [] }), false);

    const nullWeights = structuredClone(valid) as unknown as AppDatabase;
    (nullWeights.settings as unknown as Record<string, unknown>).masteryWeights = null;
    assert.equal(isValidDemoDatabase(nullWeights), false);

    const missingDpps = structuredClone(valid) as unknown as AppDatabase;
    delete (missingDpps.subjects[0] as unknown as Record<string, unknown>).dpps;
    assert.equal(isValidDemoDatabase(missingDpps), false);

    const missingChapters = structuredClone(valid) as unknown as AppDatabase;
    delete (missingChapters.subjects[0] as unknown as Record<string, unknown>).chapters;
    assert.equal(isValidDemoDatabase(missingChapters), false);

    const legacy = structuredClone(valid) as unknown as AppDatabase;
    delete (legacy.settings as unknown as Record<string, unknown>).masteryWeights;
    delete (legacy.subjects[0] as unknown as Record<string, unknown>).pyqLogs;
    const restored = restoreDemoDatabase(legacy);
    assert.ok(restored.settings.masteryWeights);
    assert.equal(restored.settings.masteryWeights.lectures, 40);
    assert.deepEqual(restored.subjects[0].pyqLogs, []);
  });

  it('DMO-C1-010: POST /sync/restore does not overwrite DB on failure and commits once on success', async () => {
    const originalSubjects = getDemoDatabase().subjects.length;
    const badBackup = { subjects: [{ id: 'bad', name: 'Bad' }], revisions: [], timetable: {}, settings: {}, meta: { paceHistory: [] } };

    await expectDemoStatus(
      () => handleDemoRequest('POST', '/sync/restore', { data: badBackup }),
      400,
    );
    assert.equal(getDemoDatabase().subjects.length, originalSubjects);

    const validBackup = structuredClone(getDemoDatabase());
    validBackup.timetable = {};
    mockStorage.resetSetCalls();
    const res = await handleDemoRequest<{ restored: boolean }>('POST', '/sync/restore', {
      data: validBackup,
    });
    assert.equal(res.restored, true);
    assert.equal(mockStorage.getSetCalls(), 1, 'expected exactly one saveDemoDatabase commit on restore');
    assert.ok(mockStorage.store.has(DEMO_STORAGE_KEY));
  });

  it('DMO-C1-011: POST /timetable/days/:date/blocks/:blockId/defer validates params.date and b.toDate', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const blk = boot.todayPlan!.blocks[0];
    assert.ok(blk);

    await expectDemoStatus(
      () => handleDemoRequest('POST', `/timetable/days/not-a-date/blocks/${blk.id}/defer`, { toDate: boot.futurePlans[0].date }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', `/timetable/days/${boot.today}/blocks/${blk.id}/defer`, { toDate: 'bad-date' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', `/timetable/days/${boot.today}/blocks/${blk.id}/defer`, {}),
      400,
    );
  });

  it('DMO-C1-012: POST /timetable/close-day validates date, totalActualMinutes, and blockOverrides', async () => {
    await expectDemoStatus(
      () => handleDemoRequest('POST', '/timetable/close-day', { date: '2026-99-99' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', '/timetable/close-day', { totalActualMinutes: -5 }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', '/timetable/close-day', { blockOverrides: 'bad' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', '/timetable/close-day', { blockOverrides: [{ blockId: '' }] }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('POST', '/timetable/close-day', { blockOverrides: [{ blockId: 'b1', completed: 'yes' }] }),
      400,
    );
  });

  it('DMO-C1-013: DELETE /timetable/days/:date/blocks/:blockId validates date and returns { deleted: true, plan }', async () => {
    await expectDemoStatus(
      () => handleDemoRequest('DELETE', '/timetable/days/invalid-date/blocks/b1'),
      400,
    );

    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const targetDay = boot.futurePlans[0];
    const targetBlk = targetDay.blocks[0];
    assert.ok(targetBlk);

    const res = await handleDemoRequest<{ deleted: boolean; plan: DayPlan }>(
      'DELETE',
      `/timetable/days/${targetDay.date}/blocks/${targetBlk.id}`,
    );
    assert.equal(res.deleted, true);
    assert.equal(res.plan.date, targetDay.date);
    assert.ok(!res.plan.blocks.some((b) => b.id === targetBlk.id));
  });

  it('DMO-C1-014: DELETE returns 404 for nonexistent subject, lecture, DPP, and planned test', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const subj = boot.subjects[0];
    const ch = subj.chapters[0];

    await expectDemoStatus(() => handleDemoRequest('DELETE', '/curriculum/subjects/no-such-subj'), 404);
    await expectDemoStatus(
      () => handleDemoRequest('DELETE', `/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures/no-such-lec`),
      404,
    );
    await expectDemoStatus(
      () => handleDemoRequest('DELETE', `/curriculum/subjects/${subj.id}/dpps/no-such-dpp`),
      404,
    );
    await expectDemoStatus(
      () => handleDemoRequest('DELETE', `/curriculum/subjects/${subj.id}/planned-tests/no-such-test`),
      404,
    );
  });

  it('DMO-C1-015: saveDemoDatabase surfaces QuotaExceededError cleanly without crashing reads', () => {
    const errors: Array<string | null> = [];
    const unsubscribe = onDemoSaveError((err) => errors.push(err));
    const db = getDemoDatabase();

    mockStorage.setThrowOnSet(Object.assign(new Error('Storage full'), { name: 'QuotaExceededError' }));
    const ok = saveDemoDatabase(db);
    assert.equal(ok, false);
    assert.match(getLastDemoSaveError() ?? '', /QuotaExceededError/);
    assert.ok(errors.some((e) => e && /QuotaExceededError/.test(e)));
    // Read path remains functional
    assert.ok(getDemoDatabase().subjects.length > 0);

    // Recovery clears error
    mockStorage.setThrowOnSet(null);
    assert.equal(saveDemoDatabase(db), true);
    assert.equal(getLastDemoSaveError(), null);
    unsubscribe();
  });

  it('DMO-C1-016: PATCH /timetable/days/:date/blocks/:blockId preserves original completedAt', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const blk = boot.todayPlan!.blocks.find((b) => b.status !== 'completed');
    assert.ok(blk);

    const first = await handleDemoRequest<{ block: { completedAt?: string } }>(
      'PATCH',
      `/timetable/days/${boot.today}/blocks/${blk.id}`,
      { status: 'completed', actualMinutes: 30 },
    );
    assert.ok(first.block.completedAt);

    // Tiny delay to guarantee timestamp would differ if overwritten
    await new Promise((resolve) => setTimeout(resolve, 10));

    const second = await handleDemoRequest<{ block: { completedAt?: string; actualMinutes?: number } }>(
      'PATCH',
      `/timetable/days/${boot.today}/blocks/${blk.id}`,
      { status: 'completed', actualMinutes: 45 },
    );
    assert.equal(second.block.actualMinutes, 45);
    assert.equal(second.block.completedAt, first.block.completedAt);
  });

  it('DMO-C1-017: PATCH /curriculum/subjects/:subjectId supports order and mockStats and ignores pyqAccuracyPct', async () => {
    const boot = await handleDemoRequest<AppBootstrapResponse>('GET', '/bootstrap');
    const subj = boot.subjects[0];

    await expectDemoStatus(
      () => handleDemoRequest('PATCH', `/curriculum/subjects/${subj.id}`, { mockStats: 'bad' }),
      400,
    );
    await expectDemoStatus(
      () => handleDemoRequest('PATCH', `/curriculum/subjects/${subj.id}`, { mockStats: { completed: 'x', total: 5 } }),
      400,
    );

    const prevAcc = subj.pyqAccuracyPct;
    const res = await handleDemoRequest<{
      subject: {
        order: number;
        mockStats?: { completed: number; total: number; averageScore?: number; lastUpdatedAt?: string };
        pyqAccuracyPct?: number;
      };
    }>('PATCH', `/curriculum/subjects/${subj.id}`, {
      order: 99,
      mockStats: { completed: 3, total: 5, averageScore: 72.5, lastUpdatedAt: '2027-01-01T00:00:00.000Z' },
      pyqAccuracyPct: 12,
    });
    assert.equal(res.subject.order, 99);
    assert.deepEqual(res.subject.mockStats, {
      completed: 3,
      total: 5,
      averageScore: 72.5,
      lastUpdatedAt: '2027-01-01T00:00:00.000Z',
    });
    assert.equal(res.subject.pyqAccuracyPct, prevAcc);
  });

  it('SRV-C4-005 parity: POST /sync/seed-subjects with empty subjectIds adds zero subjects', async () => {
    await handleDemoRequest('POST', '/sync/demo/wipe');
    const emptyRes = await handleDemoRequest<{
      addedSubjects: number;
      skippedSubjects: number;
      totalSubjects: number;
    }>('POST', '/sync/seed-subjects', { subjectIds: [] });
    assert.equal(emptyRes.addedSubjects, 0);
    assert.equal(emptyRes.totalSubjects, 0);

    const blankRes = await handleDemoRequest<{
      addedSubjects: number;
      totalSubjects: number;
    }>('POST', '/sync/seed-subjects', { subjectIds: ['   '] });
    assert.equal(blankRes.addedSubjects, 0);
    assert.equal(blankRes.totalSubjects, 0);
  });
});
