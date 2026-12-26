import type {
  AppDatabase,
  AppSettings,
  CountdownInfo,
  DayPlan,
  PlannedTest,
  PrepPhase,
  ScheduledBlock,
  TimetableGoal,
} from '../types.js';
import { addDays, diffDays } from './spacedRepetition.js';

export const MIN_PACE_FACTOR = 0.4;
export const MAX_PACE_FACTOR = 2.5;
export const DEFAULT_EWMA_ALPHA = 0.35;

export function clampPaceFactor(factor: number): number {
  if (!Number.isFinite(factor)) return 1.0;
  return Math.round(Math.max(MIN_PACE_FACTOR, Math.min(MAX_PACE_FACTOR, factor)) * 1000) / 1000;
}

export function computeEwma(
  prevEwma: number,
  dailyFactor: number,
  alpha: number = DEFAULT_EWMA_ALPHA,
): number {
  const safeAlpha = Math.max(0.05, Math.min(0.95, alpha));
  const clampedDaily = clampPaceFactor(dailyFactor);
  const clampedPrev = clampPaceFactor(prevEwma);
  return clampPaceFactor((1 - safeAlpha) * clampedPrev + safeAlpha * clampedDaily);
}

export function isWeekend(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  return day === 0 || day === 6;
}

export function getCapacityForDate(dateStr: string, settings: AppSettings): number {
  return isWeekend(dateStr)
    ? Math.max(30, settings.weekendCapacityMinutes)
    : Math.max(30, settings.weekdayCapacityMinutes);
}

export function getDefaultTestMinutes(kind?: PlannedTest['kind']): number {
  if (kind === 'full_syllabus') return 180;
  if (kind === 'weekly') return 90;
  return 60;
}

export const DEFAULT_TIMETABLE_GOAL: TimetableGoal = {
  mode: 'hours_per_day',
  includeDpps: true,
  includePyqs: false,
  includeRevisions: true,
  includeTests: false,
};

export function getEffectiveGoal(settings: AppSettings): TimetableGoal {
  const g = settings.timetableGoal;
  return {
    mode:
      g?.mode === 'active_in_days' || g?.mode === 'syllabus_in_days'
        ? g.mode
        : 'hours_per_day',
    targetDate: g?.targetDate,
    includeDpps: g?.includeDpps !== false,
    includePyqs: Boolean(g?.includePyqs),
    includeRevisions: g?.includeRevisions !== false,
    includeTests: Boolean(g?.includeTests),
  };
}

export function getEffectiveSubjectTargetDate(
  subjectId: string,
  settings: AppSettings,
  goal: TimetableGoal,
): string | undefined {
  const perSubject = settings.subjectTargetDates?.[subjectId];
  if (perSubject && /^\d{4}-\d{2}-\d{2}$/.test(perSubject)) return perSubject;
  if (goal.mode === 'active_in_days' && goal.targetDate && /^\d{4}-\d{2}-\d{2}$/.test(goal.targetDate)) {
    return goal.targetDate;
  }
  return undefined;
}

export function sumPlanMinutes(blocks: ScheduledBlock[]): { planned: number; adjusted: number } {
  let planned = 0;
  let adjusted = 0;
  for (const b of blocks) {
    planned += b.plannedMinutes;
    adjusted += b.adjustedMinutes;
  }
  return { planned, adjusted };
}

export function recomputeDayTotals(plan: DayPlan): void {
  const totals = sumPlanMinutes(plan.blocks);
  plan.plannedMinutes = totals.planned;
  plan.adjustedMinutes = totals.adjusted;
}

export function computeBlockEffectiveAdjustedMinutes(
  block: Pick<ScheduledBlock, 'type' | 'plannedMinutes' | 'status' | 'actualMinutes'>,
  paceFactor: number,
): number {
  if (block.status === 'completed' && block.actualMinutes !== undefined) {
    return Math.max(1, Math.round(block.actualMinutes));
  }
  if (block.type === 'lecture') {
    return Math.max(5, Math.round(block.plannedMinutes * clampPaceFactor(paceFactor)));
  }
  return Math.max(1, Math.round(block.plannedMinutes));
}

export function replayPaceHistory(
  entries: AppDatabase['meta']['paceHistory'],
  startIdx: number,
  initialEwma: number,
  alpha: number,
): { paceHistory: AppDatabase['meta']['paceHistory']; finalEwma: number } {
  let running = clampPaceFactor(initialEwma);
  const before = entries.slice(0, startIdx);
  const after = entries.slice(startIdx).map((entry) => {
    const prev = running;
    running = computeEwma(prev, entry.dailyFactor, alpha);
    return { ...entry, prevEwma: prev, ewmaAfter: running };
  });
  return { paceHistory: [...before, ...after], finalEwma: running };
}

export function computeCountdown(db: AppDatabase, today: string): CountdownInfo {
  const examDate = db.settings.examDate || '2028-02-05';
  const daysRemaining = Math.max(0, diffDays(today, examDate));
  // Anchor progress bar to persisted prepStartDate (or earliest pace record / today).
  const earliestPaceDate = db.meta.paceHistory.length > 0 ? db.meta.paceHistory[0].date : undefined;
  const startAnchor = db.meta.prepStartDate || earliestPaceDate || today;
  const baselineWindow = Math.max(daysRemaining, diffDays(startAnchor, examDate), 1);
  const elapsed = Math.max(0, baselineWindow - daysRemaining);
  const progressPct = Math.round(Math.min(100, Math.max(0, (elapsed / baselineWindow) * 100)) * 10) / 10;

  let phase: PrepPhase = 'Foundation';
  if (daysRemaining <= 45) phase = 'Exam Sprint';
  else if (daysRemaining <= 120) phase = 'Mock & Revision';
  else if (daysRemaining <= 240) phase = 'Deep PYQ Grind';

  let remainingLectureMinutes = 0;
  for (const s of db.subjects) {
    for (const ch of s.chapters) {
      for (const lec of ch.lectures) {
        if (!lec.completed) remainingLectureMinutes += lec.durationMinutes || 0;
      }
    }
  }

  const pace = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const remainingAdjustedMinutes = Math.round(remainingLectureMinutes * pace);
  const avgDailyCap =
    (db.settings.weekdayCapacityMinutes * 5 + db.settings.weekendCapacityMinutes * 2) / 7;
  let projectedFinishDate: string | undefined;
  let bufferDays: number | undefined;
  if (remainingAdjustedMinutes > 0 && avgDailyCap > 0) {
    const daysNeeded = Math.ceil(remainingAdjustedMinutes / avgDailyCap);
    projectedFinishDate = addDays(today, daysNeeded);
    bufferDays = diffDays(projectedFinishDate, examDate);
  } else if (db.subjects.length > 0) {
    projectedFinishDate = today;
    bufferDays = daysRemaining;
  }

  return {
    today,
    examDate,
    daysRemaining,
    totalWindowDays: baselineWindow,
    progressPct,
    phase,
    projectedFinishDate,
    bufferDays,
    remainingLectureMinutes,
    remainingAdjustedMinutes,
  };
}
