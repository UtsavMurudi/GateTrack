import { randomUUID } from 'node:crypto';
import type {
  AliasRule,
  AppDatabase,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  GateGrindSyncPayload,
  GateGrindTestAttempt,
  LedAccent,
  ListPassRule,
  Subject,
  SyncApplyRequest,
  SyncApplyResult,
  SyncDiffItem,
  SyncPreviewResult,
  UnmatchedAliasEntry,
} from '../types.js';
import { deriveSubjectCode, normalizeText, resolveSubjectAlias } from './aliasMapper.js';
import { isGateGrindApiPayload } from './gateGrindPayload.js';
import { syncPostMortemsFromSnapshot } from './analysis.js';

const ACCENT_CYCLE: LedAccent[] = ['amber', 'olive', 'cobalt', 'red'];

function resolveIncomingSubject(
  rawName: string,
  subjects: Subject[],
  aliases: AliasRule[],
  source: 'gategrind',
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
 * Returns true when applying `payload` would leave all subject progress and
 * meaningful GATE Grind snapshot fields unchanged (ignoring capture timestamps).
 */
export function isGateGrindSyncNoOp(
  db: AppDatabase,
  payload: GateGrindSyncPayload,
  aliasOverrides?: Record<string, string>,
): boolean {
  const apiMode = isGateGrindApiPayload(payload);
  for (const inSubj of payload.subjects ?? []) {
    const matched = resolveIncomingSubject(
      inSubj.name,
      db.subjects,
      db.aliases,
      'gategrind',
      aliasOverrides,
    );
    if (!matched) return false;
    const inTarget = inSubj.pyqTarget ?? inSubj.pyqTotal;
    const inAcc = clampAccuracyPct(inSubj.accuracyPercent);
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
    if (nextSolved !== matched.pyqSolved || nextTarget !== matched.pyqTarget) return false;
    if (inAcc !== undefined && inAcc !== matched.pyqAccuracyPct) return false;
    if (inSubj.checkpointsDone !== undefined || inSubj.checkpointsTotal !== undefined) {
      const prevCp = matched.syllabusCheckpoints ?? { done: 0, total: 0 };
      if (
        Math.max(0, inSubj.checkpointsDone ?? prevCp.done) !== prevCp.done ||
        Math.max(0, inSubj.checkpointsTotal ?? prevCp.total) !== prevCp.total
      ) {
        return false;
      }
    }
    if (inSubj.mocksCompleted !== undefined || inSubj.mocksTotal !== undefined) {
      const prevM = matched.mockStats ?? { completed: 0, total: 0 };
      const nextC = apiMode ? Math.max(0, inSubj.mocksCompleted ?? 0) : Math.max(prevM.completed, inSubj.mocksCompleted ?? prevM.completed);
      const nextT = apiMode ? Math.max(0, inSubj.mocksTotal ?? 0) : Math.max(prevM.total, inSubj.mocksTotal ?? prevM.total);
      if (nextC !== prevM.completed || nextT !== prevM.total) return false;
      if (apiMode && inSubj.averageScore !== undefined && inSubj.averageScore !== prevM.averageScore) return false;
    }
  }

  const hasSnapshotData =
    payload.branch !== undefined ||
    (Array.isArray(payload.routesScanned) && payload.routesScanned.length > 0) ||
    payload.aptitude !== undefined ||
    Array.isArray(payload.lists) ||
    Array.isArray(payload.tests) ||
    payload.progress !== undefined;
  if (!hasSnapshotData) return true;

  const prev = db.gateGrindSnapshot;
  if (!prev) return false;
  const p = payload.progress;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if ((p?.branch ?? payload.branch ?? prev.branch) !== prev.branch) return false;
  for (const key of [
    'overallPyqSolved',
    'overallPyqTotal',
    'syllabusDone',
    'syllabusTotal',
    'streakDays',
    'bestStreakDays',
    'accuracyPercent',
    'totalAttempts',
    'correctAttempts',
  ] as const) {
    const nextVal = apiMode ? p?.[key] : p?.[key] ?? prev[key];
    if (nextVal !== prev[key]) return false;
  }
  if (apiMode && prev.apiVersion !== 1) return false;
  const nextApt = payload.aptitude
    ? {
        dailyCompleted: payload.aptitude.dailyCompleted ?? (apiMode ? false : prev.aptitude.dailyCompleted),
        timedTestsTaken: payload.aptitude.timedTestsTaken ?? (apiMode ? 0 : prev.aptitude.timedTestsTaken),
        topics: payload.aptitude.topics ?? [],
      }
    : prev.aptitude;
  if (!same(nextApt, prev.aptitude)) return false;

  if (Array.isArray(payload.lists)) {
    const prevLists = prev.lists.map((l) => ({ id: l.id, name: l.name.trim(), itemCount: l.itemCount, url: l.url }));
    const nextLists = payload.lists
      .filter((l) => l.name && l.name.trim())
      .map((l) => ({
        id: l.id || slugifyListId(l.name),
        name: l.name.trim(),
        itemCount: Math.max(0, l.itemCount ?? 0),
        url: l.url,
      }));
    if (apiMode && !same(nextLists, prevLists)) return false;
    if (!apiMode) {
      const prevById = new Map(prevLists.map((l) => [l.id, l]));
      for (const nl of nextLists) {
        if (!same(nl, prevById.get(nl.id))) return false;
      }
    }
  }

  if (Array.isArray(payload.tests)) {
    const normTest = (t: GateGrindTestAttempt) => ({
      attemptId: t.attemptId,
      kind: t.kind,
      title: t.title.trim(),
      score: t.score,
      maxScore: t.maxScore,
      accuracyPercent: t.accuracyPercent,
      status: t.status,
      dateHint: t.dateHint,
      questionDetails: t.questionDetails,
    });
    if (apiMode && !same(payload.tests.map(normTest), prev.tests.map(normTest))) return false;
    if (!apiMode) {
      const prevKeys = new Set(prev.tests.map((t) => JSON.stringify(normTest(t))));
      if (payload.tests.some((t) => !prevKeys.has(JSON.stringify(normTest(t))))) return false;
    }
  }
  return true;
}

/**
 * Safely applies a GATE Grind payload without ever regressing solved counts
 * in legacy mode, or overwriting manual notes/logs.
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

    const testMapKey = (t: GateGrindTestAttempt) =>
      t.attemptId ? `id:${t.attemptId}` : `${t.kind}:${normalizeText(t.title)}`;
    const mergedTestsMap = new Map<string, GateGrindTestAttempt>();
    if (!apiMode) {
      for (const existing of prev?.tests ?? []) {
        mergedTestsMap.set(testMapKey(existing), existing);
      }
    }
    if (Array.isArray(payload.tests)) {
      for (const inTest of payload.tests) {
        if (!inTest.title || !inTest.title.trim()) continue;
        const key = testMapKey(inTest);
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
    syncPostMortemsFromSnapshot(db);
  }

  db.meta.lastGateGrindSyncAt = nowIso;
  if (!Array.isArray(db.syncAuditLog)) db.syncAuditLog = [];
  db.syncAuditLog.unshift({
    id: `aud-${randomUUID().slice(0, 8)}`,
    at: nowIso,
    source: 'gategrind',
    apiMode,
    added: counts.added,
    updated: counts.updated,
    kept: counts.kept,
    warnings: payload.warnings ?? [],
  });
  if (db.syncAuditLog.length > 40) db.syncAuditLog = db.syncAuditLog.slice(0, 40);
  return {
    applied: true,
    kind: 'gategrind',
    counts,
    autoAddedRevisions: 0,
    subjects: db.subjects,
    aliases: db.aliases,
  };
}
