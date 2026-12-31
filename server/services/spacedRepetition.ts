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
import { blockMatchesRevisionRow, normalizeText } from './subjectMatch.js';
import { csvCell, sanitizeSpreadsheetCell } from './csv.js';
export { blockMatchesRevisionRow };
import {
  DEFAULT_DESIRED_RETENTION,
  clampDesiredRetention,
  computeRetrievability,
  confidenceToRating,
  initFsrsStateFromLegacy,
  stepFsrs,
} from './fsrs.js';

import { addDays, diffDays } from './dateUtils.js';
export { addDays, diffDays };

export const SR_INTERVALS = [3, 7, 14, 30, 60, 120, 180, 240] as const;

export const MAX_STAGE_INDEX = SR_INTERVALS.length - 1;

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
 * Transitions a chapter using the FSRS-6 DSR scheduler (default), while supporting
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

  const normalizedOverrideStage =
    typeof overrideStageIndex === 'number' && Number.isFinite(overrideStageIndex)
      ? clampStageIndex(overrideStageIndex)
      : undefined;

  if (normalizedOverrideStage !== undefined) {
    nextStage = normalizedOverrideStage;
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
    ...(normalizedOverrideStage !== undefined ? { overrideStageIndex: normalizedOverrideStage } : {}),
    prevConfidence: row.confidence,
    prevLastRevisedDate: row.lastRevisedDate,
    prevNextDueDate: row.nextDueDate,
    prevLastStepBack: Boolean(row.lastStepBack),
    prevActionMethod: row.actionMethod,
    prevFsrs: { ...prevFsrs },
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

function restoreRevisionBeforeEntry(
  row: RevisionRow,
  earlierHistory: RevisionHistoryEntry[],
  entry: RevisionHistoryEntry,
  totalRevisions: number,
): RevisionRow {
  const prevStage = clampStageIndex(entry.prevStage);
  const prevIntervalDays = Math.max(1, entry.prevIntervalDays || intervalForStage(prevStage));
  const prevConfidence = entry.prevConfidence ?? row.confidence;
  const fallbackLastDate =
    earlierHistory.length > 0
      ? earlierHistory[earlierHistory.length - 1].date
      : (row.completedDate ?? row.lastRevisedDate);
  const prevLastRevisedDate = entry.prevLastRevisedDate ?? fallbackLastDate;
  const prevNextDueDate = entry.prevNextDueDate ?? addDays(prevLastRevisedDate, prevIntervalDays);
  const prevLastStepBack = entry.prevLastStepBack ?? false;
  const prevActionMethod =
    entry.prevActionMethod ?? getActionMethod(prevStage, prevConfidence, prevLastStepBack);
  const prevFsrs =
    entry.prevFsrs ?? initFsrsStateFromLegacy(prevIntervalDays, prevConfidence, totalRevisions);

  return {
    ...row,
    stageIndex: prevStage,
    intervalDays: prevIntervalDays,
    confidence: prevConfidence,
    lastRevisedDate: prevLastRevisedDate,
    nextDueDate: prevNextDueDate,
    totalRevisions,
    lastStepBack: prevLastStepBack,
    actionMethod: prevActionMethod,
    history: earlierHistory,
    fsrs: { ...prevFsrs },
  };
}

/**
 * Inserts or replaces a revision review at its chronological position in `row.history`
 * and replays any strictly later entries so `lastRevisedDate`, `nextDueDate`, and FSRS
 * state stay chronologically consistent.
 */
export function upsertRevisionReviewByDate(
  row: RevisionRow,
  confidence: ConfidenceLevel,
  reviewDate: string,
  note?: string,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
): RevisionRow {
  const history = row.history || [];
  let matchIdx = -1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].date === reviewDate) {
      matchIdx = i;
      break;
    }
  }

  const dr = clampDesiredRetention(desiredRetention);
  if (matchIdx !== -1) {
    const entry = history[matchIdx];
    const earlierHistory = history.slice(0, matchIdx);
    const laterHistory = history.slice(matchIdx + 1);
    const totalRevisions = Math.max(0, (row.totalRevisions || 0) - 1 - laterHistory.length);
    let updated = restoreRevisionBeforeEntry(row, earlierHistory, entry, totalRevisions);
    updated = applyFsrsRevisionReview(updated, confidence, reviewDate, note ?? entry.note, dr);
    for (const later of laterHistory) {
      updated = applyFsrsRevisionReview(
        updated,
        later.confidence,
        later.date,
        later.note,
        dr,
        later.overrideStageIndex,
      );
    }
    return updated;
  }

  const insertIdx = history.findIndex((h) => h.date > reviewDate);
  if (insertIdx === -1) {
    return applyFsrsRevisionReview(row, confidence, reviewDate, note, dr);
  }

  const earlierHistory = history.slice(0, insertIdx);
  const laterHistory = history.slice(insertIdx);
  const totalRevisions = Math.max(0, (row.totalRevisions || 0) - laterHistory.length);
  let updated = restoreRevisionBeforeEntry(row, earlierHistory, laterHistory[0], totalRevisions);
  updated = applyFsrsRevisionReview(updated, confidence, reviewDate, note, dr);
  for (const later of laterHistory) {
    updated = applyFsrsRevisionReview(
      updated,
      later.confidence,
      later.date,
      later.note,
      dr,
      later.overrideStageIndex,
    );
  }
  return updated;
}

/**
 * Reverts the most recent history entry recorded on `reviewDate` (e.g., when unchecking
 * a completed revision block on Timetable). Returns null if no matching entry exists.
 */
export function revertRevisionReviewByDate(
  row: RevisionRow,
  reviewDate: string,
): RevisionRow | null {
  const history = row.history || [];
  let matchIdx = -1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].date === reviewDate) {
      matchIdx = i;
      break;
    }
  }
  if (matchIdx === -1) return null;

  const entry = history[matchIdx];
  const earlierHistory = history.slice(0, matchIdx);
  const laterHistory = history.slice(matchIdx + 1);
  const totalRevisions = Math.max(0, (row.totalRevisions || 0) - 1 - laterHistory.length);
  let reverted = restoreRevisionBeforeEntry(row, earlierHistory, entry, totalRevisions);

  if (laterHistory.length > 0) {
    const dr = clampDesiredRetention(row.fsrs?.desiredRetention ?? DEFAULT_DESIRED_RETENTION);
    for (const later of laterHistory) {
      reverted = applyFsrsRevisionReview(
        reverted,
        later.confidence,
        later.date,
        later.note,
        dr,
        later.overrideStageIndex,
      );
    }
  }

  return reverted;
}

/**
 * Finds the matching revision row index in `revisions` for a timetable revision block
 * (exact `revisionId` first, then subject/chapter/title fallback).
 */
export function findMatchingRevisionIndex(
  revisions: RevisionRow[],
  block: { type?: string; revisionId?: string; subjectId?: string; chapterId?: string; title?: string },
): number {
  if (block.revisionId) {
    const exact = revisions.findIndex((r) => r.id === block.revisionId);
    if (exact !== -1) return exact;
  }
  return revisions.findIndex((r) => blockMatchesRevisionRow(block, r));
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

export function enrichRevisionRow(
  row: RevisionRow,
  today: string,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
): EnrichedRevisionRow {
  const daysSinceRevision = Math.max(0, diffDays(row.lastRevisedDate, today));
  const daysOverdue = diffDays(row.nextDueDate, today);
  const isDue = daysOverdue >= 0;
  const urgencyScore = computeUrgencyScore(row, today);
  const stageLabel = `FSRS · ${row.intervalDays}d`;
  const fsrs = row.fsrs ?? initFsrsStateFromLegacy(row.intervalDays, row.confidence, row.totalRevisions);
  const retrievabilityPct = Math.round(computeRetrievability(daysSinceRevision, fsrs.stability) * 100);
  const dr = clampDesiredRetention(desiredRetention);
  const previewIntervals: Record<ConfidenceLevel, number> = {
    low: stepFsrs(fsrs, confidenceToRating('low'), daysSinceRevision, dr).intervalDays,
    medium: stepFsrs(fsrs, confidenceToRating('medium'), daysSinceRevision, dr).intervalDays,
    high: stepFsrs(fsrs, confidenceToRating('high'), daysSinceRevision, dr).intervalDays,
  };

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
    previewIntervals,
  };
}

export function sortRevisionsByUrgency(
  rows: RevisionRow[],
  today: string,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
): EnrichedRevisionRow[] {
  return rows
    .map((r) => enrichRevisionRow(r, today, desiredRetention))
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

export interface InterleavedDrillItem {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  chapterTitle: string;
  questionQuota: number;
  reason: string;
}

/**
 * Composes an interleaved mixed-subject drill across tracked chapters/subjects (Bjork/Dunlosky).
 */
export function buildInterleavedDrill(
  db: AppDatabase,
  today: string,
  totalQuestions = 15,
): InterleavedDrillItem[] {
  const target = Math.max(5, Math.min(40, Math.round(totalQuestions)));
  const revs = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  const picked: InterleavedDrillItem[] = [];
  const usedSubjects = new Set<string>();

  // Pass 1: one highest-urgency revision chapter per distinct subject
  for (const r of revs) {
    if (usedSubjects.has(r.subjectId)) continue;
    const subj = db.subjects.find((s) => s.id === r.subjectId);
    picked.push({
      subjectId: r.subjectId,
      subjectCode: subj?.code ?? r.subjectName.slice(0, 4).toUpperCase(),
      subjectName: r.subjectName,
      chapterTitle: r.chapterTitle,
      questionQuota: 0,
      reason: r.lastStepBack
        ? 'Lapse repair'
        : r.isDue
          ? `Due (${r.daysOverdue}d)`
          : 'Active maintenance',
    });
    usedSubjects.add(r.subjectId);
    if (picked.length >= 5) break;
  }

  // Pass 2: fill from active/started subjects if fewer than 3 subjects in revision queue
  if (picked.length < 3) {
    for (const s of db.subjects) {
      if (usedSubjects.has(s.id)) continue;
      if (s.chapters.length === 0 && s.pyqSolved === 0) continue;
      picked.push({
        subjectId: s.id,
        subjectCode: s.code,
        subjectName: s.name,
        chapterTitle: s.chapters[0]?.title ?? 'Mixed PYQs',
        questionQuota: 0,
        reason: 'Cross-subject interleaving',
      });
      usedSubjects.add(s.id);
      if (picked.length >= 4) break;
    }
  }

  if (picked.length === 0) return [];
  const base = Math.floor(target / picked.length);
  let rem = target % picked.length;
  for (const item of picked) {
    item.questionQuota = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  }
  return picked;
}

export function buildRevisionCsv(
  revisions: RevisionRow[],
  today: string,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
  isTsv = false,
): string {
  const sep = isTsv ? '\t' : ',';
  const rows = sortRevisionsByUrgency(revisions, today, desiredRetention);
  const header = [
    'Subject',
    'Chapter',
    'Days Since Revision',
    'Stage',
    'Interval (Days)',
    'Confidence',
    'Next Due Date',
    'Due Now',
    'Action Method',
  ];
  const lines = [
    header.map((h) => (isTsv ? h : csvCell(h))).join(sep),
    ...rows.map((r) =>
      [
        r.subjectName,
        r.chapterTitle,
        r.daysSinceRevision,
        `S${r.stageIndex + 1}`,
        r.intervalDays,
        r.confidence,
        r.nextDueDate,
        r.isDue ? 'YES' : 'NO',
        r.actionMethod,
      ]
        .map((val) =>
          isTsv ? sanitizeSpreadsheetCell(val).replace(/[\t\r\n]+/g, ' ') : csvCell(val),
        )
        .join(sep),
    ),
  ];
  return lines.join('\n');
}

export function buildExportCsv(
  db: AppDatabase,
  scope: string,
  today: string,
): { filename: string; content: string; contentType: string } {
  if (scope === 'revisions') {
    return {
      filename: `gcc-revisions-${today}.csv`,
      content: buildRevisionCsv(db.revisions, today, db.settings.srDesiredRetention),
      contentType: 'text/csv; charset=utf-8',
    };
  }

  if (scope === 'pyqs') {
    const lines = [
      ['Subject Code', 'Subject', 'PYQ Solved', 'PYQ Target', 'Mocks Completed', 'Mocks Total']
        .map(csvCell)
        .join(','),
      ...db.subjects.map((s) =>
        [
          s.code,
          s.name,
          s.pyqSolved,
          s.pyqTarget,
          s.mockStats?.completed ?? 0,
          s.mockStats?.total ?? 0,
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    return {
      filename: `gcc-pyqs-${today}.csv`,
      content: lines.join('\n'),
      contentType: 'text/csv; charset=utf-8',
    };
  }

  const lines = [
    [
      'Subject Code',
      'Subject',
      'Chapter',
      'Item Type',
      'Title',
      'Planned Min',
      'Actual Min',
      'Completed',
      'Notes',
    ]
      .map(csvCell)
      .join(','),
  ];
  for (const s of db.subjects) {
    for (const ch of s.chapters) {
      for (const l of ch.lectures) {
        lines.push(
          [
            s.code,
            s.name,
            ch.title,
            'lecture',
            l.title,
            l.durationMinutes,
            l.actualMinutes ?? '',
            l.completed ? 'yes' : 'no',
            l.notes ?? '',
          ]
            .map(csvCell)
            .join(','),
        );
      }
    }
    for (const d of s.dpps) {
      lines.push(
        [
          s.code,
          s.name,
          d.chapterTag ?? '',
          'dpp',
          d.title,
          d.estimatedMinutes,
          d.actualMinutes ?? '',
          d.completed ? 'yes' : 'no',
          d.notes ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return {
    filename: `gcc-curriculum-${today}.csv`,
    content: lines.join('\n'),
    contentType: 'text/csv; charset=utf-8',
  };
}
