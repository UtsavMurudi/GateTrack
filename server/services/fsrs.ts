import type { ConfidenceLevel, FsrsState } from '../types.js';

/**
 * Pure TypeScript FSRS-6 DSR (Difficulty, Stability, Retrievability) scheduler.
 * Default 21-parameter weights published by open-spaced-repetition (MIT).
 */
export const FSRS_DEFAULT_WEIGHTS = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
  0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658,
  0.1542,
] as const;

export const DEFAULT_DESIRED_RETENTION = 0.9;
export const MIN_DESIRED_RETENTION = 0.85;
export const MAX_DESIRED_RETENTION = 0.94;

// FSRS rating scale mapped from GCC confidence buttons:
// low -> Again (1), medium -> Hard (2), high -> Good (3)
export type FsrsRating = 1 | 2 | 3 | 4;

export function confidenceToRating(confidence: ConfidenceLevel): FsrsRating {
  if (confidence === 'low') return 1;
  if (confidence === 'medium') return 2;
  return 3;
}

export function clampDesiredRetention(value?: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_DESIRED_RETENTION;
  return Math.max(MIN_DESIRED_RETENTION, Math.min(MAX_DESIRED_RETENTION, Math.round(n * 100) / 100));
}

function clampDifficulty(d: number): number {
  return Math.max(1, Math.min(10, Math.round(d * 100) / 100));
}

function clampStability(s: number): number {
  return Math.max(0.5, Math.min(3650, Math.round(s * 100) / 100));
}

export function initFsrsStateFromLegacy(
  intervalDays: number,
  confidence: ConfidenceLevel,
  totalRevisions = 0,
): FsrsState {
  const baseDifficulty = confidence === 'low' ? 7.2 : confidence === 'medium' ? 5.2 : 3.6;
  const stability = clampStability(Math.max(1, intervalDays || 3));
  return {
    stability,
    difficulty: baseDifficulty,
    reps: Math.max(0, totalRevisions),
    lapses: confidence === 'low' && totalRevisions > 0 ? 1 : 0,
    desiredRetention: DEFAULT_DESIRED_RETENTION,
  };
}

export function computeRetrievability(
  elapsedDays: number,
  stabilityDays: number,
  decay = FSRS_DEFAULT_WEIGHTS[20],
): number {
  const s = Math.max(0.5, stabilityDays);
  const t = Math.max(0, elapsedDays);
  const factor = Math.pow(0.9, -1 / decay) - 1;
  const r = Math.pow(1 + factor * (t / s), -decay);
  return Math.max(0, Math.min(1, r));
}

/**
 * Exact elapsed days from last revision (t = 0, R = 100%) until retrievability
 * degrades to targetRetention (e.g. 0.90, 0.80, 0.70, 0.50).
 */
export function daysForRetrievability(
  stabilityDays: number,
  targetRetention: number,
  decay = FSRS_DEFAULT_WEIGHTS[20],
): number {
  const s = Math.max(0.5, stabilityDays);
  const target = Math.max(0.01, Math.min(0.999, targetRetention));
  const factor = Math.pow(0.9, -1 / decay) - 1;
  return (s / factor) * (Math.pow(target, -1 / decay) - 1);
}

/**
 * Days remaining from elapsedDays until retrievability drops to targetRetention.
 * Returns 0 when retrievability is already at or below targetRetention.
 */
export function remainingDaysForRetrievability(
  stabilityDays: number,
  elapsedDays: number,
  targetRetention: number,
  decay = FSRS_DEFAULT_WEIGHTS[20],
): number {
  return Math.max(
    0,
    daysForRetrievability(stabilityDays, targetRetention, decay) - Math.max(0, elapsedDays),
  );
}

export function nextIntervalFromStability(
  stabilityDays: number,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
  decay = FSRS_DEFAULT_WEIGHTS[20],
): number {
  const dr = clampDesiredRetention(desiredRetention);
  const s = Math.max(0.5, stabilityDays);
  const factor = Math.pow(0.9, -1 / decay) - 1;
  const raw = (s / factor) * (Math.pow(dr, -1 / decay) - 1);
  return Math.max(1, Math.min(365, Math.round(raw)));
}

function initDifficulty(rating: FsrsRating, w = FSRS_DEFAULT_WEIGHTS): number {
  return clampDifficulty(w[4] - Math.exp(w[5] * (rating - 1)) + 1);
}

function nextDifficulty(d: number, rating: FsrsRating, w = FSRS_DEFAULT_WEIGHTS): number {
  const delta = -w[6] * (rating - 3);
  const damped = d + delta * ((10 - d) / 9);
  const d0Easy = initDifficulty(4, w);
  return clampDifficulty(w[7] * d0Easy + (1 - w[7]) * damped);
}

function stabilityOnRecall(
  d: number,
  s: number,
  r: number,
  rating: FsrsRating,
  w = FSRS_DEFAULT_WEIGHTS,
): number {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  const growth =
    Math.exp(w[8]) *
    (11 - d) *
    Math.pow(s, -w[9]) *
    (Math.exp((1 - r) * w[10]) - 1) *
    hardPenalty *
    easyBonus;
  return clampStability(s * (1 + growth));
}

function stabilityOnForget(
  d: number,
  s: number,
  r: number,
  w = FSRS_DEFAULT_WEIGHTS,
): number {
  const nextS =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) *
    Math.exp((1 - r) * w[14]);
  return clampStability(Math.min(s, nextS));
}

export interface FsrsStepResult {
  nextState: FsrsState;
  intervalDays: number;
  retrievabilityBefore: number;
  stageIndex: number;
}

const LADDER_BENCHMARKS = [3, 7, 14, 30, 60, 120, 180, 240];

export function stageIndexForInterval(intervalDays: number): number {
  let best = 0;
  let minDiff = Infinity;
  for (let i = 0; i < LADDER_BENCHMARKS.length; i += 1) {
    const diff = Math.abs(LADDER_BENCHMARKS[i] - intervalDays);
    if (diff < minDiff) {
      minDiff = diff;
      best = i;
    }
  }
  return best;
}

export function stepFsrs(
  prevState: FsrsState | undefined,
  rating: FsrsRating,
  elapsedDays: number,
  desiredRetention = DEFAULT_DESIRED_RETENTION,
): FsrsStepResult {
  const w = FSRS_DEFAULT_WEIGHTS;
  const dr = clampDesiredRetention(desiredRetention);
  const t = Math.max(0, elapsedDays);

  if (!prevState || !Number.isFinite(prevState.stability) || prevState.stability <= 0) {
    const stability = clampStability(w[rating - 1]);
    const difficulty = initDifficulty(rating, w);
    const intervalDays = rating === 1 ? 1 : Math.max(2, nextIntervalFromStability(stability, dr, w[20]));
    return {
      nextState: {
        stability,
        difficulty,
        reps: 1,
        lapses: rating === 1 ? 1 : 0,
        desiredRetention: dr,
      },
      intervalDays,
      retrievabilityBefore: 1,
      stageIndex: stageIndexForInterval(intervalDays),
    };
  }

  const prevStability = clampStability(prevState.stability);
  const prevDifficulty = Number.isFinite(prevState.difficulty)
    ? clampDifficulty(prevState.difficulty)
    : 5;
  const r = computeRetrievability(t, prevStability, w[20]);
  const nextD = nextDifficulty(prevDifficulty, rating, w);
  let nextS: number;
  let lapses = prevState.lapses || 0;
  let intervalDays: number;

  if (rating === 1) {
    nextS = stabilityOnForget(prevDifficulty, prevStability, r, w);
    lapses += 1;
    // Cap lapse repair interval to 1..3 days so forgotten topics return fast
    intervalDays = Math.max(1, Math.min(3, nextIntervalFromStability(nextS, dr, w[20])));
  } else {
    nextS = stabilityOnRecall(prevDifficulty, prevStability, r, rating, w);
    intervalDays = nextIntervalFromStability(nextS, dr, w[20]);
    if (rating === 3) {
      const prevIntervalFloor = nextIntervalFromStability(prevStability, dr, w[20]);
      intervalDays = Math.max(prevIntervalFloor + 1, intervalDays);
    }
  }

  return {
    nextState: {
      stability: nextS,
      difficulty: nextD,
      reps: (prevState.reps || 0) + 1,
      lapses,
      desiredRetention: dr,
    },
    intervalDays: Math.max(1, Math.min(365, intervalDays)),
    retrievabilityBefore: Math.round(r * 1000) / 1000,
    stageIndex: stageIndexForInterval(intervalDays),
  };
}
