import { randomUUID } from 'node:crypto';
import type { AppDatabase, PyqListSummary, PyqQuestionList } from '../types.js';

export const MAX_PYQ_LIST_NAME_LENGTH = 60;
export const MAX_PYQ_LISTS = 50;

export class PyqListError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PyqListError';
    this.status = status;
  }
}

function normalizeListName(rawName: unknown): string {
  const name = typeof rawName === 'string' ? rawName.trim().replace(/\s+/g, ' ') : '';
  if (!name) {
    throw new PyqListError('List name is required.', 400);
  }
  if (name.length > MAX_PYQ_LIST_NAME_LENGTH) {
    throw new PyqListError(`List name must be ${MAX_PYQ_LIST_NAME_LENGTH} characters or fewer.`, 400);
  }
  return name;
}

function assertUniqueName(db: AppDatabase, name: string, excludeId?: string): void {
  const lower = name.toLowerCase();
  const collision = (db.pyqLists ?? []).some(
    (l) => l.id !== excludeId && l.name.trim().toLowerCase() === lower,
  );
  if (collision) {
    throw new PyqListError(`A list named "${name}" already exists.`, 400);
  }
}

export function listPyqLists(db: AppDatabase): PyqListSummary[] {
  const attempts = db.pyqAttempts ?? {};
  return [...(db.pyqLists ?? [])]
    .map((list) => {
      let solvedCount = 0;
      for (const qId of list.questionIds) {
        if (attempts[qId]?.solved) solvedCount += 1;
      }
      return {
        id: list.id,
        name: list.name,
        questionCount: list.questionIds.length,
        solvedCount,
        createdAt: list.createdAt,
        updatedAt: list.updatedAt,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
}

export function createPyqList(db: AppDatabase, rawName: unknown): PyqQuestionList {
  const name = normalizeListName(rawName);
  const existing = db.pyqLists ?? [];
  if (existing.length >= MAX_PYQ_LISTS) {
    throw new PyqListError(`You can create up to ${MAX_PYQ_LISTS} custom lists.`, 400);
  }
  assertUniqueName(db, name);
  const nowIso = new Date().toISOString();
  const created: PyqQuestionList = {
    id: `list-${randomUUID().slice(0, 8)}`,
    name,
    questionIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  if (!db.pyqLists) db.pyqLists = [];
  db.pyqLists.unshift(created);
  return created;
}

export function renamePyqList(
  db: AppDatabase,
  listId: string,
  rawName: unknown,
): PyqQuestionList | null {
  const target = (db.pyqLists ?? []).find((l) => l.id === listId);
  if (!target) return null;
  const name = normalizeListName(rawName);
  assertUniqueName(db, name, listId);
  target.name = name;
  target.updatedAt = new Date().toISOString();
  return target;
}

export function deletePyqList(db: AppDatabase, listId: string): boolean {
  const before = db.pyqLists?.length ?? 0;
  db.pyqLists = (db.pyqLists ?? []).filter((l) => l.id !== listId);
  return db.pyqLists.length < before;
}

export function setQuestionInList(
  db: AppDatabase,
  listId: string,
  questionId: string,
  member?: boolean,
): { list: PyqQuestionList; inList: boolean } | null {
  const target = (db.pyqLists ?? []).find((l) => l.id === listId);
  if (!target) return null;
  const qId = questionId.trim();
  if (!qId) {
    throw new PyqListError('questionId is required.', 400);
  }
  const currentlyIn = target.questionIds.includes(qId);
  const nextIn = member === undefined ? !currentlyIn : member;
  if (nextIn && !currentlyIn) {
    // Store newest-added first so browsing shows most recently saved items at the top.
    target.questionIds.unshift(qId);
    target.updatedAt = new Date().toISOString();
  } else if (!nextIn && currentlyIn) {
    target.questionIds = target.questionIds.filter((id) => id !== qId);
    target.updatedAt = new Date().toISOString();
  }
  return { list: target, inList: nextIn };
}

export function addQuestionsToListBulk(
  db: AppDatabase,
  listId: string,
  questionIds: unknown,
): { list: PyqQuestionList; addedCount: number } | null {
  const target = (db.pyqLists ?? []).find((l) => l.id === listId);
  if (!target) return null;
  if (!Array.isArray(questionIds)) {
    throw new PyqListError('questionIds array is required.', 400);
  }
  const existing = new Set(target.questionIds);
  const toPrepend: string[] = [];
  for (const raw of questionIds) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || existing.has(id)) continue;
    existing.add(id);
    toPrepend.push(id);
  }
  if (toPrepend.length > 0) {
    target.questionIds = [...toPrepend, ...target.questionIds];
    target.updatedAt = new Date().toISOString();
  }
  return { list: target, addedCount: toPrepend.length };
}

export function getQuestionListIdsMap(db: AppDatabase): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const list of db.pyqLists ?? []) {
    for (const qId of list.questionIds) {
      const arr = map.get(qId);
      if (arr) arr.push(list.id);
      else map.set(qId, [list.id]);
    }
  }
  return map;
}
