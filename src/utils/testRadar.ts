import type { Subject } from '@shared/types';

export type RadarMetric = 'questions' | 'marks';
export type RadarGroupingMode = 'subjects' | 'chapters' | 'topics';

export interface RadarTestItem {
  marks: 1 | 2;
  correct?: boolean | null;
  skipped?: boolean;
  selfChecked?: boolean;
  subjectId?: string;
  chapterId?: string;
  subjectHint?: string;
  topicHint?: string;
}

export interface RadarAxisDatum {
  key: string;
  shortLabel: string;
  label: string;
  total: number;
  correct: number;
  wrong: number;
  skipped: number;
  selfCheck: number;
  questionCount: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  selfCheckCount: number;
  accuracyPct: number;
  questionIndices: number[];
}

export interface AccuracyRadarData {
  mode: RadarGroupingMode;
  metric: RadarMetric;
  maxTotal: number;
  axes: RadarAxisDatum[];
}

const MAX_DISPLAY_AXES = 10;
const TOP_AXES_BEFORE_OTHER = 9;

function truncateLabel(raw: string, maxLen: number): string {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

interface ResolvedItemMeta {
  subjectKey: string;
  subjectShort: string;
  subjectLabel: string;
  chapterKey: string;
  chapterLabel: string;
  topicKey: string;
  topicLabel: string;
}

function resolveItemMeta(
  item: RadarTestItem,
  subjectById: Map<string, Pick<Subject, 'id' | 'code' | 'name' | 'chapters'>>,
): ResolvedItemMeta {
  const topicClean = item.topicHint?.trim() || '';
  const topicKey = topicClean ? `topic:${topicClean.toLowerCase()}` : '__unassigned__';
  const topicLabel = topicClean || 'Unassigned';

  if (item.subjectId) {
    const subj = subjectById.get(item.subjectId);
    if (subj) {
      const ch = item.chapterId
        ? subj.chapters.find((c) => c.id === item.chapterId)
        : undefined;
      return {
        subjectKey: subj.id,
        subjectShort: subj.code,
        subjectLabel: subj.name,
        chapterKey: ch ? `${subj.id}::${ch.id}` : `${subj.id}::__unassigned__`,
        chapterLabel: ch ? ch.title : 'Unassigned',
        topicKey,
        topicLabel,
      };
    }
  }

  const hintClean = item.subjectHint?.trim() || '';
  if (hintClean) {
    const subjectKey = `hint:${hintClean.toLowerCase()}`;
    return {
      subjectKey,
      subjectShort: truncateLabel(hintClean, 18),
      subjectLabel: hintClean,
      chapterKey: topicClean ? topicKey : `${subjectKey}::__unassigned__`,
      chapterLabel: topicLabel,
      topicKey,
      topicLabel,
    };
  }

  return {
    subjectKey: '__unassigned__',
    subjectShort: 'Unassigned',
    subjectLabel: 'Unassigned',
    chapterKey: '__unassigned__',
    chapterLabel: 'Unassigned',
    topicKey,
    topicLabel,
  };
}

/**
 * Aggregates completed test items into radar chart axes:
 * - 2+ distinct subjects -> subjects (short labels use `subject.code`)
 * - 1 subject with 2+ chapters -> chapters
 * - 1 subject & <=1 chapter with 2+ topic hints -> topics
 * - All questions (including skipped & self-check) contribute to `total`
 *   ("All correct" ceiling), while only `correct === true` extends `correct`.
 * - When more than 10 axes exist, keeps the top 9 by `total` and groups the rest into `Other`.
 */
export function buildAccuracyRadarData(
  items: RadarTestItem[],
  subjects: Pick<Subject, 'id' | 'code' | 'name' | 'chapters'>[] = [],
  metric: RadarMetric = 'questions',
): AccuracyRadarData {
  if (items.length === 0) {
    return { mode: 'subjects', metric, maxTotal: 0, axes: [] };
  }

  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const metas = items.map((item) => resolveItemMeta(item, subjectById));

  const distinctSubjects = new Set(metas.map((m) => m.subjectKey));
  const distinctChapters = new Set(metas.map((m) => m.chapterKey));
  const distinctTopics = new Set(metas.map((m) => m.topicKey));

  let mode: RadarGroupingMode = 'subjects';
  if (distinctSubjects.size === 1) {
    if (distinctChapters.size >= 2) {
      mode = 'chapters';
    } else if (distinctTopics.size >= 2) {
      mode = 'topics';
    } else {
      mode = 'chapters';
    }
  }

  const buckets = new Map<string, RadarAxisDatum>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const meta = metas[i];
    const key =
      mode === 'subjects'
        ? meta.subjectKey
        : mode === 'chapters'
          ? meta.chapterKey
          : meta.topicKey;
    const label =
      mode === 'subjects'
        ? meta.subjectLabel
        : mode === 'chapters'
          ? meta.chapterLabel
          : meta.topicLabel;
    const shortLabel =
      mode === 'subjects' ? meta.subjectShort : truncateLabel(label, 18);

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        shortLabel,
        label,
        total: 0,
        correct: 0,
        wrong: 0,
        skipped: 0,
        selfCheck: 0,
        questionCount: 0,
        correctCount: 0,
        wrongCount: 0,
        skippedCount: 0,
        selfCheckCount: 0,
        accuracyPct: 0,
        questionIndices: [],
      };
      buckets.set(key, bucket);
    }

    const weight = metric === 'marks' ? item.marks : 1;
    bucket.total += weight;
    bucket.questionCount += 1;
    bucket.questionIndices.push(i);

    if (item.correct === true) {
      bucket.correct += weight;
      bucket.correctCount += 1;
    } else if (item.correct === false) {
      bucket.wrong += weight;
      bucket.wrongCount += 1;
    } else if (item.selfChecked) {
      bucket.selfCheck += weight;
      bucket.selfCheckCount += 1;
    } else {
      bucket.skipped += weight;
      bucket.skippedCount += 1;
    }
  }

  const sorted = [...buckets.values()].sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.questionCount !== a.questionCount) return b.questionCount - a.questionCount;
    return a.label.localeCompare(b.label);
  });

  let finalAxes = sorted;
  if (sorted.length > MAX_DISPLAY_AXES) {
    const head = sorted.slice(0, TOP_AXES_BEFORE_OTHER);
    const tail = sorted.slice(TOP_AXES_BEFORE_OTHER);
    const unitLabel =
      mode === 'subjects' ? 'subjects' : mode === 'chapters' ? 'chapters' : 'topics';
    const other: RadarAxisDatum = {
      key: '__other__',
      shortLabel: 'Other',
      label: `Other (${tail.length} ${unitLabel})`,
      total: 0,
      correct: 0,
      wrong: 0,
      skipped: 0,
      selfCheck: 0,
      questionCount: 0,
      correctCount: 0,
      wrongCount: 0,
      skippedCount: 0,
      selfCheckCount: 0,
      accuracyPct: 0,
      questionIndices: [],
    };
    for (const ax of tail) {
      other.total += ax.total;
      other.correct += ax.correct;
      other.wrong += ax.wrong;
      other.skipped += ax.skipped;
      other.selfCheck += ax.selfCheck;
      other.questionCount += ax.questionCount;
      other.correctCount += ax.correctCount;
      other.wrongCount += ax.wrongCount;
      other.skippedCount += ax.skippedCount;
      other.selfCheckCount += ax.selfCheckCount;
      other.questionIndices.push(...ax.questionIndices);
    }
    other.questionIndices.sort((a, b) => a - b);
    finalAxes = [...head, other];
  }

  let maxTotal = 0;
  for (const ax of finalAxes) {
    ax.accuracyPct = ax.total > 0 ? Math.round((ax.correct / ax.total) * 100) : 0;
    if (ax.total > maxTotal) maxTotal = ax.total;
  }

  return { mode, metric, maxTotal, axes: finalAxes };
}

/**
 * Picks the best question index to jump to when clicking a radar axis:
 * prefers wrong -> skipped -> self-check -> first question in the axis.
 */
export function pickAxisJumpIndex(axis: RadarAxisDatum, items: RadarTestItem[]): number {
  const wrongIdx = axis.questionIndices.find((i) => items[i]?.correct === false);
  if (wrongIdx !== undefined) return wrongIdx;
  const skippedIdx = axis.questionIndices.find(
    (i) => items[i]?.correct !== true && !items[i]?.selfChecked,
  );
  if (skippedIdx !== undefined) return skippedIdx;
  const selfIdx = axis.questionIndices.find((i) => items[i]?.selfChecked === true);
  if (selfIdx !== undefined) return selfIdx;
  return axis.questionIndices[0] ?? 0;
}
