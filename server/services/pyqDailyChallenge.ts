import { randomUUID } from 'node:crypto';
import type {
  AppDatabase,
  DailyChallengeRecord,
  PyqIndex,
  PyqQuestion,
  PyqTestSession,
} from '../types.js';
import { getBranchTopicSynonyms } from './branchSyllabus.js';
import {
  classifyChapterPhase,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from './pyqMapper.js';
import {
  DEFAULT_DAILY_CHALLENGE_MINUTES,
  seededShuffle,
} from './pyqShared.js';

const TARGET_GA = 5;
const TARGET_NOW = 6;
const TARGET_DONE = 4;
const TOTAL_DAILY = TARGET_GA + TARGET_NOW + TARGET_DONE;

/**
 * Generates (or returns cached) Daily 15-MCQ Challenge for `date`:
 *   5 General Aptitude + 6 Completing Now + 4 Completed (strictly keyed MCQs).
 * Rebalances cleanly across remaining pools when any bucket is short and sets `fallbackUsed: true`.
 */
export function getOrGenerateDailyChallenge(
  db: AppDatabase,
  index: PyqIndex,
  date: string,
  opts?: { forceRegenerate?: boolean },
): DailyChallengeRecord {
  if (!db.pyqDailyChallenges) db.pyqDailyChallenges = {};
  const existing = db.pyqDailyChallenges[date];
  if (existing && !opts?.forceRegenerate) {
    return existing;
  }

  const seed = opts?.forceRegenerate ? `${date}:${randomUUID().slice(0, 6)}` : `daily:${date}`;
  const synonyms = getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch);
  const subjectById = new Map(db.subjects.map((s) => [s.id, s]));

  const gaPool: PyqQuestion[] = [];
  const nowPool: PyqQuestion[] = [];
  const donePool: PyqQuestion[] = [];
  const otherPool: PyqQuestion[] = [];

  for (const q of index.questions) {
    const target = resolveQuestionTarget(q, db, synonyms);
    if (target.quarantined || q.isDescriptive) continue;
    const eff = getEffectiveQuestionKey(q, db);
    // Daily 15 is strictly keyed MCQs (never subjective/descriptive prompts)
    if (!eff.hasKey || eff.questionType !== 'MCQ') continue;

    const subj = target.subjectId ? subjectById.get(target.subjectId) : undefined;
    const isGa =
      /aptitude/i.test(q.subjectHint) ||
      q.exam === 'GATE GA' ||
      Boolean(subj && (subj.code.toUpperCase() === 'AE' || /aptitude/i.test(subj.name)));

    if (isGa) {
      gaPool.push(q);
      continue;
    }

    if (subj && target.chapterId) {
      const phase = classifyChapterPhase(subj, target.chapterId);
      if (phase === 'completed') {
        donePool.push(q);
      } else if (phase === 'completing_now') {
        nowPool.push(q);
      } else {
        otherPool.push(q);
      }
    } else {
      otherPool.push(q);
    }
  }

  const used = new Set<string>();
  const take = (pool: PyqQuestion[], n: number): PyqQuestion[] => {
    const out: PyqQuestion[] = [];
    for (const q of seededShuffle(pool, `${seed}:${pool.length}`)) {
      if (out.length >= n) break;
      if (used.has(q.id)) continue;
      used.add(q.id);
      out.push(q);
    }
    return out;
  };

  const pickedGa = take(gaPool, TARGET_GA);
  const pickedNow = take(nowPool, TARGET_NOW);
  const pickedDone = take(donePool, TARGET_DONE);

  const shortfall = TOTAL_DAILY - (pickedGa.length + pickedNow.length + pickedDone.length);
  const extras: PyqQuestion[] = [];
  const reasons: string[] = [];

  if (pickedGa.length < TARGET_GA) reasons.push(`GA had ${pickedGa.length}/${TARGET_GA}`);
  if (pickedNow.length < TARGET_NOW) reasons.push(`Completing Now had ${pickedNow.length}/${TARGET_NOW}`);
  if (pickedDone.length < TARGET_DONE) reasons.push(`Completed had ${pickedDone.length}/${TARGET_DONE}`);

  if (shortfall > 0) {
    extras.push(...take([...nowPool, ...donePool, ...gaPool, ...otherPool], shortfall));
  }

  const allPicked = [...pickedGa, ...pickedNow, ...pickedDone, ...extras];
  if (allPicked.length === 0) {
    throw new Error('No keyed MCQ questions available in the index for Daily 15.');
  }

  const pyqSettings = db.settings.pyqSettings;
  const record: DailyChallengeRecord = {
    date,
    seed,
    questionIds: allPicked.map((q) => q.id),
    gaCount: pickedGa.length,
    completingNowCount: pickedNow.length,
    completedCount: pickedDone.length,
    fallbackUsed: reasons.length > 0,
    ...(reasons.length > 0 ? { fallbackReason: `Rebalanced: ${reasons.join(', ')}` } : {}),
    untimed: Boolean(pyqSettings?.dailyChallengeUntimed),
    durationMinutes: pyqSettings?.dailyChallengeMinutes ?? DEFAULT_DAILY_CHALLENGE_MINUTES,
  };

  db.pyqDailyChallenges[date] = record;
  return record;
}

export function startDailyChallengeTest(
  db: AppDatabase,
  index: PyqIndex,
  date: string,
): PyqTestSession {
  let activeDaily = getOrGenerateDailyChallenge(db, index, date);
  if (activeDaily.testId) {
    const existing = db.pyqTests?.find((t) => t.id === activeDaily.testId);
    if (existing) return existing;
  }

  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  let qs = activeDaily.questionIds.map((id) => qMap.get(id)).filter((q): q is PyqQuestion => Boolean(q));
  if (qs.length === 0) {
    activeDaily = getOrGenerateDailyChallenge(db, index, date, { forceRegenerate: true });
    qs = activeDaily.questionIds.map((id) => qMap.get(id)).filter((q): q is PyqQuestion => Boolean(q));
    if (qs.length === 0) {
      throw new Error('No keyed MCQ questions available in the index for Daily 15.');
    }
  }
  let totalMarks = 0;
  const items = qs.map((q, idx) => {
    const eff = getEffectiveQuestionKey(q, db);
    totalMarks += eff.marks;
    return {
      questionId: q.id,
      order: idx + 1,
      marks: eff.marks,
      questionType: eff.questionType,
      examYear: q.examYear,
    };
  });

  const nowIso = new Date().toISOString();
  const session: PyqTestSession = {
    id: `test-daily-${date}-${randomUUID().slice(0, 6)}`,
    title: `Daily 15 MCQ · ${date}`,
    mode: 'daily_15',
    status: 'in_progress',
    untimed: Boolean(activeDaily.untimed),
    durationMinutes: activeDaily.durationMinutes,
    elapsedSeconds: 0,
    totalMarks,
    startedAt: nowIso,
    updatedAt: nowIso,
    items,
  };

  if (!db.pyqTests) db.pyqTests = [];
  db.pyqTests.unshift(session);
  activeDaily.testId = session.id;
  return session;
}
