import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

async function startTempServer() {
  const originalDataDir = process.env.GCC_DATA_DIR;
  const originalEnvFile = process.env.GCC_ENV_FILE;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-auto-apply-'));
  process.env.GCC_DATA_DIR = tmpDir;
  process.env.GCC_ENV_FILE = path.join(tmpDir, '.env');

  const { createApp } = await import('../server/index.js');
  const { clearPendingPreviews } = await import('../server/services/previewQueue.js');
  clearPendingPreviews();

  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      if (originalDataDir === undefined) delete process.env.GCC_DATA_DIR;
      else process.env.GCC_DATA_DIR = originalDataDir;
      if (originalEnvFile === undefined) delete process.env.GCC_ENV_FILE;
      else process.env.GCC_ENV_FILE = originalEnvFile;
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Windows occasionally delays releasing temp dir handles briefly.
      }
    },
  };
}

function makeApiPayload(overrides: Record<string, unknown> = {}) {
  return {
    source: 'thegategrind.online',
    strategy: 'api-v1',
    apiVersion: 1,
    capturedAt: '2026-12-24T08:15:00.000Z',
    branch: 'Computer Science',
    routesScanned: ['/api/syllabus', '/api/aptitude/daily'],
    subjects: [
      {
        name: 'Algorithms',
        pyqSolved: 12,
        pyqTotal: 100,
        pyqTarget: 100,
        checkpointsDone: 1,
        checkpointsTotal: 4,
      },
    ],
    aptitude: {
      dailyCompleted: true,
      timedTestsTaken: 18,
      topics: [{ title: 'Grammar', completed: true, attempts: 10, accuracyPercent: 90 }],
    },
    lists: [
      {
        id: 'list-1',
        name: 'Graphs Tricky',
        itemCount: 4,
        url: 'https://thegategrind.online/lists/list-1',
      },
    ],
    tests: [
      {
        attemptId: 'daily-2026-12-24',
        title: 'Daily Aptitude · 2026-12-24',
        kind: 'aptitude_daily',
        status: 'completed',
        score: 6,
        maxScore: 12,
        dateHint: '2026-12-24',
      },
    ],
    progress: {
      branch: 'Computer Science',
      overallPyqSolved: 12,
      overallPyqTotal: 100,
      syllabusDone: 1,
      syllabusTotal: 4,
      streakDays: 1,
    },
    ...overrides,
  };
}

test('autoApplyGateGrindApi defaults to false, persists, and controls API-v1 auto-apply', async () => {
  const ctx = await startTempServer();
  try {
    // 1. Default off: setting is false and API-v1 preview stays queued
    const initialRes = await fetch(`${ctx.baseUrl}/api/bootstrap`);
    assert.equal(initialRes.status, 200);
    const initial = (await initialRes.json()) as {
      settings: { autoApplyGateGrindApi?: boolean };
      subjects: Array<{ name: string; pyqSolved: number }>;
    };
    assert.equal(initial.settings.autoApplyGateGrindApi, false);

    const queuedRes = await fetch(`${ctx.baseUrl}/api/sync/preview/gategrind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeApiPayload()),
    });
    assert.equal(queuedRes.status, 200);
    const queuedPreview = (await queuedRes.json()) as { autoApplied?: boolean };
    assert.equal(queuedPreview.autoApplied, undefined);

    const pendingBefore = (await (
      await fetch(`${ctx.baseUrl}/api/sync/pending-previews`)
    ).json()) as { previews: unknown[] };
    assert.equal(pendingBefore.previews.length, 1);

    const bootBefore = (await (await fetch(`${ctx.baseUrl}/api/bootstrap`)).json()) as {
      subjects: unknown[];
    };
    assert.equal(bootBefore.subjects.length, 0);

    // 2. Enable toggle via PATCH /api/settings
    const patchRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoApplyGateGrindApi: true }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      settings: { autoApplyGateGrindApi?: boolean };
    };
    assert.equal(patched.settings.autoApplyGateGrindApi, true);

    // 3. Valid api-v1 payload auto-applies immediately and leaves NO new pending preview
    const autoRes = await fetch(`${ctx.baseUrl}/api/sync/preview/gategrind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://thegategrind.online',
      },
      body: JSON.stringify(makeApiPayload()),
    });
    assert.equal(autoRes.status, 200);
    assert.equal(autoRes.headers.get('access-control-allow-origin'), 'https://thegategrind.online');
    const autoPreview = (await autoRes.json()) as { autoApplied?: boolean; previewId: string };
    assert.equal(autoPreview.autoApplied, true);

    const pendingAfter = (await (
      await fetch(`${ctx.baseUrl}/api/sync/pending-previews`)
    ).json()) as { previews: Array<{ previewId: string }> };
    assert.ok(!pendingAfter.previews.some((p) => p.previewId === autoPreview.previewId));

    const bootAfter = (await (await fetch(`${ctx.baseUrl}/api/bootstrap`)).json()) as {
      subjects: Array<{ name: string; pyqSolved: number }>;
      gateGrindSnapshot?: {
        aptitude?: { dailyCompleted?: boolean; timedTestsTaken?: number };
        lists?: Array<{ id: string; name: string; showOnPass?: string }>;
      };
    };
    assert.equal(bootAfter.subjects.length, 1);
    assert.equal(bootAfter.subjects[0].name, 'Algorithms');
    assert.equal(bootAfter.subjects[0].pyqSolved, 12);
    assert.equal(bootAfter.gateGrindSnapshot?.aptitude?.dailyCompleted, true);
    assert.equal(bootAfter.gateGrindSnapshot?.aptitude?.timedTestsTaken, 18);

    // 4. Pin a list rule and confirm subsequent auto-apply preserves it
    const pinRes = await fetch(`${ctx.baseUrl}/api/sync/gategrind/lists/list-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ showOnPass: '3plus' }),
    });
    assert.equal(pinRes.status, 200);

    const resyncRes = await fetch(`${ctx.baseUrl}/api/sync/preview/gategrind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeApiPayload({
          lists: [
            {
              id: 'list-1',
              name: 'Graphs Tricky',
              itemCount: 7,
              url: 'https://thegategrind.online/lists/list-1',
            },
          ],
        }),
      ),
    });
    assert.equal(resyncRes.status, 200);
    const bootResync = (await (await fetch(`${ctx.baseUrl}/api/bootstrap`)).json()) as {
      gateGrindSnapshot?: { lists?: Array<{ id: string; itemCount: number; showOnPass: string }> };
    };
    assert.equal(bootResync.gateGrindSnapshot?.lists?.[0]?.itemCount, 7);
    assert.equal(bootResync.gateGrindSnapshot?.lists?.[0]?.showOnPass, '3plus');

    // 5. Legacy non-API payload MUST NOT auto-apply even when the setting is on
    const legacyRes = await fetch(`${ctx.baseUrl}/api/sync/preview/gategrind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'thegategrind.online',
        subjects: [{ name: 'Legacy Subject', pyqSolved: 5, pyqTarget: 50 }],
      }),
    });
    assert.equal(legacyRes.status, 200);
    const legacyPreview = (await legacyRes.json()) as { autoApplied?: boolean };
    assert.equal(legacyPreview.autoApplied, undefined);

    const bootLegacy = (await (await fetch(`${ctx.baseUrl}/api/bootstrap`)).json()) as {
      subjects: Array<{ name: string }>;
    };
    assert.ok(!bootLegacy.subjects.some((s) => s.name === 'Legacy Subject'));
  } finally {
    await ctx.close();
  }
});

test('direct Gate Grind key routes never echo secrets and CORS permits *.thegategrind.online', async () => {
  const { isAllowedOrigin } = await import('../server/index.js');
  assert.equal(
    isAllowedOrigin('https://thegategrind.online', '/api/sync/preview/gategrind', 'POST'),
    true,
  );
  assert.equal(
    isAllowedOrigin('https://www.thegategrind.online', '/api/sync/preview/gategrind', 'POST'),
    true,
  );
  assert.equal(
    isAllowedOrigin('https://www.thegategrind.online', '/api/settings', 'PATCH'),
    false,
  );
  assert.equal(
    isAllowedOrigin('https://evil-thegategrind.online', '/api/sync/preview/gategrind', 'POST'),
    false,
  );

  const ctx = await startTempServer();
  const prevEnvKey = process.env.GATEGRIND_KEY;
  delete process.env.GATEGRIND_KEY;
  try {
    const initialRes = await fetch(`${ctx.baseUrl}/api/sync/gategrind/status`);
    assert.equal(initialRes.status, 200);
    const initial = (await initialRes.json()) as { configured: boolean };
    assert.equal(initial.configured, false);

    const fakeKey = 'pyq_test_secret_key_value_12345';
    const saveRes = await fetch(`${ctx.baseUrl}/api/sync/gategrind/key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: fakeKey }),
    });
    assert.equal(saveRes.status, 200);
    const saveText = await saveRes.text();
    assert.ok(!saveText.includes(fakeKey), 'Key must never be echoed back');
    const saved = JSON.parse(saveText) as { status: { configured: boolean } };
    assert.equal(saved.status.configured, true);

    const delRes = await fetch(`${ctx.baseUrl}/api/sync/gategrind/key`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const deleted = (await delRes.json()) as { status: { configured: boolean } };
    assert.equal(deleted.status.configured, false);
  } finally {
    if (prevEnvKey !== undefined) process.env.GATEGRIND_KEY = prevEnvKey;
    else delete process.env.GATEGRIND_KEY;
    await ctx.close();
  }
});

test('fetchGateGrindPayloadWithKey exchanges key in memory and never leaks token or key', async () => {
  const { fetchGateGrindPayloadWithKey, GateGrindDirectError } = await import(
    '../server/services/gateGrindDirect.js'
  );
  const fakeKey = 'pyq_secret_access_key_999';
  const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature';

  const okJson = (data: unknown) =>
    new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/auth/login')) {
      const body = JSON.parse(String(init?.body || '{}')) as { key?: string };
      if (body.key !== fakeKey) return new Response('{}', { status: 401 });
      return okJson({ token: fakeJwt, user: { id: 1 } });
    }
    if (url.endsWith('/api/auth/me')) return okJson({ id: 1, targetPapers: ['CS'] });
    if (url.endsWith('/api/users/me/stats')) return okJson({ accuracyPercent: 80, totalAttempts: 1, correctAttempts: 1 });
    if (url.endsWith('/api/users/me/activity')) return okJson({ currentStreak: 1, longestStreak: 2 });
    if (url.endsWith('/api/subjects')) return okJson([{ id: 10, name: 'Algorithms', retired: false }]);
    if (url.endsWith('/api/aptitude/attempts')) return okJson({ total: 0, attempts: [], topics: [] });
    if (url.endsWith('/api/aptitude/daily')) return okJson({ date: '2026-12-25', today: null, week: [] });
    if (url.endsWith('/api/lists')) return okJson([]);
    if (url.endsWith('/api/checkpoints/me')) return okJson([]);
    if (url.endsWith('/api/exams')) return okJson([{ branchCode: 'CS', branch: 'Computer Science' }]);
    if (url.includes('/api/users/me/attempts')) return okJson({ content: [], last: true });
    if (url.includes('/api/users/me/statistics/tests')) return okJson([]);
    if (url.endsWith('/subject-tests/catalog.json')) return okJson({ subjects: [] });
    if (url.endsWith('/api/subject-tests/results')) return okJson({ results: {} });
    if (url.includes('/api/syllabus?branch=Aptitude')) return new Response('{}', { status: 404 });
    if (url.includes('/api/syllabus?branch=')) {
      return okJson({
        branch: 'Computer Science',
        subjects: [
          { id: 10, name: 'Algorithms', weight: 10, topics: [{ id: 1, name: 'Basics', questionCount: 10 }], checkpoints: [] },
        ],
      });
    }
    if (url.includes('/api/mocks?branch=')) return okJson([]);
    return new Response('{}', { status: 404 });
  };

  const payload = await fetchGateGrindPayloadWithKey(fakeKey, { fetchImpl: mockFetch });
  const serialized = JSON.stringify(payload);
  assert.ok(!serialized.includes(fakeKey));
  assert.ok(!serialized.includes(fakeJwt));
  assert.equal(payload.strategy, 'api-v1');
  assert.equal(payload.subjects.length, 1);

  await assert.rejects(
    () => fetchGateGrindPayloadWithKey('pyq_wrong_key_12345', { fetchImpl: mockFetch }),
    (err: unknown) => err instanceof GateGrindDirectError && err.status === 401,
  );
});
