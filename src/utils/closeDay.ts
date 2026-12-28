import type { CloseDayLectureOverride, ScheduledBlock } from '@shared/types';

/**
 * Parses a positive minute override string, falling back when blank, non-positive, or non-finite.
 */
export function parsePositiveMinutesOrFallback(raw: string | undefined, fallback: number): number {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n)) : fallback;
}

/**
 * Builds Close Day blockOverrides without stamping plannedMinutes onto unfinished blocks.
 */
export function buildCloseDayOverrides(
  blocks: ReadonlyArray<Pick<ScheduledBlock, 'id' | 'plannedMinutes' | 'actualMinutes'>>,
  blockDone: Record<string, boolean>,
  blockMinutes: Record<string, string>,
  showOverrides: boolean,
): CloseDayLectureOverride[] {
  return blocks.map((b) => {
    const completed = Boolean(blockDone[b.id]);
    if (!completed) return { blockId: b.id, completed: false };
    if (showOverrides) {
      return {
        blockId: b.id,
        actualMinutes: parsePositiveMinutesOrFallback(blockMinutes[b.id], b.plannedMinutes),
        completed: true,
      };
    }
    return b.actualMinutes !== undefined
      ? { blockId: b.id, actualMinutes: Math.max(1, Math.round(b.actualMinutes)), completed: true }
      : { blockId: b.id, completed: true };
  });
}
