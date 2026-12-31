import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';

const ORIGINAL_DATA_DIR = process.env.GCC_DATA_DIR;
const ORIGINAL_ENV_FILE = process.env.GCC_ENV_FILE;

let tempDir = '';
let server: http.Server;
let baseUrl = '';
let dbPath = '';

async function req(
  urlPath: string,
  init: RequestInit = {},
): Promise<{ status: number; headers: Headers; text: string; json: () => unknown }> {
  const res = await fetch(`${baseUrl}${urlPath}`, init);
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    text,
    json: () => JSON.parse(text) as unknown,
  };
}

describe('HTTP routes & store security/integrity integration', () => {
  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-routes-test-'));
    // Configure GCC_DATA_DIR / GCC_ENV_FILE BEFORE importing store/index so tests stay fully isolated.
    process.env.GCC_DATA_DIR = tempDir;
    process.env.GCC_ENV_FILE = path.join(tempDir, '.env');
    const { createApp } = await import('../server/index.js');
    const store = await import('../server/store.js');
    dbPath = store.DB_PATH;

    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (ORIGINAL_DATA_DIR === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = ORIGINAL_DATA_DIR;
    if (ORIGINAL_ENV_FILE === undefined) delete process.env.GCC_ENV_FILE;
    else process.env.GCC_ENV_FILE = ORIGINAL_ENV_FILE;
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('scopes CORS and Private Network Access headers strictly by origin, route, and method', async () => {
    const localPreflight = await req('/api/sync/preview/gategrind', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://127.0.0.1:3001',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(localPreflight.status, 204);
    assert.equal(localPreflight.headers.get('access-control-allow-private-network'), 'true');

    // Legacy GATE Grind cross-origin sync ingress MUST be blocked (403)
    const ggPreflight = await req('/api/sync/preview/gategrind', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://thegategrind.online',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(ggPreflight.status, 403);

    // GATE Grind origin MUST be blocked on sensitive endpoints
    for (const blockedPath of [
      '/api/bootstrap',
      '/api/sync/export-json',
      '/api/sync/demo/wipe',
      '/api/ticktick/token',
    ]) {
      const blocked = await req(blockedPath, {
        method: blockedPath.includes('/sync/demo') || blockedPath.includes('token') ? 'POST' : 'GET',
        headers: { Origin: 'https://thegategrind.online', 'Content-Type': 'application/json' },
        body: blockedPath.includes('token') ? JSON.stringify({ token: 'evil-token-123' }) : undefined,
      });
      assert.equal(blocked.status, 403, `Expected 403 for GATE Grind on ${blockedPath}`);
    }

    // Browser extension origins are no longer allowlisted (extension removed)
    const extHealth = await req('/api/health', {
      headers: { Origin: 'moz-extension://test-addon-id' },
    });
    assert.equal(extHealth.status, 403);

    const extBlocked = await req('/api/bootstrap', {
      headers: { Origin: 'chrome-extension://test-addon-id' },
    });
    assert.equal(extBlocked.status, 403);
  });

  it('rejects non-finite numeric inputs with 400 instead of writing NaN/null to db.json', async () => {
    const badSettings = await req('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekdayCapacityMinutes: 'abc' }),
    });
    assert.equal(badSettings.status, 400);

    const outOfRangeRetention = await req('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ srDesiredRetention: 0.5 }),
    });
    assert.equal(outOfRangeRetention.status, 400);

    const createdSubj = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Operating Systems', code: 'OS', pyqTarget: 50 }),
    });
    assert.equal(createdSubj.status, 201);
    const subjId = (createdSubj.json() as { subject: { id: string } }).subject.id;

    const badSubj = await req(`/api/curriculum/subjects/${subjId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pyqTarget: 'not-a-number' }),
    });
    assert.equal(badSubj.status, 400);

    const badPyq = await req(`/api/curriculum/subjects/${subjId}/pyqs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 5, correctCount: 'bad' }),
    });
    assert.equal(badPyq.status, 400);
  });

  it('rejects non-http(s) sourceUrl schemes on subject source pinning', async () => {
    const list = (await req('/api/curriculum')).json() as { subjects: Array<{ id: string }> };
    const subjId = list.subjects[0].id;

    const bad = await req(`/api/curriculum/subjects/${subjId}/source`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'khazana', sourceUrl: 'javascript:alert(1)' }),
    });
    assert.equal(bad.status, 400);

    const good = await req(`/api/curriculum/subjects/${subjId}/source`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'khazana', sourceUrl: 'https://www.pw.live/study/batches' }),
    });
    assert.equal(good.status, 200);
  });

  it('neutralizes spreadsheet formula injection in CSV and TSV exports', async () => {
    const rev = await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectName: '=SUM(1,1)', chapterTitle: '+cmd|calc' }),
    });
    assert.equal(rev.status, 201);

    const csv = await req('/api/revision/export-csv');
    assert.equal(csv.status, 200);
    assert.match(csv.text, /"'=SUM\(1,1\)"/);
    assert.match(csv.text, /'\+cmd\|calc/);

    const tsv = await req('/api/revision/export-csv?format=tsv');
    assert.equal(tsv.status, 200);
    assert.match(tsv.text, /'=SUM\(1,1\)/);
    assert.match(tsv.text, /'\+cmd\|calc/);
  });

  it('does not re-add a deleted revision chapter when merely renaming a lecture', async () => {
    const subjRes = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Algorithms', code: 'ALGO' }),
    });
    const subjId = (subjRes.json() as { subject: { id: string } }).subject.id;

    const chRes = await req(`/api/curriculum/subjects/${subjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Greedy' }),
    });
    const chId = (chRes.json() as { chapter: { id: string } }).chapter.id;

    const lecRes = await req(`/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Huffman Coding', durationMinutes: 60 }),
    });
    const lecId = (lecRes.json() as { lecture: { id: string } }).lecture.id;

    const completeRes = await req(
      `/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures/${lecId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: true }),
      },
    );
    assert.equal((completeRes.json() as { autoAddedRevision: boolean }).autoAddedRevision, true);

    const revs = (await req('/api/revision')).json() as { rows: Array<{ id: string; chapterId?: string }> };
    const revRow = revs.rows.find((r) => r.chapterId === chId);
    assert.ok(revRow);

    await req(`/api/revision/${revRow.id}`, { method: 'DELETE' });

    const renameRes = await req(
      `/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures/${lecId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Huffman Coding (Updated)' }),
      },
    );
    assert.equal((renameRes.json() as { autoAddedRevision: boolean }).autoAddedRevision, false);
  });

  it('does not rewrite db.json on unchanged GET /api/bootstrap requests', async () => {
    const first = await req('/api/bootstrap');
    assert.equal(first.status, 200);
    const stat1 = fs.statSync(dbPath);

    await new Promise((r) => setTimeout(r, 30));
    const second = await req('/api/bootstrap');
    assert.equal(second.status, 200);
    const stat2 = fs.statSync(dbPath);
    assert.equal(stat2.mtimeMs, stat1.mtimeMs);
  });

  it('runs preview/apply GATE Grind API sync round-trip and logs downward PYQ corrections', async () => {
    const list = (await req('/api/curriculum')).json() as { subjects: Array<{ id: string; name: string }> };
    const osSubj = list.subjects.find((s) => s.name === 'Operating Systems');
    assert.ok(osSubj);

    await req(`/api/curriculum/subjects/${osSubj.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pyqSolved: 10, pyqTarget: 50 }),
    });

    const payload = {
      source: 'thegategrind.online',
      strategy: 'api-v1',
      apiVersion: 1,
      subjects: [{ name: 'Operating Systems', pyqSolved: 5, pyqTotal: 50 }],
      aptitude: { topics: [], dailyCompleted: false, timedTestsTaken: 0 },
      lists: [],
      tests: [],
      progress: { overallPyqSolved: 5, overallPyqTotal: 50 },
    };

    const preview = await req('/api/sync/preview/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(preview.status, 200);
    const previewId = (preview.json() as { previewId: string }).previewId;

    const apply = await req('/api/sync/apply/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId }),
    });
    assert.equal(apply.status, 200);

    const after = (await req('/api/curriculum')).json() as {
      subjects: Array<{ name: string; pyqSolved: number; pyqLogs: Array<{ count: number; note?: string }> }>;
    };
    const updatedOs = after.subjects.find((s) => s.name === 'Operating Systems');
    assert.ok(updatedOs);
    assert.equal(updatedOs.pyqSolved, 5);
    assert.equal(updatedOs.pyqLogs.at(-1)?.count, -5);
    assert.match(updatedOs.pyqLogs.at(-1)?.note ?? '', /Corrected from GATE Grind API snapshot/);
  });

  it('preserves corrupt db.json and fails loudly when no valid backup exists', () => {
    const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-corrupt-test-'));
    try {
      const dataDir = path.join(corruptDir, 'server', 'data');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, 'db.json'), '{not valid json', 'utf-8');

      const storeModuleUrl = new URL('../server/store.ts', import.meta.url).href;
      let errMsg = '';
      try {
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            '-e',
            `process.env.GCC_DATA_DIR = ${JSON.stringify(dataDir)}; import(${JSON.stringify(storeModuleUrl)}).then(m => m.loadDatabase());`,
          ],
          { cwd: process.cwd(), stdio: 'pipe', encoding: 'utf-8' },
        );
      } catch (err) {
        const execErr = err as { stderr?: string; message?: string };
        errMsg = execErr.stderr || execErr.message || '';
      }

      assert.match(errMsg, /could not be parsed/i);
      assert.equal(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf-8'), '{not valid json');
      const corruptCopies = fs.readdirSync(dataDir).filter((f) => f.startsWith('db.json.corrupt.'));
      assert.equal(corruptCopies.length, 1);
    } finally {
      fs.rmSync(corruptDir, { recursive: true, force: true });
    }
  });

  it('auto-enrolls completed chapters into spaced repetition during closeDay', async () => {
    const { closeDay } = await import('../server/services/scheduler.js');
    const { createEmptyDatabase } = await import('../server/store.js');
    const db = createEmptyDatabase('+0530');
    db.subjects.push({
      id: 'subj-1',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      dpps: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-1',
          title: 'Deadlocks',
          order: 1,
          lectures: [{ id: 'lec-1', title: 'Banker Algorithm', order: 1, durationMinutes: 60, completed: false }],
        },
      ],
    });
    db.timetable['2026-12-24'] = {
      date: '2026-12-24',
      frozen: true,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        {
          id: 'blk-1',
          type: 'lecture',
          subjectId: 'subj-1',
          subjectCode: 'OS',
          subjectName: 'Operating Systems',
          chapterId: 'ch-1',
          lectureId: 'lec-1',
          title: 'Banker Algorithm',
          plannedMinutes: 60,
          adjustedMinutes: 60,
          status: 'pending',
          locked: false,
          order: 1,
        },
      ],
    };

    closeDay(
      db,
      { date: '2026-12-24', blockOverrides: [{ blockId: 'blk-1', actualMinutes: 65, completed: true }] },
      '2026-12-24',
      7,
    );
    assert.equal(db.revisions.length, 1);
    assert.equal(db.revisions[0].chapterId, 'ch-1');
  });

  it('returns 404 for removed PW live sync endpoints', async () => {
    const autoStatus = await req('/api/sync/auto/status');
    assert.equal(autoStatus.status, 404);

    const previewPw = await req('/api/sync/preview/pw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjects: [] }),
    });
    assert.equal(previewPw.status, 404);

    const applyPw = await req('/api/sync/apply/pw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjects: [] }),
    });
    assert.equal(applyPw.status, 404);
  });

  it('exposes build metadata in /api/health', async () => {
    const res = await req('/api/health');
    assert.equal(res.status, 200);
    const body = res.json() as {
      ok: boolean;
      version?: string;
      startedAt?: string;
      distServerMtime?: string | null;
      gitSha?: string | null;
    };
    assert.equal(body.ok, true);
    assert.ok(typeof body.version === 'string' && body.version.length > 0);
    assert.ok(typeof body.startedAt === 'string' && body.startedAt.length > 0);
    assert.ok('distServerMtime' in body);
    assert.ok('gitSha' in body);
  });

  it('syncs stopwatch/manual actualMinutes bidirectionally between Timetable and Curriculum for lectures and DPPs', async () => {
    const subjRes = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Computer Networks', code: 'CN' }),
    });
    assert.equal(subjRes.status, 201);
    const subjId = (subjRes.json() as { subject: { id: string } }).subject.id;

    const chRes = await req(`/api/curriculum/subjects/${subjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Transport Layer' }),
    });
    assert.equal(chRes.status, 201);
    const chId = (chRes.json() as { chapter: { id: string } }).chapter.id;

    const lecRes = await req(`/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'TCP Congestion', durationMinutes: 90 }),
    });
    assert.equal(lecRes.status, 201);
    const lecId = (lecRes.json() as { lecture: { id: string } }).lecture.id;

    const dppRes = await req(`/api/curriculum/subjects/${subjId}/dpps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'CN DPP 01', chapterId: chId, estimatedMinutes: 45 }),
    });
    assert.equal(dppRes.status, 201);
    const dppId = (dppRes.json() as { dpp: { id: string } }).dpp.id;

    // Activate subject & rebuild Today so both lecture and DPP are on Today
    const goalRes = await req('/api/timetable/goal', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeSubjectIds: [subjId] }),
    });
    assert.equal(goalRes.status, 200);
    const goalData = goalRes.json() as {
      today: string;
      todayPlan: { blocks: Array<{ id: string; lectureId?: string; dppId?: string }> };
    };
    const today = goalData.today;
    const lecBlk = goalData.todayPlan.blocks.find((b) => b.lectureId === lecId)!;
    const dppBlk = goalData.todayPlan.blocks.find((b) => b.dppId === dppId)!;
    assert.ok(lecBlk && dppBlk);

    // 1. Completing lecture block with stopwatch actualMinutes=48 syncs to both Curriculum & Timetable
    const completeRes = await req(`/api/timetable/days/${today}/blocks/${lecBlk.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed', actualMinutes: 48 }),
    });
    assert.equal(completeRes.status, 200);
    const completeBody = completeRes.json() as {
      block: { actualMinutes?: number; adjustedMinutes: number; status: string };
    };
    assert.equal(completeBody.block.status, 'completed');
    assert.equal(completeBody.block.actualMinutes, 48);
    assert.equal(completeBody.block.adjustedMinutes, 48);

    // 2. Editing lecture actualMinutes in Curriculum (without completed flag) reflects on Timetable immediately
    const curEditRes = await req(
      `/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures/${lecId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actualMinutes: 61 }),
      },
    );
    assert.equal(curEditRes.status, 200);

    let ttRes = await req('/api/timetable');
    let ttData = ttRes.json() as {
      todayPlan: {
        adjustedMinutes: number;
        blocks: Array<{ id: string; actualMinutes?: number; adjustedMinutes: number; status: string }>;
      };
    };
    let updatedLecBlk = ttData.todayPlan.blocks.find((b) => b.id === lecBlk.id)!;
    assert.equal(updatedLecBlk.actualMinutes, 61);
    assert.equal(updatedLecBlk.adjustedMinutes, 61);

    // 3. Pending DPP prefers planned time even when actualMinutes is manually edited in Curriculum
    const dppEditPending = await req(`/api/curriculum/subjects/${subjId}/dpps/${dppId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actualMinutes: 27 }),
    });
    assert.equal(dppEditPending.status, 200);

    ttRes = await req('/api/timetable');
    ttData = ttRes.json() as typeof ttData;
    let updatedDppBlk = ttData.todayPlan.blocks.find((b) => b.id === dppBlk.id)!;
    assert.equal(updatedDppBlk.adjustedMinutes, 45);

    // 4. Completing DPP reflects its actualMinutes=27 on Timetable
    const dppComplete = await req(`/api/curriculum/subjects/${subjId}/dpps/${dppId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: true }),
    });
    assert.equal(dppComplete.status, 200);

    ttRes = await req('/api/timetable');
    ttData = ttRes.json() as typeof ttData;
    updatedDppBlk = ttData.todayPlan.blocks.find((b) => b.id === dppBlk.id)!;
    assert.equal(updatedDppBlk.status, 'completed');
    assert.equal(updatedDppBlk.actualMinutes, 27);
    assert.equal(updatedDppBlk.adjustedMinutes, 27);
    assert.equal(
      ttData.todayPlan.adjustedMinutes,
      ttData.todayPlan.blocks.reduce((sum, b) => sum + b.adjustedMinutes, 0),
    );
  });

  it('audit fixes: validates dates/tokens/PW payloads, exports DPP actualMinutes, returns 404 for removed aliases routes, and prunes deleted Today blocks', async () => {
    // 1. Setup subject + chapter + lecture + DPP
    const subjRes = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Audit Subject', code: 'AUD' }),
    });
    const subjId = (subjRes.json() as { subject: { id: string } }).subject.id;
    const chRes = await req(`/api/curriculum/subjects/${subjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audit Chapter' }),
    });
    const chId = (chRes.json() as { chapter: { id: string } }).chapter.id;
    const lecRes = await req(`/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audit Lec', durationMinutes: 60 }),
    });
    const lecId = (lecRes.json() as { lecture: { id: string } }).lecture.id;
    const dppRes = await req(`/api/curriculum/subjects/${subjId}/dpps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audit DPP', chapterId: chId, estimatedMinutes: 40 }),
    });
    const dppId = (dppRes.json() as { dpp: { id: string } }).dpp.id;
    await req(`/api/curriculum/subjects/${subjId}/dpps/${dppId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actualMinutes: 33 }),
    });

    // Alias routes have been removed
    const aliasRes = await req('/api/settings/aliases');
    assert.equal(aliasRes.status, 404);

    // Invalid dates return 400
    const badClose = await req('/api/timetable/close-day', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: 'not-a-date' }),
    });
    assert.equal(badClose.status, 400);

    const revRes = await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: subjId, chapterTitle: 'Audit Rev' }),
    });
    const revId = (revRes.json() as { row: { id: string } }).row.id;
    const badRev = await req(`/api/revision/${revId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confidence: 'high', date: '2026-99-99' }),
    });
    assert.equal(badRev.status, 400);

    // Invalid overrideStageIndex values return 400 instead of silently clamping/ignoring
    assert.equal(
      (
        await req(`/api/revision/${revId}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confidence: 'high', overrideStageIndex: 99 }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req(`/api/revision/${revId}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confidence: 'high', overrideStageIndex: '2' }),
        })
      ).status,
      400,
    );

    // Manual chapter completion / revision / history date validation & updates
    const badCreateDate = await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: subjId, chapterTitle: 'Bad Date', completedDate: '2026-13-40' }),
    });
    assert.equal(badCreateDate.status, 400);

    const datedCreate = await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectId: subjId,
        chapterTitle: 'Backdated Chapter',
        completedDate: '2026-01-10',
      }),
    });
    assert.equal(datedCreate.status, 201);
    const datedRow = (datedCreate.json() as {
      row: { id: string; completedDate: string; lastRevisedDate: string; nextDueDate: string };
    }).row;
    assert.equal(datedRow.completedDate, '2026-01-10');
    assert.equal(datedRow.lastRevisedDate, '2026-01-10');
    assert.equal(datedRow.nextDueDate, '2026-01-13');

    // PATCH completedDate while totalRevisions === 0 syncs lastRevisedDate & nextDueDate
    const patchUnrevised = await req(`/api/revision/${datedRow.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completedDate: '2026-01-20' }),
    });
    assert.equal(patchUnrevised.status, 200);
    const patchedUnrev = (patchUnrevised.json() as {
      row: { completedDate: string; lastRevisedDate: string; nextDueDate: string };
    }).row;
    assert.equal(patchedUnrev.completedDate, '2026-01-20');
    assert.equal(patchedUnrev.lastRevisedDate, '2026-01-20');
    assert.equal(patchedUnrev.nextDueDate, '2026-01-23');

    // Bad PATCH dates and out-of-range history indices return 400
    assert.equal(
      (
        await req(`/api/revision/${datedRow.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lastRevisedDate: 'invalid' }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req(`/api/revision/${datedRow.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ historyDateUpdate: { index: 0, date: '2026-01-22' } }),
        })
      ).status,
      400,
    );

    // Review on backdated date preserves completedDate and sorts relative to local today
    const backdatedReview = await req(`/api/revision/${datedRow.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confidence: 'high', date: '2026-01-25' }),
    });
    assert.equal(backdatedReview.status, 200);
    const reviewBody = backdatedReview.json() as {
      row: { completedDate: string; lastRevisedDate: string; nextDueDate: string; history: Array<{ date: string }> };
      rows: Array<{ id: string; daysSinceRevision: number; isDue: boolean }>;
    };
    assert.equal(reviewBody.row.completedDate, '2026-01-20');
    assert.equal(reviewBody.row.lastRevisedDate, '2026-01-25');
    assert.equal(reviewBody.row.history[0].date, '2026-01-25');
    const enrichedBackdated = reviewBody.rows.find((r) => r.id === datedRow.id)!;
    assert.ok(enrichedBackdated.daysSinceRevision > 0);
    assert.equal(enrichedBackdated.isDue, true);

    // Once totalRevisions > 0, completedDate and lastRevisedDate update independently
    const patchRevised = await req(`/api/revision/${datedRow.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completedDate: '2026-01-15' }),
    });
    assert.equal(patchRevised.status, 200);
    const patchedRev = (patchRevised.json() as {
      row: { completedDate: string; lastRevisedDate: string };
    }).row;
    assert.equal(patchedRev.completedDate, '2026-01-15');
    assert.equal(patchedRev.lastRevisedDate, '2026-01-25');

    // Editing a history entry date persists cleanly
    const patchHist = await req(`/api/revision/${datedRow.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ historyDateUpdate: { index: 0, date: '2026-01-24' } }),
    });
    assert.equal(patchHist.status, 200);
    assert.equal(
      (patchHist.json() as { row: { history: Array<{ date: string }> } }).row.history[0].date,
      '2026-01-24',
    );

    // TickTick token rejects newlines
    const badToken = await req('/api/ticktick/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'validtoken\nCHROME_PATH=evil' }),
    });
    assert.equal(badToken.status, 400);

    // CSV export includes DPP actualMinutes
    const csvRes = await req('/api/sync/export-csv');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.text, /Audit DPP,40,33,no/);

    // Deleting lecture/subject removes ghost blocks from Today's Timetable
    await req('/api/timetable/goal', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeSubjectIds: [subjId] }),
    });
    await req(`/api/curriculum/subjects/${subjId}/chapters/${chId}/lectures/${lecId}`, {
      method: 'DELETE',
    });
    let tt = (await req('/api/timetable')).json() as {
      todayPlan: { blocks: Array<{ lectureId?: string; subjectId: string }> };
    };
    assert.ok(!tt.todayPlan.blocks.some((b) => b.lectureId === lecId));

    await req(`/api/curriculum/subjects/${subjId}`, { method: 'DELETE' });
    tt = (await req('/api/timetable')).json() as typeof tt;
    assert.ok(!tt.todayPlan.blocks.some((b) => b.subjectId === subjId));
  });

  it('ponytail audit fixes: validates close-day/revision/mockStats, skips fake actualMinutes, backs up auto-apply, persists restore, cleans chapter revisions', async () => {
    const subjRes = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ponytail Test', code: 'PT', pyqTarget: 20 }),
    });
    const subjId = (subjRes.json() as { subject: { id: string } }).subject.id;

    // Invalid mockStats rejected
    const badMock = await req(`/api/curriculum/subjects/${subjId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mockStats: { completed: 'bad', total: 5 } }),
    });
    assert.equal(badMock.status, 400);

    // Invalid revision stageIndex and confidence rejected
    assert.equal(
      (
        await req('/api/revision', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subjectId: subjId, chapterTitle: 'Bad Stage', stageIndex: 'abc' }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req('/api/revision', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subjectId: subjId, chapterTitle: 'Bad Stage', stageIndex: 99 }),
        })
      ).status,
      400,
    );
    const createdTest = await req(`/api/curriculum/subjects/${subjId}/planned-tests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Mock 1', kind: 'weekly', plannedDate: '2026-12-30' }),
    });
    assert.equal(createdTest.status, 201);
    const testId = (createdTest.json() as { test: { id: string } }).test.id;
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/planned-tests/${testId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actualMinutes: 'abc' }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req('/api/revision', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subjectId: subjId, chapterTitle: 'Bad Conf', confidence: 'extreme' }),
        })
      ).status,
      400,
    );

    // Chapter delete removes linked revision rows
    const chRes = await req(`/api/curriculum/subjects/${subjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Temp Chapter' }),
    });
    const chId = (chRes.json() as { chapter: { id: string } }).chapter.id;
    const revCreate = await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: subjId, chapterId: chId, chapterTitle: 'Temp Chapter' }),
    });
    const revId = (revCreate.json() as { row: { id: string } }).row.id;
    await req(`/api/curriculum/subjects/${subjId}/chapters/${chId}`, { method: 'DELETE' });
    const revAfter = (await req('/api/revision')).json() as { rows: Array<{ id: string }> };
    assert.ok(!revAfter.rows.some((r) => r.id === revId));

    // Close Day rejects non-numeric totalActualMinutes / blockOverrides[].actualMinutes
    assert.equal(
      (
        await req('/api/timetable/close-day', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalActualMinutes: 'abc' }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req('/api/timetable/close-day', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ blockOverrides: [{ blockId: 'blk-1', actualMinutes: 'abc' }] }),
        })
      ).status,
      400,
    );

    // Close Day must NOT stamp actualMinutes onto unfinished lectures
    const ch2Res = await req(`/api/curriculum/subjects/${subjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unfinished Ch' }),
    });
    const ch2Id = (ch2Res.json() as { chapter: { id: string } }).chapter.id;
    const lecRes = await req(`/api/curriculum/subjects/${subjId}/chapters/${ch2Id}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unwatched Lecture', durationMinutes: 90 }),
    });
    const lecId = (lecRes.json() as { lecture: { id: string } }).lecture.id;
    await req('/api/timetable/goal', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeSubjectIds: [subjId] }),
    });
    const ttBefore = (await req('/api/timetable')).json() as {
      today: string;
      todayPlan: { blocks: Array<{ id: string; lectureId?: string }> };
    };
    const unwatchedBlock = ttBefore.todayPlan.blocks.find((b) => b.lectureId === lecId);
    assert.ok(unwatchedBlock);
    await req('/api/timetable/close-day', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: ttBefore.today,
        blockOverrides: [{ blockId: unwatchedBlock.id, actualMinutes: 90, completed: false }],
      }),
    });
    const currAfter = (await req('/api/curriculum')).json() as {
      subjects: Array<{
        id: string;
        chapters: Array<{ id: string; lectures: Array<{ id: string; actualMinutes?: number; completed: boolean }> }>;
      }>;
    };
    const storedLec = currAfter.subjects
      .find((s) => s.id === subjId)!
      .chapters.find((c) => c.id === ch2Id)!
      .lectures.find((l) => l.id === lecId)!;
    assert.equal(storedLec.completed, false);
    assert.equal(storedLec.actualMinutes, undefined);

    // preview/gategrind stays preview-only even if autoApplyGateGrindApi is true; explicit apply creates rollback backup
    await req('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoApplyGateGrindApi: true }),
    });
    const previewOnly = await req('/api/sync/preview/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'thegategrind.online',
        strategy: 'api-v1',
        apiVersion: 1,
        subjects: [{ name: 'Ponytail Test', pyqSolved: 5, pyqTotal: 20 }],
        progress: { overallPyqSolved: 5, overallPyqTotal: 20 },
        aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
        lists: [],
        tests: [],
      }),
    });
    assert.equal(previewOnly.status, 200);
    assert.equal((previewOnly.json() as { autoApplied?: boolean }).autoApplied, undefined);
    const previewId = (previewOnly.json() as { previewId: string }).previewId;
    const applyRes = await req('/api/sync/apply/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId }),
    });
    assert.equal(applyRes.status, 200);
    const audit = (await req('/api/sync/audit')).json() as {
      entries: Array<{ snapshotBackupFilename?: string; ingress?: string }>;
    };
    assert.ok(audit.entries[0]?.snapshotBackupFilename, 'Expected sync apply audit entry to include rollback backup');
    assert.equal(audit.entries[0]?.ingress, 'manual-apply');

    // Restoring a backup without a timetable persists the initialized today plan to disk
    const restoreRes = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { subjects: [], revisions: [], timetable: {} } }),
    });
    assert.equal(restoreRes.status, 200);
    const restoredDisk = JSON.parse(fs.readFileSync(dbPath, 'utf-8')) as {
      timetable: Record<string, unknown>;
    };
    assert.ok(Object.keys(restoredDisk.timetable).length > 0);
  });

  it('supports onboarding template summary, idempotent seeding, and onboarding meta endpoints', async () => {
    // External origins MUST be blocked on onboarding & seed endpoints
    const blockedSeed = await req('/api/sync/seed-subjects', {
      method: 'POST',
      headers: { Origin: 'https://thegategrind.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(blockedSeed.status, 403);

    const blockedMeta = await req('/api/settings/onboarding', {
      method: 'PATCH',
      headers: { Origin: 'https://thegategrind.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupDismissed: true }),
    });
    assert.equal(blockedMeta.status, 403);

    // Invalid onboarding payloads rejected
    const badMeta = await req('/api/settings/onboarding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupDismissed: 'yes' }),
    });
    assert.equal(badMeta.status, 400);
    const badCompleted = await req('/api/settings/onboarding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: 'true' }),
    });
    assert.equal(badCompleted.status, 400);
    const badReset = await req('/api/settings/onboarding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: 1 }),
    });
    assert.equal(badReset.status, 400);

    // Template summary lists sanitized catalog
    const tplRes = await req('/api/sync/subjects-template');
    assert.equal(tplRes.status, 200);
    const tpl = tplRes.json() as {
      schemaVersion: number;
      subjects: Array<{ id: string; code: string; lectureCount: number }>;
    };
    assert.equal(tpl.subjects.length, 12);
    assert.ok(tpl.subjects.some((s) => s.code === 'EM' && s.lectureCount > 0));
    assert.ok(tpl.subjects.some((s) => s.code === 'DM' && s.lectureCount > 0));

    // Seed selectively then full seed idempotently
    const seedOne = await req('/api/sync/seed-subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectIds: ['gg-cs-dl'] }),
    });
    assert.equal(seedOne.status, 200);
    assert.equal((seedOne.json() as { addedSubjects: number }).addedSubjects, 1);

    const seedAll = await req('/api/sync/seed-subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(seedAll.status, 200);
    const seedAllBody = seedAll.json() as { addedSubjects: number; skippedSubjects: number };
    assert.equal(seedAllBody.addedSubjects, 11);
    assert.equal(seedAllBody.skippedSubjects, 1);

    // No-op re-seed must skip creating another pre-subject-seed backup
    const backupsBeforeNoOp = ((await req('/api/sync/backups')).json() as { backups: unknown[] }).backups.length;
    const seedNoOp = await req('/api/sync/seed-subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(seedNoOp.status, 200);
    assert.equal((seedNoOp.json() as { addedSubjects: number }).addedSubjects, 0);
    const backupsAfterNoOp = ((await req('/api/sync/backups')).json() as { backups: unknown[] }).backups.length;
    assert.equal(backupsAfterNoOp, backupsBeforeNoOp);

    // Complete onboarding and verify bootstrap checklist fields
    const completeRes = await req('/api/settings/onboarding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: true }),
    });
    assert.equal(completeRes.status, 200);
    const completeMeta = (completeRes.json() as {
      meta: { setupDismissed: boolean; onboardingCompletedAt?: string; onboardingVersion?: number };
    }).meta;
    assert.equal(completeMeta.setupDismissed, true);
    assert.ok(completeMeta.onboardingCompletedAt);
    assert.equal(completeMeta.onboardingVersion, 1);

    const boot = (await req('/api/bootstrap')).json() as {
      setupChecklist: {
        hasSubjects: boolean;
        hasActiveSubjects: boolean;
        hasGateGrindKey: boolean;
        hasCompletedBlock: boolean;
      };
    };
    assert.equal(boot.setupChecklist.hasSubjects, true);
    assert.equal(boot.setupChecklist.hasActiveSubjects, false);
    assert.equal(boot.setupChecklist.hasGateGrindKey, false);
    assert.equal(boot.setupChecklist.hasCompletedBlock, false);

    // Reset onboarding for replay
    const resetRes = await req('/api/settings/onboarding', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true }),
    });
    assert.equal(resetRes.status, 200);
    const resetMeta = (resetRes.json() as {
      meta: { setupDismissed: boolean; onboardingCompletedAt?: string };
    }).meta;
    assert.equal(resetMeta.setupDismissed, false);
    assert.equal(resetMeta.onboardingCompletedAt, undefined);
  });

  it('round-2 audit fixes: no-op auto-apply skip, partial backup validation, pyq date, dpp delete, revision restore, analysis routes', async () => {
      // preview/gategrind never auto-applies or churns backups/audit entries even if autoApplyGateGrindApi=true
      await req('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoApplyGateGrindApi: true }),
      });
      const ggBody = {
        source: 'thegategrind.online',
        strategy: 'api-v1',
        apiVersion: 1,
        subjects: [{ name: 'NoOpSubj', pyqSolved: 5, pyqTotal: 20 }],
        progress: { overallPyqSolved: 5, overallPyqTotal: 20 },
        aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
        lists: [],
        tests: [],
      };
      const firstPreview = await req('/api/sync/preview/gategrind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ggBody),
      });
      assert.equal(firstPreview.status, 200);
      assert.equal((firstPreview.json() as { autoApplied?: boolean }).autoApplied, undefined);
      const backupsBefore = ((await req('/api/sync/backups')).json() as { backups: unknown[] }).backups.length;
      const auditBefore = ((await req('/api/sync/audit')).json() as { entries: unknown[] }).entries.length;

      const secondPreview = await req('/api/sync/preview/gategrind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...ggBody, capturedAt: '2026-12-26T00:00:00.000Z' }),
      });
      assert.equal(secondPreview.status, 200);
      assert.equal((secondPreview.json() as { autoApplied?: boolean }).autoApplied, undefined);
      assert.equal(((await req('/api/sync/backups')).json() as { backups: unknown[] }).backups.length, backupsBefore);
      assert.equal(((await req('/api/sync/audit')).json() as { entries: unknown[] }).entries.length, auditBefore);

      // Partial backup missing pyqLogs & with null timetable entry restores safely and boots
      const partialRestore = await req('/api/sync/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: {
            subjects: [{ id: 's-min', name: 'Minimal', chapters: [], dpps: [] }],
            timetable: { '2026-12-25': null },
          },
        }),
      });
      assert.equal(partialRestore.status, 200);
      assert.equal((await req('/api/bootstrap')).status, 200);

      // PYQ log validates date and correctCount <= count
      const badPyqDate = await req('/api/curriculum/subjects/s-min/pyqs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: 5, date: 'not-a-date' }),
      });
      assert.equal(badPyqDate.status, 400);
      const badCorrect = await req('/api/curriculum/subjects/s-min/pyqs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: 3, correctCount: 5 }),
      });
      assert.equal(badCorrect.status, 400);

      // Deleting a DPP removes it cleanly and succeeds
      const dppRes = (await req('/api/curriculum/subjects/s-min/dpps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'DPP 1', estimatedMinutes: 45 }),
      })).json() as { dpp: { id: string } };
      const delDpp = await req(`/api/curriculum/subjects/s-min/dpps/${dppRes.dpp.id}`, {
        method: 'DELETE',
      });
      assert.equal(delDpp.status, 200);

      // Revision delete + /restore preserves FSRS state, history, and notes
      const revCreated = (await req('/api/revision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectId: 's-min', chapterTitle: 'Deadlocks', date: '2026-12-20' }),
      })).json() as { row: { id: string } };
      const revReviewed = (await req(`/api/revision/${revCreated.row.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confidence: 'high', date: '2026-12-25', note: 'Solid' }),
      })).json() as { row: { id: string; history: unknown[]; fsrs: { stability: number; reps: number }; notes?: string } };
      await req(`/api/revision/${revReviewed.row.id}`, { method: 'DELETE' });
      const revRestored = await req('/api/revision/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(revReviewed.row),
      });
      assert.equal(revRestored.status, 201);
      const restoredRow = (revRestored.json() as { row: typeof revReviewed.row }).row;
      assert.equal(restoredRow.history.length, revReviewed.row.history.length);
      assert.equal(restoredRow.fsrs.stability, revReviewed.row.fsrs.stability);
      assert.equal(restoredRow.notes, 'Solid');
  });

  it('bug-hunter fixes: rejects non-string filename and trim fields with 400, clears subjectId orphans on delete', async () => {
    const badVerify = await req('/api/settings/backups/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 123 }),
    });
    assert.equal(badVerify.status, 400);

    // Non-string string fields return 400 instead of 500 TypeError on .trim()
    const badSubj = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 123 }),
    });
    assert.equal(badSubj.status, 400);
    const badRev = await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapterTitle: 42 }),
    });
    assert.equal(badRev.status, 400);

    // Deleting a subject clears dangling subjectId references across linked records
    const subjRes = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Orphan Check', code: 'ORC' }),
    });
    assert.equal(subjRes.status, 201);
    const subjId = (subjRes.json() as { subject: { id: string } }).subject.id;

    await req('/api/sync/apply/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payload: {
          subjects: [{ name: 'Orphan Check', pyqSolved: 2, pyqTotal: 10 }],
          lists: [{ id: 'list-orc', name: 'ORC List', itemCount: 2, subjectId: subjId }],
          tests: [{ attemptId: 'att-orc', title: 'ORC Test', kind: 'subject_test', subjectId: subjId, status: 'completed' }],
        },
      }),
    });

    const delRes = await req(`/api/curriculum/subjects/${subjId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    const bootRes = await req('/api/bootstrap');
    assert.equal(bootRes.status, 200);
    const boot = bootRes.json() as {
      gateGrindSnapshot?: { lists: Array<{ id: string; subjectId?: string }>; tests: Array<{ attemptId?: string; subjectId?: string }> };
    };
    const list = boot.gateGrindSnapshot?.lists.find((l) => l.id === 'list-orc');
    assert.equal(list?.subjectId, undefined);
    const testItem = boot.gateGrindSnapshot?.tests.find((t) => t.attemptId === 'att-orc');
    assert.equal(testItem?.subjectId, undefined);

    // Clearing DPP questionCount with null removes it cleanly
    const s2 = (await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'DPP Clear Check', code: 'DCC' }),
    })).json() as { subject: { id: string } };
    const dpp = (await req(`/api/curriculum/subjects/${s2.subject.id}/dpps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'DPP Qs', questionCount: 15, estimatedMinutes: 40 }),
    })).json() as { dpp: { id: string; questionCount?: number } };
    assert.equal(dpp.dpp.questionCount, 15);
    const cleared = (await req(`/api/curriculum/subjects/${s2.subject.id}/dpps/${dpp.dpp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionCount: null }),
    })).json() as { dpp: { questionCount?: number } };
    assert.equal(cleared.dpp.questionCount, undefined);
  });

  it('round-3 audit fixes: rejects bad masteryWeights/examDate/pyq-passes, malformed nested backup/fsrs, and reports averageScore in preview', async () => {
    const badWeights = await req('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ masteryWeights: { lectures: 'abc', dpps: 20, pyqs: 40 } }),
    });
    assert.equal(badWeights.status, 400);

    const badExamDate = await req('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ examDate: '2028-99-99' }),
    });
    assert.equal(badExamDate.status, 400);

    const badBackupLecture = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          subjects: [
            {
              id: 's-bad',
              name: 'Bad',
              chapters: [{ id: 'ch-bad', lectures: [null] }],
              dpps: [],
            },
          ],
        },
      }),
    });
    assert.equal(badBackupLecture.status, 400);

    const s3 = (await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Round3 Subj', code: 'R3S' }),
    })).json() as { subject: { id: string } };

    const badFsrsRestore = await req('/api/revision/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'rev-bad-fsrs',
        subjectId: s3.subject.id,
        chapterTitle: 'FSRS Guard',
        lastRevisedDate: '2026-12-20',
        fsrs: {},
      }),
    });
    assert.equal(badFsrsRestore.status, 201);
    const revList = (await req('/api/revision')).json() as {
      rows: Array<{ id: string; retrievabilityPct?: number }>;
    };
    const restoredRow = revList.rows.find((r) => r.id === 'rev-bad-fsrs')!;
    assert.ok(Number.isFinite(restoredRow.retrievabilityPct));

    // Preview reports averageScore updates in API mode so it matches isGateGrindSyncNoOp
    await req('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoApplyGateGrindApi: false }),
    });
    await req('/api/sync/apply/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payload: {
          source: 'thegategrind.online',
          strategy: 'api-v1',
          apiVersion: 1,
          subjects: [{ name: 'Round3 Subj', pyqSolved: 1, pyqTotal: 10, mocksCompleted: 1, mocksTotal: 3, averageScore: 50 }],
          progress: { overallPyqSolved: 1, overallPyqTotal: 10 },
          aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
          lists: [],
          tests: [],
        },
      }),
    });
    const avgPreview = await req('/api/sync/preview/gategrind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'thegategrind.online',
        strategy: 'api-v1',
        apiVersion: 1,
        subjects: [{ name: 'Round3 Subj', pyqSolved: 1, pyqTotal: 10, mocksCompleted: 1, mocksTotal: 3, averageScore: 72 }],
        progress: { overallPyqSolved: 1, overallPyqTotal: 10 },
        aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
        lists: [],
        tests: [],
      }),
    });
    assert.equal(avgPreview.status, 200);
    const previewBody = avgPreview.json() as {
      counts: { updated: number };
      items: Array<{ kind: string; summary: string }>;
    };
    assert.ok(previewBody.items.some((i) => i.kind === 'mock' && /72/.test(i.summary)));
  });

  it('timetable test blocks support pinning, goal toggle, two-way completion sync, and delete pruning', async () => {
    const sRes = await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Opt Subj', code: 'TOS' }),
    });
    assert.equal(sRes.status, 201);
    const subjId = (sRes.json() as { subject: { id: string } }).subject.id;

    const tRes = await req(`/api/curriculum/subjects/${subjId}/planned-tests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Weekly Test A',
        kind: 'weekly',
        plannedDate: '2026-12-29',
        syllabus: 'Unit 1',
      }),
    });
    assert.equal(tRes.status, 201);
    const testId = (tRes.json() as { test: { id: string } }).test.id;

    // Goal planner accepts includeTests
    const goalRes = await req('/api/timetable/goal', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeSubjectIds: [subjId], includeTests: true }),
    });
    assert.equal(goalRes.status, 200);
    const goalBody = goalRes.json() as {
      today: string;
      settings: { timetableGoal: { includeTests?: boolean } };
      todayPlan: { blocks: Array<{ id: string; type: string; testId?: string }> };
      goalSummary: { subjectStatuses: Array<{ subjectId: string; remainingTests?: number }> };
    };
    assert.equal(goalBody.settings.timetableGoal.includeTests, true);
    assert.equal(
      goalBody.goalSummary.subjectStatuses.find((s) => s.subjectId === subjId)?.remainingTests,
      1,
    );
    const scheduledTestBlock = goalBody.todayPlan.blocks.find((b) => b.testId === testId);
    assert.ok(scheduledTestBlock);
    assert.equal(scheduledTestBlock.type, 'test');

    // Completing the timetable test block mirrors completion back onto plannedTests
    const patchBlk = await req(`/api/timetable/days/${goalBody.today}/blocks/${scheduledTestBlock.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed', actualMinutes: 75 }),
    });
    assert.equal(patchBlk.status, 200);

    const subjAfterComplete = (await req('/api/curriculum')).json() as {
      subjects: Array<{ id: string; plannedTests?: Array<{ id: string; completed?: boolean; actualMinutes?: number }> }>;
    };
    const testAfter = subjAfterComplete.subjects
      .find((s) => s.id === subjId)
      ?.plannedTests?.find((t) => t.id === testId);
    assert.equal(testAfter?.completed, true);
    assert.equal(testAfter?.actualMinutes, 75);

    // Unchecking the planned test in Curriculum mirrors back onto the timetable block
    const uncheckRes = await req(`/api/curriculum/subjects/${subjId}/planned-tests/${testId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: false }),
    });
    assert.equal(uncheckRes.status, 200);

    const ttAfterUncheck = (await req('/api/timetable')).json() as {
      todayPlan: { blocks: Array<{ id: string; testId?: string; status: string }> };
    };
    assert.equal(
      ttAfterUncheck.todayPlan.blocks.find((b) => b.testId === testId)?.status,
      'pending',
    );

    // Deleting the planned test prunes its block from unclosed timetable plans
    const delRes = await req(`/api/curriculum/subjects/${subjId}/planned-tests/${testId}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const ttAfterDelete = (await req('/api/timetable')).json() as {
      todayPlan: { blocks: Array<{ testId?: string }> };
    };
    assert.equal(ttAfterDelete.todayPlan.blocks.some((b) => b.testId === testId), false);
  });

  it('serves highlights wrapped, poster, and on-this-day endpoints with fallback defaults', async () => {
    const wrappedRes = await req('/api/highlights/wrapped?period=month');
    assert.equal(wrappedRes.status, 200);
    const wrapped = wrappedRes.json() as {
      period: string;
      periodLabel: string;
      totalMinutes: number;
    };
    assert.equal(wrapped.period, 'month');
    assert.ok(wrapped.periodLabel.length > 0);
    assert.ok(Number.isFinite(wrapped.totalMinutes));

    const wrappedFallback = await req('/api/highlights/wrapped?period=invalid');
    assert.equal(wrappedFallback.status, 200);
    assert.equal((wrappedFallback.json() as { period: string }).period, 'month');

    const posterRes = await req('/api/highlights/poster?scope=all');
    assert.equal(posterRes.status, 200);
    const poster = posterRes.json() as {
      scope: string;
      periodLabel: string;
      totals: { hours: number; minutes: number };
      byWeekday: unknown[];
    };
    assert.equal(poster.scope, 'all');
    assert.ok(poster.periodLabel.length > 0);
    assert.ok(Number.isFinite(poster.totals.minutes));
    assert.equal(poster.byWeekday.length, 7);

    const otdRes = await req('/api/highlights/on-this-day');
    assert.equal(otdRes.status, 200);
    const otd = otdRes.json() as { today: string; daysTracked: number; echoes: unknown[] };
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(otd.today));
    assert.ok(Number.isFinite(otd.daysTracked));
    assert.ok(Array.isArray(otd.echoes));
  });

  it('activates demo subjects so demo timetable schedules lectures and DPPs', async () => {
    const loadRes = await req('/api/sync/demo/load', { method: 'POST' });
    assert.equal(loadRes.status, 200);

    const bootRes = await req('/api/bootstrap');
    assert.equal(bootRes.status, 200);
    const boot = bootRes.json() as {
      settings: { activeSubjectIds: string[] };
      goalSummary: { status: string };
      todayPlan: { blocks: Array<{ type: string }> };
    };
    assert.ok(boot.settings.activeSubjectIds.length >= 2);
    assert.notEqual(boot.goalSummary.status, 'no_active_subjects');
    assert.ok(boot.todayPlan.blocks.some((b) => b.type === 'lecture' || b.type === 'dpp'));
  });

  it('atomically defers a block and rejects invalid prototype date keys on PATCH', async () => {
    const protoRes = await req('/api/timetable/days/constructor/blocks/any', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(protoRes.status, 400);

    const demoRes = await req('/api/sync/demo/load', { method: 'POST' });
    assert.equal(demoRes.status, 200);

    const ttBefore = (await req('/api/timetable')).json() as {
      today: string;
      todayPlan: { blocks: Array<{ id: string; type: string; status: string }> };
      futurePlans: Array<{ date: string; blocks: Array<{ id: string; lectureId?: string }> }>;
    };
    const pendingBlock = ttBefore.todayPlan.blocks.find(
      (b) => b.status === 'pending' && (b.type === 'lecture' || b.type === 'dpp' || b.type === 'revision'),
    );
    assert.ok(pendingBlock);
    const tomorrow = ttBefore.futurePlans[0]?.date;
    assert.ok(tomorrow);

    // Reject defer to same/earlier date without mutating Today
    const badDefer = await req(`/api/timetable/days/${ttBefore.today}/blocks/${pendingBlock.id}/defer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toDate: ttBefore.today }),
    });
    assert.equal(badDefer.status, 400);

    const deferRes = await req(`/api/timetable/days/${ttBefore.today}/blocks/${pendingBlock.id}/defer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toDate: tomorrow }),
    });
    assert.equal(deferRes.status, 200, deferRes.text);
    const deferred = deferRes.json() as {
      fromPlan: { blocks: Array<{ id: string }> };
      toPlan: { date: string; blocks: Array<{ id: string }> };
      block: { id: string; locked: boolean };
    };
    assert.equal(deferred.fromPlan.blocks.some((b) => b.id === pendingBlock.id), false);
    assert.equal(deferred.toPlan.date, tomorrow);
    assert.equal(deferred.block.locked, true);
    assert.equal(deferred.toPlan.blocks.some((b) => b.id === deferred.block.id), true);
  });

  it('rejects malformed settings values during strict backup restore', async () => {
    const badCap = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          subjects: [],
          settings: { weekdayCapacityMinutes: 'not-a-number' },
        },
      }),
    });
    assert.equal(badCap.status, 400);
    assert.match(badCap.text, /weekdayCapacityMinutes/);

    const badDate = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          subjects: [],
          settings: { examDate: '2028-99-99' },
        },
      }),
    });
    assert.equal(badDate.status, 400);
    assert.match(badDate.text, /examDate/);

    const badWeights = await req('/api/sync/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          subjects: [],
          settings: { masteryWeights: { lectures: 'bad', dpps: 20, pyqs: 40 } },
        },
      }),
    });
    assert.equal(badWeights.status, 400);
    assert.match(badWeights.text, /masteryWeights/);
  });

  it('persists revision block confidence across complete, confidence-only update, revert, and queue review', async () => {
    const subjRes = (await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Confidence Sync OS', code: 'CSOS' }),
    })).json() as { subject: { id: string } };
    const revRes = (await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectId: subjRes.subject.id,
        chapterTitle: 'Paging Basics',
        confidence: 'medium',
        date: '2026-12-20',
      }),
    })).json() as { row: { id: string } };
    const tt = (await req('/api/timetable')).json() as { today: string };
    const added = (await req(`/api/timetable/days/${tt.today}/blocks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'revision',
        subjectId: subjRes.subject.id,
        revisionId: revRes.row.id,
      }),
    })).json() as { block: { id: string } };

    // 1. Completing with confidence persists block.confidence
    const doneRes = (await req(`/api/timetable/days/${tt.today}/blocks/${added.block.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed', confidence: 'high' }),
    })).json() as { block: { status: string; confidence?: string } };
    assert.equal(doneRes.block.status, 'completed');
    assert.equal(doneRes.block.confidence, 'high');

    let revList = (await req('/api/revision')).json() as {
      rows: Array<{ id: string; confidence: string; totalRevisions: number }>;
    };
    let revRow = revList.rows.find((r) => r.id === revRes.row.id)!;
    assert.equal(revRow.confidence, 'high');
    assert.equal(revRow.totalRevisions, 1);

    // 2. Confidence-only update on completed block edits grade without double-counting totalRevisions
    const editRes = (await req(`/api/timetable/days/${tt.today}/blocks/${added.block.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confidence: 'low' }),
    })).json() as { block: { status: string; confidence?: string } };
    assert.equal(editRes.block.status, 'completed');
    assert.equal(editRes.block.confidence, 'low');

    revList = (await req('/api/revision')).json() as {
      rows: Array<{ id: string; confidence: string; totalRevisions: number }>;
    };
    revRow = revList.rows.find((r) => r.id === revRes.row.id)!;
    assert.equal(revRow.confidence, 'low');
    assert.equal(revRow.totalRevisions, 1);

    // 3. Unchecking clears block.confidence and reverts revision
    const undoRes = (await req(`/api/timetable/days/${tt.today}/blocks/${added.block.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'pending' }),
    })).json() as { block: { status: string; confidence?: string } };
    assert.equal(undoRes.block.status, 'pending');
    assert.equal(undoRes.block.confidence, undefined);

    // 4. Grading via POST /api/revision/:id/review syncs blk.confidence onto the timetable block
    await req(`/api/revision/${revRes.row.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confidence: 'medium', date: tt.today }),
    });
    const ttAfter = (await req('/api/timetable')).json() as {
      todayPlan: { blocks: Array<{ id: string; status: string; confidence?: string }> };
    };
    const syncedBlock = ttAfter.todayPlan.blocks.find((b) => b.id === added.block.id)!;
    assert.equal(syncedBlock.status, 'completed');
    assert.equal(syncedBlock.confidence, 'medium');
  });

  it('routes bug-hunter fixes: rejects zero/negative close-day minutes, null plan sections, invalid revision history, closed-day PATCH, invalid plannedDate, bad negative PYQ logs, syncs latest historyDateUpdate, and guards TickTick dbEpoch', async () => {
    const subjRes = (await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Routes BugFix', code: 'RBF' }),
    })).json() as { subject: { id: string } };
    const subjId = subjRes.subject.id;

    // BUG-1: close-day rejects 0 and negative totalActualMinutes / blockOverrides[].actualMinutes
    for (const badVal of [0, -30]) {
      assert.equal(
        (
          await req('/api/timetable/close-day', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ totalActualMinutes: badVal }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await req('/api/timetable/close-day', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ blockOverrides: [{ blockId: 'blk-1', actualMinutes: badVal }] }),
          })
        ).status,
        400,
      );
    }

    // BUG-2: PATCH /plan rejects null/primitive elements and non-string section ids
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/plan`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sections: [null] }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/plan`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sections: [{ id: 123, label: 'Bad', targetHours: 5 }] }),
        })
      ).status,
      400,
    );

    // C3-BUG-9: PATCH /plan deduplicates chapterIds on create & update, and rebalance 409 summary matches
    const dupSubjRes = (await req('/api/curriculum/subjects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dup Plan Subject', code: 'DPS' }),
    })).json() as { subject: { id: string } };
    const dupSubjId = dupSubjRes.subject.id;
    const dupChRes = (await req(`/api/curriculum/subjects/${dupSubjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Dup Chapter' }),
    })).json() as { chapter: { id: string } };
    const dupChId = dupChRes.chapter.id;
    await req(`/api/curriculum/subjects/${dupSubjId}/chapters/${dupChId}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Dup L1', durationMinutes: 90 }),
    });
    await req(`/api/curriculum/subjects/${dupSubjId}/chapters/${dupChId}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Dup L2', durationMinutes: 90 }),
    });
    const planCreateRes = await req(`/api/curriculum/subjects/${dupSubjId}/plan`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sections: [{ id: 'sec-dup', label: 'Main', targetHours: 2, chapterIds: [dupChId, dupChId] }],
      }),
    });
    assert.equal(planCreateRes.status, 200);
    assert.deepEqual(
      (planCreateRes.json() as { subject: { planSections: Array<{ chapterIds: string[] }> } }).subject.planSections[0].chapterIds,
      [dupChId],
    );
    const planUpdateRes = await req(`/api/curriculum/subjects/${dupSubjId}/plan`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sections: [{ id: 'sec-dup', chapterIds: [dupChId, dupChId] }],
      }),
    });
    assert.equal(planUpdateRes.status, 200);
    assert.deepEqual(
      (planUpdateRes.json() as { subject: { planSections: Array<{ chapterIds: string[] }> } }).subject.planSections[0].chapterIds,
      [dupChId],
    );
    const rebalPreview = await req(`/api/curriculum/subjects/${dupSubjId}/rebalance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rebalPreview.status, 409);
    assert.equal((rebalPreview.json() as { incompleteLectures: number }).incompleteLectures, 2);
    const rebalApply = await req(`/api/curriculum/subjects/${dupSubjId}/rebalance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(rebalApply.status, 200);
    const rebalDurations = (
      rebalApply.json() as {
        subject: { chapters: Array<{ lectures: Array<{ durationMinutes: number }> }> };
      }
    ).subject.chapters[0].lectures.map((l) => l.durationMinutes);
    assert.deepEqual(rebalDurations, [60, 60]);

    // BUG-4: POST /revision/restore rejects malformed/null history entries
    assert.equal(
      (
        await req('/api/revision/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'rev-bad-hist',
            chapterTitle: 'Bad Hist',
            lastRevisedDate: '2026-12-20',
            history: [null],
          }),
        })
      ).status,
      400,
    );

    // BUG-7 & BUG-8: invalid non-empty plannedDate returns 400 and preserves saved value; '' clears
    const chRes = (await req(`/api/curriculum/subjects/${subjId}/chapters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Date Guard' }),
    })).json() as { chapter: { id: string } };
    const lecRes = (await req(`/api/curriculum/subjects/${subjId}/chapters/${chRes.chapter.id}/lectures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Lec Date', durationMinutes: 60, plannedDate: '2026-12-29' }),
    })).json() as { lecture: { id: string } };
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/chapters/${chRes.chapter.id}/lectures/${lecRes.lecture.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plannedDate: '2026-13-40' }),
        })
      ).status,
      400,
    );
    const lecCleared = (
      await req(`/api/curriculum/subjects/${subjId}/chapters/${chRes.chapter.id}/lectures/${lecRes.lecture.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plannedDate: '' }),
      })
    ).json() as { lecture: { plannedDate?: string } };
    assert.equal(lecCleared.lecture.plannedDate, undefined);

    const dppRes = (await req(`/api/curriculum/subjects/${subjId}/dpps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'DPP Date', estimatedMinutes: 40, plannedDate: '2026-12-30' }),
    })).json() as { dpp: { id: string } };
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/dpps/${dppRes.dpp.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plannedDate: 'not-a-date' }),
        })
      ).status,
      400,
    );
    const dppCleared = (
      await req(`/api/curriculum/subjects/${subjId}/dpps/${dppRes.dpp.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plannedDate: '' }),
      })
    ).json() as { dpp: { plannedDate?: string } };
    assert.equal(dppCleared.dpp.plannedDate, undefined);

    // BUG-9: PYQ rejects negative correctCount/minutesSpent and positive correctCount on negative delta
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/pyqs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ count: -5, correctCount: 3 }),
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await req(`/api/curriculum/subjects/${subjId}/pyqs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ count: 5, minutesSpent: -20 }),
        })
      ).status,
      400,
    );

    // BUG-10: editing the latest history entry syncs lastRevisedDate & nextDueDate
    const revCreated = (await req('/api/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: subjId, chapterTitle: 'Hist Sync', date: '2026-12-10' }),
    })).json() as { row: { id: string } };
    const revReviewed = (await req(`/api/revision/${revCreated.row.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confidence: 'high', date: '2026-12-28' }),
    })).json() as { row: { id: string; intervalDays: number; nextDueDate: string } };
    const histUpdated = (await req(`/api/revision/${revCreated.row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ historyDateUpdate: { index: 0, date: '2026-12-20' } }),
    })).json() as { row: { lastRevisedDate: string; nextDueDate: string; history: Array<{ date: string }> } };
    assert.equal(histUpdated.row.history[0].date, '2026-12-20');
    assert.equal(histUpdated.row.lastRevisedDate, '2026-12-20');
    assert.notEqual(histUpdated.row.nextDueDate, revReviewed.row.nextDueDate);

    // BUG-6: PATCH on a closed day returns 409 and preserves closed block state
    await req('/api/timetable/goal', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeSubjectIds: [subjId] }),
    });
    const ttOpen = (await req('/api/timetable')).json() as {
      today: string;
      todayPlan: { blocks: Array<{ id: string }> };
    };
    const closedBlockId = ttOpen.todayPlan.blocks[0]?.id;
    assert.ok(closedBlockId);
    await req('/api/timetable/close-day', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: ttOpen.today }),
    });
    assert.equal(
      (
        await req(`/api/timetable/days/${ttOpen.today}/blocks/${closedBlockId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'completed' }),
        })
      ).status,
      409,
    );

    // BUG-5: TickTick syncedWindowAt clears on DB replacement & skips in-flight merge after wipe
    const store = await import('../server/store.js');
    const prevEpoch = store.getDbEpoch();
    store.loadDemoWorkspace();
    assert.ok(store.getDbEpoch() > prevEpoch);
    const epochAfterDemo = store.getDbEpoch();
    store.wipeDemoWorkspace();
    assert.ok(store.getDbEpoch() > epochAfterDemo);

    const origFetch = globalThis.fetch;
    const origTickTickToken = process.env.TICKTICK_TOKEN;
    process.env.TICKTICK_TOKEN = 'test-token-123456';
    let fetchCalls = 0;
    let releaseSlowFetch: () => void = () => {};
    const slowFetchStarted = new Promise<void>((resolve) => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('https://api.ticktick.com/')) {
          fetchCalls += 1;
          if (fetchCalls === 3) {
            resolve();
            await new Promise<void>((r) => {
              releaseSlowFetch = r;
            });
          }
          return new Response(
            JSON.stringify([
              {
                id: `tt-${fetchCalls}`,
                type: 1,
                title: `Focus ${fetchCalls}`,
                startTime: `${ttOpen.today}T08:00:00+0530`,
                endTime: `${ttOpen.today}T08:30:00+0530`,
                duration: 1800,
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return origFetch(input, init);
      }) as typeof globalThis.fetch;
    });
    try {
      const first = await req(`/api/ticktick/focus?date=${ttOpen.today}`);
      assert.equal(first.status, 200);
      assert.equal((first.json() as { source: string }).source, 'live');
      assert.equal(fetchCalls, 1);

      // Restoring a backup with non-empty lastSyncedAt clears syncedWindowAt and refetches
      await req('/api/sync/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: {
            subjects: [],
            ticktickCache: {
              sessions: [],
              taskTitles: {},
              lastSyncedAt: new Date().toISOString(),
            },
          },
        }),
      });
      const afterRestore = await req(`/api/ticktick/focus?date=${ttOpen.today}`);
      assert.equal(afterRestore.status, 200);
      assert.equal((afterRestore.json() as { source: string }).source, 'live');
      assert.equal(fetchCalls, 2);

      // Start a refresh fetch, wipe workspace while in flight, then let fetch resolve
      const inFlight = req(`/api/ticktick/focus?date=${ttOpen.today}&refresh=1`);
      await slowFetchStarted;
      assert.equal((await req('/api/sync/demo/wipe', { method: 'POST' })).status, 200);
      releaseSlowFetch();
      const finished = await inFlight;
      assert.equal(finished.status, 200);
      assert.equal((finished.json() as { source: string }).source, 'cache');
      assert.equal(store.getDatabase().ticktickCache.sessions.length, 0);
    } finally {
      globalThis.fetch = origFetch;
      if (origTickTickToken === undefined) delete process.env.TICKTICK_TOKEN;
      else process.env.TICKTICK_TOKEN = origTickTickToken;
    }

    // BUG-3: verify settings.ts wraps /update/apply in try/catch (non-hanging 500 on error)
    const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'routes', 'settings.ts'), 'utf8');
    assert.match(settingsSrc, /settingsRouter\.post\('\/update\/apply',\s*async\s*\(_req,\s*res,\s*next\)\s*=>\s*\{\s*try\s*\{/);
  });
});

