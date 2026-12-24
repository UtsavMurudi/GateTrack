import { randomUUID } from 'node:crypto';
import type {
  AliasRule,
  AppDatabase,
  Chapter,
  DppItem,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  GateGrindSyncPayload,
  GateGrindTestAttempt,
  IncomingPwSubject,
  LedAccent,
  Lecture,
  ListPassRule,
  PwSyncPayload,
  SourceSwitchMode,
  Subject,
  SyncApplyRequest,
  SyncApplyResult,
  SyncDiffItem,
  SyncPreviewResult,
  UnmatchedAliasEntry,
} from '../types.js';
import { deriveSubjectCode, normalizeText, resolveSubjectAlias } from './aliasMapper.js';
import { isGateGrindApiPayload } from './gateGrindPayload.js';
import { maybeAutoAddChapterToRevision } from './spacedRepetition.js';
import { parseDurationMinutes } from './textParser.js';

const ACCENT_CYCLE: LedAccent[] = ['amber', 'olive', 'cobalt', 'red'];

function findChapter(subject: Subject, externalId?: string, title?: string): Chapter | undefined {
  if (externalId) {
    const byExt = subject.chapters.find((c) => c.externalId === externalId);
    if (byExt) return byExt;
  }
  if (title) {
    const norm = normalizeText(title);
    return subject.chapters.find((c) => normalizeText(c.title) === norm);
  }
  return undefined;
}

function findChapterForSync(
  subject: Subject,
  externalId: string | undefined,
  title: string,
  switchMode: SourceSwitchMode,
  chapterOrigin?: string,
): Chapter | undefined {
  if (switchMode === 'supplementary' && chapterOrigin) {
    return subject.chapters.find(
      (c) =>
        normalizeText(c.title) === normalizeText(title) &&
        normalizeText(c.originTag ?? '') === normalizeText(chapterOrigin),
    );
  }
  return findChapter(subject, externalId, title);
}

function findLecture(chapter: Chapter, externalId?: string, title?: string): Lecture | undefined {
  if (externalId) {
    const byExt = chapter.lectures.find((l) => l.externalId === externalId);
    if (byExt) return byExt;
  }
  if (title) {
    const norm = normalizeText(title);
    return chapter.lectures.find((l) => normalizeText(l.title) === norm);
  }
  return undefined;
}

function findDpp(subject: Subject, externalId?: string, title?: string): DppItem | undefined {
  if (externalId) {
    const byExt = subject.dpps.find((d) => d.externalId === externalId);
    if (byExt) return byExt;
  }
  if (title) {
    const norm = normalizeText(title);
    return subject.dpps.find((d) => normalizeText(d.title) === norm);
  }
  return undefined;
}

function resolveIncomingSubject(
  rawName: string,
  subjects: Subject[],
  aliases: AliasRule[],
  source: 'pw' | 'gategrind',
  overrides?: Record<string, string>,
): Subject | undefined {
  const override = overrides?.[rawName];
  if (override === '__create__') return undefined;
  if (override) {
    const found = subjects.find((s) => s.id === override);
    if (found) return found;
  }
  const hit = resolveSubjectAlias(rawName, subjects, aliases, source);
  return hit?.subject;
}

function createId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function clampAccuracyPct(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

function slugifyListId(name: string): string {
  const norm = normalizeText(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `gg-list-${norm || 'item'}`;
}

function normalizeListPassRule(value: unknown, fallback: ListPassRule = '2plus'): ListPassRule {
  if (value === 'all' || value === '2plus' || value === '3plus') return value;
  return fallback;
}

function shouldSkipPinnedKhazana(
  matched: Subject | undefined,
  inSubj: IncomingPwSubject,
  respectPinnedKhazana: boolean,
): boolean {
  if (!respectPinnedKhazana || !matched) return false;
  if (matched.sourceBinding?.kind !== 'khazana') return false;
  // Do not skip when the incoming payload explicitly targets Khazana for this subject.
  if (inSubj.sourceBinding?.kind === 'khazana') return false;
  return true;
}

function formatOriginTag(inSubj: IncomingPwSubject, fallback?: string): string | undefined {
  if (inSubj.originTag) return inSubj.originTag;
  if (inSubj.sourceBinding?.kind === 'khazana') {
    const faculty = inSubj.sourceBinding.facultyName?.trim();
    return faculty ? `Khazana · ${faculty}` : 'Khazana';
  }
  if (inSubj.sourceBinding?.kind === 'batch') {
    const faculty = inSubj.sourceBinding.facultyName?.trim();
    return faculty ? `Batch · ${faculty}` : 'Main Batch';
  }
  return fallback;
}

export function previewPwSync(
  db: AppDatabase,
  payload: PwSyncPayload,
  aliasOverrides?: Record<string, string>,
  respectPinnedKhazana = payload.respectPinnedKhazana !== false && payload.scanMode === 'batch',
  switchMode?: SourceSwitchMode,
): SyncPreviewResult {
  const items: SyncDiffItem[] = [];
  const unmatchedMap = new Map<string, UnmatchedAliasEntry>();
  const counts = { added: 0, updated: 0, kept: 0 };

  for (const inSubj of payload.subjects ?? []) {
    const matched = resolveIncomingSubject(
      inSubj.name,
      db.subjects,
      db.aliases,
      'pw',
      aliasOverrides,
    );

    if (shouldSkipPinnedKhazana(matched, inSubj, respectPinnedKhazana)) {
      counts.kept += 1;
      const pinnedLabel = matched!.sourceBinding?.facultyName
        ? `Khazana · ${matched!.sourceBinding.facultyName}`
        : 'Khazana';
      items.push({
        id: createId('diff'),
        kind: 'subject',
        status: 'kept',
        subjectName: inSubj.name,
        resolvedSubjectId: matched!.id,
        resolvedSubjectName: matched!.name,
        path: matched!.name,
        summary: `Skipped during batch scan (pinned to ${pinnedLabel})`,
        preservedFields: ['sourceBinding', 'chapters', 'lectures'],
      });
      continue;
    }

    const incomingOrigin = formatOriginTag(inSubj);

    const incomingItemCount =
      (inSubj.chapters ?? []).reduce((sum, ch) => sum + (ch.lectures?.length ?? 0), 0) +
      (inSubj.dpps?.length ?? 0);

    if (!matched) {
      const existingUnmatched = unmatchedMap.get(inSubj.name);
      if (existingUnmatched) {
        existingUnmatched.itemCount += incomingItemCount;
      } else {
        unmatchedMap.set(inSubj.name, {
          rawName: inSubj.name,
          source: 'pw',
          itemCount: incomingItemCount,
        });
      }
      counts.added += 1;
      items.push({
        id: createId('diff'),
        kind: 'subject',
        status: 'added',
        subjectName: inSubj.name,
        path: inSubj.name,
        summary: `New subject with ${inSubj.chapters?.length ?? 0} chapter(s) and ${inSubj.dpps?.length ?? 0} DPP(s)${incomingOrigin ? ` [${incomingOrigin}]` : ''}`,
        after: { code: inSubj.code || deriveSubjectCode(inSubj.name), name: inSubj.name },
      });
    } else {
      counts.kept += 1;
      items.push({
        id: createId('diff'),
        kind: 'subject',
        status: 'kept',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: matched.name,
        summary: `Matched existing subject ${matched.code}${incomingOrigin ? ` [${incomingOrigin}]` : ''}`,
      });
    }

    const effectiveSwitchMode: SourceSwitchMode =
      switchMode ?? inSubj.sourceBinding?.switchMode ?? 'merge_keep_progress';
    for (const inCh of inSubj.chapters ?? []) {
      const chapterOrigin = inCh.originTag ?? incomingOrigin;
      const existingCh = matched
        ? findChapterForSync(matched, inCh.externalId, inCh.title, effectiveSwitchMode, chapterOrigin)
        : undefined;
      if (!existingCh) {
        counts.added += 1;
        items.push({
          id: createId('diff'),
          kind: 'chapter',
          status: 'added',
          subjectName: inSubj.name,
          resolvedSubjectId: matched?.id,
          resolvedSubjectName: matched?.name,
          path: `${matched?.name ?? inSubj.name} / ${inCh.title}`,
          summary: `New chapter (${inCh.lectures?.length ?? 0} lectures)`,
        });
      } else {
        counts.kept += 1;
        items.push({
          id: createId('diff'),
          kind: 'chapter',
          status: 'kept',
          subjectName: inSubj.name,
          resolvedSubjectId: matched?.id,
          resolvedSubjectName: matched?.name,
          path: `${matched!.name} / ${existingCh.title}`,
          summary: 'Chapter already exists',
        });
      }

      for (const inLec of inCh.lectures ?? []) {
        const dur =
          parseDurationMinutes(inLec.durationMinutes ?? inLec.durationText) ?? 90;
        const existingLec = existingCh
          ? findLecture(existingCh, inLec.externalId, inLec.title)
          : undefined;

        if (!existingLec) {
          counts.added += 1;
          items.push({
            id: createId('diff'),
            kind: 'lecture',
            status: 'added',
            subjectName: inSubj.name,
            resolvedSubjectId: matched?.id,
            resolvedSubjectName: matched?.name,
            path: `${matched?.name ?? inSubj.name} / ${inCh.title} / ${inLec.title}`,
            summary: `Add lecture (${dur}m)`,
            after: { durationMinutes: dur, notesUrl: inLec.notesUrl },
          });
          continue;
        }

        const preservedFields: string[] = [];
        if (existingLec.completed) preservedFields.push('completed');
        if (existingLec.actualMinutes !== undefined) preservedFields.push('actualMinutes');
        if (existingLec.notes) preservedFields.push('notes');
        if (existingLec.durationOverride) preservedFields.push('durationMinutes (manual override)');

        const manualDurationLocked = Boolean(existingLec.durationOverride);
        const durationChanged =
          !manualDurationLocked && existingLec.durationMinutes !== dur && dur > 0;
        const notesUrlAdded = Boolean(inLec.notesUrl && inLec.notesUrl !== existingLec.notesUrl);
        if (durationChanged || notesUrlAdded) {
          counts.updated += 1;
          items.push({
            id: createId('diff'),
            kind: 'lecture',
            status: 'updated',
            subjectName: inSubj.name,
            resolvedSubjectId: matched?.id,
            resolvedSubjectName: matched?.name,
            path: `${matched!.name} / ${existingCh!.title} / ${existingLec.title}`,
            summary: durationChanged
              ? `Duration ${existingLec.durationMinutes}m -> ${dur}m${notesUrlAdded ? ' + notes URL' : ''}`
              : 'Updated notes link',
            before: {
              durationMinutes: existingLec.durationMinutes,
              notesUrl: existingLec.notesUrl,
            },
            after: {
              durationMinutes: durationChanged ? dur : existingLec.durationMinutes,
              notesUrl: inLec.notesUrl ?? existingLec.notesUrl,
            },
            preservedFields,
          });
        } else {
          counts.kept += 1;
          items.push({
            id: createId('diff'),
            kind: 'lecture',
            status: 'kept',
            subjectName: inSubj.name,
            resolvedSubjectId: matched?.id,
            resolvedSubjectName: matched?.name,
            path: `${matched!.name} / ${existingCh!.title} / ${existingLec.title}`,
            summary:
              manualDurationLocked && existingLec.durationMinutes !== dur
                ? `Kept manual duration (${existingLec.durationMinutes}m)`
                : 'Unchanged',
            preservedFields,
          });
        }
      }
    }

    for (const inDpp of inSubj.dpps ?? []) {
      const existingDpp = matched ? findDpp(matched, inDpp.externalId, inDpp.title) : undefined;
      if (!existingDpp) {
        counts.added += 1;
        items.push({
          id: createId('diff'),
          kind: 'dpp',
          status: 'added',
          subjectName: inSubj.name,
          resolvedSubjectId: matched?.id,
          resolvedSubjectName: matched?.name,
          path: `${matched?.name ?? inSubj.name} / DPP / ${inDpp.title}`,
          summary: `Add subject DPP (${inDpp.estimatedMinutes ?? db.settings.dppDefaultMinutes}m)`,
          after: {
            questionCount: inDpp.questionCount,
            estimatedMinutes: inDpp.estimatedMinutes ?? db.settings.dppDefaultMinutes,
          },
        });
      } else {
        const preservedFields: string[] = [];
        if (existingDpp.completed) preservedFields.push('completed');
        if (existingDpp.actualMinutes !== undefined) preservedFields.push('actualMinutes');
        if (existingDpp.notes) preservedFields.push('notes');
        const changed =
          (inDpp.questionCount !== undefined &&
            inDpp.questionCount !== existingDpp.questionCount) ||
          (inDpp.chapterTag && inDpp.chapterTag !== existingDpp.chapterTag);
        if (changed) {
          counts.updated += 1;
          items.push({
            id: createId('diff'),
            kind: 'dpp',
            status: 'updated',
            subjectName: inSubj.name,
            resolvedSubjectId: matched?.id,
            resolvedSubjectName: matched?.name,
            path: `${matched!.name} / DPP / ${existingDpp.title}`,
            summary: 'Updated DPP metadata (completion & notes preserved)',
            before: { questionCount: existingDpp.questionCount, chapterTag: existingDpp.chapterTag },
            after: {
              questionCount: inDpp.questionCount ?? existingDpp.questionCount,
              chapterTag: inDpp.chapterTag ?? existingDpp.chapterTag,
            },
            preservedFields,
          });
        } else {
          counts.kept += 1;
          items.push({
            id: createId('diff'),
            kind: 'dpp',
            status: 'kept',
            subjectName: inSubj.name,
            resolvedSubjectId: matched?.id,
            resolvedSubjectName: matched?.name,
            path: `${matched!.name} / DPP / ${existingDpp.title}`,
            summary: 'Unchanged',
            preservedFields,
          });
        }
      }
    }
  }

  return {
    previewId: createId('prev'),
    kind: 'pw',
    createdAt: new Date().toISOString(),
    counts,
    items,
    unmatchedAliases: [...unmatchedMap.values()],
  };
}

export function previewGateGrindSync(
  db: AppDatabase,
  payload: GateGrindSyncPayload,
  aliasOverrides?: Record<string, string>,
): SyncPreviewResult {
  const items: SyncDiffItem[] = [];
  const unmatchedMap = new Map<string, UnmatchedAliasEntry>();
  const counts = { added: 0, updated: 0, kept: 0 };
  const apiMode = isGateGrindApiPayload(payload);

  for (const inSubj of payload.subjects ?? []) {
    const matched = resolveIncomingSubject(
      inSubj.name,
      db.subjects,
      db.aliases,
      'gategrind',
      aliasOverrides,
    );
    const inTarget = inSubj.pyqTarget ?? inSubj.pyqTotal;
    const inAcc = clampAccuracyPct(inSubj.accuracyPercent);

    if (!matched) {
      unmatchedMap.set(inSubj.name, {
        rawName: inSubj.name,
        source: 'gategrind',
        itemCount: 1,
      });
      counts.added += 1;
      const extras: string[] = [];
      if (inAcc !== undefined) extras.push(`acc ${inAcc}%`);
      if (inSubj.checkpointsDone !== undefined || inSubj.checkpointsTotal !== undefined) {
        extras.push(`CP ${inSubj.checkpointsDone ?? 0}/${inSubj.checkpointsTotal ?? 0}`);
      }
      items.push({
        id: createId('diff'),
        kind: 'pyq',
        status: 'added',
        subjectName: inSubj.name,
        path: inSubj.name,
        summary: `New subject with PYQ ${inSubj.pyqSolved ?? 0}/${inTarget ?? 0}${extras.length ? ` (${extras.join(', ')})` : ''}`,
        after: { pyqSolved: inSubj.pyqSolved, pyqTarget: inTarget, pyqAccuracyPct: inAcc },
      });
      continue;
    }

    const nextSolved =
      inSubj.pyqSolved !== undefined
        ? apiMode
          ? Math.max(0, Math.round(inSubj.pyqSolved))
          : Math.max(matched.pyqSolved, inSubj.pyqSolved)
        : matched.pyqSolved;
    const nextTarget =
      inTarget !== undefined && (apiMode ? inTarget >= 0 : inTarget > 0)
        ? apiMode
          ? Math.max(0, Math.round(inTarget))
          : Math.max(matched.pyqTarget, inTarget)
        : matched.pyqTarget;

    const pyqChanged = nextSolved !== matched.pyqSolved || nextTarget !== matched.pyqTarget;
    if (pyqChanged) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'pyq',
        status: 'updated',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / PYQs`,
        summary: `PYQs ${matched.pyqSolved}/${matched.pyqTarget} -> ${nextSolved}/${nextTarget}`,
        before: { pyqSolved: matched.pyqSolved, pyqTarget: matched.pyqTarget },
        after: { pyqSolved: nextSolved, pyqTarget: nextTarget },
        preservedFields: ['pyqLogs', 'notes'],
      });
    } else {
      counts.kept += 1;
      items.push({
        id: createId('diff'),
        kind: 'pyq',
        status: 'kept',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / PYQs`,
        summary: `PYQs already at ${matched.pyqSolved}/${matched.pyqTarget}`,
      });
    }

    if (inAcc !== undefined && inAcc !== matched.pyqAccuracyPct) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'pyq',
        status: 'updated',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / Accuracy`,
        summary: `PYQ accuracy ${matched.pyqAccuracyPct !== undefined ? `${matched.pyqAccuracyPct}%` : '—'} -> ${inAcc}%`,
        before: { pyqAccuracyPct: matched.pyqAccuracyPct },
        after: { pyqAccuracyPct: inAcc },
      });
    }

    if (inSubj.checkpointsDone !== undefined || inSubj.checkpointsTotal !== undefined) {
      const prevCp = matched.syllabusCheckpoints ?? { done: 0, total: 0 };
      const nextDone = Math.max(0, inSubj.checkpointsDone ?? prevCp.done);
      const nextTotal = Math.max(0, inSubj.checkpointsTotal ?? prevCp.total);
      if (nextDone !== prevCp.done || nextTotal !== prevCp.total) {
        counts.updated += 1;
        items.push({
          id: createId('diff'),
          kind: 'progress',
          status: 'updated',
          subjectName: inSubj.name,
          resolvedSubjectId: matched.id,
          resolvedSubjectName: matched.name,
          path: `${matched.name} / Checkpoints`,
          summary: `Checkpoints ${prevCp.done}/${prevCp.total} -> ${nextDone}/${nextTotal}`,
          before: { checkpointsDone: prevCp.done, checkpointsTotal: prevCp.total },
          after: { checkpointsDone: nextDone, checkpointsTotal: nextTotal },
        });
      }
    }

    if (inSubj.mocksCompleted !== undefined || inSubj.mocksTotal !== undefined) {
      const prevC = matched.mockStats?.completed ?? 0;
      const prevT = matched.mockStats?.total ?? 0;
      const nextC = apiMode
        ? Math.max(0, inSubj.mocksCompleted ?? 0)
        : Math.max(prevC, inSubj.mocksCompleted ?? prevC);
      const nextT = apiMode
        ? Math.max(0, inSubj.mocksTotal ?? 0)
        : Math.max(prevT, inSubj.mocksTotal ?? prevT);
      if (nextC !== prevC || nextT !== prevT) {
        counts.updated += 1;
        items.push({
          id: createId('diff'),
          kind: 'mock',
          status: 'updated',
          subjectName: inSubj.name,
          resolvedSubjectId: matched.id,
          resolvedSubjectName: matched.name,
          path: `${matched.name} / Mocks`,
          summary: `Mocks ${prevC}/${prevT} -> ${nextC}/${nextT}`,
          before: { completed: prevC, total: prevT },
          after: { completed: nextC, total: nextT },
        });
      }
    }
  }

  if (payload.progress) {
    const p = payload.progress;
    const parts: string[] = [];
    if (p.branch || payload.branch) parts.push(p.branch || payload.branch!);
    if (p.overallPyqSolved !== undefined || p.overallPyqTotal !== undefined) {
      parts.push(`PYQ ${p.overallPyqSolved ?? 0}/${p.overallPyqTotal ?? 0}`);
    }
    if (p.syllabusDone !== undefined || p.syllabusTotal !== undefined) {
      parts.push(`Syllabus ${p.syllabusDone ?? 0}/${p.syllabusTotal ?? 0}`);
    }
    if (p.streakDays !== undefined) parts.push(`${p.streakDays}d streak`);
    if (p.accuracyPercent !== undefined) parts.push(`${p.accuracyPercent}% accuracy`);
    if (parts.length > 0) {
      const status = db.gateGrindSnapshot ? 'updated' : 'added';
      counts[status] += 1;
      items.push({
        id: createId('diff'),
        kind: 'progress',
        status,
        subjectName: 'GATE Grind',
        path: 'GATE Grind / Progress',
        summary: parts.join(' · '),
      });
    }
  }

  if (payload.aptitude) {
    const topicCount = payload.aptitude.topics?.length ?? 0;
    const timed = payload.aptitude.timedTestsTaken ?? 0;
    const status = db.gateGrindSnapshot?.aptitude ? 'updated' : 'added';
    counts[status] += 1;
    items.push({
      id: createId('diff'),
      kind: 'aptitude',
      status,
      subjectName: 'Aptitude',
      path: 'GATE Grind / Aptitude',
      summary: `${topicCount} topic(s), ${timed} timed test(s)${payload.aptitude.dailyCompleted ? ' · daily done' : ''}${apiMode ? ' · authoritative snapshot' : ''}`,
    });
  }

  if (Array.isArray(payload.lists) && (payload.lists.length > 0 || apiMode)) {
    const existingLists = db.gateGrindSnapshot?.lists ?? [];
    if (payload.lists.length === 0 && existingLists.length > 0) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'list',
        status: 'updated',
        subjectName: 'Saved Lists',
        path: 'Saved Lists',
        summary: `Clear ${existingLists.length} stale saved list(s) (site currently has none)`,
      });
    }
    for (const inList of payload.lists) {
      if (!inList.name || !inList.name.trim()) continue;
      const listId = inList.id || slugifyListId(inList.name);
      const normName = normalizeText(inList.name);
      const prev = existingLists.find((l) => l.id === listId || normalizeText(l.name) === normName);
      const status = prev ? 'updated' : 'added';
      counts[status] += 1;
      items.push({
        id: createId('diff'),
        kind: 'list',
        status,
        subjectName: prev?.subjectName ?? inList.subjectName ?? 'Saved Lists',
        resolvedSubjectId: prev?.subjectId ?? inList.subjectId,
        resolvedSubjectName: prev?.subjectName ?? inList.subjectName,
        path: `Saved Lists / ${inList.name}`,
        summary: `${inList.itemCount ?? prev?.itemCount ?? 0} question(s)${prev?.subjectName ? ` · pinned to ${prev.subjectName}` : ''}${apiMode ? ' · authoritative' : ''}`,
        preservedFields: prev?.subjectId ? ['subjectId', 'showOnPass'] : undefined,
      });
    }
  }

  if (Array.isArray(payload.tests) && (payload.tests.length > 0 || apiMode)) {
    const prevCount = db.gateGrindSnapshot?.tests?.length ?? 0;
    const status = prevCount > 0 ? 'updated' : 'added';
    counts[status] += 1;
    items.push({
      id: createId('diff'),
      kind: 'mock',
      status,
      subjectName: 'Test Series',
      path: 'GATE Grind / Tests',
      summary: apiMode
        ? `Replace test history (${prevCount} -> ${payload.tests.length} attempt(s))`
        : `${payload.tests.length} test attempt(s) synced`,
    });
  }

  return {
    previewId: createId('prev'),
    kind: 'gategrind',
    createdAt: new Date().toISOString(),
    apiMode: apiMode || undefined,
    warnings: payload.warnings,
    counts,
    items,
    unmatchedAliases: [...unmatchedMap.values()],
  };
}

/**
 * Safely applies a PW payload without ever overwriting existing
 * completed ticks, completedAt, actualMinutes, or notes.
 */
export function applyPwSync(
  db: AppDatabase,
  payload: PwSyncPayload,
  today: string,
  opts?: Pick<SyncApplyRequest, 'aliasOverrides' | 'saveAliasRules' | 'switchMode' | 'respectPinnedKhazana'>,
): SyncApplyResult {
  const counts = { added: 0, updated: 0, kept: 0 };
  let autoAddedRevisions = 0;
  const nowIso = new Date().toISOString();
  const respectPinnedKhazana =
    opts?.respectPinnedKhazana ??
    (payload.respectPinnedKhazana !== false && payload.scanMode === 'batch');

  for (const inSubj of payload.subjects ?? []) {
    let subject = resolveIncomingSubject(
      inSubj.name,
      db.subjects,
      db.aliases,
      'pw',
      opts?.aliasOverrides,
    );

    if (shouldSkipPinnedKhazana(subject, inSubj, respectPinnedKhazana)) {
      counts.kept += 1;
      continue;
    }

    const incomingOrigin = formatOriginTag(inSubj);

    if (!subject) {
      subject = {
        id: createId('subj'),
        code: (inSubj.code || deriveSubjectCode(inSubj.name)).toUpperCase(),
        name: inSubj.name.trim(),
        accent: ACCENT_CYCLE[db.subjects.length % ACCENT_CYCLE.length],
        order: db.subjects.length + 1,
        chapters: [],
        dpps: [],
        pyqTarget: 100,
        pyqSolved: 0,
        pyqLogs: [],
        sourceBinding: inSubj.sourceBinding
          ? { ...inSubj.sourceBinding, lastScannedAt: nowIso }
          : undefined,
        lastSyncedAt: nowIso,
        source: 'pw',
      };
      db.subjects.push(subject);
      counts.added += 1;
    } else {
      subject.lastSyncedAt = nowIso;
      if (inSubj.sourceBinding) {
        subject.sourceBinding = {
          ...subject.sourceBinding,
          ...inSubj.sourceBinding,
          lastScannedAt: nowIso,
        };
      }
      counts.kept += 1;

      // Safe faculty switching: archive uncompleted chapters from old origin so Timetable/Mastery never double-count.
      const effectiveSwitchMode: SourceSwitchMode =
        opts?.switchMode ?? inSubj.sourceBinding?.switchMode ?? 'merge_keep_progress';
      if (effectiveSwitchMode === 'switch_archive_old' && incomingOrigin && subject.chapters.length > 0) {
        const incomingTitleSet = new Set(
          (inSubj.chapters ?? []).map((ch) => normalizeText(ch.title)),
        );
        const keptChapters: Chapter[] = [];
        const toArchive: Chapter[] = [];
        for (const existingCh of subject.chapters) {
          const sameOrigin =
            existingCh.originTag && normalizeText(existingCh.originTag) === normalizeText(incomingOrigin);
          const sameIncomingTitle = incomingTitleSet.has(normalizeText(existingCh.title));
          const hasCompleted = existingCh.lectures.some((l) => l.completed);
          if (!sameOrigin && !sameIncomingTitle && !hasCompleted) {
            toArchive.push(existingCh);
          } else {
            keptChapters.push(existingCh);
          }
        }
        if (toArchive.length > 0) {
          subject.archivedChapters = [...(subject.archivedChapters ?? []), ...toArchive];
          subject.chapters = keptChapters;
        }
      }

      if (
        opts?.saveAliasRules &&
        opts.aliasOverrides?.[inSubj.name] &&
        opts.aliasOverrides[inSubj.name] !== '__create__' &&
        normalizeText(inSubj.name) !== normalizeText(subject.name)
      ) {
        const dup = db.aliases.some(
          (a) =>
            normalizeText(a.pattern) === normalizeText(inSubj.name) &&
            a.subjectId === subject!.id,
        );
        if (!dup) {
          db.aliases.push({
            id: createId('alias'),
            pattern: inSubj.name.trim(),
            matchType: 'exact',
            source: 'pw',
            subjectId: subject.id,
            createdAt: nowIso,
          });
        }
      }
    }

    for (const inCh of inSubj.chapters ?? []) {
      const effectiveSwitchMode: SourceSwitchMode =
        opts?.switchMode ?? inSubj.sourceBinding?.switchMode ?? 'merge_keep_progress';
      const chapterOrigin = inCh.originTag ?? incomingOrigin;
      let chapter = findChapterForSync(
        subject,
        inCh.externalId,
        inCh.title,
        effectiveSwitchMode,
        chapterOrigin,
      );
      if (!chapter) {
        chapter = {
          id: createId('ch'),
          subjectId: subject.id,
          title: inCh.title.trim(),
          order: inCh.order ?? subject.chapters.length + 1,
          lectures: [],
          notes: inCh.notes,
          originTag: chapterOrigin,
          externalId: inCh.externalId,
        };
        subject.chapters.push(chapter);
        counts.added += 1;
      } else {
        // Preserve existing chapter notes!
        if (!chapter.notes && inCh.notes) chapter.notes = inCh.notes;
        if (chapterOrigin && !chapter.originTag) chapter.originTag = chapterOrigin;
        counts.kept += 1;
      }

      for (const inLec of inCh.lectures ?? []) {
        const dur =
          parseDurationMinutes(inLec.durationMinutes ?? inLec.durationText) ?? 90;
        const lectureOrigin = inLec.originTag ?? chapterOrigin;
        const existingLec = findLecture(chapter, inLec.externalId, inLec.title);
        if (!existingLec) {
          chapter.lectures.push({
            id: createId('lec'),
            title: inLec.title.trim(),
            order: inLec.order ?? chapter.lectures.length + 1,
            durationMinutes: dur,
            completed: Boolean(inLec.completed),
            completedAt: inLec.completed ? nowIso : undefined,
            notesUrl: inLec.notesUrl,
            notes: inLec.notes,
            originTag: lectureOrigin,
            source: 'pw',
            externalId: inLec.externalId,
          });
          counts.added += 1;
        } else {
          // NEVER overwrite completed, completedAt, actualMinutes, user notes, or manual duration overrides!
          let changed = false;
          if (!existingLec.durationOverride && dur > 0 && existingLec.durationMinutes !== dur) {
            existingLec.durationMinutes = dur;
            changed = true;
          }
          if (inLec.notesUrl && inLec.notesUrl !== existingLec.notesUrl) {
            existingLec.notesUrl = inLec.notesUrl;
            changed = true;
          }
          if (!existingLec.notes && inLec.notes) {
            existingLec.notes = inLec.notes;
            changed = true;
          }
          if (lectureOrigin && !existingLec.originTag) {
            existingLec.originTag = lectureOrigin;
          }
          if (changed) counts.updated += 1;
          else counts.kept += 1;
        }
      }

      if (maybeAutoAddChapterToRevision(db, subject, chapter, today)) {
        autoAddedRevisions += 1;
      }
    }

    for (const inDpp of inSubj.dpps ?? []) {
      const existingDpp = findDpp(subject, inDpp.externalId, inDpp.title);
      if (!existingDpp) {
        subject.dpps.push({
          id: createId('dpp'),
          subjectId: subject.id,
          chapterTag: inDpp.chapterTag,
          title: inDpp.title.trim(),
          questionCount: inDpp.questionCount,
          estimatedMinutes: inDpp.estimatedMinutes ?? db.settings.dppDefaultMinutes,
          completed: Boolean(inDpp.completed),
          completedAt: inDpp.completed ? nowIso : undefined,
          notes: inDpp.notes,
          source: 'pw',
          externalId: inDpp.externalId,
        });
        counts.added += 1;
      } else {
        let changed = false;
        if (
          inDpp.questionCount !== undefined &&
          existingDpp.questionCount !== inDpp.questionCount
        ) {
          existingDpp.questionCount = inDpp.questionCount;
          changed = true;
        }
        if (inDpp.chapterTag && existingDpp.chapterTag !== inDpp.chapterTag) {
          existingDpp.chapterTag = inDpp.chapterTag;
          changed = true;
        }
        if (!existingDpp.notes && inDpp.notes) {
          existingDpp.notes = inDpp.notes;
          changed = true;
        }
        if (changed) counts.updated += 1;
        else counts.kept += 1;
      }
    }
  }

  db.meta.lastPwSyncAt = nowIso;
  return {
    applied: true,
    kind: 'pw',
    counts,
    autoAddedRevisions,
    subjects: db.subjects,
    aliases: db.aliases,
  };
}

/**
 * Safely applies a GATE Grind payload without ever regressing solved counts
 * or overwriting manual notes/logs.
 */
export function applyGateGrindSync(
  db: AppDatabase,
  payload: GateGrindSyncPayload,
  today: string,
  opts?: Pick<SyncApplyRequest, 'aliasOverrides' | 'saveAliasRules' | 'overwritePyqSolved'>,
): SyncApplyResult {
  const counts = { added: 0, updated: 0, kept: 0 };
  const nowIso = new Date().toISOString();
  const overwritePyqSolved = Boolean(opts?.overwritePyqSolved);
  const apiMode = isGateGrindApiPayload(payload);

  for (const inSubj of payload.subjects ?? []) {
    const inTarget = inSubj.pyqTarget ?? inSubj.pyqTotal;
    const inAcc = clampAccuracyPct(inSubj.accuracyPercent);
    const hasCheckpoints =
      inSubj.checkpointsDone !== undefined || inSubj.checkpointsTotal !== undefined;

    let subject = resolveIncomingSubject(
      inSubj.name,
      db.subjects,
      db.aliases,
      'gategrind',
      opts?.aliasOverrides,
    );

    if (!subject) {
      subject = {
        id: createId('subj'),
        code: (inSubj.code || deriveSubjectCode(inSubj.name)).toUpperCase(),
        name: inSubj.name.trim(),
        accent: ACCENT_CYCLE[db.subjects.length % ACCENT_CYCLE.length],
        order: db.subjects.length + 1,
        chapters: [],
        dpps: [],
        pyqTarget: Math.max(0, Math.round(inTarget ?? 0)),
        pyqSolved: Math.max(0, Math.round(inSubj.pyqSolved ?? 0)),
        pyqAccuracyPct: inAcc,
        syllabusCheckpoints: hasCheckpoints
          ? {
              done: Math.max(0, inSubj.checkpointsDone ?? 0),
              total: Math.max(0, inSubj.checkpointsTotal ?? 0),
            }
          : undefined,
        pyqLogs: [],
        mockStats:
          inSubj.mocksCompleted !== undefined || inSubj.mocksTotal !== undefined
            ? {
                completed: inSubj.mocksCompleted ?? 0,
                total: inSubj.mocksTotal ?? 0,
                averageScore: inSubj.averageScore,
                lastUpdatedAt: nowIso,
              }
            : undefined,
        lastSyncedAt: nowIso,
        source: 'gategrind',
      };
      if (subject.pyqSolved > 0) {
        subject.pyqLogs.push({
          id: createId('pyq'),
          subjectId: subject.id,
          date: today,
          count: subject.pyqSolved,
          source: 'gategrind',
          note: inSubj.note || 'Initial GATE Grind sync',
        });
      }
      db.subjects.push(subject);
      counts.added += 1;
      continue;
    }

    if (
      opts?.saveAliasRules &&
      opts.aliasOverrides?.[inSubj.name] &&
      opts.aliasOverrides[inSubj.name] !== '__create__' &&
      normalizeText(inSubj.name) !== normalizeText(subject.name)
    ) {
      const dup = db.aliases.some(
        (a) =>
          normalizeText(a.pattern) === normalizeText(inSubj.name) &&
          a.subjectId === subject!.id,
      );
      if (!dup) {
        db.aliases.push({
          id: createId('alias'),
          pattern: inSubj.name.trim(),
          matchType: 'exact',
          source: 'gategrind',
          subjectId: subject.id,
          createdAt: nowIso,
        });
      }
    }

    let updated = false;
    const prevSolved = subject.pyqSolved;
    const nextSolved =
      inSubj.pyqSolved !== undefined
        ? apiMode || overwritePyqSolved
          ? Math.max(0, Math.round(inSubj.pyqSolved))
          : Math.max(prevSolved, inSubj.pyqSolved)
        : prevSolved;
    const nextTarget =
      inTarget !== undefined && (apiMode ? inTarget >= 0 : inTarget > 0)
        ? apiMode
          ? Math.max(0, Math.round(inTarget))
          : Math.max(subject.pyqTarget, inTarget)
        : subject.pyqTarget;

    if (nextSolved !== prevSolved) {
      const delta = nextSolved - prevSolved;
      subject.pyqSolved = nextSolved;
      subject.pyqLogs.push({
        id: createId('pyq'),
        subjectId: subject.id,
        date: today,
        count: delta,
        source: 'gategrind',
        note:
          inSubj.note ||
          (delta > 0
            ? `Synced delta from GATE Grind (${prevSolved} -> ${nextSolved})`
            : `Corrected from GATE Grind API snapshot (${prevSolved} -> ${nextSolved})`),
      });
      updated = true;
    }
    if (nextTarget !== subject.pyqTarget) {
      subject.pyqTarget = nextTarget;
      updated = true;
    }
    if (inAcc !== undefined && inAcc !== subject.pyqAccuracyPct) {
      subject.pyqAccuracyPct = inAcc;
      updated = true;
    }
    if (hasCheckpoints) {
      const prevCp = subject.syllabusCheckpoints ?? { done: 0, total: 0 };
      const nextCp = {
        done: Math.max(0, inSubj.checkpointsDone ?? prevCp.done),
        total: Math.max(0, inSubj.checkpointsTotal ?? prevCp.total),
      };
      if (nextCp.done !== prevCp.done || nextCp.total !== prevCp.total) {
        subject.syllabusCheckpoints = nextCp;
        updated = true;
      }
    }

    if (inSubj.mocksCompleted !== undefined || inSubj.mocksTotal !== undefined) {
      const prev = subject.mockStats ?? { completed: 0, total: 0 };
      const nextCompleted = apiMode
        ? Math.max(0, inSubj.mocksCompleted ?? 0)
        : Math.max(prev.completed, inSubj.mocksCompleted ?? prev.completed);
      const nextTotal = apiMode
        ? Math.max(0, inSubj.mocksTotal ?? 0)
        : Math.max(prev.total, inSubj.mocksTotal ?? prev.total);
      if (
        nextCompleted !== prev.completed ||
        nextTotal !== prev.total ||
        (apiMode && inSubj.averageScore !== undefined && inSubj.averageScore !== prev.averageScore)
      ) {
        subject.mockStats = {
          completed: nextCompleted,
          total: nextTotal,
          averageScore: inSubj.averageScore ?? prev.averageScore,
          lastUpdatedAt: nowIso,
        };
        updated = true;
      }
    }

    subject.lastSyncedAt = nowIso;
    if (updated) counts.updated += 1;
    else counts.kept += 1;
  }

  // Merge multi-route GATE Grind snapshot (aptitude, saved lists, tests, overall progress)
  const hasSnapshotData =
    payload.branch !== undefined ||
    (Array.isArray(payload.routesScanned) && payload.routesScanned.length > 0) ||
    payload.aptitude !== undefined ||
    Array.isArray(payload.lists) ||
    Array.isArray(payload.tests) ||
    payload.progress !== undefined;

  if (hasSnapshotData) {
    const prev = db.gateGrindSnapshot;
    const prevLists = prev?.lists ?? [];
    const mergedRoutes = apiMode
      ? [...new Set(payload.routesScanned ?? [])]
      : [...new Set([...(prev?.routesScanned ?? []), ...(payload.routesScanned ?? [])])];

    // API mode is authoritative: stale lists disappear, while user pins / pass rules survive.
    const mergedLists: GateGrindSavedList[] = apiMode ? [] : [...prevLists];
    if (Array.isArray(payload.lists)) {
      for (const inList of payload.lists) {
        if (!inList.name || !inList.name.trim()) continue;
        const cleanName = inList.name.trim();
        const normName = normalizeText(cleanName);
        const listId = inList.id || slugifyListId(cleanName);
        const prevMatch = prevLists.find(
          (l) => l.id === listId || normalizeText(l.name) === normName,
        );
        const idx = mergedLists.findIndex(
          (l) => l.id === listId || normalizeText(l.name) === normName,
        );

        if (idx >= 0) {
          const existing = mergedLists[idx];
          let subjectId = existing.subjectId;
          let subjectName = existing.subjectName;
          if (!subjectId) {
            const hit = resolveSubjectAlias(
              inList.subjectName ?? cleanName,
              db.subjects,
              db.aliases,
              'gategrind',
            );
            if (hit) {
              subjectId = hit.subject.id;
              subjectName = hit.subject.name;
            }
          }
          mergedLists[idx] = {
            ...existing,
            name: cleanName,
            itemCount: inList.itemCount !== undefined ? Math.max(0, inList.itemCount) : existing.itemCount,
            url: inList.url ?? existing.url,
            updatedAt: inList.updatedAt ?? nowIso,
            subjectId,
            subjectName,
            showOnPass: existing.showOnPass,
          };
          counts.updated += 1;
        } else {
          const explicitSubj = inList.subjectId
            ? db.subjects.find((s) => s.id === inList.subjectId)
            : undefined;
          const autoHit = !explicitSubj
            ? resolveSubjectAlias(
                inList.subjectName ?? cleanName,
                db.subjects,
                db.aliases,
                'gategrind',
              )
            : undefined;
          const resolved = explicitSubj ?? autoHit?.subject;
          const preservedSubject = prevMatch?.subjectId
            ? db.subjects.find((s) => s.id === prevMatch.subjectId)
            : undefined;
          const subjectId = preservedSubject?.id ?? resolved?.id;
          const subjectName =
            preservedSubject?.name ?? resolved?.name ?? prevMatch?.subjectName ?? inList.subjectName;
          mergedLists.push({
            id: listId,
            name: cleanName,
            itemCount: Math.max(0, inList.itemCount ?? 0),
            url: inList.url,
            updatedAt: inList.updatedAt ?? nowIso,
            subjectId,
            subjectName,
            showOnPass: normalizeListPassRule(
              prevMatch?.showOnPass ?? inList.showOnPass,
              '2plus',
            ),
          });
          if (prevMatch) counts.updated += 1;
          else counts.added += 1;
        }
      }
    }

    const mergedTestsMap = new Map<string, GateGrindTestAttempt>();
    if (!apiMode) {
      for (const existing of prev?.tests ?? []) {
        mergedTestsMap.set(`${existing.kind}:${normalizeText(existing.title)}`, existing);
      }
    }
    if (Array.isArray(payload.tests)) {
      for (const inTest of payload.tests) {
        if (!inTest.title || !inTest.title.trim()) continue;
        const key = inTest.attemptId
          ? `id:${inTest.attemptId}`
          : `${inTest.kind}:${normalizeText(inTest.title)}`;
        const explicitSubj = inTest.subjectId
          ? db.subjects.find((s) => s.id === inTest.subjectId)
          : undefined;
        const autoHit = !explicitSubj
          ? resolveSubjectAlias(
              inTest.subjectName ?? inTest.title,
              db.subjects,
              db.aliases,
              'gategrind',
            )
          : undefined;
        const resolved = explicitSubj ?? autoHit?.subject;
        mergedTestsMap.set(key, {
          ...inTest,
          title: inTest.title.trim(),
          subjectId: resolved?.id ?? inTest.subjectId,
          subjectName: resolved?.name ?? inTest.subjectName,
        });
      }
    }

    const p = payload.progress;
    const nextSnapshot: GateGrindProgressSnapshot = {
      branch: p?.branch ?? payload.branch ?? prev?.branch,
      overallPyqSolved: apiMode ? p?.overallPyqSolved : p?.overallPyqSolved ?? prev?.overallPyqSolved,
      overallPyqTotal: apiMode ? p?.overallPyqTotal : p?.overallPyqTotal ?? prev?.overallPyqTotal,
      syllabusDone: apiMode ? p?.syllabusDone : p?.syllabusDone ?? prev?.syllabusDone,
      syllabusTotal: apiMode ? p?.syllabusTotal : p?.syllabusTotal ?? prev?.syllabusTotal,
      streakDays: apiMode ? p?.streakDays : p?.streakDays ?? prev?.streakDays,
      bestStreakDays: apiMode ? p?.bestStreakDays : p?.bestStreakDays ?? prev?.bestStreakDays,
      accuracyPercent: apiMode ? p?.accuracyPercent : p?.accuracyPercent ?? prev?.accuracyPercent,
      totalAttempts: apiMode ? p?.totalAttempts : p?.totalAttempts ?? prev?.totalAttempts,
      correctAttempts: apiMode ? p?.correctAttempts : p?.correctAttempts ?? prev?.correctAttempts,
      apiVersion: apiMode ? 1 : prev?.apiVersion,
      capturedAt: payload.capturedAt || nowIso,
      routesScanned: mergedRoutes,
      aptitude: apiMode
        ? {
            dailyCompleted: payload.aptitude?.dailyCompleted ?? false,
            timedTestsTaken: payload.aptitude?.timedTestsTaken ?? 0,
            topics: Array.isArray(payload.aptitude?.topics) ? payload.aptitude.topics : [],
          }
        : payload.aptitude
          ? {
              dailyCompleted: payload.aptitude.dailyCompleted ?? prev?.aptitude.dailyCompleted,
              timedTestsTaken: payload.aptitude.timedTestsTaken ?? prev?.aptitude.timedTestsTaken,
              topics: Array.isArray(payload.aptitude.topics)
                ? payload.aptitude.topics
                : prev?.aptitude.topics ?? [],
            }
          : prev?.aptitude ?? { topics: [] },
      lists: mergedLists,
      tests: [...mergedTestsMap.values()],
    };
    db.gateGrindSnapshot = nextSnapshot;
  }

  db.meta.lastGateGrindSyncAt = nowIso;
  return {
    applied: true,
    kind: 'gategrind',
    counts,
    autoAddedRevisions: 0,
    subjects: db.subjects,
    aliases: db.aliases,
  };
}
