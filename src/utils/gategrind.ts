import type {
  GateGrindDirectStatus,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  Subject,
} from '@shared/types';
import { api } from './api';
import { normalizeMatchText } from './format';

export interface GateGrindPullResponse {
  synced: boolean;
  counts: { added: number; updated: number; kept: number };
  warnings?: string[];
  status: GateGrindDirectStatus;
}

export function formatGateGrindSyncMessage(
  counts: GateGrindPullResponse['counts'],
  warnings?: string[],
): string {
  const changed = counts.added + counts.updated;
  const msg =
    changed > 0
      ? `GATE Grind synced: +${counts.added} added, ~${counts.updated} updated, =${counts.kept} kept.`
      : `GATE Grind is up to date (=${counts.kept} kept).`;
  return warnings?.length ? `${msg} Note: ${warnings[0]}` : msg;
}

export function pullGateGrind(): Promise<GateGrindPullResponse> {
  return api.post<GateGrindPullResponse>('/sync/gategrind/pull', undefined, {
    timeoutMs: 60_000,
  });
}

export function listsForSubject(
  subject: Subject,
  snapshot?: GateGrindProgressSnapshot,
): GateGrindSavedList[] {
  if (!snapshot?.lists?.length) return [];
  const subjNorm = normalizeMatchText(subject.name);
  return snapshot.lists.filter((list) => {
    if (list.subjectId && list.subjectId === subject.id) return true;
    if (subjNorm && list.subjectName && normalizeMatchText(list.subjectName) === subjNorm) return true;
    return false;
  });
}
