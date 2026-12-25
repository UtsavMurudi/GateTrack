import { randomUUID } from 'node:crypto';
import type {
  AppDatabase,
  Chapter,
  ConfidenceLevel,
  EnrichedRevisionRow,
  RevisionHistoryEntry,
  RevisionRow,
  Subject,
} from '../types.js';
import { normalizeText } from './aliasMapper.js';
import {
  DEFAULT_DESIRED_RETENTION,
  clampDesiredRetention,
  computeRetrievability,
  confidenceToRating,
  initFsrsStateFromLegacy,
  stepFsrs,
} from './fsrs.js';

export const SR_INTERVALS = [3, 7, 14, 30, 60, 120, 180, 240] as const;

export const MAX_STAGE_INDEX = SR_INTERVALS.length - 1;

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const [y1, m1, d1] = fromDateStr.split('-').map(Number);
  const [y2, m2, d2] = toDateStr.split('-').map(Number);
  const a = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const b = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((b - a) / 86_400_000);
}

export function clampStageIndex(idx: number): number {
  return Math.max(0, Math.min(MAX_STAGE_INDEX, Math.round(idx)));
}

export function intervalForStage(stageIndex: number): number {
  return SR_INTERVALS[clampStageIndex(stageIndex)];
}

/**
 * Exact "Better Revision Method for GATE" action matrix + Low Step-Back Repair.
 */
export function getActionMethod(
  stageIndex: number,
  confidence: ConfidenceLevel,
  isStepBack = false,
): string {
  if (isStepBack || confidence === 'low') {
    return 'Low Step-Back Repair: Re-read weak subtopic notes -> solve 5-10 guided examples -> re-test in short interval';
  }
  const interval = intervalForStage(stageIndex);
  if (interval <= 3) {
    return 'Short-Notes Recall: Blank-sheet formula dump + verify from PW notes';
  }
  if (interval <= 7) {
    return 'Active Recall + Easy PYQs: Recall key concepts + solve 10 foundational PYQs';
  }
  if (interval <= 14) {
    return 'Timed PYQ Drill: 15 mixed PYQs (25 min) + update mistake notebook';
  }
  if (interval <= 30) {
    return 'Blind Recall + Error Log: Re-solve past mistakes without peeking + 15 tricky PYQs';
  }
  if (interval <= 60) {
    return 'Mixed Subject Set: Interleaved 20-question drill + formula speed check';
  }
  if (interval <= 120) {
    return 'Topic Test Simulation: Timed mini-test + patch any rust points';
  }
  if (interval <= 180) {
    return 'Rapid Revision Scan: 15-min short-notes sweep + high-weightage GATE PYQs';
  }
  return 'Exam-Ready Retention: Full-length mock check + mistake log sanity pass';
}

export function createRevisionRow(input: {
  id: string;
  subjectId: string;
  subjectName: string;
  chapterId?: string;
  chapterTitle: string;
  date: string;
  completedDate?: string;
  stageIndex?: number;
  confidence?: ConfidenceLevel;
  autoAdded?: boolean;
  notes?: string;
}): RevisionRow {
  const stageIndex = clampStageIndex(input.stageIndex ?? 0);
  const intervalDays = intervalForStage(stageIndex);
  const confidence: ConfidenceLevel = input.confidence ?? 'medium';
  const nextDueDate = addDays(input.date, intervalDays);
  const actionMethod = getActionMethod(stageIndex, confidence, false);
  return {
    id: input.id,
    subjectId: input.subjectId,
    subjectName: input.subjectName,
    chapterId: input.chapterId,
    chapterTitle: input.chapterTitle,
    stageIndex,
    intervalDays,
    completedDate: input.completedDate ?? input.date,
    lastRevisedDate: input.date,
    nextDueDate,
    confidence,
    totalRevisions: 0,
    autoAdded: Boolean(input.autoAdded),
    lastStepBack: false,
    actionMethod,
    notes: input.notes,
    history: [],
    fsrs: initFsrsStateFromLegacy(intervalDays, confidence, 0),
  };
}

/**
 * Transitions a chapter using the FSRS-5/6 DSR scheduler (default), while supporting
 * manual stage override (`overrideStageIndex` in 0..7).
 */
export function applyFsrsRevisionReview(
  row: RevisionRow,
  confidence: ConfidenceLevel,
  reviewDate: string,
  note?: string,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
  overrideStageIndex?: number,
): RevisionRow {
  const prevStage = clampStageIndex(row.stageIndex);
  const prevIntervalDays = Math.max(1, row.intervalDays || intervalForStage(prevStage));
  const elapsedDays = Math.max(0, diffDays(row.lastRevisedDate, reviewDate));
  const prevFsrs = row.fsrs ?? initFsrsStateFromLegacy(prevIntervalDays, row.confidence, row.totalRevisions);
  const dr = clampDesiredRetention(desiredRetention);

  let nextStage: number;
  let nextIntervalDays: number;
  let nextFsrs = prevFsrs;
  let lastStepBack = false;

  if (typeof overrideStageIndex === 'number' && Number.isFinite(overrideStageIndex)) {
    nextStage = clampStageIndex(overrideStageIndex);
    nextIntervalDays = intervalForStage(nextStage);
    nextFsrs = {
      ...prevFsrs,
      stability: Math.max(1, nextIntervalDays),
      reps: (prevFsrs.reps || 0) + 1,
      desiredRetention: dr,
    };
  } else {
    const rating = confidenceToRating(confidence);
    const step = stepFsrs(prevFsrs, rating, elapsedDays, dr);
    nextStage = step.stageIndex;
    nextIntervalDays = step.intervalDays;
    nextFsrs = step.nextState;
    lastStepBack = confidence === 'low';
  }

  const nextDueDate = addDays(reviewDate, nextIntervalDays);
  const actionMethod = getActionMethod(nextStage, confidence, lastStepBack);

  const entry: RevisionHistoryEntry = {
    date: reviewDate,
    confidence,
    prevStage,
    nextStage,
    prevIntervalDays,
    nextIntervalDays,
    actionMethod,
    note,
  };

  return {
    ...row,
    stageIndex: nextStage,
    intervalDays: nextIntervalDays,
    completedDate: row.completedDate ?? row.lastRevisedDate,
    lastRevisedDate: reviewDate,
    nextDueDate,
    confidence,
    totalRevisions: (row.totalRevisions || 0) + 1,
    lastStepBack,
    actionMethod,
    notes: note !== undefined ? note : row.notes,
    history: [...(row.history || []), entry],
    fsrs: nextFsrs,
  };
}

/**
 * Transitions a chapter's spaced repetition stage:
 * - Low confidence: step back 1 stage (floor at stage 0 => 3 days) + Low Step-Back Repair
 * - Medium confidence: repeat current stage
 * - High confidence: advance 1 stage (cap at stage 7 => 240 days)
 */
export function applyRevisionReview(
  row: RevisionRow,
  confidence: ConfidenceLevel,
  reviewDate: string,
  note?: string,
): RevisionRow {
  const prevStage = clampStageIndex(row.stageIndex);
  const prevIntervalDays = intervalForStage(prevStage);

  let nextStage = prevStage;
  let lastStepBack = false;

  if (confidence === 'low') {
    nextStage = clampStageIndex(prevStage - 1);
    lastStepBack = true;
  } else if (confidence === 'medium') {
    nextStage = prevStage;
  } else {
    nextStage = clampStageIndex(prevStage + 1);
  }

  const nextIntervalDays = intervalForStage(nextStage);
  const nextDueDate = addDays(reviewDate, nextIntervalDays);
  const actionMethod = getActionMethod(nextStage, confidence, lastStepBack);

  const entry: RevisionHistoryEntry = {
    date: reviewDate,
    confidence,
    prevStage,
    nextStage,
    prevIntervalDays,
    nextIntervalDays,
    actionMethod,
    note,
  };

  return {
    ...row,
    stageIndex: nextStage,
    intervalDays: nextIntervalDays,
    completedDate: row.completedDate ?? row.lastRevisedDate,
    lastRevisedDate: reviewDate,
    nextDueDate,
    confidence,
    totalRevisions: (row.totalRevisions || 0) + 1,
    lastStepBack,
    actionMethod,
    notes: note !== undefined ? note : row.notes,
    history: [...(row.history || []), entry],
  };
}

export function computeUrgencyScore(row: RevisionRow, today: string): number {
  const daysOverdue = diffDays(row.nextDueDate, today);
  const daysSince = Math.max(0, diffDays(row.lastRevisedDate, today));
  const confidenceBoost =
    row.confidence === 'low' ? 40 : row.confidence === 'medium' ? 12 : 0;
  const dueBoost = daysOverdue >= 0 ? 100 + daysOverdue * 6 : daysOverdue * 2;
  const stepBackBoost = row.lastStepBack ? 20 : 0;
  return Math.round((dueBoost + confidenceBoost + stepBackBoost + daysSince * 0.5) * 10) / 10;
}

export function enrichRevisionRow(row: RevisionRow, today: string): EnrichedRevisionRow {
  const daysSinceRevision = Math.max(0, diffDays(row.lastRevisedDate, today));
  const daysOverdue = diffDays(row.nextDueDate, today);
  const isDue = daysOverdue >= 0;
  const urgencyScore = computeUrgencyScore(row, today);
  const stageLabel = `FSRS · ${row.intervalDays}d`;
  const fsrs = row.fsrs ?? initFsrsStateFromLegacy(row.intervalDays, row.confidence, row.totalRevisions);
  const retrievabilityPct = Math.round(computeRetrievability(daysSinceRevision, fsrs.stability) * 100);

  return {
    ...row,
    fsrs,
    daysSinceRevision,
    daysOverdue,
    isDue,
    urgencyScore,
    stageLabel,
    retrievabilityPct,
    fsrsStabilityDays: Math.round(fsrs.stability * 10) / 10,
    fsrsDifficulty: Math.round(fsrs.difficulty * 10) / 10,
  };
}

export function sortRevisionsByUrgency(
  rows: RevisionRow[],
  today: string,
): EnrichedRevisionRow[] {
  return rows
    .map((r) => enrichRevisionRow(r, today))
    .sort((a, b) => {
      if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
      if (a.nextDueDate !== b.nextDueDate) return a.nextDueDate.localeCompare(b.nextDueDate);
      return a.chapterTitle.localeCompare(b.chapterTitle);
    });
}

/**
 * Single shared helper for auto-enrolling a completed PW chapter into Spaced Repetition.
 */
export function maybeAutoAddChapterToRevision(
  db: AppDatabase,
  subject: Subject,
  chapter: Chapter,
  today: string,
): boolean {
  if (chapter.autoAddedToRevision || chapter.lectures.length === 0) return false;
  if (!chapter.lectures.every((l) => l.completed)) return false;

  const exists = db.revisions.some(
    (r) =>
      r.chapterId === chapter.id ||
      (r.subjectId === subject.id && normalizeText(r.chapterTitle) === normalizeText(chapter.title)),
  );
  if (exists) {
    chapter.autoAddedToRevision = true;
    return false;
  }

  db.revisions.push(
    createRevisionRow({
      id: `rev-${randomUUID().slice(0, 8)}`,
      subjectId: subject.id,
      subjectName: subject.name,
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      date: today,
      stageIndex: 0,
      confidence: 'medium',
      autoAdded: true,
    }),
  );
  chapter.autoAddedToRevision = true;
  return true;
}
