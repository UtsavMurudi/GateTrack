import type { CloseDayLectureOverride, ScheduledBlock } from '@shared/types';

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
        actualMinutes: Math.max(1, Math.round(Number(blockMinutes[b.id]) || b.plannedMinutes)),
        completed: true,
      };
    }
    return b.actualMinutes !== undefined
      ? { blockId: b.id, actualMinutes: Math.max(1, Math.round(b.actualMinutes)), completed: true }
      : { blockId: b.id, completed: true };
  });
}
