import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadExportedFn<T>(relPath: string, fnName: string): T {
  const src = readRepoFile(relPath);
  const transpiled = ts.transpileModule(src, {
    fileName: relPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };
  const stub = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === '__esModule') return true;
        return () => null;
      },
    },
  );
  const sandbox = {
    module: moduleObj,
    exports: exportsObj,
    require: () => stub,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Map,
    Set,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    Error,
    RegExp,
    URLSearchParams,
    AbortController,
  };
  vm.runInNewContext(transpiled, sandbox, { filename: relPath });
  const fn = (moduleObj.exports as Record<string, unknown>)[fnName];
  assert.equal(typeof fn, 'function', `Expected exported function ${fnName} in ${relPath}`);
  return fn as T;
}

// ---------------------------------------------------------------------------
// PyqTrackerView (CMP-C2-004 + key={activeTestId} companion for CMP-C5-001)
// ---------------------------------------------------------------------------

test('CMP-C2-004: handleSyncTargetsToIndex uses Promise.allSettled, refreshes on partial success, and clears only succeeded drafts', () => {
  const src = readRepoFile('src/components/PyqTrackerView.tsx');
  assert.match(src, /const results = await Promise\.allSettled\(/);
  assert.match(src, /succeededIds\.push\(mismatchedSubjects\[i\]\.id\)/);
  assert.match(src, /if \(succeededIds\.length > 0\)\s*\{\s*await Promise\.all\(\[onRefresh\(\), loadPyqIndexStats\(\)\]\);/);
  assert.match(src, /for \(const id of succeededIds\)\s*\{\s*if \(id in next\)\s*\{\s*delete next\[id\];/);
  assert.match(src, /Synced \$\{succeededIds\.length\} subject\(s\); \$\{failedCount\} failed/);
  assert.doesNotMatch(src, /handleSyncTargetsToIndex[\s\S]{0,600}setTargetDrafts\(\{\}\)/);
});

test('CMP-C5-001 (caller): PyqTrackerView keys PyqTestPlayer by activeTestId', () => {
  const src = readRepoFile('src/components/PyqTrackerView.tsx');
  assert.match(src, /<PyqTestPlayer[\s\S]{0,80}key=\{activeTestId\}/);
});

// ---------------------------------------------------------------------------
// PyqLibraryCard (CMP-C4-001 .. CMP-C4-005)
// ---------------------------------------------------------------------------

test('CMP-C4-001: Fetch, Re-index, and Clear PDF buttons share jobActive guard including serverJobActive', () => {
  const src = readRepoFile('src/components/settings/PyqLibraryCard.tsx');
  assert.match(
    src,
    /const serverJobActive =\s*progress\?\.state === 'downloading' \|\|\s*progress\?\.state === 'verifying' \|\|\s*progress\?\.state === 'indexing';/,
  );
  assert.match(src, /const jobActive = busy === 'fetch' \|\| busy === 'index' \|\| busy === 'clear' \|\| serverJobActive;/);
  assert.match(src, /const handleFetchSelected = async \(\) => \{\s*if \(jobActive\) return;/);
  assert.match(src, /const handleReindex = async \(\) => \{\s*if \(jobActive\) return;/);
  assert.match(src, /const handleClearPdfs = async \(\) => \{\s*if \(jobActive\) return;/);
  assert.match(src, /disabled=\{jobActive \|\| selectedVisibleCount === 0\}/);
  assert.match(src, /disabled=\{jobActive\}\s*onClick=\{\(\) => void handleReindex\(\)\}/);
  assert.match(src, /disabled=\{jobActive \|\| \(status\?\.overview\.fetchedPdfCount \?\? 0\) === 0\}/);
});

test('CMP-C4-002: duration uses draft state committed on blur/Enter and all pyqSettings patches send partial fields', () => {
  const src = readRepoFile('src/components/settings/PyqLibraryCard.tsx');
  assert.match(src, /const \[durationDraft, setDurationDraft\] = useState<string>/);
  assert.match(src, /const patchPyqSettings = useCallback\(\s*\(patch: Partial<PyqSettings>\) => onUpdateSettings\(\{ pyqSettings: patch as PyqSettings \}\)/);
  assert.match(src, /value=\{durationDraft\}/);
  assert.match(src, /onChange=\{\(e\) => setDurationDraft\(e\.target\.value\)\}/);
  assert.match(src, /onBlur=\{commitDurationDraft\}/);
  assert.match(src, /if \(e\.key === 'Enter'\) \{\s*e\.currentTarget\.blur\(\);/);
  assert.doesNotMatch(src, /\.\.\.pyqSettings/);
  for (const field of [
    'includeSolutionsPdfs',
    'dailyChallengeEnabled',
    'dailyChallengeMinutes',
    'dailyChallengeAutoPin',
    'dailyChallengeUntimed',
    'showQuarantinedGa',
  ]) {
    assert.match(src, new RegExp(`patchPyqSettings\\(\\{\\s*${field}:`));
  }
});

test('CMP-C4-003: release preselection, toggle, byte totals, fetch, and render all scope to MAX_VISIBLE_RELEASES', () => {
  const src = readRepoFile('src/components/settings/PyqLibraryCard.tsx');
  assert.match(src, /const MAX_VISIBLE_RELEASES = 12;/);
  assert.match(src, /const visibleReleases = releases\.slice\(0, MAX_VISIBLE_RELEASES\);/);
  assert.match(src, /for \(const r of list\.slice\(0, MAX_VISIBLE_RELEASES\)\)/);
  assert.match(src, /const handleToggleIncludeSolutions[\s\S]*?for \(const r of visibleReleases\)/);
  assert.match(src, /const handleFetchSelected[\s\S]*?for \(const r of visibleReleases\)/);
  assert.match(src, /const selectedTotalBytes = visibleReleases\.reduce\(/);
  assert.match(src, /\{visibleReleases\.map\(\(r\) =>/);
  assert.doesNotMatch(src, /releases\.slice\(0, 12\)\.map/);
  assert.match(src, /Selected: \{selectedVisibleCount\} asset\(s\)/);
});

test('CMP-C4-004: solutionsMatchesBranch rejects empty branchTags consistently for preselect and toggle', () => {
  const solutionsMatchesBranch = loadExportedFn<
    (branchTags: string[], primaryBranch: string, secondaryBranch: string) => boolean
  >('src/components/settings/PyqLibraryCard.tsx', 'solutionsMatchesBranch');

  assert.equal(solutionsMatchesBranch([], 'CSE', 'DA'), false);
  assert.equal(solutionsMatchesBranch([], 'OTHER', ''), false);
  assert.equal(solutionsMatchesBranch(['ME'], 'CSE', 'DA'), false);
  assert.equal(solutionsMatchesBranch(['CSE'], 'CSE', ''), true);
  assert.equal(solutionsMatchesBranch(['DA'], 'CSE', 'DA'), true);
  assert.equal(solutionsMatchesBranch([''], 'CSE', ''), false);

  const src = readRepoFile('src/components/settings/PyqLibraryCard.tsx');
  const matches = src.match(/solutionsMatchesBranch\(a\.branchTags, primaryBranch, secondaryBranch\)/g) ?? [];
  assert.equal(matches.length, 2);
  assert.doesNotMatch(src, /a\.branchTags\.length === 0 \|\|/);
});

test('CMP-C4-005: changing primaryBranch clears matching secondaryBranch', () => {
  const src = readRepoFile('src/components/settings/PyqLibraryCard.tsx');
  assert.match(
    src,
    /const next = e\.target\.value as GateBranchCode;\s*setPrimaryBranch\(next\);\s*if \(secondaryBranch === next\) setSecondaryBranch\(''\);/,
  );
});

// ---------------------------------------------------------------------------
// PyqTestPlayer (CMP-C5-001, CMP-C5-009)
// ---------------------------------------------------------------------------

test('CMP-C5-001: PyqTestPlayer resets test-scoped state and aborts stale requests on testId change', () => {
  const src = readRepoFile('src/components/pyq/PyqTestPlayer.tsx');
  assert.match(src, /const loadSeqRef = useRef\(0\);/);
  assert.match(src, /const seq = \+\+loadSeqRef\.current;/);
  assert.match(src, /const controller = new AbortController\(\);/);
  for (const resetLine of [
    'setPaused(false);',
    'setKeyDrafts({});',
    'setKeyTypes({});',
    'setKeyMarks({});',
    'setEditingKeyIds(new Set());',
    "setLastSavedLabel('');",
    'setBulkSaveOpen(false);',
    "setBulkListName('');",
    'setBulkBusy(false);',
    "setBulkError('');",
    'setConfirmSubmitOpen(false);',
    "setReviewTab('summary');",
    'setIdx(0);',
  ]) {
    assert.ok(src.includes(resetLine), `Missing state reset: ${resetLine}`);
  }
  assert.match(src, /api\.get<TestView>\(`\/pyq\/tests\/\$\{encodeURIComponent\(testId\)\}`, \{\s*signal: controller\.signal,\s*\}\)/);
  assert.match(src, /if \(controller\.signal\.aborted \|\| seq !== loadSeqRef\.current\) return;/);
  assert.match(src, /return \(\) => \{\s*controller\.abort\(\);\s*\};/);
  assert.match(src, /<PdfQuestionCanvas[\s\S]{0,80}key=\{current\.questionId\}/);
});

test('CMP-C5-009: PyqTestPlayer.handleCreateListWithQuestion updates lists right after create POST', () => {
  const src = readRepoFile('src/components/pyq/PyqTestPlayer.tsx');
  const start = src.indexOf('const handleCreateListWithQuestion');
  assert.ok(start > -1);
  const block = src.slice(start, start + 600);
  const createdIdx = block.indexOf("api.post<{ list: { id: string; name: string }; lists: PyqListSummary[] }>(\n      '/pyq/lists'");
  const firstSetIdx = block.indexOf('setLists(created.lists);');
  const secondPostIdx = block.indexOf('/questions/');
  assert.ok(createdIdx > -1 && firstSetIdx > createdIdx && firstSetIdx < secondPostIdx);
});

// ---------------------------------------------------------------------------
// QuestionBankPanel (CMP-C5-002, CMP-C5-003, CMP-C5-008)
// ---------------------------------------------------------------------------

test('CMP-C5-002: QuestionBankPanel aborts superseded /pyq/questions requests and guards with sequence counter', () => {
  const src = readRepoFile('src/components/pyq/QuestionBankPanel.tsx');
  assert.match(src, /const requestSeqRef = useRef\(0\);/);
  assert.match(src, /const abortRef = useRef<AbortController \| null>\(null\);/);
  assert.match(src, /abortRef\.current\?\.abort\(\);/);
  assert.match(src, /const seq = \+\+requestSeqRef\.current;/);
  assert.match(src, /api\.get<\{ total: number; items: BankItem\[\] \}>\(`\/pyq\/questions\?\$\{params\.toString\(\)\}`, \{\s*signal: controller\.signal,\s*\}\)/);
  assert.match(src, /if \(controller\.signal\.aborted \|\| seq !== requestSeqRef\.current\) return;/);
  assert.match(src, /if \(!controller\.signal\.aborted && seq === requestSeqRef\.current\) \{\s*setLoading\(false\);\s*\}/);
});

test('CMP-C5-003: QuestionBankPanel clamps page when total drops below current page', () => {
  const src = readRepoFile('src/components/pyq/QuestionBankPanel.tsx');
  assert.match(src, /const PAGE_SIZE = 15;/);
  assert.match(
    src,
    /useEffect\(\(\) => \{\s*if \(loading\) return;\s*const maxPage = Math\.max\(1, Math\.ceil\(total \/ PAGE_SIZE\)\);\s*if \(page > maxPage\) setPage\(maxPage\);\s*\}, \[loading, total, page\]\);/,
  );
  assert.match(src, /const totalPages = Math\.max\(1, Math\.ceil\(total \/ PAGE_SIZE\)\);/);
});

test('CMP-C5-008: QuestionBankPanel.handleCreateListWithQuestion updates lists right after create POST', () => {
  const src = readRepoFile('src/components/pyq/QuestionBankPanel.tsx');
  const start = src.indexOf('const handleCreateListWithQuestion');
  assert.ok(start > -1);
  const block = src.slice(start, start + 600);
  const createIdx = block.indexOf("'/pyq/lists', { name }");
  const firstSetIdx = block.indexOf('setLists(created.lists);');
  const secondPostIdx = block.indexOf('/questions/');
  assert.ok(createIdx > -1 && firstSetIdx > createIdx && firstSetIdx < secondPostIdx);
});

// ---------------------------------------------------------------------------
// PdfQuestionCanvas (CMP-C5-004, CMP-C5-005, CMP-C5-006, CMP-C5-007)
// ---------------------------------------------------------------------------

test('CMP-C5-004: PdfQuestionCanvas cancels in-flight RenderTask and checks cancellation before painting', () => {
  const src = readRepoFile('src/components/pyq/PdfQuestionCanvas.tsx');
  assert.match(src, /const task = page\.render\(\{ canvasContext: offCtx, viewport \}\);/);
  assert.match(src, /opts\?\.onRenderTask\?\.\(task\);/);
  assert.match(src, /await task\.promise;/);
  assert.match(src, /if \(opts\?\.isCancelled\?\.\(\)\) return;/);
  const cancelCalls = src.match(/activeTask\?\.cancel\(\);/g) ?? [];
  assert.equal(cancelCalls.length, 2, 'Expected cancel() in both inline and modal effect cleanups');
});

test('CMP-C5-005: clampPdfPage bounds modal page to [1, numPages] and buttons disable at boundaries', () => {
  const clampPdfPage = loadExportedFn<(page: number, numPages: number | null) => number>(
    'src/components/pyq/PdfQuestionCanvas.tsx',
    'clampPdfPage',
  );

  assert.equal(clampPdfPage(0, 5), 1);
  assert.equal(clampPdfPage(-3, 5), 1);
  assert.equal(clampPdfPage(1, 5), 1);
  assert.equal(clampPdfPage(3, 5), 3);
  assert.equal(clampPdfPage(6, 5), 5);
  assert.equal(clampPdfPage(99, 5), 5);
  assert.equal(clampPdfPage(0, null), 1);
  assert.equal(clampPdfPage(7, null), 7);

  const src = readRepoFile('src/components/pyq/PdfQuestionCanvas.tsx');
  assert.doesNotMatch(src, /setPageOffset/);
  assert.match(src, /disabled=\{basePage <= 1\}/);
  assert.match(src, /disabled=\{numPages !== null && basePage >= numPages\}/);
  assert.match(src, /disabled=\{modalPage <= 1\}/);
  assert.match(src, /disabled=\{numPages !== null && modalPage >= numPages\}/);
  assert.match(src, /title=\{`PDF Page \$\{modalPage\}`\}/);
});

test('CMP-C5-006: inline loading placeholder renders on loading rather than unreachable loading && !visible', () => {
  const src = readRepoFile('src/components/pyq/PdfQuestionCanvas.tsx');
  assert.doesNotMatch(src, /loading && !visible/);
  assert.match(src, /\{loading && \(\s*<span className="font-mono-tech text-dim"/);
});

test('CMP-C5-007: Full Page modal tracks and displays separate modalError state without overwriting inline error', () => {
  const src = readRepoFile('src/components/pyq/PdfQuestionCanvas.tsx');
  assert.match(src, /const \[modalError, setModalError\] = useState<string \| null>\(null\);/);
  assert.match(src, /setModalError\(err instanceof Error \? err\.message : 'Could not render page\.'\);/);
  assert.match(src, /\{modalError \? \(\s*<div className="ui-alert ui-alert-danger"/);
  const modalIdx = src.indexOf('<Modal');
  assert.ok(modalIdx > -1);
  assert.ok(src.indexOf('modalError', modalIdx) > modalIdx);
});

// ---------------------------------------------------------------------------
// TestsHubPanel (CMP-C6-001, CMP-C6-006, CMP-C6-007)
// ---------------------------------------------------------------------------

test('CMP-C6-001: TestsHubPanel checks boolean return value of onUpdateSettings before clearing/toasting presets', () => {
  const src = readRepoFile('src/components/pyq/TestsHubPanel.tsx');
  const saveStart = src.indexOf('const handleSavePreset');
  const delStart = src.indexOf('const handleDeletePreset');
  assert.ok(saveStart > -1 && delStart > saveStart);

  const saveBlock = src.slice(saveStart, delStart);
  assert.match(saveBlock, /const ok = await onUpdateSettings\(/);
  assert.match(saveBlock, /if \(ok === false\) return;\s*setPresetName\(''\);/);

  const delBlock = src.slice(delStart, delStart + 600);
  assert.match(delBlock, /const ok = await onUpdateSettings\(/);
  assert.match(delBlock, /if \(ok === false\) return;\s*onNotify\('Deleted custom mock preset\.'/);
});

test('CMP-C6-006: TestsHubPanel.loadAll uses AbortController and sequence guard', () => {
  const src = readRepoFile('src/components/pyq/TestsHubPanel.tsx');
  assert.match(src, /const loadSeqRef = useRef\(0\);/);
  assert.match(src, /const loadAbortRef = useRef<AbortController \| null>\(null\);/);
  assert.match(src, /loadAbortRef\.current\?\.abort\(\);/);
  assert.match(src, /const seq = \+\+loadSeqRef\.current;/);
  const signalMatches = src.match(/\{ signal: controller\.signal \}/g) ?? [];
  assert.equal(signalMatches.length, 4, 'Expected AbortSignal on all 4 parallel loadAll requests');
  assert.match(src, /if \(controller\.signal\.aborted \|\| seq !== loadSeqRef\.current\) return;/);
});

test('CMP-C6-007: TestsHubPanel guards preset save/delete with presetBusyRef and disables preset controls', () => {
  const src = readRepoFile('src/components/pyq/TestsHubPanel.tsx');
  assert.match(src, /const \[presetBusy, setPresetBusy\] = useState\(false\);/);
  assert.match(src, /const presetBusyRef = useRef\(false\);/);
  assert.match(src, /if \(!onUpdateSettings \|\| presetBusyRef\.current\) return;/);
  assert.match(src, /disabled=\{presetBusy\} onClick=\{\(\) => void handleSavePreset\(\)\}/);
  assert.match(src, /aria-label=\{`Delete preset \$\{p\.name\}`\}\s*disabled=\{presetBusy\}/);
  assert.doesNotMatch(src, /\.\.\.pyqSettings/);
});

// ---------------------------------------------------------------------------
// TopicMappingModal (CMP-C6-002, CMP-C6-003, CMP-C6-005)
// ---------------------------------------------------------------------------

test('CMP-C6-002: TopicMappingModal preserves quarantined flag on Subject and Chapter remaps', () => {
  const src = readRepoFile('src/components/pyq/TopicMappingModal.tsx');
  const preservedMatches = src.match(/quarantined: t\.mapping\?\.quarantined \?\? Boolean\(t\.isQuarantinedGa\)/g) ?? [];
  assert.equal(preservedMatches.length, 2, 'Expected quarantined preservation in both Subject and Chapter handlers');
  assert.match(src, /quarantined: Boolean\(patch\.quarantined\)/);
});

test('CMP-C6-003: TopicMappingModal tracks in-flight saves in a Set<string>', () => {
  const src = readRepoFile('src/components/pyq/TopicMappingModal.tsx');
  assert.match(src, /const \[savingSlugs, setSavingSlugs\] = useState<Set<string>>\(\(\) => new Set\(\)\);/);
  assert.match(src, /setSavingSlugs\(\(prev\) => new Set\(prev\)\.add\(slug\)\);/);
  assert.match(src, /next\.delete\(slug\);/);
  assert.match(src, /disabled=\{savingSlugs\.has\(t\.slug\)\}/);
  assert.match(src, /disabled=\{savingSlugs\.has\(t\.slug\) \|\| !subj\}/);
  assert.doesNotMatch(src, /\bsavingSlug\b/);
});

test('CMP-C6-005: TopicMappingModal cancels /pyq/topics fetch on close or reopen', () => {
  const src = readRepoFile('src/components/pyq/TopicMappingModal.tsx');
  assert.match(src, /let cancelled = false;\s*const controller = new AbortController\(\);/);
  assert.match(src, /api\s*\.get<\{ topics: TopicRow\[\] \}>\('\/pyq\/topics', \{ signal: controller\.signal \}\)/);
  assert.match(src, /if \(cancelled \|\| controller\.signal\.aborted\) return;/);
  assert.match(src, /if \(!cancelled && !controller\.signal\.aborted\) setLoading\(false\);/);
  assert.match(src, /return \(\) => \{\s*cancelled = true;\s*controller\.abort\(\);\s*\};/);
});
