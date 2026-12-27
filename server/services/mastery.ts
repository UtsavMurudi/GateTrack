import type {
  MasteryBreakdown,
  MasteryWeights,
  OverallMasterySummary,
  Subject,
} from '../types.js';

export const DEFAULT_MASTERY_WEIGHTS: MasteryWeights = {
  lectures: 40,
  dpps: 20,
  pyqs: 40,
};

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function safeWeight(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

export function normalizeWeights(raw: Partial<MasteryWeights> | undefined): MasteryWeights {
  const lectures = safeWeight(raw?.lectures, DEFAULT_MASTERY_WEIGHTS.lectures);
  const dpps = safeWeight(raw?.dpps, DEFAULT_MASTERY_WEIGHTS.dpps);
  const pyqs = safeWeight(raw?.pyqs, DEFAULT_MASTERY_WEIGHTS.pyqs);
  const sum = lectures + dpps + pyqs;
  if (!Number.isFinite(sum) || sum <= 0) {
    return { ...DEFAULT_MASTERY_WEIGHTS };
  }
  const wL = round1((lectures / sum) * 100);
  const wD = round1((dpps / sum) * 100);
  const wP = round1((pyqs / sum) * 100);
  const drift = round1(100 - (wL + wD + wP));
  if (drift !== 0) {
    if (wL >= wD && wL >= wP) return { lectures: round1(wL + drift), dpps: wD, pyqs: wP };
    if (wD >= wL && wD >= wP) return { lectures: wL, dpps: round1(wD + drift), pyqs: wP };
    return { lectures: wL, dpps: wD, pyqs: round1(wP + drift) };
  }
  return { lectures: wL, dpps: wD, pyqs: wP };
}

/**
 * Computes Subject Mastery % from configured weights (default 40% Lectures / 20% Subject DPPs / 40% PYQs).
 * Buckets with 0 total/target are excluded and remaining weights re-normalize cleanly to 100%.
 */
export function computeSubjectMastery(
  subject: Subject,
  weights: MasteryWeights = DEFAULT_MASTERY_WEIGHTS,
): MasteryBreakdown {
  let lecturesTotal = 0;
  let lecturesDone = 0;
  for (const ch of subject.chapters) {
    lecturesTotal += ch.lectures.length;
    for (const lec of ch.lectures) {
      if (lec.completed) lecturesDone += 1;
    }
  }

  const dppsTotal = subject.dpps.length;
  const dppsDone = subject.dpps.filter((d) => d.completed).length;

  const pyqTarget = Math.max(0, subject.pyqTarget || 0);
  const pyqSolved = Math.max(0, subject.pyqSolved || 0);

  const lecturesPct = lecturesTotal > 0 ? clampPct((lecturesDone / lecturesTotal) * 100) : 0;
  const dppsPct = dppsTotal > 0 ? clampPct((dppsDone / dppsTotal) * 100) : 0;
  const pyqVolumePct = pyqTarget > 0 ? clampPct((pyqSolved / pyqTarget) * 100) : 0;
  const hasAcc = subject.pyqAccuracyPct !== undefined && Number.isFinite(subject.pyqAccuracyPct);
  const clampedAcc = hasAcc ? clampPct(subject.pyqAccuracyPct!) : 0;
  const pyqPct = hasAcc
    ? clampPct(pyqVolumePct * (0.5 + 0.5 * (clampedAcc / 100)))
    : pyqVolumePct;

  const activeLectures = lecturesTotal > 0 ? Math.max(0, weights.lectures) : 0;
  const activeDpps = dppsTotal > 0 ? Math.max(0, weights.dpps) : 0;
  const activePyqs = pyqTarget > 0 ? Math.max(0, weights.pyqs) : 0;
  const denom = activeLectures + activeDpps + activePyqs;

  let effectiveWeights: MasteryWeights = { lectures: 0, dpps: 0, pyqs: 0 };
  let masteryPct = 0;

  if (denom > 0) {
    const wL = activeLectures / denom;
    const wD = activeDpps / denom;
    const wP = activePyqs / denom;
    effectiveWeights = {
      lectures: round1(wL * 100),
      dpps: round1(wD * 100),
      pyqs: round1(wP * 100),
    };
    masteryPct = clampPct(wL * lecturesPct + wD * dppsPct + wP * pyqPct);
  }

  return {
    subjectId: subject.id,
    subjectCode: subject.code,
    subjectName: subject.name,
    accent: subject.accent,
    lecturesDone,
    lecturesTotal,
    lecturesPct: round1(lecturesPct),
    dppsDone,
    dppsTotal,
    dppsPct: round1(dppsPct),
    pyqSolved,
    pyqTarget,
    pyqPct: round1(pyqPct),
    pyqAccuracyPct: hasAcc ? round1(clampedAcc) : undefined,
    pyqEffectivePct: round1(pyqPct),
    effectiveWeights,
    masteryPct: round1(masteryPct),
  };
}

export function computeOverallMastery(
  subjects: Subject[],
  weights: MasteryWeights = DEFAULT_MASTERY_WEIGHTS,
): OverallMasterySummary {
  const ordered = [...subjects].sort((a, b) => a.order - b.order);
  const breakdowns = ordered.map((s) => computeSubjectMastery(s, weights));

  let lecturesDone = 0;
  let lecturesTotal = 0;
  let dppsDone = 0;
  let dppsTotal = 0;
  let pyqSolved = 0;
  let pyqTarget = 0;

  for (const b of breakdowns) {
    lecturesDone += b.lecturesDone;
    lecturesTotal += b.lecturesTotal;
    dppsDone += b.dppsDone;
    dppsTotal += b.dppsTotal;
    pyqSolved += b.pyqSolved;
    pyqTarget += b.pyqTarget;
  }

  // Re-normalize across aggregate buckets when subjects exist
  const activeLectures = lecturesTotal > 0 ? Math.max(0, weights.lectures) : 0;
  const activeDpps = dppsTotal > 0 ? Math.max(0, weights.dpps) : 0;
  const activePyqs = pyqTarget > 0 ? Math.max(0, weights.pyqs) : 0;
  const denom = activeLectures + activeDpps + activePyqs;

  let overallPct = 0;
  if (denom > 0) {
    const lPct = lecturesTotal > 0 ? clampPct((lecturesDone / lecturesTotal) * 100) : 0;
    const dPct = dppsTotal > 0 ? clampPct((dppsDone / dppsTotal) * 100) : 0;
    const anyHasAccuracy = breakdowns.some((b) => b.pyqAccuracyPct !== undefined);
    const pPct =
      pyqTarget > 0
        ? anyHasAccuracy
          ? clampPct(
              breakdowns.reduce(
                (sum, b) => sum + (b.pyqTarget > 0 ? b.pyqPct * b.pyqTarget : 0),
                0,
              ) / pyqTarget,
            )
          : clampPct((pyqSolved / pyqTarget) * 100)
        : 0;
    overallPct = round1(
      (activeLectures / denom) * lPct +
        (activeDpps / denom) * dPct +
        (activePyqs / denom) * pPct,
    );
  }

  return {
    overallPct,
    lecturesDone,
    lecturesTotal,
    dppsDone,
    dppsTotal,
    pyqSolved,
    pyqTarget,
    subjects: breakdowns,
  };
}
