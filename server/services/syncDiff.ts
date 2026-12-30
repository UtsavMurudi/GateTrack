import { randomUUID } from 'node:crypto';
import type {
  AppDatabase,
  GateGrindAptitudeTopic,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  GateGrindSyncPayload,
  GateGrindTestAttempt,
  LedAccent,
  ListPassRule,
  Subject,
  SyncApplyRequest,
  SyncApplyResult,
  SyncAuditEntry,
  SyncDiffItem,
  SyncPreviewResult,
} from '../types.js';
import { deriveSubjectCode, normalizeText, resolveSubject } from './subjectMatch.js';
import { isGateGrindApiPayload } from './gateGrindPayload.js';

const ACCENT_CYCLE: LedAccent[] = ['amber', 'olive', 'cobalt', 'red'];

function resolveIncomingSubject(rawName: string, subjects: Subject[]): Subject | undefined {
  return resolveSubject(rawName, subjects)?.subject;
}

function createId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function clampAccuracyPct(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

function filterApplicableTests(tests: GateGrindTestAttempt[] | undefined): GateGrindTestAttempt[] {
  if (!Array.isArray(tests)) return [];
  return tests.filter((t) => Boolean(t.title && t.title.trim()));
}

function slugifyListId(name: string): string {
  const norm = normalizeText(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `gg-list-${norm || 'item'}`;
}

function normalizeListPassRule(value: unknown, fallback: ListPassRule = '2plus'): ListPassRule {
  if (value === 'all' || value === '2plus' || value === '3plus') return value;
  return fallback;
}

interface SubjectSyncDelta {
  nextSolved: number;
  nextTarget: number;
  inAcc: number | undefined;
  pyqChanged: boolean;
  accChanged: boolean;
  checkpoints: {
    hasIncoming: boolean;
    prevDone: number;
    prevTotal: number;
    nextDone: number;
    nextTotal: number;
    changed: boolean;
  };
  mocks: {
    hasIncoming: boolean;
    prevCompleted: number;
    prevTotal: number;
    nextCompleted: number;
    nextTotal: number;
    avgChanged: boolean;
    changed: boolean;
  };
}

function computeSubjectSyncDelta(
  matched: Subject,
  inSubj: NonNullable<GateGrindSyncPayload['subjects']>[number],
  apiMode: boolean,
  overwritePyqSolved = false,
): SubjectSyncDelta {
  const inTarget = inSubj.pyqTotal ?? inSubj.pyqTarget;
  const inAcc = clampAccuracyPct(inSubj.accuracyPercent);

  const nextSolved =
    inSubj.pyqSolved !== undefined
      ? apiMode || overwritePyqSolved
        ? Math.max(0, Math.round(inSubj.pyqSolved))
        : Math.max(matched.pyqSolved, inSubj.pyqSolved)
      : matched.pyqSolved;
  const nextTarget =
    inTarget !== undefined && (apiMode ? inTarget >= 0 : inTarget > 0)
      ? apiMode
        ? Math.max(0, Math.round(inTarget))
        : Math.max(matched.pyqTarget, inTarget)
      : matched.pyqTarget;

  const hasCp = inSubj.checkpointsDone !== undefined || inSubj.checkpointsTotal !== undefined;
  const prevCp = matched.syllabusCheckpoints ?? { done: 0, total: 0 };
  const nextCpDone = hasCp ? Math.max(0, inSubj.checkpointsDone ?? prevCp.done) : prevCp.done;
  const nextCpTotal = hasCp ? Math.max(0, inSubj.checkpointsTotal ?? prevCp.total) : prevCp.total;

  const hasMocks = inSubj.mocksCompleted !== undefined || inSubj.mocksTotal !== undefined;
  const prevM = matched.mockStats ?? { completed: 0, total: 0 };
  const nextCompleted = hasMocks
    ? apiMode
      ? Math.max(0, inSubj.mocksCompleted ?? 0)
      : Math.max(prevM.completed, inSubj.mocksCompleted ?? prevM.completed)
    : prevM.completed;
  const nextMockTotal = hasMocks
    ? apiMode
      ? Math.max(0, inSubj.mocksTotal ?? 0)
      : Math.max(prevM.total, inSubj.mocksTotal ?? prevM.total)
    : prevM.total;
  const avgChanged =
    hasMocks &&
    apiMode &&
    inSubj.averageScore !== undefined &&
    inSubj.averageScore !== matched.mockStats?.averageScore;

  return {
    nextSolved,
    nextTarget,
    inAcc,
    pyqChanged: nextSolved !== matched.pyqSolved || nextTarget !== matched.pyqTarget,
    accChanged: inAcc !== undefined && inAcc !== matched.pyqAccuracyPct,
    checkpoints: {
      hasIncoming: hasCp,
      prevDone: prevCp.done,
      prevTotal: prevCp.total,
      nextDone: nextCpDone,
      nextTotal: nextCpTotal,
      changed: hasCp && (nextCpDone !== prevCp.done || nextCpTotal !== prevCp.total),
    },
    mocks: {
      hasIncoming: hasMocks,
      prevCompleted: prevM.completed,
      prevTotal: prevM.total,
      nextCompleted,
      nextTotal: nextMockTotal,
      avgChanged,
      changed: hasMocks && (nextCompleted !== prevM.completed || nextMockTotal !== prevM.total || avgChanged),
    },
  };
}

export function previewGateGrindSync(
  db: AppDatabase,
  payload: GateGrindSyncPayload,
  options?: { overwritePyqSolved?: boolean },
): SyncPreviewResult {
  const items: SyncDiffItem[] = [];
  const counts = { added: 0, updated: 0, kept: 0 };
  const apiMode = isGateGrindApiPayload(payload);
  const overwritePyqSolved = Boolean(options?.overwritePyqSolved);

  for (const inSubj of payload.subjects ?? []) {
    const matched = resolveIncomingSubject(inSubj.name, db.subjects);

    if (!matched) {
      const inTarget = inSubj.pyqTotal ?? inSubj.pyqTarget;
      const inAcc = clampAccuracyPct(inSubj.accuracyPercent);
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

    const d = computeSubjectSyncDelta(matched, inSubj, apiMode, overwritePyqSolved);
    if (d.pyqChanged) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'pyq',
        status: 'updated',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / PYQs`,
        summary: `PYQs ${matched.pyqSolved}/${matched.pyqTarget} -> ${d.nextSolved}/${d.nextTarget}`,
        before: { pyqSolved: matched.pyqSolved, pyqTarget: matched.pyqTarget },
        after: { pyqSolved: d.nextSolved, pyqTarget: d.nextTarget },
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

    if (d.accChanged) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'pyq',
        status: 'updated',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / Accuracy`,
        summary: `PYQ accuracy ${matched.pyqAccuracyPct !== undefined ? `${matched.pyqAccuracyPct}%` : '—'} -> ${d.inAcc}%`,
        before: { pyqAccuracyPct: matched.pyqAccuracyPct },
        after: { pyqAccuracyPct: d.inAcc },
      });
    }

    if (d.checkpoints.changed) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'progress',
        status: 'updated',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / Checkpoints`,
        summary: `Checkpoints ${d.checkpoints.prevDone}/${d.checkpoints.prevTotal} -> ${d.checkpoints.nextDone}/${d.checkpoints.nextTotal}`,
        before: { checkpointsDone: d.checkpoints.prevDone, checkpointsTotal: d.checkpoints.prevTotal },
        after: { checkpointsDone: d.checkpoints.nextDone, checkpointsTotal: d.checkpoints.nextTotal },
      });
    }

    if (d.mocks.changed) {
      counts.updated += 1;
      items.push({
        id: createId('diff'),
        kind: 'mock',
        status: 'updated',
        subjectName: inSubj.name,
        resolvedSubjectId: matched.id,
        resolvedSubjectName: matched.name,
        path: `${matched.name} / Mocks`,
        summary:
          d.mocks.nextCompleted !== d.mocks.prevCompleted || d.mocks.nextTotal !== d.mocks.prevTotal
            ? `Mocks ${d.mocks.prevCompleted}/${d.mocks.prevTotal} -> ${d.mocks.nextCompleted}/${d.mocks.nextTotal}${d.mocks.avgChanged ? ` · avg ${matched.mockStats?.averageScore ?? '—'} -> ${inSubj.averageScore}` : ''}`
            : `Mocks avg ${matched.mockStats?.averageScore ?? '—'} -> ${inSubj.averageScore}`,
        before: { completed: d.mocks.prevCompleted, total: d.mocks.prevTotal, averageScore: matched.mockStats?.averageScore },
        after: { completed: d.mocks.nextCompleted, total: d.mocks.nextTotal, averageScore: inSubj.averageScore ?? matched.mockStats?.averageScore },
      });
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

  if (Array.isArray(payload.tests)) {
    const applicableTests = filterApplicableTests(payload.tests);
    if (applicableTests.length > 0 || apiMode) {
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
          ? `Replace test history (${prevCount} -> ${applicableTests.length} attempt(s))`
          : `${applicableTests.length} test attempt(s) synced`,
      });
    }
  }

  return {
    previewId: createId('prev'),
    kind: 'gategrind',
    createdAt: new Date().toISOString(),
    apiMode: apiMode || undefined,
    warnings: payload.warnings,
    counts,
    items,
  };
}

function normalizeAptitudeTopicsForCompare(topics: GateGrindAptitudeTopic[]) {
  return [...topics]
    .map((t) => ({
      title: t.title.trim(),
      weightage: t.weightage ?? null,
      completed: Boolean(t.completed),
      attempts: t.attempts ?? null,
      accuracyPercent: t.accuracyPercent ?? null,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Returns true when applying `payload` would leave all subject progress and
 * meaningful GATE Grind snapshot fields unchanged (ignoring capture timestamps).
 */
export function isGateGrindSyncNoOp(
  db: AppDatabase,
  payload: GateGrindSyncPayload,
): boolean {
  const apiMode = isGateGrindApiPayload(payload);
  for (const inSubj of payload.subjects ?? []) {
    const matched = resolveIncomingSubject(inSubj.name, db.subjects);
    if (!matched) return false;
    const d = computeSubjectSyncDelta(matched, inSubj, apiMode);
    if (d.pyqChanged || d.accChanged || d.checkpoints.changed || d.mocks.changed) return false;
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
  const normApt = (apt: GateGrindProgressSnapshot['aptitude']) => ({
    dailyCompleted: Boolean(apt.dailyCompleted),
    timedTestsTaken: apt.timedTestsTaken ?? 0,
    topics: normalizeAptitudeTopicsForCompare(apt.topics ?? []),
  });
  const nextApt = payload.aptitude
    ? {
        dailyCompleted: payload.aptitude.dailyCompleted ?? (apiMode ? false : prev.aptitude.dailyCompleted),
        timedTestsTaken: payload.aptitude.timedTestsTaken ?? (apiMode ? 0 : prev.aptitude.timedTestsTaken),
        topics: payload.aptitude.topics ?? [],
      }
    : prev.aptitude;
  if (!same(normApt(nextApt), normApt(prev.aptitude))) return false;

  if (Array.isArray(payload.lists)) {
    const sortLists = <T extends { id: string; name: string }>(arr: T[]) =>
      [...arr].sort((a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name));
    const prevLists = sortLists(
      prev.lists.map((l) => ({ id: l.id, name: l.name.trim(), itemCount: l.itemCount, url: l.url })),
    );
    const nextLists = sortLists(
      payload.lists
        .filter((l) => l.name && l.name.trim())
        .map((l) => ({
          id: l.id || slugifyListId(l.name),
          name: l.name.trim(),
          itemCount: Math.max(0, l.itemCount ?? 0),
          url: l.url,
        })),
    );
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
      attemptId: t.attemptId ?? '',
      kind: t.kind,
      title: t.title.trim(),
      score: t.score,
      maxScore: t.maxScore,
      accuracyPercent: t.accuracyPercent,
      status: t.status,
      dateHint: t.dateHint,
      questionDetails: Array.isArray(t.questionDetails)
        ? [...t.questionDetails]
            .map((q) => ({
              questionRef: q.questionRef,
              topic: q.topic,
              status: q.status,
              marks: q.marks,
              timeSeconds: q.timeSeconds,
            }))
            .sort((a, b) => a.questionRef.localeCompare(b.questionRef))
        : undefined,
    });
    const sortTests = (list: GateGrindTestAttempt[]) =>
      list
        .map(normTest)
        .sort((a, b) =>
          (a.attemptId || `${a.kind}:${a.title}`).localeCompare(
            b.attemptId || `${b.kind}:${b.title}`,
          ),
        );
    const applicableTests = filterApplicableTests(payload.tests);
    if (apiMode && !same(sortTests(applicableTests), sortTests(prev.tests))) return false;
    if (!apiMode) {
      const prevKeys = new Set(prev.tests.map((t) => JSON.stringify(normTest(t))));
      if (applicableTests.some((t) => !prevKeys.has(JSON.stringify(normTest(t))))) return false;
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
  opts?: Pick<SyncApplyRequest, 'overwritePyqSolved'> & {
    ingress?: SyncAuditEntry['ingress'];
    autoApplied?: boolean;
  },
): SyncApplyResult {
  const counts = { added: 0, updated: 0, kept: 0 };
  const nowIso = new Date().toISOString();
  const overwritePyqSolved = Boolean(opts?.overwritePyqSolved);
  const apiMode = isGateGrindApiPayload(payload);

  for (const inSubj of payload.subjects ?? []) {
    let subject = resolveIncomingSubject(inSubj.name, db.subjects);

    if (!subject) {
      const inTarget = inSubj.pyqTotal ?? inSubj.pyqTarget;
      const inAcc = clampAccuracyPct(inSubj.accuracyPercent);
      const hasCheckpoints =
        inSubj.checkpointsDone !== undefined || inSubj.checkpointsTotal !== undefined;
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

    const d = computeSubjectSyncDelta(subject, inSubj, apiMode, overwritePyqSolved);
    let updated = false;
    const prevSolved = subject.pyqSolved;

    if (d.nextSolved !== prevSolved) {
      const delta = d.nextSolved - prevSolved;
      subject.pyqSolved = d.nextSolved;
      subject.pyqLogs.push({
        id: createId('pyq'),
        subjectId: subject.id,
        date: today,
        count: delta,
        source: 'gategrind',
        note:
          inSubj.note ||
          (delta > 0
            ? `Synced delta from GATE Grind (${prevSolved} -> ${d.nextSolved})`
            : `Corrected from GATE Grind API snapshot (${prevSolved} -> ${d.nextSolved})`),
      });
      updated = true;
    }
    if (d.nextTarget !== subject.pyqTarget) {
      subject.pyqTarget = d.nextTarget;
      updated = true;
    }
    if (d.accChanged) {
      subject.pyqAccuracyPct = d.inAcc;
      updated = true;
    }
    if (d.checkpoints.changed) {
      subject.syllabusCheckpoints = {
        done: d.checkpoints.nextDone,
        total: d.checkpoints.nextTotal,
      };
      updated = true;
    }
    if (d.mocks.changed) {
      subject.mockStats = {
        completed: d.mocks.nextCompleted,
        total: d.mocks.nextTotal,
        averageScore: inSubj.averageScore ?? subject.mockStats?.averageScore,
        lastUpdatedAt: nowIso,
      };
      updated = true;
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
            const hit = resolveSubject(inList.subjectName ?? cleanName, db.subjects);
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
            ? resolveSubject(inList.subjectName ?? cleanName, db.subjects)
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
    for (const inTest of filterApplicableTests(payload.tests)) {
      const key = testMapKey(inTest);
      const explicitSubj = inTest.subjectId
        ? db.subjects.find((s) => s.id === inTest.subjectId)
        : undefined;
      const autoHit = !explicitSubj
        ? resolveSubject(inTest.subjectName ?? inTest.title, db.subjects)
        : undefined;
      const resolved = explicitSubj ?? autoHit?.subject;
      mergedTestsMap.set(key, {
        ...inTest,
        title: inTest.title.trim(),
        subjectId: resolved?.id ?? inTest.subjectId,
        subjectName: resolved?.name ?? inTest.subjectName,
      });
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
  if (!Array.isArray(db.syncAuditLog)) db.syncAuditLog = [];
  db.syncAuditLog.unshift({
    id: `aud-${randomUUID().slice(0, 8)}`,
    at: nowIso,
    source: 'gategrind',
    ...(opts?.ingress ? { ingress: opts.ingress } : {}),
    apiMode,
    ...(opts?.autoApplied !== undefined ? { autoApplied: opts.autoApplied } : {}),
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
  };
}
