import { randomUUID } from 'node:crypto';
import type { LedAccent, PlannedTest, SourceKind, SourceSwitchMode } from '../../types.js';

export const TEST_KINDS: PlannedTest['kind'][] = ['weekly', 'full_syllabus', 'other'];
export const SOURCE_KINDS: SourceKind[] = ['batch', 'khazana'];
export const SWITCH_MODES: SourceSwitchMode[] = [
  'merge_keep_progress',
  'switch_archive_old',
  'supplementary',
];
export const ACCENTS: LedAccent[] = ['amber', 'olive', 'cobalt', 'red'];

export function id(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}
