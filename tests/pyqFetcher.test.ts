import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  clearDownloadedPdfs,
  commitStagedPdfDownloads,
  discardStagedPdfDownloads,
  fetchGoPdfReleases,
  getPyqFetchProgress,
  getPyqPdfsDir,
  isAllowedPdfDownloadUrl,
  sanitizePdfFilename,
  selectBranchReleases,
  stageGoPdfDownloads,
} from '../server/services/pyqFetcher.js';

const FAKE_RELEASES = [
  {
    tag_name: 'gatecse-2027',
    name: 'GATE Overflow for GATE CSE 2027',
    published_at: '2026-05-24T16:09:12Z',
    assets: [
      {
        name: 'filter1_volume1.pdf',
        browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/filter1_volume1.pdf',
        size: 13_000_000,
      },
      {
        name: 'filter1_volume1_solutions.pdf',
        browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/filter1_volume1_solutions.pdf',
        size: 25_000_000,
      },
    ],
  },
  {
    tag_name: 'gatecse-2026',
    name: 'GATE Overflow for GATE CSE 2026',
    published_at: '2025-06-02T11:23:28Z',
    assets: [
      {
        name: 'volume1.pdf',
        browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2026/volume1.pdf',
        size: 18_000_000,
      },
    ],
  },
  {
    tag_name: 'gateda-2027',
    name: 'GATE Overflow for GATE DA 2027',
    published_at: '2026-11-24T05:37:06Z',
    assets: [
      {
        name: 'da.pdf',
        browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gateda-2027/da.pdf',
        size: 25_000_000,
      },
    ],
  },
  {
    tag_name: 'evil-release',
    name: 'Untrusted',
    published_at: '2026-12-01T00:00:00Z',
    assets: [
      {
        name: 'bad.pdf',
        browser_download_url: 'https://evil.example.com/bad.pdf',
        size: 100,
      },
    ],
  },
];

test('URL allowlist and filename sanitization block traversal and untrusted hosts', () => {
  assert.equal(isAllowedPdfDownloadUrl('https://github.com/GATEOverflow/GO-PDFs/releases/download/v1/a.pdf'), true);
  assert.equal(isAllowedPdfDownloadUrl('https://objects.githubusercontent.com/abc/a.pdf'), true);
  assert.equal(isAllowedPdfDownloadUrl('http://github.com/a.pdf'), false);
  assert.equal(isAllowedPdfDownloadUrl('https://evil.example.com/a.pdf'), false);
  assert.equal(sanitizePdfFilename('../../etc/volume1.pdf'), 'volume1.pdf');
  assert.throws(() => sanitizePdfFilename('not-a-pdf.txt'));
});

test('selectBranchReleases includes active prerelease editions, filters to selected branch(es), and excludes CAT/non-GATE exams', () => {
  const releasesWithPrerelease = [
    {
      tag_name: 'gatecse-2026',
      name: 'GATE Overflow for GATE CSE 2026',
      published_at: '2025-06-02T11:23:28Z',
      prerelease: false,
      assets: [
        {
          name: 'volume1.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2026/volume1.pdf',
          size: 17_000_000,
        },
        {
          name: 'volume2.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2026/volume2.pdf',
          size: 25_000_000,
        },
      ],
    },
    {
      tag_name: 'gatecse-2027',
      name: 'GATE Overflow for GATE CSE 2027',
      published_at: '2026-05-24T16:09:12Z',
      prerelease: true,
      assets: [
        {
          name: 'filter1_volume1.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/filter1_volume1.pdf',
          size: 13_000_000,
        },
        {
          name: 'filter1_volume2.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/filter1_volume2.pdf',
          size: 16_000_000,
        },
        {
          name: 'filter1_volume3.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/filter1_volume3.pdf',
          size: 14_000_000,
        },
      ],
    },
    {
      tag_name: 'gateda-2027',
      name: 'GATE Overflow for GATE DA 2027',
      published_at: '2026-11-24T05:37:06Z',
      prerelease: true,
      assets: [
        {
          name: 'da.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gateda-2027/da.pdf',
          size: 25_000_000,
        },
      ],
    },
    {
      tag_name: 'cat-2026',
      name: 'CAT Aptitude',
      published_at: '2026-01-01T00:00:00Z',
      prerelease: true,
      assets: [
        {
          name: 'aptitude-volume1.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/cat-2026/aptitude-volume1.pdf',
          size: 10_000_000,
        },
      ],
    },
    {
      tag_name: 'gateda2025',
      name: 'GATE DA 2025',
      published_at: '2024-10-13T13:37:47Z',
      prerelease: false,
      assets: [
        {
          name: 'da.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gateda2025/da.pdf',
          size: 12_000_000,
        },
      ],
    },
    {
      tag_name: 'gate-2027-common',
      name: 'GATE Overflow for Engineering Mathematics | GATE 2027',
      published_at: '2026-12-10T13:24:54Z',
      prerelease: true,
      assets: [
        {
          name: 'em.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gate-2027-common/em.pdf',
          size: 8_000_000,
        },
      ],
    },
    {
      tag_name: 'gate-2026-common',
      name: 'GATE Overflow for Engineering Mathematics and General Aptitude | GATE 2026',
      published_at: '2025-09-13T13:11:49Z',
      prerelease: true,
      assets: [
        {
          name: 'em.pdf',
          browser_download_url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gate-2026-common/em.pdf',
          size: 9_000_000,
        },
      ],
    },
  ];

  // CSE only: picks gatecse-2027 prerelease (Vol 1/2/3), hides DA, hides CAT, hides common EM, drops older gatecse-2026
  const cseOnly = selectBranchReleases(releasesWithPrerelease, 'CSE', undefined, false);
  assert.deepEqual(
    cseOnly.map((r) => r.tag),
    ['gatecse-2027'],
  );
  assert.deepEqual(
    cseOnly[0].assets.map((a) => a.name),
    ['filter1_volume1.pdf', 'filter1_volume2.pdf', 'filter1_volume3.pdf'],
  );
  assert.ok(cseOnly[0].assets.every((a) => a.preselected));

  // Non-CSE (e.g. DA): includes gateda-2027 + latest gate-2027-common (not old gate-2026-common)
  const daOnly = selectBranchReleases(releasesWithPrerelease, 'DA', undefined, false);
  assert.deepEqual(
    daOnly.map((r) => r.tag).sort(),
    ['gate-2027-common', 'gateda-2027'],
  );

  // Dual paper CSE + DA: includes both gatecse-2027 and gateda-2027 (not old gateda2025 or cat-2026)
  const cseDa = selectBranchReleases(releasesWithPrerelease, 'CSE', 'DA', false);
  assert.deepEqual(
    cseDa.map((r) => r.tag).sort(),
    ['gatecse-2027', 'gateda-2027'],
  );

  // OTHER branch still lists non-draft releases
  const other = selectBranchReleases(releasesWithPrerelease, 'OTHER', undefined, false);
  assert.ok(other.some((r) => r.tag === 'gatecse-2027'));
  assert.ok(other.some((r) => r.tag === 'gateda-2027'));
});

test('selectBranchReleases picks latest edition per branch and respects questions-only toggle', () => {
  const cseOnly = selectBranchReleases(FAKE_RELEASES, 'CSE', undefined, false);
  assert.ok(cseOnly.every((r) => r.tag !== 'gatecse-2026'));
  assert.ok(cseOnly.every((r) => r.tag !== 'evil-release'));
  const cseRel = cseOnly.find((r) => r.tag === 'gatecse-2027')!;
  assert.equal(cseRel.assets.find((a) => a.name === 'filter1_volume1.pdf')?.preselected, true);
  assert.equal(cseRel.assets.find((a) => a.name === 'filter1_volume1_solutions.pdf')?.preselected, false);

  const cseWithSol = selectBranchReleases(FAKE_RELEASES, 'CSE', 'DA', true);
  const cseSolRel = cseWithSol.find((r) => r.tag === 'gatecse-2027')!;
  const daRel = cseWithSol.find((r) => r.tag === 'gateda-2027')!;
  assert.equal(cseSolRel.assets.find((a) => a.name === 'filter1_volume1_solutions.pdf')?.preselected, true);
  assert.equal(daRel.assets.find((a) => a.name === 'da.pdf')?.preselected, true);
});

test('fetchGoPdfReleases caches metadata for 6h and bypasses cache on forceRefresh', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-pyq-fetch-'));
  const prevDir = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  let calls = 0;
  const mockFetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify(FAKE_RELEASES), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  try {
    const first = await fetchGoPdfReleases({ primaryBranch: 'CSE', fetchImpl: mockFetch });
    assert.equal(first.source, 'live');
    assert.equal(calls, 1);

    const second = await fetchGoPdfReleases({ primaryBranch: 'CSE', fetchImpl: mockFetch });
    assert.equal(second.source, 'cache');
    assert.equal(calls, 1);

    const forced = await fetchGoPdfReleases({
      primaryBranch: 'CSE',
      forceRefresh: true,
      fetchImpl: mockFetch,
    });
    assert.equal(forced.source, 'live');
    assert.equal(calls, 2);
  } finally {
    if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stageGoPdfDownloads verifies %PDF- magic bytes and SHA-256, swaps atomically, and clears safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-pyq-swap-'));
  const prevDir = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  try {
    // Seed an older release file to verify atomic swap cleanup
    const pdfsDir = getPyqPdfsDir();
    fs.mkdirSync(pdfsDir, { recursive: true });
    fs.writeFileSync(path.join(pdfsDir, 'gatecse-2026__old.pdf'), '%PDF-1.4 old');
    fs.writeFileSync(path.join(pdfsDir, 'gateda-2027__keep.pdf'), '%PDF-1.4 da');

    const validPdfBytes = Buffer.from('%PDF-1.4 synthetic test content\n%%EOF\n');
    const validSha = crypto.createHash('sha256').update(validPdfBytes).digest('hex');

    // Reject bad magic bytes
    await assert.rejects(
      () =>
        stageGoPdfDownloads(
          [
            {
              releaseTag: 'gatecse-2027',
              name: 'bad.pdf',
              url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/bad.pdf',
            },
          ],
          {
            fetchImpl: (async () =>
              new Response('not a pdf', { status: 200 })) as unknown as typeof fetch,
          },
        ),
      /magic-byte/,
    );

    // Reject bad SHA-256
    await assert.rejects(
      () =>
        stageGoPdfDownloads(
          [
            {
              releaseTag: 'gatecse-2027',
              name: 'vol1.pdf',
              url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/vol1.pdf',
              digest: `sha256:${'0'.repeat(64)}`,
            },
          ],
          {
            fetchImpl: (async () =>
              new Response(validPdfBytes, { status: 200 })) as unknown as typeof fetch,
          },
        ),
      /SHA-256 mismatch/,
    );

    // Reject malformed digest format instead of skipping verification
    await assert.rejects(
      () =>
        stageGoPdfDownloads(
          [
            {
              releaseTag: 'gatecse-2027',
              name: 'vol1.pdf',
              url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/vol1.pdf',
              digest: 'sha256:short',
            },
          ],
          {
            fetchImpl: (async () =>
              new Response(validPdfBytes, { status: 200 })) as unknown as typeof fetch,
          },
        ),
      /invalid SHA-256 digest format/,
    );

    // Preserve sibling PDF from the same releaseTag when re-fetching a subset
    fs.writeFileSync(path.join(pdfsDir, 'gatecse-2027__vol2.pdf'), '%PDF-1.4 vol2');

    // discardStagedPdfDownloads cleans up temp file and preserves existing releases
    const stagedRollback = await stageGoPdfDownloads(
      [
        {
          releaseTag: 'gatecse-2027',
          name: 'rollback.pdf',
          url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/rollback.pdf',
          sizeBytes: validPdfBytes.byteLength,
          digest: `sha256:${validSha}`,
        },
      ],
      {
        fetchImpl: (async () =>
          new Response(validPdfBytes, { status: 200 })) as unknown as typeof fetch,
      },
    );
    assert.equal(fs.existsSync(stagedRollback[0].tmpPath), true);
    discardStagedPdfDownloads(stagedRollback, 'index failed');
    assert.equal(fs.existsSync(stagedRollback[0].tmpPath), false);
    assert.equal(fs.existsSync(path.join(pdfsDir, 'gatecse-2026__old.pdf')), true);
    assert.equal(getPyqFetchProgress().state, 'error');
    assert.equal(getPyqFetchProgress().error, 'index failed');

    // Accept valid PDF + matching SHA-256 and atomically remove older gatecse-2026 only
    const staged = await stageGoPdfDownloads(
      [
        {
          releaseTag: 'gatecse-2027',
          name: 'vol1.pdf',
          url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/vol1.pdf',
          sizeBytes: validPdfBytes.byteLength,
          digest: `sha256:${validSha}`,
        },
      ],
      {
        fetchImpl: (async () =>
          new Response(validPdfBytes, { status: 200 })) as unknown as typeof fetch,
      },
    );
    const removed = commitStagedPdfDownloads(staged);
    assert.deepEqual(removed, ['gatecse-2026__old.pdf']);
    assert.equal(fs.existsSync(path.join(pdfsDir, 'gatecse-2027__vol1.pdf')), true);
    assert.equal(fs.existsSync(path.join(pdfsDir, 'gatecse-2027__vol2.pdf')), true);
    assert.equal(fs.existsSync(path.join(pdfsDir, 'gateda-2027__keep.pdf')), true);

    // Clear downloaded PDFs leaves user db.json untouched
    const dbFile = path.join(tmpDir, 'db.json');
    fs.writeFileSync(dbFile, '{"kept":true}');
    const cleared = clearDownloadedPdfs();
    assert.equal(cleared.removedCount, 3);
    assert.equal(fs.readFileSync(dbFile, 'utf-8'), '{"kept":true}');
  } finally {
    if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitStagedPdfDownloads prunes superseded gate-YYYY-common editions and failed stream removes active tmp file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-pyq-common-'));
  const prevDir = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  try {
    const pdfsDir = getPyqPdfsDir();
    fs.mkdirSync(pdfsDir, { recursive: true });
    fs.writeFileSync(path.join(pdfsDir, 'gate-2026-common__em.pdf'), '%PDF-1.4 old');

    const validPdfBytes = Buffer.from('%PDF-1.4\ncommon\n%%EOF\n');
    const validSha = crypto.createHash('sha256').update(validPdfBytes).digest('hex');

    // Simulate stream failure mid-download -> active .tmp-* file must be deleted
    await assert.rejects(
      () =>
        stageGoPdfDownloads(
          [
            {
              releaseTag: 'gate-2027-common',
              name: 'em.pdf',
              url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gate-2027-common/em.pdf',
              sizeBytes: 1024,
            },
          ],
          {
            fetchImpl: (async () =>
              new Response(
                new ReadableStream({
                  start(controller) {
                    controller.enqueue(new Uint8Array(Buffer.from('%PDF-1.4')));
                    controller.error(new Error('network dropped'));
                  },
                }),
                { status: 200 },
              )) as unknown as typeof fetch,
          },
        ),
      /network dropped/i,
    );
    const leftoverTmps = fs.readdirSync(pdfsDir).filter((f) => f.startsWith('.tmp-'));
    assert.deepEqual(leftoverTmps, []);

    // Upgrading gate-2027-common removes gate-2026-common__em.pdf
    const staged = await stageGoPdfDownloads(
      [
        {
          releaseTag: 'gate-2027-common',
          name: 'em.pdf',
          url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gate-2027-common/em.pdf',
          sizeBytes: validPdfBytes.byteLength,
          digest: `sha256:${validSha}`,
        },
      ],
      {
        fetchImpl: (async () => new Response(validPdfBytes, { status: 200 })) as unknown as typeof fetch,
      },
    );
    const removed = commitStagedPdfDownloads(staged);
    assert.deepEqual(removed, ['gate-2026-common__em.pdf']);
    assert.equal(fs.existsSync(path.join(pdfsDir, 'gate-2027-common__em.pdf')), true);
  } finally {
    if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
