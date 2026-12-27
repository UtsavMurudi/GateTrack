import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  AppDatabase,
  RecallAutoGenLog,
  RecallCard,
  RecallCardDeck,
  RecallCardFormat,
  RecallCardKind,
  RecallCardOrigin,
  RecallCardSource,
  RecallStatusResponse,
} from '../types.js';
import {
  computeIndexedSummary,
  getIndexingState,
  readAutoIndexEnabled,
  readConfiguredIncludeList,
  readConfiguredResourcesDir,
  readPyqIndexManifest,
  readStoreBudgetCapMB,
} from './gateResources.js';
import { sortRevisionsByUrgency } from './spacedRepetition.js';
import { getEnvFilePath, readEnvValue } from './ticktick.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const AUTO_GEN_DAILY_CAP = 3;
export const ALLOWED_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
] as const;

export interface InteractionAnnotationLike {
  type?: string;
  file_name?: string;
  document_uri?: string;
  page_number?: number;
  source?: string;
  url?: string;
  title?: string;
  custom_metadata?: Record<string, unknown>;
}

export interface InteractionContentLike {
  type?: string;
  text?: string;
  annotations?: InteractionAnnotationLike[];
}

export interface InteractionStepLike {
  type?: string;
  content?: InteractionContentLike[];
}

export interface InteractionResponseLike {
  output_text?: string | null;
  steps?: InteractionStepLike[];
}

export interface GeminiInteractionsClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<InteractionResponseLike>;
  };
}

export interface ChapterRecallSeed {
  chapterKey: string;
  subjectCode: string;
  subjectName: string;
  chapterTitle: string;
  notes: string;
  lectureTitles: string[];
  daysSinceTouched: number;
  targetTab: 'revision' | 'pyq' | 'curriculum';
  seedHash: string;
}

export interface GenerateDeckOptions {
  mode?: 'auto' | 'manual';
  today: string;
  timeoutMs?: number;
  clientFactory?: (apiKey: string) => Promise<GeminiInteractionsClientLike> | GeminiInteractionsClientLike;
  onCommit?: (mutator: (db: AppDatabase) => void) => void;
}

export interface GenerateDeckResult {
  ok: boolean;
  deck?: RecallCardDeck;
  skipped?: boolean;
  reason?: string;
  warning?: string;
  error?: string;
  autoGenUsedToday: number;
  autoGenDailyCap: number;
}

const inFlightByChapter = new Map<string, Promise<GenerateDeckResult>>();

export function readGeminiModel(): string {
  const raw = readEnvValue('GEMINI_MODEL');
  return raw && raw.trim() ? raw.trim() : DEFAULT_GEMINI_MODEL;
}

export function readWebGroundingEnabled(): boolean {
  const raw = readEnvValue('GEMINI_WEB_GROUNDING');
  if (raw === null) return false;
  return raw.toLowerCase() === 'true' || raw === '1';
}

export function readAutoGenerateEnabled(): boolean {
  const raw = readEnvValue('GEMINI_AUTO_GENERATE');
  if (raw === null) return true;
  return raw.toLowerCase() !== 'false' && raw !== '0';
}

export function getAutoGenUsedToday(db: AppDatabase, today: string): number {
  const log = db.recallAutoGenLog;
  if (!log || log.date !== today) return 0;
  return Math.max(0, Math.floor(log.count || 0));
}

export function recordAutoGenUsage(db: AppDatabase, today: string, chapterKey: string): RecallAutoGenLog {
  const prev = db.recallAutoGenLog;
  if (!prev || prev.date !== today) {
    const next: RecallAutoGenLog = {
      date: today,
      count: 1,
      chapterKeys: [chapterKey],
    };
    db.recallAutoGenLog = next;
    return next;
  }
  const chapterKeys = prev.chapterKeys.includes(chapterKey)
    ? prev.chapterKeys
    : [...prev.chapterKeys, chapterKey];
  const next: RecallAutoGenLog = {
    date: today,
    count: prev.count + 1,
    chapterKeys,
  };
  db.recallAutoGenLog = next;
  return next;
}

export function buildRecallStatus(db: AppDatabase, today: string): RecallStatusResponse {
  const manifest = readPyqIndexManifest();
  const counts = computeIndexedSummary(manifest);
  const resourcesDir = readConfiguredResourcesDir();
  return {
    keyConfigured: Boolean(readEnvValue('GEMINI_API_KEY')),
    envPath: getEnvFilePath(),
    model: readGeminiModel(),
    resourcesDirConfigured: Boolean(resourcesDir),
    resourcesDirExists: Boolean(resourcesDir && fs.existsSync(resourcesDir)),
    resourcesDirDisplay: resourcesDir ?? undefined,
    resourcesInclude: readConfiguredIncludeList(),
    webGroundingEnabled: readWebGroundingEnabled(),
    autoGenerateEnabled: readAutoGenerateEnabled(),
    autoIndexOnStartupEnabled: readAutoIndexEnabled(),
    autoGenUsedToday: getAutoGenUsedToday(db, today),
    autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    storeName: manifest.storeName,
    indexedFileCount: counts.indexedFileCount,
    skippedFileCount: counts.skippedFileCount,
    errorFileCount: counts.errorFileCount,
    totalIndexedBytes: counts.totalIndexedBytes,
    estimatedStoreMB: counts.estimatedStoreMB,
    budgetCapMB: readStoreBudgetCapMB(),
    lastIndexedAt: manifest.lastIndexedAt,
    indexVersion: manifest.version,
    lastAutoIndexRun: manifest.lastAutoIndexRun,
    skippedFiles: manifest.files
      .filter((f) => f.status === 'skipped' || f.status === 'error')
      .slice(0, 50)
      .map((f) => ({
        relativePath: f.relativePath,
        sizeBytes: f.sizeBytes,
        status: f.status === 'error' ? 'error' : 'skipped',
        reason: f.reason,
      })),
    ...getIndexingState(),
  };
}

export function buildChapterSeed(
  db: AppDatabase,
  chapterKey: string,
  today: string,
  indexVersion?: number,
): ChapterRecallSeed | null {
  const manifestVersion = indexVersion ?? readPyqIndexManifest().version;
  const subjMap = new Map(db.subjects.map((s) => [s.id, s]));

  if (chapterKey.startsWith('rev:')) {
    const revId = chapterKey.slice(4);
    const enriched = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
    const rev = enriched.find((r) => r.id === revId);
    if (!rev) return null;
    const subj = subjMap.get(rev.subjectId);
    const ch = subj?.chapters?.find((c) => c.id === rev.chapterId);
    const lectureTitles = (ch?.lectures ?? []).slice(0, 16).map((l) => l.title.trim()).filter(Boolean);
    const notes = [rev.notes?.trim(), ch?.notes?.trim()].filter(Boolean).join('\n');
    const seedPayload = JSON.stringify({
      chapterKey,
      subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
      chapterTitle: rev.chapterTitle,
      notes,
      lectureTitles,
      indexVersion: manifestVersion,
    });
    const seedHash = crypto.createHash('sha256').update(seedPayload).digest('hex').slice(0, 16);
    return {
      chapterKey,
      subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
      subjectName: subj?.name ?? rev.subjectName,
      chapterTitle: rev.chapterTitle,
      notes,
      lectureTitles,
      daysSinceTouched: rev.daysSinceRevision,
      targetTab: 'revision',
      seedHash,
    };
  }

  if (chapterKey.startsWith('ch:')) {
    const chId = chapterKey.slice(3);
    for (const subj of db.subjects) {
      const ch = (subj.chapters ?? []).find((c) => c.id === chId);
      if (!ch) continue;
      const lectureTitles = (ch.lectures ?? []).slice(0, 16).map((l) => l.title.trim()).filter(Boolean);
      const notes = ch.notes?.trim() ?? '';
      const seedPayload = JSON.stringify({
        chapterKey,
        subjectCode: subj.code,
        chapterTitle: ch.title,
        notes,
        lectureTitles,
        indexVersion: manifestVersion,
      });
      const seedHash = crypto.createHash('sha256').update(seedPayload).digest('hex').slice(0, 16);
      return {
        chapterKey,
        subjectCode: subj.code,
        subjectName: subj.name,
        chapterTitle: ch.title,
        notes,
        lectureTitles,
        daysSinceTouched: 0,
        targetTab: 'curriculum',
        seedHash,
      };
    }
  }

  return null;
}

const DECK_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    needsWebVerification: { type: 'boolean' },
    cards: {
      type: 'array',
      minItems: 1,
      maxItems: 5,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['concept', 'trap', 'pyq'] },
          format: { type: 'string', enum: ['qa', 'mcq'] },
          question: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' },
          },
          correctOptionIdx: { type: 'integer' },
          answer: { type: 'string' },
          sourceExcerpt: { type: 'string' },
        },
        required: ['kind', 'format', 'question', 'answer'],
      },
    },
  },
  required: ['cards'],
};

function buildPass1Prompt(seed: ChapterRecallSeed, hasStore: boolean): string {
  const lecturesLine = seed.lectureTitles.length > 0
    ? `Lectures covered: ${seed.lectureTitles.join('; ')}`
    : 'Lectures covered: (not listed)';
  const notesLine = seed.notes ? `Student notes: ${seed.notes.slice(0, 800)}` : 'Student notes: (none)';

  return [
    `Generate a tight, GATE CSE 60-second recall deck of 5 cards for:`,
    `Subject: ${seed.subjectName} (${seed.subjectCode})`,
    `Chapter: ${seed.chapterTitle}`,
    lecturesLine,
    notesLine,
    '',
    'Rules:',
    '- Return strictly JSON matching the schema.',
    '- Mix 3–4 concise Q&A cards (format: "qa") and 1–2 quick MCQ / tricky-statement cards (format: "mcq") solvable mentally in ~60 seconds.',
    '- For every "mcq" card, provide exactly 4 short options (no A/B/C/D prefix needed) and correctOptionIdx (0..3).',
    '- Keep each answer to 2–4 tight lines: state the core rule first, then the trap check.',
    '- Use plain Unicode math only (x², log₂, O(n log n), Σ, ≤, ≥, →, ⊕, ≠). Do NOT use LaTeX $ delimiters.',
    '- Never invent or fabricate a GATE year or question number.',
    hasStore
      ? '- Prefer facts, formulas, DPPs, and PYQs grounded in the attached File Search store. Set needsWebVerification=true if the local store lacks coverage for this chapter.'
      : '- No local PDF store is attached yet; write accurate syllabus-aligned conceptual cards and set needsWebVerification=true if external verification would help.',
  ].join('\n');
}

function buildPass2Prompt(seed: ChapterRecallSeed, cards: RecallCard[]): string {
  const summary = cards
    .map((c, idx) => `${idx + 1}. [${c.kind}/${c.format}] Q: ${c.question}\n   A: ${c.answer}`)
    .join('\n');
  return [
    `Cross-check and refine these GATE CSE recall cards for ${seed.subjectName} (${seed.subjectCode}) — ${seed.chapterTitle} using Google Search.`,
    'Fix any factual inaccuracies, sharpen trap checks, keep plain Unicode math only (no LaTeX $ delimiters), never invent a GATE year/question number, and return the exact same JSON schema with up to 5 cards.',
    '',
    summary,
  ].join('\n');
}

function extractText(resp: InteractionResponseLike): string {
  if (typeof resp.output_text === 'string' && resp.output_text.trim()) {
    return resp.output_text.trim();
  }
  const chunks: string[] = [];
  for (const step of resp.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const part of step.content ?? []) {
      if (part.type === 'text' && typeof part.text === 'string') {
        chunks.push(part.text);
      }
    }
  }
  return chunks.join('\n').trim();
}

function extractCitations(resp: InteractionResponseLike): {
  localSources: RecallCardSource[];
  webSources: RecallCardSource[];
} {
  const localMap = new Map<string, RecallCardSource>();
  const webMap = new Map<string, RecallCardSource>();

  for (const step of resp.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const part of step.content ?? []) {
      for (const ann of part.annotations ?? []) {
        if (ann.type === 'file_citation') {
          const customRel =
            ann.custom_metadata && typeof ann.custom_metadata.relativePath === 'string'
              ? ann.custom_metadata.relativePath
              : undefined;
          const fileName = customRel ?? ann.file_name ?? ann.source ?? 'Indexed PDF';
          const label = ann.page_number ? `${fileName} (p. ${ann.page_number})` : fileName;
          if (!localMap.has(label)) {
            localMap.set(label, {
              label,
              kind: 'local_file',
            });
          }
        } else if (ann.type === 'url_citation' && ann.url) {
          const label = ann.title?.trim() || ann.url;
          if (!webMap.has(ann.url)) {
            webMap.set(ann.url, {
              label,
              url: ann.url,
              kind: 'web',
            });
          }
        }
      }
    }
  }

  return {
    localSources: [...localMap.values()].slice(0, 4),
    webSources: [...webMap.values()].slice(0, 4),
  };
}

function parseRawDeckJson(rawText: string): {
  needsWebVerification: boolean;
  rawCards: Array<Record<string, unknown>>;
} | null {
  let cleaned = rawText.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fenceMatch) cleaned = fenceMatch[1].trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.cards) || obj.cards.length === 0) return null;
  const rawCards = obj.cards.filter(
    (c): c is Record<string, unknown> => Boolean(c && typeof c === 'object' && !Array.isArray(c)),
  );
  if (rawCards.length === 0) return null;
  return {
    needsWebVerification: Boolean(obj.needsWebVerification),
    rawCards: rawCards.slice(0, 5),
  };
}

function normalizeCards(
  rawCards: Array<Record<string, unknown>>,
  seed: ChapterRecallSeed,
  origin: RecallCardOrigin,
  sources: RecallCardSource[],
  model: string,
  generatedAt: string,
): RecallCard[] {
  const cards: RecallCard[] = [];
  for (let i = 0; i < rawCards.length; i += 1) {
    const raw = rawCards[i];
    const question = typeof raw.question === 'string' ? raw.question.trim() : '';
    const answer = typeof raw.answer === 'string' ? raw.answer.trim() : '';
    if (!question || !answer) continue;

    const kindRaw = String(raw.kind ?? 'concept').toLowerCase();
    const kind: RecallCardKind =
      kindRaw === 'trap' || kindRaw === 'pyq' ? kindRaw : 'concept';

    let format: RecallCardFormat = String(raw.format ?? 'qa').toLowerCase() === 'mcq' ? 'mcq' : 'qa';
    let options: string[] | undefined;
    let correctOptionIdx: number | undefined;

    if (format === 'mcq') {
      const cleanedOpts = Array.isArray(raw.options)
        ? raw.options
            .map((o) => (typeof o === 'string' ? o.trim() : ''))
            .filter(Boolean)
            .slice(0, 4)
        : [];
      const idx =
        typeof raw.correctOptionIdx === 'number' && Number.isInteger(raw.correctOptionIdx)
          ? raw.correctOptionIdx
          : -1;
      if (cleanedOpts.length === 4 && idx >= 0 && idx <= 3) {
        options = cleanedOpts;
        correctOptionIdx = idx;
      } else {
        format = 'qa';
      }
    }

    const excerpt =
      typeof raw.sourceExcerpt === 'string' && raw.sourceExcerpt.trim()
        ? raw.sourceExcerpt.trim().slice(0, 220)
        : undefined;
    const cardSources: RecallCardSource[] = sources.map((s, si) =>
      si === 0 && s.kind === 'local_file' && excerpt ? { ...s, excerpt } : s,
    );

    cards.push({
      id: `${seed.chapterKey}:${seed.seedHash}:${i}`,
      chapterKey: seed.chapterKey,
      subjectCode: seed.subjectCode,
      chapterTitle: seed.chapterTitle,
      kind,
      format,
      origin,
      question,
      options,
      correctOptionIdx,
      answer,
      sources: cardSources,
      model,
      generatedAt,
      seedHash: seed.seedHash,
    });
  }
  return cards;
}

function getHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { status?: unknown; statusCode?: unknown };
  if (typeof e.status === 'number') return e.status;
  if (typeof e.statusCode === 'number') return e.statusCode;
  const msg = err instanceof Error ? err.message : String(err);
  const m = /\b(400|401|403|404|429|500|503)\b/.exec(msg);
  return m ? Number(m[1]) : null;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function defaultClientFactory(apiKey: string): Promise<GeminiInteractionsClientLike> {
  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey });
  return client as unknown as GeminiInteractionsClientLike;
}

export function generateRecallDeckForChapter(
  db: AppDatabase,
  chapterKey: string,
  options: GenerateDeckOptions,
): Promise<GenerateDeckResult> {
  const existingPromise = inFlightByChapter.get(chapterKey);
  if (existingPromise) return existingPromise;

  const task = runGeneration(db, chapterKey, options).finally(() => {
    inFlightByChapter.delete(chapterKey);
  });
  inFlightByChapter.set(chapterKey, task);
  return task;
}

async function runGeneration(
  db: AppDatabase,
  chapterKey: string,
  options: GenerateDeckOptions,
): Promise<GenerateDeckResult> {
  const mode = options.mode ?? 'manual';
  const today = options.today;
  const timeoutMs = options.timeoutMs ?? 25_000;
  const usedToday = getAutoGenUsedToday(db, today);

  const apiKey = readEnvValue('GEMINI_API_KEY');
  if (!apiKey) {
    return {
      ok: false,
      error: 'GEMINI_API_KEY is not configured in server/.env.',
      autoGenUsedToday: usedToday,
      autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    };
  }

  const manifest = readPyqIndexManifest();
  const seed = buildChapterSeed(db, chapterKey, today, manifest.version);
  if (!seed) {
    return {
      ok: false,
      error: `Chapter not found for recall key "${chapterKey}".`,
      autoGenUsedToday: usedToday,
      autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    };
  }

  if (mode === 'auto') {
    if (!readAutoGenerateEnabled()) {
      return {
        ok: true,
        skipped: true,
        reason: 'auto_disabled',
        autoGenUsedToday: usedToday,
        autoGenDailyCap: AUTO_GEN_DAILY_CAP,
      };
    }
    const alreadyCached = db.recallCards?.[chapterKey];
    if (alreadyCached) {
      return {
        ok: true,
        skipped: true,
        reason: 'already_cached',
        deck: alreadyCached,
        autoGenUsedToday: usedToday,
        autoGenDailyCap: AUTO_GEN_DAILY_CAP,
      };
    }
    if (usedToday >= AUTO_GEN_DAILY_CAP) {
      return {
        ok: true,
        skipped: true,
        reason: 'daily_cap_reached',
        autoGenUsedToday: usedToday,
        autoGenDailyCap: AUTO_GEN_DAILY_CAP,
      };
    }
    const logToday = db.recallAutoGenLog?.date === today ? db.recallAutoGenLog : null;
    if (logToday?.chapterKeys.includes(chapterKey)) {
      return {
        ok: true,
        skipped: true,
        reason: 'already_attempted_today',
        autoGenUsedToday: usedToday,
        autoGenDailyCap: AUTO_GEN_DAILY_CAP,
      };
    }
  }

  const model = readGeminiModel();
  const webGroundingEnabled = readWebGroundingEnabled();
  const hasStore = Boolean(manifest.storeName);
  const generatedAt = new Date().toISOString();

  const factory = options.clientFactory ?? defaultClientFactory;
  let client: GeminiInteractionsClientLike;
  try {
    client = await factory(apiKey);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to initialize Gemini client.',
      autoGenUsedToday: usedToday,
      autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    };
  }

  // Pass 1: File Search grounded generation (or syllabus-only if no store indexed yet)
  const pass1Params: Record<string, unknown> = {
    model,
    input: buildPass1Prompt(seed, hasStore),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: DECK_RESPONSE_SCHEMA,
    },
    generation_config: {
      max_output_tokens: 1400,
    },
    store: false,
  };
  if (hasStore && manifest.storeName) {
    pass1Params.tools = [
      {
        type: 'file_search',
        file_search_store_names: [manifest.storeName],
        metadata_filter: `subject="${seed.subjectCode}" OR subject="GENERAL"`,
      },
    ];
  }

  let pass1Resp: InteractionResponseLike;
  try {
    pass1Resp = await withTimeout(
      client.interactions.create(pass1Params),
      timeoutMs,
      'Gemini Pass 1',
    );
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gemini generation failed.',
      autoGenUsedToday: usedToday,
      autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    };
  }

  const pass1Parsed = parseRawDeckJson(extractText(pass1Resp));
  if (!pass1Parsed) {
    return {
      ok: false,
      error: 'Gemini returned malformed JSON. Existing cached cards were preserved.',
      autoGenUsedToday: usedToday,
      autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    };
  }

  const pass1Citations = extractCitations(pass1Resp);
  const hasLocalHit = hasStore && pass1Citations.localSources.length > 0;
  let origin: RecallCardOrigin = hasLocalHit ? 'local_pdf' : 'ai_no_pdf';
  let combinedSources: RecallCardSource[] = hasLocalHit ? pass1Citations.localSources : [];
  let cards = normalizeCards(pass1Parsed.rawCards, seed, origin, combinedSources, model, generatedAt);

  if (cards.length === 0) {
    return {
      ok: false,
      error: 'Gemini returned no usable recall cards. Existing cached cards were preserved.',
      autoGenUsedToday: usedToday,
      autoGenDailyCap: AUTO_GEN_DAILY_CAP,
    };
  }

  let usedWebGrounding = false;
  let warning: string | undefined;

  // Pass 2: optional google_search cross-check when enabled and local coverage is weak
  if (webGroundingEnabled && (!hasLocalHit || pass1Parsed.needsWebVerification)) {
    try {
      const pass2Resp = await withTimeout(
        client.interactions.create({
          model,
          input: buildPass2Prompt(seed, cards),
          tools: [{ type: 'google_search' }],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DECK_RESPONSE_SCHEMA,
          },
          generation_config: {
            max_output_tokens: 1400,
          },
          store: false,
        }),
        timeoutMs,
        'Gemini Pass 2 (Web Grounding)',
      );
      const pass2Parsed = parseRawDeckJson(extractText(pass2Resp));
      const pass2Citations = extractCitations(pass2Resp);
      if (pass2Parsed) {
        const nextOrigin: RecallCardOrigin = hasLocalHit ? 'local_plus_web' : 'web_only';
        const nextSources = [...pass1Citations.localSources, ...pass2Citations.webSources];
        const refined = normalizeCards(
          pass2Parsed.rawCards,
          seed,
          nextOrigin,
          nextSources,
          model,
          generatedAt,
        );
        if (refined.length > 0) {
          cards = refined;
          origin = nextOrigin;
          combinedSources = nextSources;
          usedWebGrounding = true;
        }
      }
    } catch (err) {
      const status = getHttpStatus(err);
      if (status === 400 || status === 403) {
        warning = 'Web Grounding skipped (unavailable on Free Tier). Kept local/AI cards.';
      } else {
        warning = 'Web Grounding check failed — kept Pass 1 cards.';
      }
    }
  }

  const deck: RecallCardDeck = {
    chapterKey,
    cards,
    seedHash: seed.seedHash,
    model,
    generatedAt,
    usedWebGrounding,
    ...(warning ? { warning } : {}),
  };

  let nextUsedToday = usedToday;
  const commit = (targetDb: AppDatabase) => {
    targetDb.recallCards = {
      ...(targetDb.recallCards ?? {}),
      [chapterKey]: deck,
    };
    if (mode === 'auto') {
      nextUsedToday = recordAutoGenUsage(targetDb, today, chapterKey).count;
    } else {
      nextUsedToday = getAutoGenUsedToday(targetDb, today);
    }
  };

  if (options.onCommit) {
    options.onCommit(commit);
  } else {
    commit(db);
  }

  return {
    ok: true,
    deck,
    warning,
    autoGenUsedToday: nextUsedToday,
    autoGenDailyCap: AUTO_GEN_DAILY_CAP,
  };
}
