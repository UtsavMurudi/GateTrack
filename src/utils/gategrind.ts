import type { GateGrindProgressSnapshot, GateGrindSavedList, Subject } from '@shared/types';
import { normalizeMatchText } from './format';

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
