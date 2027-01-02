import type {
  AppDatabase,
  AppSettings,
  GoalSummary,
  ScheduledBlock,
  Subject,
  SubjectGoalStatus,
  TimetableGoal,
} from '../types.js';
import { normalizeText } from './subjectMatch.js';
import { addDays, diffDays } from './spacedRepetition.js';
import {
  clampPaceFactor,
  getCapacityForDate,
  getDefaultTestMinutes,
  getEffectiveGoal,
  getEffectiveSubjectTargetDate,
} from './schedulerPace.js';

export interface CandidateTask {
  key: string;
  block: Omit<ScheduledBlock, 'id' | 'order' | 'status' | 'locked' | 'adjustedMinutes'>;
  adjustedMinutes: number;
  priority: number; // lower = earlier
  seq: number;
}

export function formatPlannedTestMeta(test: {
  kind: 'weekly' | 'full_syllabus' | 'other';
  plannedDate?: string;
}): string {
  const label = test.kind === 'full_syllabus' ? 'Full Syllabus' : test.kind === 'weekly' ? 'Weekly' : 'Test';
  return test.plannedDate ? `${label} · ${test.plannedDate}` : label;
}

/**
 * Builds the ordered task stream for one subject:
 *   Chapter 1 lectures -> Chapter 1 linked DPPs -> Chapter 2 lectures -> ...
 *   -> unlinked DPPs -> PYQ sets (when includePyqs) -> planned tests (when includeTests).
 */
export function buildSubjectTaskStream(
  subject: Subject,
  goal: TimetableGoal,
  settings: AppSettings,
  paceFactor: number,
  excludeKeys: Set<string>,
  seqStart: number,
): {
  items: CandidateTask[];
  nextSeq: number;
  remainingLectures: number;
  remainingDpps: number;
  remainingPyqs: number;
  remainingTests: number;
  remainingMinutes: number;
  remainingAdjustedMinutes: number;
} {
  const items: CandidateTask[] = [];
  let seq = seqStart;
  let remainingLectures = 0;
  let remainingDpps = 0;
  let remainingTests = 0;
  let remainingMinutes = 0;
  let remainingAdjustedMinutes = 0;

  const sortedChapters = [...subject.chapters].sort((a, b) => a.order - b.order);
  const usedDppIds = new Set<string>();

  const findChapterDpps = (chId: string, chTitle: string) => {
    if (!goal.includeDpps) return [];
    const normTitle = normalizeText(chTitle);
    return subject.dpps.filter((d) => {
      if (d.completed || usedDppIds.has(d.id)) return false;
      if (d.chapterId && d.chapterId === chId) return true;
      if (!d.chapterId && d.chapterTag && normalizeText(d.chapterTag) === normTitle) return true;
      return false;
    });
  };

  for (const ch of sortedChapters) {
    const sortedLectures = [...ch.lectures].sort((a, b) => a.order - b.order);
    for (const lec of sortedLectures) {
      if (lec.completed) continue;
      remainingLectures += 1;
      const planned = Math.max(5, lec.durationMinutes || 90);
      const adjusted = Math.max(5, Math.round(planned * paceFactor));
      remainingMinutes += planned;
      remainingAdjustedMinutes += adjusted;
      const key = `lecture:${lec.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'lecture',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          chapterId: ch.id,
          lectureId: lec.id,
          title: lec.title,
          plannedMinutes: planned,
          meta: ch.title,
        },
        adjustedMinutes: adjusted,
        priority: 2,
        seq: seq++,
      });
    }

    // Slot each chapter's DPP(s) right after the last lecture of that chapter.
    const chDpps = findChapterDpps(ch.id, ch.title);
    for (const dpp of chDpps) {
      usedDppIds.add(dpp.id);
      remainingDpps += 1;
      const planned = Math.max(15, dpp.estimatedMinutes || settings.dppDefaultMinutes || 45);
      remainingMinutes += planned;
      remainingAdjustedMinutes += planned;
      const key = `dpp:${dpp.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'dpp',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          chapterId: dpp.chapterId ?? ch.id,
          dppId: dpp.id,
          title: dpp.title,
          plannedMinutes: planned,
          meta: dpp.chapterTag || (dpp.questionCount ? `${dpp.questionCount} Qs` : 'DPP'),
        },
        adjustedMinutes: planned,
        priority: 2,
        seq: seq++,
      });
    }
  }

  // Unlinked DPPs follow after all chapters.
  if (goal.includeDpps) {
    for (const dpp of subject.dpps) {
      if (dpp.completed || usedDppIds.has(dpp.id)) continue;
      remainingDpps += 1;
      const planned = Math.max(15, dpp.estimatedMinutes || settings.dppDefaultMinutes || 45);
      remainingMinutes += planned;
      remainingAdjustedMinutes += planned;
      const key = `dpp:${dpp.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'dpp',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          chapterId: dpp.chapterId,
          dppId: dpp.id,
          title: dpp.title,
          plannedMinutes: planned,
          meta: dpp.chapterTag || (dpp.questionCount ? `${dpp.questionCount} Qs` : 'DPP'),
        },
        adjustedMinutes: planned,
        priority: 3,
        seq: seq++,
      });
    }
  }

  // PYQ sets follow after chapters & DPPs only when includePyqs is enabled.
  const pyqRemaining = Math.max(0, (subject.pyqTarget || 0) - (subject.pyqSolved || 0));
  const remainingPyqs = goal.includePyqs ? pyqRemaining : 0;
  if (goal.includePyqs && pyqRemaining > 0) {
    const pyqBlockMin = Math.max(20, settings.pyqBlockMinutes || 60);
    const totalPyqBlocks = Math.ceil(pyqRemaining / 15);
    const totalPyqMinutes = totalPyqBlocks * pyqBlockMin;
    remainingMinutes += totalPyqMinutes;
    remainingAdjustedMinutes += totalPyqMinutes;
    const pyqBlocksToQueue = Math.min(20, totalPyqBlocks);
    for (let i = 0; i < pyqBlocksToQueue; i += 1) {
      const title = `${subject.code} PYQ Set ${i + 1}`;
      const key = `pyq:${subject.id}:${title}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'pyq',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          title,
          plannedMinutes: pyqBlockMin,
          meta: `${Math.min(15, pyqRemaining - i * 15)} Qs`,
        },
        adjustedMinutes: pyqBlockMin,
        priority: 4,
        seq: seq++,
      });
    }
  }

  // Planned tests follow when includeTests is enabled.
  if (goal.includeTests && Array.isArray(subject.plannedTests)) {
    const pendingTests = subject.plannedTests
      .filter((t) => !t.completed)
      .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || a.title.localeCompare(b.title));
    for (const test of pendingTests) {
      remainingTests += 1;
      const planned = Math.max(15, test.estimatedMinutes || getDefaultTestMinutes(test.kind));
      remainingMinutes += planned;
      remainingAdjustedMinutes += planned;
      const key = `test:${test.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'test',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          testId: test.id,
          title: test.title,
          plannedMinutes: planned,
          meta: formatPlannedTestMeta(test),
        },
        adjustedMinutes: planned,
        priority: 4,
        seq: seq++,
      });
    }
  }

  return {
    items,
    nextSeq: seq,
    remainingLectures,
    remainingDpps,
    remainingPyqs,
    remainingTests,
    remainingMinutes,
    remainingAdjustedMinutes,
  };
}

export function computeGoalSummary(db: AppDatabase, today: string): GoalSummary {
  const goal = getEffectiveGoal(db.settings);
  const paceFactor = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const activeIds = db.settings.activeSubjectIds ?? [];
  const activeSet = new Set(activeIds);
  const subjectById = new Map(db.subjects.map((s) => [s.id, s]));
  const avgDailyCap = Math.max(
    30,
    Math.round((db.settings.weekdayCapacityMinutes * 5 + db.settings.weekendCapacityMinutes * 2) / 7),
  );
  const todayCap = getCapacityForDate(today, db.settings);

  let syllabusRemainingMinutes = 0;
  let syllabusRemainingAdjustedMinutes = 0;
  const emptyExcl = new Set<string>();

  for (const subj of db.subjects) {
    const stats = buildSubjectTaskStream(subj, goal, db.settings, paceFactor, emptyExcl, 0);
    syllabusRemainingMinutes += stats.remainingMinutes;
    syllabusRemainingAdjustedMinutes += stats.remainingAdjustedMinutes;
  }

  const subjectStatuses: SubjectGoalStatus[] = [];
  const completedSubjectIds: string[] = [];
  let activeRemainingMinutes = 0;
  let activeRemainingAdjustedMinutes = 0;
  let datedRequiredSum = 0;
  let hasAnySubjectDeadline = false;

  for (const id of activeIds) {
    if (!activeSet.has(id)) continue;
    const subj = subjectById.get(id);
    if (!subj) continue;
    const stats = buildSubjectTaskStream(subj, goal, db.settings, paceFactor, emptyExcl, 0);
    const isComplete = stats.remainingMinutes === 0;
    if (isComplete) completedSubjectIds.push(subj.id);

    const targetDate = getEffectiveSubjectTargetDate(subj.id, db.settings, goal);
    const daysUntilTarget = targetDate ? Math.max(1, diffDays(today, targetDate)) : undefined;
    const requiredPerDay =
      !isComplete && daysUntilTarget !== undefined
        ? Math.ceil(stats.remainingAdjustedMinutes / daysUntilTarget)
        : undefined;

    if (requiredPerDay !== undefined) {
      datedRequiredSum += requiredPerDay;
      hasAnySubjectDeadline = true;
    }

    const projectedFinishDate = isComplete
      ? today
      : addDays(today, Math.ceil(stats.remainingAdjustedMinutes / avgDailyCap));

    activeRemainingMinutes += stats.remainingMinutes;
    activeRemainingAdjustedMinutes += stats.remainingAdjustedMinutes;

    subjectStatuses.push({
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      remainingLectures: stats.remainingLectures,
      remainingDpps: stats.remainingDpps,
      remainingPyqs: stats.remainingPyqs,
      remainingTests: stats.remainingTests,
      remainingMinutes: stats.remainingMinutes,
      remainingAdjustedMinutes: stats.remainingAdjustedMinutes,
      targetDate,
      daysUntilTarget,
      requiredMinutesPerDay: requiredPerDay,
      projectedFinishDate,
      isComplete,
    });
  }

  const effectiveTargetDate =
    goal.mode === 'syllabus_in_days'
      ? goal.targetDate || db.settings.examDate
      : goal.mode === 'active_in_days'
        ? goal.targetDate
        : undefined;
  const daysUntilTarget = effectiveTargetDate
    ? Math.max(1, diffDays(today, effectiveTargetDate))
    : undefined;

  let requiredMinutesPerDay = todayCap;
  let daysBehind = 0;
  const hasDeadlinePressure =
    (goal.mode === 'syllabus_in_days' && daysUntilTarget !== undefined) ||
    hasAnySubjectDeadline ||
    (goal.mode === 'active_in_days' && daysUntilTarget !== undefined);

  if (goal.mode === 'syllabus_in_days' && daysUntilTarget !== undefined) {
    requiredMinutesPerDay =
      syllabusRemainingAdjustedMinutes > 0
        ? Math.ceil(syllabusRemainingAdjustedMinutes / daysUntilTarget)
        : 0;
    const neededDaysAtCap =
      syllabusRemainingAdjustedMinutes > 0
        ? Math.ceil(syllabusRemainingAdjustedMinutes / avgDailyCap)
        : 0;
    daysBehind = Math.max(0, neededDaysAtCap - daysUntilTarget);
  } else if (hasAnySubjectDeadline) {
    requiredMinutesPerDay = datedRequiredSum;
    const datedStatuses = subjectStatuses.filter(
      (st) => !st.isComplete && st.daysUntilTarget !== undefined,
    );
    const datedRemainingAdjustedMinutes = datedStatuses.reduce(
      (sum, st) => sum + st.remainingAdjustedMinutes,
      0,
    );
    const neededDaysAtCap =
      datedRemainingAdjustedMinutes > 0
        ? Math.ceil(datedRemainingAdjustedMinutes / avgDailyCap)
        : 0;
    if (datedStatuses.length > 0 && (daysUntilTarget !== undefined || requiredMinutesPerDay > todayCap)) {
      let maxSubjectBehind = 0;
      for (const st of datedStatuses) {
        const subjNeeded = Math.ceil(st.remainingAdjustedMinutes / avgDailyCap);
        maxSubjectBehind = Math.max(maxSubjectBehind, subjNeeded - st.daysUntilTarget!);
      }
      const aggregateBehind =
        daysUntilTarget !== undefined
          ? neededDaysAtCap - daysUntilTarget
          : neededDaysAtCap - Math.max(...datedStatuses.map((s) => s.daysUntilTarget!), 1);
      daysBehind = Math.max(0, maxSubjectBehind, aggregateBehind);
    }
  } else if (goal.mode === 'active_in_days' && daysUntilTarget !== undefined) {
    requiredMinutesPerDay =
      activeRemainingAdjustedMinutes > 0
        ? Math.ceil(activeRemainingAdjustedMinutes / daysUntilTarget)
        : 0;
    const neededDaysAtCap =
      activeRemainingAdjustedMinutes > 0
        ? Math.ceil(activeRemainingAdjustedMinutes / avgDailyCap)
        : 0;
    daysBehind = Math.max(0, neededDaysAtCap - daysUntilTarget);
  }

  const activeProjectedFinishDate =
    activeIds.length === 0
      ? undefined
      : activeRemainingAdjustedMinutes === 0
        ? today
        : addDays(today, Math.ceil(activeRemainingAdjustedMinutes / avgDailyCap));
  const syllabusProjectedFinishDate =
    syllabusRemainingAdjustedMinutes === 0
      ? today
      : addDays(today, Math.ceil(syllabusRemainingAdjustedMinutes / avgDailyCap));

  let status: GoalSummary['status'] = 'on_track';
  if (activeIds.length === 0 && goal.mode !== 'syllabus_in_days') {
    status = 'no_active_subjects';
  } else if (
    (goal.mode === 'syllabus_in_days' && syllabusRemainingAdjustedMinutes === 0) ||
    (goal.mode !== 'syllabus_in_days' && activeRemainingAdjustedMinutes === 0)
  ) {
    status = 'all_done';
  } else if (hasDeadlinePressure && requiredMinutesPerDay > todayCap) {
    status = 'behind';
  } else if (hasDeadlinePressure && requiredMinutesPerDay > todayCap * 0.85) {
    status = 'tight';
  }

  return {
    mode: goal.mode,
    targetDate: effectiveTargetDate,
    daysUntilTarget,
    dailyCapacityMinutes: todayCap,
    requiredMinutesPerDay,
    daysBehind,
    activeSubjectCount: subjectStatuses.filter((s) => !s.isComplete).length,
    activeRemainingMinutes,
    activeRemainingAdjustedMinutes,
    syllabusRemainingMinutes,
    syllabusRemainingAdjustedMinutes,
    activeProjectedFinishDate,
    syllabusProjectedFinishDate,
    status,
    subjectStatuses,
    completedSubjectIds,
  };
}
