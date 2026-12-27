import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import { buildOnThisDay } from '../server/services/highlights.js';
import {
  DEFAULT_GATE_RESOURCES_INCLUDE,
  indexGateResources,
  isProtectedCloudResource,
  MAX_FILE_BYTES,
  readPyqIndexManifest,
  runStartupAutoIndexIfEnabled,
  scanGateResources,
  tagResourceSubject,
  type FileSearchClientLike,
} from '../server/services/gateResources.js';
import {
  AUTO_GEN_DAILY_CAP,
  buildRecallStatus,
  generateRecallDeckForChapter,
  type GeminiInteractionsClientLike,
} from '../server/services/recallGenerator.js';
import type { AppDatabase, Subject } from '../server/types.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function snapshotTree(root: string): Array<{ rel: string; size: number; mtimeMs: number; sha256: string }> {
  const out: Array<{ rel: string; size: number; mtimeMs: number; sha256: string }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const st = fs.statSync(full);
        const buf = fs.readFileSync(full);
        out.push({
          rel,
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        });
      }
    }
  };
  walk(root);
  return out;
}

function writeFixture(root: string, relPath: string, content: string | Buffer): string {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function makeTestSubjects(): Subject[] {
  const codes = [
    ['em', 'EM', 'Engineering Mathematics'],
    ['dl', 'DL', 'Digital Logic'],
    ['coa', 'COA', 'Computer Organization and Architecture'],
    ['pds', 'PDS', 'Programming and Data Structures'],
    ['algo', 'ALGO', 'Algorithms'],
    ['toc', 'TOC', 'Theory of Computation'],
    ['cd', 'CD', 'Compiler Design'],
    ['os', 'OS', 'Operating Systems'],
    ['dbms', 'DBMS', 'Databases'],
    ['cn', 'CN', 'Computer Networks'],
    ['ae', 'AE', 'General Aptitude'],
  ] as const;
  return codes.map(([id, code, name], idx) => ({
    id,
    code,
    name,
    order: idx,
    chapters: [
      {
        id: `ch-${id}-1`,
        subjectId: id,
        title: `${name} Core`,
        order: 0,
        notes: `Key rule for ${code}`,
        lectures: [
          {
            id: `lec-${id}-1`,
            title: `${code} Lecture 1`,
            order: 0,
            durationMinutes: 60,
            completed: true,
            completedAt: '2026-12-01T10:00:00Z',
          },
        ],
      },
    ],
    dpps: [],
    pyqTarget: 100,
    pyqSolved: 10,
    pyqLogs: [],
  }));
}

function makeIsolatedDb(): AppDatabase {
  const db = createEmptyDatabase('+0530');
  db.subjects = makeTestSubjects();
  db.revisions = db.subjects.slice(0, 5).map((s, idx) => ({
    id: `rev-${s.id}`,
    subjectId: s.id,
    subjectName: s.name,
    chapterId: s.chapters[0].id,
    chapterTitle: s.chapters[0].title,
    stageIndex: 0,
    intervalDays: 3,
    lastRevisedDate: '2026-12-10',
    nextDueDate: '2026-12-13',
    confidence: 'medium',
    totalRevisions: 1,
    autoAdded: true,
    actionMethod: 'Active Recall',
    notes: `Revision note ${idx + 1} for ${s.code}`,
    history: [],
    fsrs: { stability: 3, difficulty: 5, reps: 1, lapses: 0 },
  }));
  return db;
}

function withIsolatedEnv<T>(fn: (ctx: { dataDir: string; envFile: string; resDir: string }) => Promise<T>): Promise<T> {
  const base = makeTempDir('gcc-phase7-');
  const dataDir = path.join(base, 'data');
  const envFile = path.join(base, '.env');
  const resDir = path.join(base, 'resources');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(resDir, { recursive: true });

  const prevData = process.env.GCC_DATA_DIR;
  const prevEnv = process.env.GCC_ENV_FILE;
  const prevKey = process.env.GEMINI_API_KEY;
  const prevDir = process.env.GATE_RESOURCES_DIR;
  const prevInclude = process.env.GATE_RESOURCES_INCLUDE;
  const prevWeb = process.env.GEMINI_WEB_GROUNDING;
  const prevAuto = process.env.GEMINI_AUTO_GENERATE;
  const prevAutoIdx = process.env.PYQ_AUTO_INDEX;
  const prevModel = process.env.GEMINI_MODEL;

  process.env.GCC_DATA_DIR = dataDir;
  process.env.GCC_ENV_FILE = envFile;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GATE_RESOURCES_DIR;
  delete process.env.GATE_RESOURCES_INCLUDE;
  delete process.env.GEMINI_WEB_GROUNDING;
  delete process.env.GEMINI_AUTO_GENERATE;
  delete process.env.PYQ_AUTO_INDEX;
  delete process.env.GEMINI_MODEL;

  return fn({ dataDir, envFile, resDir }).finally(() => {
    const restore = (k: string, v: string | undefined) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore('GCC_DATA_DIR', prevData);
    restore('GCC_ENV_FILE', prevEnv);
    restore('GEMINI_API_KEY', prevKey);
    restore('GATE_RESOURCES_DIR', prevDir);
    restore('GATE_RESOURCES_INCLUDE', prevInclude);
    restore('GEMINI_WEB_GROUNDING', prevWeb);
    restore('GEMINI_AUTO_GENERATE', prevAuto);
    restore('PYQ_AUTO_INDEX', prevAutoIdx);
    restore('GEMINI_MODEL', prevModel);
    fs.rmSync(base, { recursive: true, force: true });
  });
}

function makeFakeFsClient(options?: { failUploadOn?: string; failCreate?: Error }) {
  const uploads: string[] = [];
  let seq = 0;
  const client: FileSearchClientLike = {
    fileSearchStores: {
      async create() {
        if (options?.failCreate) throw options.failCreate;
        return { name: 'fileSearchStores/test-store-1' };
      },
      async uploadToFileSearchStore(params) {
        const display = String((params.config as { displayName?: string } | undefined)?.displayName ?? params.file);
        if (options?.failUploadOn && display.includes(options.failUploadOn)) {
          throw new Error(`Upload error on ${display}`);
        }
        uploads.push(display);
        seq += 1;
        return {
          done: true,
          response: { documentName: `fileSearchStores/test-store-1/documents/doc-${seq}` },
        };
      },
    },
    operations: {
      async get({ operation }) {
        return { ...operation, done: true };
      },
    },
  };
  return { client, uploads };
}

test('read-only guarantee, lean allowlist, and skip rules', async () => {
  await withIsolatedEnv(async ({ resDir }) => {
    // Allowlisted entries
    writeFixture(resDir, 'PYQs/filter1_volume1.pdf', 'pyq-volume-1');
    writeFixture(resDir, 'PW resources/OS/class_notes.pdf', 'os-notes-content');
    writeFixture(resDir, 'PW resources/OS/empty.txt', ''); // 0-byte skipped
    writeFixture(resDir, 'PW resources/OS/video.mp4', 'fake-video'); // unsupported skipped
    writeFixture(resDir, 'PW resources/OS/archive.zip', 'fake-zip'); // unsupported skipped
    writeFixture(resDir, 'PW resources/OS/~$lock.docx', 'lock'); // lock skipped
    writeFixture(resDir, 'Books/GATE Overflow for GATE CSE pyqs.pdf', 'go-cse-pyqs');
    writeFixture(resDir, 'Syllabus/CS_2025.pdf', 'cs-syllabus');
    // Excluded/non-allowlisted entries
    writeFixture(resDir, 'GO Classes Extra Lectures/lec1.pdf', 'excluded');
    writeFixture(resDir, 'RBR/rbr.pdf', 'excluded');
    writeFixture(resDir, 'Notes/optional.pdf', 'opt-in-only');
    writeFixture(resDir, 'Books/Other.pdf', 'not-allowlisted');

    assert.equal(MAX_FILE_BYTES, 100 * 1024 * 1024);

    const before = snapshotTree(resDir);
    const scan = scanGateResources(resDir, DEFAULT_GATE_RESOURCES_INCLUDE, makeTestSubjects());
    const after = snapshotTree(resDir);

    assert.deepEqual(after, before, 'scanGateResources must never alter the resources folder');
    const rels = scan.candidates.map((c) => c.relativePath);
    assert.deepEqual(rels, [
      'Books/GATE Overflow for GATE CSE pyqs.pdf',
      'PW resources/OS/class_notes.pdf',
      'PYQs/filter1_volume1.pdf',
      'Syllabus/CS_2025.pdf',
    ]);
    const reasons = new Set(scan.skipped.map((s) => s.reason));
    assert.ok(reasons.has('empty_file'));
    assert.ok(reasons.has('unsupported_extension'));
    assert.ok(reasons.has('hidden_or_lock'));
  });
});

test('subject alias tagging maps GATE aliases and combo folders cleanly', () => {
  const subjects = makeTestSubjects();
  assert.equal(tagResourceSubject('PW resources/DELD/kmaps.pdf', subjects), 'DL');
  assert.equal(tagResourceSubject('PW resources/DS/trees.pdf', subjects), 'PDS');
  assert.equal(tagResourceSubject('PW resources/DM/graphs.pdf', subjects), 'EM');
  assert.equal(tagResourceSubject('PW resources/Engg Maths/linear_algebra.pdf', subjects), 'EM');
  assert.equal(tagResourceSubject('PW resources/Compiler Design/parsing.pdf', subjects), 'CD');
  assert.equal(tagResourceSubject('PW resources/General Aptitude/ratio.pdf', subjects), 'AE');
  assert.equal(tagResourceSubject('PW resources/OS/deadlocks.pdf', subjects), 'OS');
  // Combo folders & cross-subject volumes tag GENERAL
  assert.equal(tagResourceSubject('Notes/Algo+DS/combined.pdf', subjects), 'GENERAL');
  assert.equal(tagResourceSubject('Notes/COA+OS/combined.pdf', subjects), 'GENERAL');
  assert.equal(tagResourceSubject('PYQs/filter1_volume1.pdf', subjects), 'GENERAL');
  assert.equal(tagResourceSubject('Books/GATE Overflow for GATE CSE pyqs.pdf', subjects), 'GENERAL');
});

test('incremental hashing, dedupe, budget guard, and startup auto-index summaries', async () => {
  await withIsolatedEnv(async ({ resDir }) => {
    process.env.GEMINI_API_KEY = 'fake-test-key-secret-value';
    process.env.GATE_RESOURCES_DIR = resDir;

    writeFixture(resDir, 'PW resources/OS/notes1.pdf', 'unique-content-1');
    writeFixture(resDir, 'PW resources/OS/notes1_copy.pdf', 'unique-content-1'); // duplicate SHA-256
    writeFixture(resDir, 'PW resources/OS/notes2.pdf', 'unique-content-2');
    const before = snapshotTree(resDir);

    const fake1 = makeFakeFsClient();
    const res1 = await runStartupAutoIndexIfEnabled({
      subjects: makeTestSubjects(),
      clientFactory: () => fake1.client,
      pollIntervalMs: 0,
    });
    assert.ok(res1);
    assert.equal(res1.run.status, 'ok');
    assert.equal(res1.run.uploadedCount, 2, 'Duplicate SHA-256 content should upload only once');
    assert.deepEqual(snapshotTree(resDir), before, 'Auto-index must leave resources folder untouched');

    // Second run uploads 0 files (noop)
    const fake2 = makeFakeFsClient();
    const res2 = await runStartupAutoIndexIfEnabled({
      subjects: makeTestSubjects(),
      clientFactory: () => fake2.client,
      pollIntervalMs: 0,
    });
    assert.ok(res2);
    assert.equal(res2.run.status, 'noop');
    assert.equal(res2.run.uploadedCount, 0);
    assert.equal(fake2.uploads.length, 0);

    // Partial failure summary
    writeFixture(resDir, 'PW resources/OS/bad.pdf', 'unique-bad-content');
    writeFixture(resDir, 'PW resources/OS/good.pdf', 'unique-good-content');
    const fakePartial = makeFakeFsClient({ failUploadOn: 'bad.pdf' });
    const resPartial = await indexGateResources({
      includeEntries: ['PW resources'],
      subjects: makeTestSubjects(),
      clientFactory: () => fakePartial.client,
      pollIntervalMs: 0,
    });
    assert.equal(resPartial.run.status, 'partial');
    assert.equal(resPartial.run.uploadedCount, 1);
    assert.equal(resPartial.run.errorCount, 1);

    // Budget guard stops uploads cleanly (remove failed bad.pdf so only the oversized file is pending)
    fs.unlinkSync(path.join(resDir, 'PW resources/OS/bad.pdf'));
    writeFixture(resDir, 'PW resources/OS/huge_for_tiny_cap.pdf', Buffer.alloc(1024 * 600, 1));
    const fakeBudget = makeFakeFsClient();
    const resBudget = await indexGateResources({
      includeEntries: ['PW resources'],
      subjects: makeTestSubjects(),
      budgetCapMB: 0.5,
      clientFactory: () => fakeBudget.client,
      pollIntervalMs: 0,
    });
    assert.equal(resBudget.run.status, 'budget_exceeded');
    assert.equal(resBudget.run.uploadedCount, 0);
    assert.equal(readPyqIndexManifest().lastAutoIndexRun?.status, 'budget_exceeded');

    // Offline error summary
    writeFixture(resDir, 'PW resources/OS/offline_trigger.pdf', 'unique-offline-file');
    const offlineClient = makeFakeFsClient({ failCreate: Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }) });
    const resOffline = await indexGateResources({
      includeEntries: ['PW resources'],
      subjects: makeTestSubjects(),
      reindex: true,
      clientFactory: () => offlineClient.client,
      pollIntervalMs: 0,
    });
    assert.equal(resOffline.run.status, 'offline');
  });
});

test('two-pass generator parses qa+mcq, citations, Free-Tier 403 fallback, auto cap, concurrency lock & secret hygiene', async () => {
  await withIsolatedEnv(async ({ envFile }) => {
    const secretKey = 'AIzaSyTEST_SECRET_DO_NOT_LEAK_99999';
    fs.writeFileSync(envFile, `GEMINI_API_KEY=${secretKey}\nGEMINI_WEB_GROUNDING=true\n`);

    const db = makeIsolatedDb();
    const today = '2026-12-27';

    // 1. Secret hygiene: status never leaks key
    const status = buildRecallStatus(db, today);
    assert.equal(status.keyConfigured, true);
    assert.ok(!JSON.stringify(status).includes(secretKey));

    // 2. Pass 1 with no local store -> ai_no_pdf; Pass 2 returns HTTP 403 -> non-fatal warning
    let calls = 0;
    const mock403Client: GeminiInteractionsClientLike = {
      interactions: {
        async create(params) {
          calls += 1;
          assert.equal(
            params.max_output_tokens,
            undefined,
            'max_output_tokens must be nested under generation_config for Interactions API',
          );
          assert.equal(
            (params.generation_config as { max_output_tokens?: number } | undefined)?.max_output_tokens,
            1400,
          );
          const tools = Array.isArray(params.tools) ? params.tools : [];
          if (tools.some((t) => (t as { type?: string }).type === 'google_search')) {
            const err = new Error('HTTP 403 google_search requires Paid Tier');
            (err as { status?: number }).status = 403;
            throw err;
          }
          return {
            output_text: JSON.stringify({
              needsWebVerification: true,
              cards: [
                {
                  kind: 'concept',
                  format: 'qa',
                  question: 'State the Master Theorem case when f(n) = Θ(n^(log_b a)).',
                  answer: 'T(n) = Θ(n^(log_b a) · log₂ n). Trap: check regularity only in Case 3.',
                },
                {
                  kind: 'trap',
                  format: 'mcq',
                  question: 'Which complexity is fastest asymptotically?',
                  options: ['O(n²)', 'O(n log₂ n)', 'O(n)', 'O(log₂ n)'],
                  correctOptionIdx: 3,
                  answer: 'O(log₂ n) grows slowest as n → ∞.',
                },
              ],
            }),
          };
        },
      },
    };

    const key0 = 'rev:rev-em';
    // Concurrent calls share 1 generation promise
    const [rA, rB] = await Promise.all([
      generateRecallDeckForChapter(db, key0, {
        mode: 'auto',
        today,
        clientFactory: () => mock403Client,
      }),
      generateRecallDeckForChapter(db, key0, {
        mode: 'auto',
        today,
        clientFactory: () => mock403Client,
      }),
    ]);
    assert.equal(rA.ok, true);
    assert.equal(rB.ok, true);
    assert.equal(calls, 2, 'Concurrent requests must dedupe to a single Pass 1 + Pass 2 run');
    assert.equal(rA.deck?.cards[0].origin, 'ai_no_pdf');
    assert.equal(rA.deck?.cards[1].format, 'mcq');
    assert.equal(rA.deck?.cards[1].correctOptionIdx, 3);
    assert.ok(rA.warning?.includes('Free Tier'));
    assert.ok(!JSON.stringify(db).includes(secretKey), 'Secret key must never enter db.json');

    // 3. Auto cap blocks 4th auto generation, manual still succeeds
    for (let i = 1; i < AUTO_GEN_DAILY_CAP; i += 1) {
      const k = `rev:rev-${db.subjects[i].id}`;
      const r = await generateRecallDeckForChapter(db, k, {
        mode: 'auto',
        today,
        clientFactory: () => ({
          interactions: {
            async create(params) {
              if ((params.tools as Array<{ type?: string }> | undefined)?.some((t) => t.type === 'google_search')) {
                const err = new Error('403');
                (err as { status?: number }).status = 403;
                throw err;
              }
              return {
                output_text: JSON.stringify({
                  needsWebVerification: false,
                  cards: [{ kind: 'concept', format: 'qa', question: `Q${i}`, answer: `A${i}` }],
                }),
              };
            },
          },
        }),
      });
      assert.equal(r.ok, true);
    }
    const fourthKey = `rev:rev-${db.subjects[3].id}`;
    const blocked = await generateRecallDeckForChapter(db, fourthKey, {
      mode: 'auto',
      today,
      clientFactory: () => mock403Client,
    });
    assert.equal(blocked.skipped, true);
    assert.equal(blocked.reason, 'daily_cap_reached');

    const manual = await generateRecallDeckForChapter(db, fourthKey, {
      mode: 'manual',
      today,
      clientFactory: () => ({
        interactions: {
          async create(params) {
            if ((params.tools as Array<{ type?: string }> | undefined)?.some((t) => t.type === 'google_search')) {
              const err = new Error('403');
              (err as { status?: number }).status = 403;
              throw err;
            }
            return {
              output_text: JSON.stringify({
                needsWebVerification: false,
                cards: [{ kind: 'pyq', format: 'qa', question: 'Manual Q', answer: 'Manual A' }],
              }),
            };
          },
        },
      }),
    });
    assert.equal(manual.ok, true);
    assert.equal(manual.deck?.cards[0].question, 'Manual Q');

    // 4. Malformed JSON never overwrites existing cached deck
    const badRes = await generateRecallDeckForChapter(db, key0, {
      mode: 'manual',
      today,
      clientFactory: () => ({
        interactions: {
          async create() {
            return { output_text: '{not-valid-json' };
          },
        },
      }),
    });
    assert.equal(badRes.ok, false);
    assert.equal(db.recallCards?.[key0]?.cards.length, 2, 'Cached deck must remain intact on malformed output');

    // 5. buildOnThisDay serves cached cards + detects outdated seedHash after note edit
    // Ensure rev:rev-em is unambiguously the oldest untouched roulette item
    db.revisions.find((r) => r.id === 'rev-em')!.lastRevisedDate = '2026-12-01';
    const otd0 = buildOnThisDay(db, today, undefined, 0);
    assert.equal(otd0.roulette?.source, 'gemini');
    assert.equal(otd0.roulette?.deckSize, 2);
    assert.equal(otd0.roulette?.isOutdated, false);

    const otd1 = buildOnThisDay(db, today, undefined, 1);
    assert.equal(otd1.roulette?.deckIndex, 1);
    assert.equal(otd1.roulette?.activeCard?.format, 'mcq');

    // chapterKey pins Shuffle cleanly onto a non-first topic without resetting to topic #1
    const otdPinned = buildOnThisDay(db, today, undefined, 1, 'rev:rev-em');
    assert.equal(otdPinned.roulette?.id, 'rev:rev-em');
    assert.equal(otdPinned.roulette?.deckIndex, 1);

    // Mutate note on the top roulette revision to verify outdated badge detection
    const topRevId = otd0.roulette!.id.slice(4);
    const topRev = db.revisions.find((r) => r.id === topRevId)!;
    topRev.notes = `${topRev.notes} — updated note`;
    const otdOutdated = buildOnThisDay(db, today, undefined, 0);
    assert.equal(otdOutdated.roulette?.isOutdated, true);
  });
});

test('file_citation annotations tag origin as local_pdf', async () => {
  await withIsolatedEnv(async ({ envFile, dataDir }) => {
    fs.writeFileSync(envFile, 'GEMINI_API_KEY=fake-local-pdf-key-12345\n');
    fs.writeFileSync(
      path.join(dataDir, 'pyq-index.json'),
      JSON.stringify({
        version: 1,
        storeName: 'fileSearchStores/store-xyz',
        embeddingModel: 'models/gemini-embedding-2',
        files: [],
      }),
    );

    const db = makeIsolatedDb();
    const res = await generateRecallDeckForChapter(db, 'rev:rev-em', {
      mode: 'manual',
      today: '2026-12-27',
      clientFactory: () => ({
        interactions: {
          async create() {
            return {
              output_text: JSON.stringify({
                needsWebVerification: false,
                cards: [
                  {
                    kind: 'pyq',
                    format: 'qa',
                    question: 'What is rank(A) + nullity(A) for an m×n matrix A?',
                    answer: 'rank(A) + nullity(A) = n (number of columns, NOT rows).',
                    sourceExcerpt: 'Rank-Nullity theorem states rank + nullity = n.',
                  },
                ],
              }),
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: '{}',
                      annotations: [
                        {
                          type: 'file_citation',
                          file_name: 'filter1_volume1.pdf',
                          page_number: 42,
                          custom_metadata: { relativePath: 'PYQs/filter1_volume1.pdf' },
                        },
                      ],
                    },
                  ],
                },
              ],
            };
          },
        },
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.deck?.cards[0].origin, 'local_pdf');
    assert.equal(res.deck?.cards[0].sources[0].label, 'PYQs/filter1_volume1.pdf (p. 42)');
    assert.ok(res.deck?.cards[0].sources[0].excerpt?.includes('Rank-Nullity'));
  });
});

test('GateOverflow PYQs in PYQs/ are permanently protected from cloud removal even on reindex', async () => {
  assert.equal(isProtectedCloudResource('PYQs/filter1_volume1.pdf'), true);
  assert.equal(isProtectedCloudResource('PYQs\\General Aptitude GateOverflow.pdf'), true);
  assert.equal(isProtectedCloudResource('pyqs/filter1_volume3.pdf'), true);
  assert.equal(isProtectedCloudResource('PW resources/OS/notes.pdf'), false);
  assert.equal(isProtectedCloudResource('Syllabus/CS_2025.pdf'), false);

  await withIsolatedEnv(async ({ resDir }) => {
    process.env.GEMINI_API_KEY = 'fake-protect-pyqs-key-12345';
    process.env.GATE_RESOURCES_DIR = resDir;

    writeFixture(resDir, 'PYQs/filter1_volume1.pdf', 'pyq-vol-1-protected');
    writeFixture(resDir, 'PYQs/General Aptitude GateOverflow.pdf', 'pyq-ga-protected');
    writeFixture(resDir, 'PW resources/OS/notes1.pdf', 'pw-os-notes-1');

    let deleteCalls = 0;
    let createCalls = 0;
    let uploads: string[] = [];
    let seq = 0;

    const clientFactory = (): FileSearchClientLike => ({
      fileSearchStores: {
        async create() {
          createCalls += 1;
          return { name: `fileSearchStores/protected-store-${createCalls}` };
        },
        async uploadToFileSearchStore(params) {
          const display = String((params.config as { displayName?: string } | undefined)?.displayName ?? params.file);
          uploads.push(display);
          seq += 1;
          return {
            done: true,
            response: { documentName: `fileSearchStores/protected-store-1/documents/doc-${seq}` },
          };
        },
        async delete() {
          deleteCalls += 1;
        },
      },
      operations: {
        async get({ operation }) {
          return { ...operation, done: true };
        },
      },
    });

    // Initial index uploads both PYQs and PW resources
    const first = await indexGateResources({
      includeEntries: ['PYQs', 'PW resources'],
      subjects: makeTestSubjects(),
      clientFactory,
      pollIntervalMs: 0,
    });
    assert.equal(first.run.status, 'ok');
    assert.equal(first.run.uploadedCount, 3);
    assert.equal(createCalls, 1);

    const originalStore = first.manifest.storeName;
    const originalPyqDocNames = first.manifest.files
      .filter((f) => isProtectedCloudResource(f.relativePath))
      .map((f) => f.documentName);
    assert.equal(originalPyqDocNames.length, 2);

    // Simulate reindex with PYQs omitted from includeEntries (and local file deleted)
    fs.unlinkSync(path.join(resDir, 'PYQs/filter1_volume1.pdf'));
    uploads = [];
    const second = await indexGateResources({
      includeEntries: ['PW resources'],
      subjects: makeTestSubjects(),
      reindex: true,
      clientFactory,
      pollIntervalMs: 0,
    });

    assert.equal(deleteCalls, 0, 'Store containing PYQs/ must NEVER be deleted');
    assert.equal(createCalls, 1, 'Store containing PYQs/ must be reused instead of replaced');
    assert.equal(second.manifest.storeName, originalStore);
    assert.deepEqual(uploads, ['PW resources/OS/notes1.pdf'], 'Only non-protected files re-upload');

    const preservedDocs = second.manifest.files
      .filter((f) => f.status === 'indexed' && isProtectedCloudResource(f.relativePath))
      .map((f) => f.documentName);
    assert.deepEqual(preservedDocs.sort(), originalPyqDocNames.sort());

    // Skipped/errored files surface in buildRecallStatus for the collapsible Settings list
    writeFixture(resDir, 'PW resources/OS/empty.txt', '');
    await indexGateResources({
      includeEntries: ['PW resources'],
      subjects: makeTestSubjects(),
      clientFactory,
      pollIntervalMs: 0,
    });
    const st = buildRecallStatus(makeIsolatedDb(), '2026-12-27');
    assert.ok(st.skippedFiles?.some((f) => f.relativePath.includes('empty.txt') && f.reason === 'empty_file'));
  });
});
