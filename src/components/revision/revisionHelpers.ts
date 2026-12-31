import type { ConfidenceLevel, EnrichedRevisionRow } from '@shared/types';

export const RSD_TOOLTIP_TEXT =
  'R (Retrievability): chance you still recall this chapter today.\nS (Stability): days for R to drop from 100% → 90%.\nD (Difficulty): 1–10 score (lower = easier).';

export function formatDecayDays(days: number): string {
  if (days <= 0) return '0d';
  if (days < 10) return `${(Math.round(days * 10) / 10).toFixed(1).replace(/\.0$/, '')}d`;
  return `${Math.round(days)}d`;
}

export function formatRelativeDays(days: number): string {
  if (days <= 0) return 'Already passed';
  const whole = Math.ceil(days);
  if (whole === 1) return 'Tomorrow';
  if (whole < 60) return `in ${whole} days`;
  const months = Math.round(whole / 30);
  return months === 1 ? 'in ~1 month' : `in ~${months} months`;
}

export function difficultyLabel(difficulty: number): string {
  if (difficulty < 4) return 'easy';
  if (difficulty < 6.5) return 'moderate';
  return 'hard';
}

export function buildOutlookMilestones(goalPct: number): Array<{ pct: number; meaning: string; isGoal: boolean }> {
  return [
    { pct: goalPct, meaning: 'Your goal', isGoal: true },
    { pct: 80, meaning: 'Fading', isGoal: false },
    { pct: 70, meaning: 'Fuzzy', isGoal: false },
    { pct: 50, meaning: 'Half-forgotten', isGoal: false },
  ];
}

export const CONF_OPTIONS: ReadonlyArray<{
  level: ConfidenceLevel;
  label: string;
  fullLabel: string;
  title: string;
}> = [
  {
    level: 'low',
    label: 'Low',
    fullLabel: 'Low (Lapse Repair)',
    title: 'FSRS Again (1): forgot it — lowers stability, caps next interval to 1–3d, triggers lapse repair',
  },
  {
    level: 'medium',
    label: 'Med',
    fullLabel: 'Med (Hard)',
    title: 'FSRS Hard (2): recalled with effort — conservative stability and interval growth',
  },
  {
    level: 'high',
    label: 'High',
    fullLabel: 'High (Good)',
    title: 'FSRS Good (3): recalled cleanly — standard FSRS stability growth (at least previous stability + 1d)',
  },
];

export function previewDaysFor(row: EnrichedRevisionRow, level: ConfidenceLevel): number | undefined {
  const val = row.previewIntervals?.[level];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export function gradeTooltip(row: EnrichedRevisionRow, opt: (typeof CONF_OPTIONS)[number]): string {
  const days = previewDaysFor(row, opt.level);
  return days !== undefined ? `${opt.title} · Next: ${days}d` : opt.title;
}

export function formatStageBadge(stageIndex: number, stageLabel: string): string {
  const trimmed = stageLabel.trim();
  if (/^S\d+\b/i.test(trimmed)) return trimmed;
  return `S${stageIndex + 1} · ${trimmed}`;
}
