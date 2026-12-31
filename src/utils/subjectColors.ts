export const SUBJECT_COLOR_VARS = [
  'var(--subj-color-0)',
  'var(--subj-color-1)',
  'var(--subj-color-2)',
  'var(--subj-color-3)',
  'var(--subj-color-4)',
  'var(--subj-color-5)',
  'var(--subj-color-6)',
  'var(--subj-color-7)',
  'var(--subj-color-8)',
  'var(--subj-color-9)',
  'var(--subj-color-10)',
  'var(--subj-color-11)',
  'var(--subj-color-12)',
  'var(--subj-color-13)',
  'var(--subj-color-14)',
  'var(--subj-color-15)',
] as const;

export const SUBJECT_COLOR_COUNT = SUBJECT_COLOR_VARS.length;

/**
 * Returns a unique CSS color for a subject slot that does not collide with
 * semantic status/kind tokens used elsewhere in the site.
 */
export function getSubjectColor(index: number): string {
  const safeIndex = Math.max(0, Math.floor(index));
  if (safeIndex < SUBJECT_COLOR_COUNT) {
    return SUBJECT_COLOR_VARS[safeIndex];
  }
  const hue = Math.round(((safeIndex - SUBJECT_COLOR_COUNT) * 137.508 + 27) % 360);
  return `hsl(${hue}, 62%, 52%)`;
}

/**
 * Builds a deterministic subject-id -> unique color map across the full
 * subject list so colors never repeat or shift when filters are toggled.
 */
export function buildSubjectColorMap(
  subjects: ReadonlyArray<{ id: string }>,
): Record<string, string> {
  const map: Record<string, string> = {};
  subjects.forEach((subject, idx) => {
    map[subject.id] = getSubjectColor(idx);
  });
  return map;
}
