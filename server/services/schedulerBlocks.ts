import type { AppDatabase, BlockType, DayPlan, ScheduledBlock } from '../types.js';
import {
  clampPaceFactor,
  computeBlockEffectiveAdjustedMinutes,
  getCapacityForDate,
  getDefaultTestMinutes,
  recomputeDayTotals,
  sumPlanMinutes,
} from './schedulerPace.js';
import { formatPlannedTestMeta } from './schedulerGoals.js';
import { clampDailyChallengeMinutes } from './pyqShared.js';

export function blockIdentityKey(block: ScheduledBlock): string {
  if (block.pyqDailyDate) return `pyq-daily:${block.pyqDailyDate}`;
  if (block.pyqTestId) return `pyq-test:${block.pyqTestId}`;
  if (block.lectureId) return `lecture:${block.lectureId}`;
  if (block.dppId) return `dpp:${block.dppId}`;
  if (block.testId) return `test:${block.testId}`;
  if (block.revisionId) return `revision:${block.revisionId}`;
  return `pyq:${block.subjectId}:${block.title}`;
}

/**
 * Returns block identity keys that are already accounted for on `plan`.
 * Once a day is closed, only completed blocks stay excluded so pending items roll forward.
 */
export function assignedKeysForDay(plan: DayPlan | undefined): Set<string> {
  if (!plan) return new Set();
  const assigned = plan.closed
    ? plan.blocks.filter((b) => b.status === 'completed')
    : plan.blocks;
  return new Set(assigned.map(blockIdentityKey));
}

export function allocateUniqueBlockId(
  dateStr: string,
  subjectCode: string,
  preferredSeq: number,
  usedIds: Set<string>,
): string {
  const code = subjectCode.toLowerCase();
  let seq = preferredSeq;
  let candidate = `blk-${dateStr}-${seq}-${code}`;
  while (usedIds.has(candidate)) {
    seq += 1;
    candidate = `blk-${dateStr}-${seq}-${code}`;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Repairs duplicate block IDs on a plan in place while preserving the first
 * occurrence (completed/locked blocks keep their IDs) and leaving unrelated IDs intact.
 */
export function deduplicatePlanBlockIds(plan: DayPlan): boolean {
  const reservedIds = new Set(plan.blocks.map((b) => b.id));
  const seenIds = new Set<string>();
  let changed = false;
  for (let i = 0; i < plan.blocks.length; i += 1) {
    const block = plan.blocks[i];
    if (!seenIds.has(block.id)) {
      seenIds.add(block.id);
      continue;
    }
    block.id = allocateUniqueBlockId(plan.date, block.subjectCode, i + 1, reservedIds);
    seenIds.add(block.id);
    changed = true;
  }
  return changed;
}

/**
 * Mirrors status/timing changes from Curriculum or Timetable onto every matching
 * block in unclosed day plans (keeping permanently closed past days frozen).
 */
export function syncBlocksForEntity(
  db: AppDatabase,
  match: { lectureId?: string; dppId?: string; testId?: string },
  updates: {
    status?: ScheduledBlock['status'];
    completedAt?: string | undefined;
    actualMinutes?: number | null;
    plannedMinutes?: number;
  },
): DayPlan[] {
  if (!match.lectureId && !match.dppId && !match.testId) return [];
  const paceFactor = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const touched: DayPlan[] = [];

  for (const plan of Object.values(db.timetable)) {
    if (plan.closed) continue;
    let planChanged = false;
    for (const blk of plan.blocks) {
      const isMatch =
        (match.lectureId && blk.lectureId === match.lectureId) ||
        (match.dppId && blk.dppId === match.dppId) ||
        (match.testId && blk.testId === match.testId);
      if (!isMatch) continue;

      if (updates.plannedMinutes !== undefined) {
        blk.plannedMinutes = Math.max(1, Math.round(updates.plannedMinutes));
      }
      if (updates.status !== undefined) {
        blk.status = updates.status;
        blk.completedAt = updates.completedAt;
      }
      if (updates.actualMinutes !== undefined) {
        blk.actualMinutes =
          updates.actualMinutes === null
            ? undefined
            : Math.max(1, Math.round(updates.actualMinutes));
      }
      blk.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(blk, paceFactor);
      planChanged = true;
    }
    if (planChanged) {
      recomputeDayTotals(plan);
      touched.push(plan);
    }
  }
  return touched;
}

/**
 * Removes matching blocks from every unclosed timetable plan (including Today)
 * and recomputes totals so deleted curriculum items never remain as ghost blocks.
 */
export function pruneBlocksFromUnclosedPlans(
  db: AppDatabase,
  predicate: (block: ScheduledBlock) => boolean,
): void {
  for (const plan of Object.values(db.timetable)) {
    if (plan.closed) continue;
    const before = plan.blocks.length;
    plan.blocks = plan.blocks.filter((b) => !predicate(b));
    if (plan.blocks.length !== before) {
      plan.blocks.forEach((b, i) => {
        b.order = i + 1;
      });
      recomputeDayTotals(plan);
    }
  }
}

/**
 * Removes dangling references to deleted subject IDs across revisions,
 * TickTick/stopwatch sessions, active subject settings, and unclosed plans.
 */
export function cleanupRemovedSubjectRefs(
  db: AppDatabase,
  removedSubjectIds: Iterable<string>,
): void {
  const removed = new Set(removedSubjectIds);
  if (removed.size === 0) return;

  db.revisions = db.revisions.filter((r) => !removed.has(r.subjectId));
  for (const sess of db.ticktickCache.sessions) {
    if (sess.subjectId && removed.has(sess.subjectId)) {
      sess.subjectId = undefined;
      sess.manualAssignment = false;
      sess.autoMatchedBy = undefined;
    }
  }
  for (const sess of db.studySessions ?? []) {
    if (sess.subjectId && removed.has(sess.subjectId)) {
      sess.subjectId = undefined;
      sess.subjectCode = undefined;
    }
  }
  if (Array.isArray(db.settings.activeSubjectIds)) {
    db.settings.activeSubjectIds = db.settings.activeSubjectIds.filter(
      (id) => !removed.has(id),
    );
  }
  if (db.settings.subjectTargetDates) {
    for (const id of removed) {
      if (id in db.settings.subjectTargetDates) {
        delete db.settings.subjectTargetDates[id];
      }
    }
  }
  pruneBlocksFromUnclosedPlans(db, (b) => removed.has(b.subjectId));
}

export interface ManualBlockInput {
  type: Extract<BlockType, 'lecture' | 'dpp' | 'revision' | 'test'>;
  subjectId: string;
  chapterId?: string;
  lectureId?: string;
  dppId?: string;
  revisionId?: string;
  testId?: string;
  pyqTestId?: string;
  pyqDailyDate?: string;
}

export function addManualBlockToDate(
  db: AppDatabase,
  date: string,
  input: ManualBlockInput,
): { plan: DayPlan; block: ScheduledBlock } {
  const paceFactor = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const existingPlan = Object.hasOwn(db.timetable, date) ? db.timetable[date] : undefined;
  const plan: DayPlan = existingPlan ?? {
    date,
    frozen: false,
    closed: false,
    capacityMinutes: getCapacityForDate(date, db.settings),
    plannedMinutes: 0,
    adjustedMinutes: 0,
    blocks: [],
  };

  let newBlock: Omit<ScheduledBlock, 'id' | 'order' | 'status' | 'locked'>;
  if (input.type === 'lecture') {
    const subj = db.subjects.find((s) => s.id === input.subjectId);
    const ch = subj?.chapters.find((c) => c.id === input.chapterId);
    const lec = ch?.lectures.find((l) => l.id === input.lectureId);
    if (!subj || !ch || !lec) throw new Error('Lecture not found.');
    if (plan.blocks.some((b) => b.lectureId === lec.id)) {
      throw new Error('That lecture is already on this day.');
    }
    const planned = Math.max(5, lec.durationMinutes || 90);
    newBlock = {
      type: 'lecture',
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      chapterId: ch.id,
      lectureId: lec.id,
      title: lec.title,
      plannedMinutes: planned,
      adjustedMinutes: Math.max(5, Math.round(planned * paceFactor)),
      meta: ch.title,
    };
  } else if (input.type === 'dpp') {
    const subj = db.subjects.find((s) => s.id === input.subjectId);
    const dpp = subj?.dpps.find((d) => d.id === input.dppId);
    if (!subj || !dpp) throw new Error('DPP not found.');
    if (plan.blocks.some((b) => b.dppId === dpp.id)) {
      throw new Error('That DPP is already on this day.');
    }
    const planned = Math.max(15, dpp.estimatedMinutes || db.settings.dppDefaultMinutes || 45);
    newBlock = {
      type: 'dpp',
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      chapterId: dpp.chapterId,
      dppId: dpp.id,
      title: dpp.title,
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: dpp.chapterTag || (dpp.questionCount ? `${dpp.questionCount} Qs` : 'DPP'),
    };
  } else if (input.type === 'test' && input.pyqDailyDate) {
    if (plan.blocks.some((b) => b.pyqDailyDate === input.pyqDailyDate)) {
      throw new Error('Daily 15 MCQ is already pinned on this day.');
    }
    const planned = clampDailyChallengeMinutes(db.settings.pyqSettings?.dailyChallengeMinutes);
    const subj = db.subjects[0];
    newBlock = {
      type: 'test',
      subjectId: subj?.id ?? 'pw-ae',
      subjectCode: 'D15',
      subjectName: 'Daily 15 MCQ',
      pyqDailyDate: input.pyqDailyDate,
      title: 'Daily 15 MCQ Challenge',
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: '5 GA · 6 Now · 4 Done',
    };
  } else if (input.type === 'test' && input.pyqTestId) {
    const pyqTest = db.pyqTests?.find((t) => t.id === input.pyqTestId);
    if (!pyqTest) throw new Error('PYQ test session not found.');
    if (plan.blocks.some((b) => b.pyqTestId === pyqTest.id)) {
      throw new Error('That PYQ test is already pinned on this day.');
    }
    const planned = Math.max(15, pyqTest.durationMinutes || 60);
    const subj = db.subjects[0];
    newBlock = {
      type: 'test',
      subjectId: subj?.id ?? 'pw-ae',
      subjectCode: 'PYQ',
      subjectName: 'GATE Overflow PYQ',
      pyqTestId: pyqTest.id,
      title: pyqTest.title,
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: `${pyqTest.items.length} Qs · ${pyqTest.totalMarks} marks`,
    };
  } else if (input.type === 'test') {
    const subj = db.subjects.find((s) => s.id === input.subjectId);
    const test = subj?.plannedTests?.find((t) => t.id === input.testId);
    if (!subj || !test) throw new Error('Planned test not found.');
    if (plan.blocks.some((b) => b.testId === test.id)) {
      throw new Error('That test is already on this day.');
    }
    const planned = Math.max(15, test.estimatedMinutes || getDefaultTestMinutes(test.kind));
    newBlock = {
      type: 'test',
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      testId: test.id,
      title: test.title,
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: formatPlannedTestMeta(test),
    };
  } else {
    const rev = db.revisions.find((r) => r.id === input.revisionId);
    if (!rev) throw new Error('Revision item not found.');
    if (plan.blocks.some((b) => b.revisionId === rev.id)) {
      throw new Error('That revision is already on this day.');
    }
    const subj = db.subjects.find((s) => s.id === rev.subjectId);
    const planned = db.settings.revisionBlockMinutes || 40;
    newBlock = {
      type: 'revision',
      subjectId: rev.subjectId,
      subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
      subjectName: rev.subjectName,
      chapterId: rev.chapterId,
      revisionId: rev.id,
      title: `Revise: ${rev.chapterTitle}`,
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: `S${rev.stageIndex + 1} · ${rev.intervalDays}d`,
    };
  }

  const usedIds = new Set(plan.blocks.map((b) => b.id));
  const block: ScheduledBlock = {
    ...newBlock,
    id: allocateUniqueBlockId(date, newBlock.subjectCode, plan.blocks.length + 1, usedIds),
    status: 'pending',
    locked: true,
    order: plan.blocks.length + 1,
  };
  plan.blocks.push(block);
  const totals = sumPlanMinutes(plan.blocks);
  plan.plannedMinutes = totals.planned;
  plan.adjustedMinutes = totals.adjusted;
  db.timetable[date] = plan;
  return { plan, block };
}

export function removeBlockFromDate(
  db: AppDatabase,
  date: string,
  blockId: string,
): DayPlan {
  const plan = db.timetable[date];
  if (!plan) throw new Error('Day plan not found.');
  if (plan.closed) throw new Error('Cannot remove blocks from a closed day.');
  const idx = plan.blocks.findIndex((b) => b.id === blockId);
  if (idx === -1) throw new Error('Scheduled block not found.');
  if (plan.blocks[idx].status === 'completed') {
    throw new Error('Uncheck a completed block before removing it.');
  }
  plan.blocks.splice(idx, 1);
  plan.blocks.forEach((b, i) => {
    b.order = i + 1;
  });
  const totals = sumPlanMinutes(plan.blocks);
  plan.plannedMinutes = totals.planned;
  plan.adjustedMinutes = totals.adjusted;
  return plan;
}

export function deferBlockToDate(
  db: AppDatabase,
  fromDate: string,
  blockId: string,
  toDate: string,
): { fromPlan: DayPlan; toPlan: DayPlan; block: ScheduledBlock } {
  if (!Object.hasOwn(db.timetable, fromDate)) {
    throw new Error('Source day plan not found.');
  }
  const fromPlan = db.timetable[fromDate];
  if (fromPlan.closed) throw new Error('Cannot defer blocks from a closed day.');
  if (toDate <= fromDate) throw new Error('Target date must be after source date.');
  if (Object.hasOwn(db.timetable, toDate) && db.timetable[toDate].closed) {
    throw new Error('Cannot defer blocks to a closed day.');
  }
  const sourceBlock = fromPlan.blocks.find((b) => b.id === blockId);
  if (!sourceBlock) throw new Error('Scheduled block not found.');
  if (sourceBlock.status === 'completed') {
    throw new Error('Uncheck a completed block before deferring it.');
  }
  if (
    sourceBlock.type !== 'lecture' &&
    sourceBlock.type !== 'dpp' &&
    sourceBlock.type !== 'revision' &&
    sourceBlock.type !== 'test'
  ) {
    throw new Error('Only lecture, DPP, revision, or test blocks can be deferred.');
  }
  const added = addManualBlockToDate(db, toDate, {
    type: sourceBlock.type,
    subjectId: sourceBlock.subjectId,
    chapterId: sourceBlock.chapterId,
    lectureId: sourceBlock.lectureId,
    dppId: sourceBlock.dppId,
    revisionId: sourceBlock.revisionId,
    testId: sourceBlock.testId,
    pyqTestId: sourceBlock.pyqTestId,
    pyqDailyDate: sourceBlock.pyqDailyDate,
  });
  const updatedFromPlan = removeBlockFromDate(db, fromDate, blockId);
  return { fromPlan: updatedFromPlan, toPlan: added.plan, block: added.block };
}
