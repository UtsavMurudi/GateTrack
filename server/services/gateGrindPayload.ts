import type {
  GateGrindAptitudeTopic,
  GateGrindSavedList,
  GateGrindSyncPayload,
  GateGrindTestAttempt,
  IncomingGateGrindSubject,
} from '../types.js';

export type GateGrindPayloadValidation =
  | { ok: true; payload: GateGrindSyncPayload; apiMode: boolean }
  | { ok: false; error: string };

const FORBIDDEN_KEY_RE =
  /(?:^|_|-)(?:token|auth|authorization|cookie|password|passwd|secret|otp|jwt|bearer|session|api[_-]?key|refresh|access)(?:$|_|-)/i;
const JWT_VALUE_RE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./;
const BEARER_VALUE_RE = /^bearer\s+\S+/i;

const TEST_KINDS = new Set<GateGrindTestAttempt['kind']>([
  'regular_mock',
  'custom_mock',
  'subject_test',
  'aptitude_daily',
  'aptitude_timed',
  'checkpoint',
]);
const TEST_STATUSES = new Set<NonNullable<GateGrindTestAttempt['status']>>([
  'completed',
  'in_progress',
  'locked',
  'not_started',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key: string): boolean {
  const splitCamel = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  return FORBIDDEN_KEY_RE.test(splitCamel);
}

/**
 * Recursively rejects credential-shaped keys/values so a stray token can never be
 * accepted into preview queues, logs, or db.json. The extractor only sends normalized
 * progress, so this is a defensive boundary.
 */
function findForbidden(value: unknown, path = 'payload', depth = 0): string | null {
  if (depth > 12) return `${path} is nested too deeply.`;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (JWT_VALUE_RE.test(trimmed) || BEARER_VALUE_RE.test(trimmed)) {
      return `${path} contains a credential-shaped value.`;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findForbidden(value[i], `${path}[${i}]`, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (isForbiddenKey(key)) {
        return `${path}.${key} is a forbidden credential field.`;
      }
      const hit = findForbidden(child, `${path}.${key}`, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function readString(
  obj: Record<string, unknown>,
  key: string,
  opts: { required?: boolean; max?: number } = {},
): string | undefined {
  const raw = obj[key];
  if (raw === undefined || raw === null) {
    if (opts.required) throw new Error(`${key} is required.`);
    return undefined;
  }
  if (typeof raw !== 'string') throw new Error(`${key} must be a string.`);
  const value = raw.trim();
  if (!value) {
    if (opts.required) throw new Error(`${key} must not be empty.`);
    return undefined;
  }
  const max = opts.max ?? 200;
  if (value.length > max) throw new Error(`${key} exceeds ${max} characters.`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)) {
    throw new Error(`${key} contains control characters.`);
  }
  return value;
}

function readNumber(
  obj: Record<string, unknown>,
  key: string,
  opts: { min?: number; max?: number; integer?: boolean; required?: boolean } = {},
): number | undefined {
  const raw = obj[key];
  if (raw === undefined || raw === null) {
    if (opts.required) throw new Error(`${key} is required.`);
    return undefined;
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new Error(`${key} must be a finite number.`);
  }
  const min = opts.min ?? 0;
  const max = opts.max ?? 1_000_000;
  if (raw < min || raw > max) throw new Error(`${key} must be between ${min} and ${max}.`);
  if (opts.integer && !Number.isInteger(raw)) {
    throw new Error(`${key} must be an integer.`);
  }
  return raw;
}

function readBool(obj: Record<string, unknown>, key: string): boolean | undefined {
  const raw = obj[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'boolean') throw new Error(`${key} must be a boolean.`);
  return raw;
}

function optionalArray(obj: Record<string, unknown>, key: string, max: number): unknown[] | undefined {
  const raw = obj[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error(`${key} must be an array.`);
  if (raw.length > max) throw new Error(`${key} exceeds the ${max}-item limit.`);
  return raw;
}

function sanitizeAllowedUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('lists[].url must be a valid URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== 'thegategrind.online' && host !== 'www.thegategrind.online')) {
    throw new Error('lists[].url must point to https://thegategrind.online.');
  }
  // Drop any embedded credentials, sensitive query parameters, or fragments defensively.
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function sanitizeSubject(raw: unknown, index: number, apiMode: boolean): IncomingGateGrindSubject {
  if (!isPlainObject(raw)) throw new Error(`subjects[${index}] must be an object.`);
  const name = readString(raw, 'name', { required: true, max: 120 })!;
  const code = readString(raw, 'code', { max: 16 });
  const pyqSolved = readNumber(raw, 'pyqSolved', { min: 0, max: 1_000_000, integer: true });
  const pyqTarget = readNumber(raw, 'pyqTarget', { min: 0, max: 1_000_000, integer: true });
  const pyqTotal = readNumber(raw, 'pyqTotal', { min: 0, max: 1_000_000, integer: true });
  const effectiveTotal = pyqTotal ?? pyqTarget;
  if (apiMode && (effectiveTotal === undefined || effectiveTotal <= 0)) {
    throw new Error(`subjects[${index}].pyqTotal must be a positive integer.`);
  }
  if (pyqSolved !== undefined && effectiveTotal !== undefined && pyqSolved > effectiveTotal) {
    throw new Error(`subjects[${index}].pyqSolved cannot exceed the question total.`);
  }
  const accuracyPercent = readNumber(raw, 'accuracyPercent', { min: 0, max: 100 });
  const checkpointsDone = readNumber(raw, 'checkpointsDone', {
    min: 0,
    max: 100_000,
    integer: true,
  });
  const checkpointsTotal = readNumber(raw, 'checkpointsTotal', {
    min: 0,
    max: 100_000,
    integer: true,
  });
  if (
    checkpointsDone !== undefined &&
    checkpointsTotal !== undefined &&
    checkpointsDone > checkpointsTotal
  ) {
    throw new Error(`subjects[${index}].checkpointsDone cannot exceed checkpointsTotal.`);
  }
  const mocksCompleted = readNumber(raw, 'mocksCompleted', {
    min: 0,
    max: 100_000,
    integer: true,
  });
  const mocksTotal = readNumber(raw, 'mocksTotal', { min: 0, max: 100_000, integer: true });
  if (mocksCompleted !== undefined && mocksTotal !== undefined && mocksCompleted > mocksTotal) {
    throw new Error(`subjects[${index}].mocksCompleted cannot exceed mocksTotal.`);
  }
  const averageScore = readNumber(raw, 'averageScore', { min: 0, max: 1_000_000 });
  const note = readString(raw, 'note', { max: 500 });

  const clean: IncomingGateGrindSubject = { name };
  if (code) clean.code = code;
  if (pyqSolved !== undefined) clean.pyqSolved = pyqSolved;
  if (pyqTarget !== undefined) clean.pyqTarget = pyqTarget;
  if (pyqTotal !== undefined) clean.pyqTotal = pyqTotal;
  if (accuracyPercent !== undefined) clean.accuracyPercent = accuracyPercent;
  if (checkpointsDone !== undefined) clean.checkpointsDone = checkpointsDone;
  if (checkpointsTotal !== undefined) clean.checkpointsTotal = checkpointsTotal;
  if (mocksCompleted !== undefined) clean.mocksCompleted = mocksCompleted;
  if (mocksTotal !== undefined) clean.mocksTotal = mocksTotal;
  if (averageScore !== undefined) clean.averageScore = averageScore;
  if (note) clean.note = note;
  return clean;
}

function sanitizeAptitudeTopic(raw: unknown, index: number): GateGrindAptitudeTopic {
  if (!isPlainObject(raw)) throw new Error(`aptitude.topics[${index}] must be an object.`);
  const title = readString(raw, 'title', { required: true, max: 160 })!;
  const weightage = readString(raw, 'weightage', { max: 80 });
  const completed = readBool(raw, 'completed');
  const attempts = readNumber(raw, 'attempts', { min: 0, max: 1_000_000, integer: true });
  const accuracyPercent = readNumber(raw, 'accuracyPercent', { min: 0, max: 100 });
  const clean: GateGrindAptitudeTopic = { title };
  if (weightage) clean.weightage = weightage;
  if (completed !== undefined) clean.completed = completed;
  if (attempts !== undefined) clean.attempts = attempts;
  if (accuracyPercent !== undefined) clean.accuracyPercent = accuracyPercent;
  return clean;
}

function sanitizeList(
  raw: unknown,
  index: number,
): Partial<GateGrindSavedList> & { name: string; itemCount?: number } {
  if (!isPlainObject(raw)) throw new Error(`lists[${index}] must be an object.`);
  const name = readString(raw, 'name', { required: true, max: 160 })!;
  const id = readString(raw, 'id', { max: 120 });
  const itemCount = readNumber(raw, 'itemCount', { min: 0, max: 1_000_000, integer: true });
  const url = sanitizeAllowedUrl(readString(raw, 'url', { max: 500 }));
  const updatedAt = readString(raw, 'updatedAt', { max: 60 });
  const subjectId = readString(raw, 'subjectId', { max: 120 });
  const subjectName = readString(raw, 'subjectName', { max: 160 });
  const showRaw = raw.showOnPass;
  let showOnPass: GateGrindSavedList['showOnPass'] = '2plus';
  if (showRaw !== undefined) {
    if (showRaw !== 'all' && showRaw !== '2plus' && showRaw !== '3plus') {
      throw new Error(`lists[${index}].showOnPass is invalid.`);
    }
    showOnPass = showRaw;
  }
  const clean: Partial<GateGrindSavedList> & { name: string; itemCount?: number } = {
    name,
    itemCount: itemCount ?? 0,
    showOnPass,
  };
  if (id) clean.id = id;
  if (url) clean.url = url;
  if (updatedAt) clean.updatedAt = updatedAt;
  if (subjectId) clean.subjectId = subjectId;
  if (subjectName) clean.subjectName = subjectName;
  return clean;
}

function sanitizeTest(raw: unknown, index: number): GateGrindTestAttempt {
  if (!isPlainObject(raw)) throw new Error(`tests[${index}] must be an object.`);
  const title = readString(raw, 'title', { required: true, max: 220 })!;
  const kindRaw = raw.kind;
  if (typeof kindRaw !== 'string' || !TEST_KINDS.has(kindRaw as GateGrindTestAttempt['kind'])) {
    throw new Error(`tests[${index}].kind is invalid.`);
  }
  const kind = kindRaw as GateGrindTestAttempt['kind'];
  const statusRaw = raw.status;
  let status: GateGrindTestAttempt['status'] = 'completed';
  if (statusRaw !== undefined) {
    if (typeof statusRaw !== 'string' || !TEST_STATUSES.has(statusRaw as NonNullable<GateGrindTestAttempt['status']>)) {
      throw new Error(`tests[${index}].status is invalid.`);
    }
    status = statusRaw as GateGrindTestAttempt['status'];
  }
  const attemptId = readString(raw, 'attemptId', { max: 160 });
  const subjectId = readString(raw, 'subjectId', { max: 120 });
  const subjectName = readString(raw, 'subjectName', { max: 160 });
  const score = readNumber(raw, 'score', { min: -1000, max: 1_000_000 });
  const maxScore = readNumber(raw, 'maxScore', { min: 0, max: 1_000_000 });
  if (score !== undefined && maxScore !== undefined && maxScore > 0 && score > maxScore * 2) {
    throw new Error(`tests[${index}].score is implausibly larger than maxScore.`);
  }
  const accuracyPercent = readNumber(raw, 'accuracyPercent', { min: 0, max: 100 });
  const dateHint = readString(raw, 'dateHint', { max: 60 });
  const rawQuestions = optionalArray(raw, 'questionDetails', 200);
  const questionDetails = rawQuestions
    ? rawQuestions
        .map((q) => {
          if (!isPlainObject(q)) return null;
          const questionRef = readString(q, 'questionRef', { max: 80 });
          const qStatus = q.status;
          if (!questionRef || (qStatus !== 'correct' && qStatus !== 'wrong' && qStatus !== 'unattempted')) {
            return null;
          }
          const topic = readString(q, 'topic', { max: 160 });
          const marks = readNumber(q, 'marks', { min: -10, max: 50 });
          const timeSeconds = readNumber(q, 'timeSeconds', { min: 0, max: 36_000, integer: true });
          const entry: NonNullable<GateGrindTestAttempt['questionDetails']>[number] = {
            questionRef,
            status: qStatus,
          };
          if (topic) entry.topic = topic;
          if (marks !== undefined) entry.marks = marks;
          if (timeSeconds !== undefined) entry.timeSeconds = timeSeconds;
          return entry;
        })
        .filter((x): x is NonNullable<GateGrindTestAttempt['questionDetails']>[number] => x !== null)
    : undefined;
  const clean: GateGrindTestAttempt = { title, kind, status };
  if (attemptId) clean.attemptId = attemptId;
  if (subjectId) clean.subjectId = subjectId;
  if (subjectName) clean.subjectName = subjectName;
  if (score !== undefined) clean.score = score;
  if (maxScore !== undefined) clean.maxScore = maxScore;
  if (accuracyPercent !== undefined) clean.accuracyPercent = accuracyPercent;
  if (dateHint) clean.dateHint = dateHint;
  if (questionDetails && questionDetails.length > 0) clean.questionDetails = questionDetails;
  return clean;
}

export function isGateGrindApiPayload(payload: GateGrindSyncPayload): boolean {
  return payload.apiVersion === 1 || payload.strategy === 'api-v1';
}

/**
 * Strictly validates and sanitizes an incoming GATE Grind payload.
 * Only allowlisted fields are copied through; extra fields are dropped after checking
 * for forbidden credential keys/values.
 */
export function validateGateGrindPayload(raw: unknown): GateGrindPayloadValidation {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'GATE Grind payload must be a JSON object.' };
  }
  const forbidden = findForbidden(raw);
  if (forbidden) return { ok: false, error: forbidden };

  try {
    const source = readString(raw, 'source', { max: 100 });
    const capturedAt = readString(raw, 'capturedAt', { max: 60 });
    const strategy = readString(raw, 'strategy', { max: 60 });
    const apiVersion = readNumber(raw, 'apiVersion', { min: 1, max: 10, integer: true });
    const branch = readString(raw, 'branch', { max: 240 });

    const apiMode = strategy === 'api-v1' || apiVersion === 1;
    if (apiMode) {
      if (strategy !== undefined && strategy !== 'api-v1') {
        return { ok: false, error: 'Unsupported GATE Grind API strategy.' };
      }
      if (apiVersion !== undefined && apiVersion !== 1) {
        return { ok: false, error: 'Unsupported GATE Grind API version.' };
      }
      if (source !== 'thegategrind.online') {
        return { ok: false, error: 'API-mode GATE Grind payload source must be thegategrind.online.' };
      }
    }

    const rawSubjects = raw.subjects;
    if (!Array.isArray(rawSubjects)) {
      return { ok: false, error: 'Invalid GATE Grind payload: expected { subjects: [...] }' };
    }
    if (rawSubjects.length > 200) {
      return { ok: false, error: 'GATE Grind payload contains too many subjects.' };
    }
    if (apiMode && rawSubjects.length === 0) {
      return { ok: false, error: 'API-mode GATE Grind payload must include syllabus subjects.' };
    }
    const subjects = rawSubjects.map((s, i) => sanitizeSubject(s, i, apiMode));

    let branches: string[] | undefined;
    const rawBranches = optionalArray(raw, 'branches', 20);
    if (rawBranches) {
      branches = rawBranches.map((b, i) => {
        if (typeof b !== 'string') throw new Error(`branches[${i}] must be a string.`);
        const value = b.trim();
        if (!value || value.length > 120) throw new Error(`branches[${i}] is invalid.`);
        return value;
      });
    }

    let routesScanned: string[] | undefined;
    const rawRoutes = optionalArray(raw, 'routesScanned', 40);
    if (rawRoutes) {
      routesScanned = rawRoutes.map((r, i) => {
        if (typeof r !== 'string') throw new Error(`routesScanned[${i}] must be a string.`);
        const value = r.trim();
        if (!value || value.length > 200) throw new Error(`routesScanned[${i}] is invalid.`);
        return value;
      });
    }

    let progress: GateGrindSyncPayload['progress'];
    if (raw.progress !== undefined) {
      if (!isPlainObject(raw.progress)) throw new Error('progress must be an object.');
      const p = raw.progress;
      progress = {};
      const pBranch = readString(p, 'branch', { max: 240 });
      if (pBranch !== undefined) progress.branch = pBranch;
      const overallPyqSolved = readNumber(p, 'overallPyqSolved', { min: 0, max: 1_000_000, integer: true });
      const overallPyqTotal = readNumber(p, 'overallPyqTotal', { min: 0, max: 1_000_000, integer: true });
      if (overallPyqSolved !== undefined && overallPyqTotal !== undefined && overallPyqSolved > overallPyqTotal) {
        throw new Error('progress.overallPyqSolved cannot exceed overallPyqTotal.');
      }
      if (overallPyqSolved !== undefined) progress.overallPyqSolved = overallPyqSolved;
      if (overallPyqTotal !== undefined) progress.overallPyqTotal = overallPyqTotal;
      const syllabusDone = readNumber(p, 'syllabusDone', { min: 0, max: 100_000, integer: true });
      const syllabusTotal = readNumber(p, 'syllabusTotal', { min: 0, max: 100_000, integer: true });
      if (syllabusDone !== undefined && syllabusTotal !== undefined && syllabusDone > syllabusTotal) {
        throw new Error('progress.syllabusDone cannot exceed syllabusTotal.');
      }
      if (syllabusDone !== undefined) progress.syllabusDone = syllabusDone;
      if (syllabusTotal !== undefined) progress.syllabusTotal = syllabusTotal;
      const streakDays = readNumber(p, 'streakDays', { min: 0, max: 100_000, integer: true });
      const bestStreakDays = readNumber(p, 'bestStreakDays', { min: 0, max: 100_000, integer: true });
      if (streakDays !== undefined) progress.streakDays = streakDays;
      if (bestStreakDays !== undefined) progress.bestStreakDays = bestStreakDays;
      const accuracyPercent = readNumber(p, 'accuracyPercent', { min: 0, max: 100 });
      const totalAttempts = readNumber(p, 'totalAttempts', { min: 0, max: 10_000_000, integer: true });
      const correctAttempts = readNumber(p, 'correctAttempts', { min: 0, max: 10_000_000, integer: true });
      if (totalAttempts !== undefined && correctAttempts !== undefined && correctAttempts > totalAttempts) {
        throw new Error('progress.correctAttempts cannot exceed totalAttempts.');
      }
      if (accuracyPercent !== undefined) progress.accuracyPercent = accuracyPercent;
      if (totalAttempts !== undefined) progress.totalAttempts = totalAttempts;
      if (correctAttempts !== undefined) progress.correctAttempts = correctAttempts;
    }
    if (apiMode && !progress) {
      throw new Error('API-mode GATE Grind payload must include progress totals.');
    }

    let aptitude: GateGrindSyncPayload['aptitude'];
    if (raw.aptitude !== undefined) {
      if (!isPlainObject(raw.aptitude)) throw new Error('aptitude must be an object.');
      const a = raw.aptitude;
      const dailyCompleted = readBool(a, 'dailyCompleted');
      const timedTestsTaken = readNumber(a, 'timedTestsTaken', {
        min: 0,
        max: 1_000_000,
        integer: true,
      });
      const rawTopics = optionalArray(a, 'topics', 200);
      if (apiMode && !rawTopics) throw new Error('API-mode aptitude must include topics[].');
      aptitude = { topics: (rawTopics ?? []).map(sanitizeAptitudeTopic) };
      if (dailyCompleted !== undefined) aptitude.dailyCompleted = dailyCompleted;
      if (timedTestsTaken !== undefined) aptitude.timedTestsTaken = timedTestsTaken;
    } else if (apiMode) {
      return { ok: false, error: 'API-mode GATE Grind payload must include aptitude summary.' };
    }

    let lists: GateGrindSyncPayload['lists'];
    const rawLists = optionalArray(raw, 'lists', 500);
    if (rawLists) {
      lists = rawLists.map(sanitizeList);
    } else if (apiMode) {
      return { ok: false, error: 'API-mode GATE Grind payload must include lists[].' };
    }

    let tests: GateGrindTestAttempt[] | undefined;
    const rawTests = optionalArray(raw, 'tests', 3000);
    if (rawTests) {
      tests = rawTests.map(sanitizeTest);
    } else if (apiMode) {
      return { ok: false, error: 'API-mode GATE Grind payload must include tests[].' };
    }

    const rawWarnings = optionalArray(raw, 'warnings', 30);
    const warnings = rawWarnings?.map((w, i) => {
      if (typeof w !== 'string') throw new Error(`warnings[${i}] must be a string.`);
      const value = w.trim();
      if (value.length > 400) throw new Error(`warnings[${i}] is too long.`);
      return value;
    });

    let totals: GateGrindSyncPayload['totals'];
    if (raw.totals !== undefined) {
      if (!isPlainObject(raw.totals)) throw new Error('totals must be an object.');
      const t = raw.totals;
      totals = {};
      const pyqSolved = readNumber(t, 'pyqSolved', { min: 0, max: 1_000_000, integer: true });
      const pyqTotal = readNumber(t, 'pyqTotal', { min: 0, max: 1_000_000, integer: true });
      const overallPercent = readNumber(t, 'overallPercent', { min: 0, max: 100 });
      const mockCount = readNumber(t, 'mockCount', { min: 0, max: 100_000, integer: true });
      const checkpointCount = readNumber(t, 'checkpointCount', { min: 0, max: 100_000, integer: true });
      const listCount = readNumber(t, 'listCount', { min: 0, max: 100_000, integer: true });
      const aptitudeTopicCount = readNumber(t, 'aptitudeTopicCount', {
        min: 0,
        max: 100_000,
        integer: true,
      });
      const testCount = readNumber(t, 'testCount', { min: 0, max: 100_000, integer: true });
      const subjectCount = readNumber(t, 'subjectCount', { min: 0, max: 100_000, integer: true });
      if (pyqSolved !== undefined) totals.pyqSolved = pyqSolved;
      if (pyqTotal !== undefined) totals.pyqTotal = pyqTotal;
      if (overallPercent !== undefined) totals.overallPercent = overallPercent;
      if (mockCount !== undefined) totals.mockCount = mockCount;
      if (checkpointCount !== undefined) totals.checkpointCount = checkpointCount;
      if (listCount !== undefined) totals.listCount = listCount;
      if (aptitudeTopicCount !== undefined) totals.aptitudeTopicCount = aptitudeTopicCount;
      if (testCount !== undefined) totals.testCount = testCount;
      if (subjectCount !== undefined) totals.subjectCount = subjectCount;
    }

    const payload: GateGrindSyncPayload = { subjects };
    if (source !== undefined) payload.source = source;
    if (capturedAt !== undefined) payload.capturedAt = capturedAt;
    if (strategy !== undefined) payload.strategy = strategy;
    if (apiVersion !== undefined) payload.apiVersion = apiVersion;
    if (branches !== undefined) payload.branches = branches;
    if (branch !== undefined) payload.branch = branch;
    if (routesScanned !== undefined) payload.routesScanned = routesScanned;
    if (aptitude !== undefined) payload.aptitude = aptitude;
    if (lists !== undefined) payload.lists = lists;
    if (tests !== undefined) payload.tests = tests;
    if (progress !== undefined) payload.progress = progress;
    if (totals !== undefined) payload.totals = totals;
    if (warnings !== undefined) payload.warnings = warnings;

    return { ok: true, payload, apiMode };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid GATE Grind payload.' };
  }
}
