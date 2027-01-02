import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  PyqChapterCoverageSummary,
  PyqDifficulty,
  PyqPaperSummary,
  PyqQuestionType,
  PyqSeriesCollection,
  PyqSettings,
  PyqTestMode,
  PyqTestPreset,
  Subject,
} from '@shared/types';
import { createDefaultPyqSettingsValue } from '@shared/services/pyqShared';
import { api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import { ActionButton, FieldInput, InfoTip, PanelFrame, SurfaceCard } from '../ui';
import { YearMultiSelect } from './YearMultiSelect';
import { Check, Play, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react';

interface TestSummaryRow {
  id: string;
  title: string;
  mode: PyqTestMode;
  status: 'in_progress' | 'completed';
  durationMinutes: number;
  totalMarks: number;
  questionCount: number;
  answeredCount: number;
  score?: number;
  maxScore?: number;
  accuracyPct?: number;
  pendingSelfCheckCount?: number;
  completedAt?: string;
  startedAt: string;
}

export interface TestsHubPanelProps {
  subjects: Subject[];
  settings?: AppSettings;
  onUpdateSettings?: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onLaunchTest: (testId: string) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

const CUSTOM_COUNTS = [10, 20, 30, 45, 65];
const SERIES_COUNTS = [15, 30, 45, 60];

export const TestsHubPanel: React.FC<TestsHubPanelProps> = ({
  subjects,
  settings,
  onUpdateSettings,
  onLaunchTest,
  onNotify,
}) => {
  const [papers, setPapers] = useState<PyqPaperSummary[]>([]);
  const [includePartial, setIncludePartial] = useState(false);
  const [strictMode, setStrictMode] = useState(false);
  const [series, setSeries] = useState<PyqSeriesCollection[]>([]);
  const [history, setHistory] = useState<TestSummaryRow[]>([]);
  const [availableYears, setAvailableYears] = useState<number[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [presetBusy, setPresetBusy] = useState(false);
  const presetBusyRef = useRef(false);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  // Custom Mock state
  const [customTitle, setCustomTitle] = useState('');
  const [customCount, setCustomCount] = useState(20);
  const [customSubjects, setCustomSubjects] = useState<string[]>([]);
  const [customChapterId, setCustomChapterId] = useState('');
  const [customYears, setCustomYears] = useState<number[]>([]);
  const [customMarks, setCustomMarks] = useState<Array<1 | 2>>([]);
  const [customTypes, setCustomTypes] = useState<PyqQuestionType[]>([]);
  const [customOnlyKeyed, setCustomOnlyKeyed] = useState(false);
  const [customOnlyUnattempted, setCustomOnlyUnattempted] = useState(false);
  const [customOnlyWrong, setCustomOnlyWrong] = useState(false);
  const [customDifficulties, setCustomDifficulties] = useState<PyqDifficulty[]>([]);
  const [customFillUntagged, setCustomFillUntagged] = useState(true);
  const [customIncludeDescriptive, setCustomIncludeDescriptive] = useState(false);
  const [customUntimed, setCustomUntimed] = useState(false);
  const [customEnsureChapters, setCustomEnsureChapters] = useState(true);
  const [presetName, setPresetName] = useState('');

  const pyqSettings = settings?.pyqSettings ?? createDefaultPyqSettingsValue();
  const customPresets = pyqSettings.customPresets ?? [];
  const singleSelectedSubject =
    customSubjects.length === 1 ? subjects.find((s) => s.id === customSubjects[0]) : undefined;
  const canEnsureCustomChapters =
    customSubjects.length >= 1 && !(singleSelectedSubject && customChapterId);

  // Multi-Subject Series builder state
  const [seriesName, setSeriesName] = useState('');
  const [seriesSubjects, setSeriesSubjects] = useState<string[]>([]);
  const [seriesQPerPaper, setSeriesQPerPaper] = useState(30);
  const [seriesPaperCount, setSeriesPaperCount] = useState(3);
  const [seriesOnlyKeyed, setSeriesOnlyKeyed] = useState(true);
  const [seriesEnsureChapters, setSeriesEnsureChapters] = useState(true);

  const loadAll = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    try {
      const [pRes, sRes, tRes, tagRes] = await Promise.all([
        api.get<{ papers: PyqPaperSummary[] }>(`/pyq/papers?includePartial=${includePartial ? '1' : '0'}`, { signal: controller.signal }),
        api.get<{ series: PyqSeriesCollection[] }>('/pyq/series', { signal: controller.signal }),
        api.get<{ tests: TestSummaryRow[] }>('/pyq/tests', { signal: controller.signal }),
        api.get<{ years?: number[] }>('/pyq/tags', { signal: controller.signal }),
      ]);
      if (controller.signal.aborted || seq !== loadSeqRef.current) return;
      setPapers(pRes.papers ?? []);
      setSeries(sRes.series ?? []);
      setHistory(tRes.tests ?? []);
      setAvailableYears(tagRes.years ?? []);
    } catch {
      // ignore if index missing or aborted
    }
  }, [includePartial]);

  useEffect(() => {
    void loadAll();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadAll]);

  const startRegularMock = async (paperId: string) => {
    setBusy(`paper:${paperId}`);
    try {
      const t = await api.post<{ id: string }>('/pyq/tests', {
        mode: 'regular_mock',
        paperId,
        strictMode,
      });
      onLaunchTest(t.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not start mock.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const startCustomMock = async () => {
    setBusy('custom');
    try {
      const t = await api.post<{ id: string; chapterCoverage?: PyqChapterCoverageSummary }>('/pyq/tests', {
        mode: 'custom_mock',
        title: customTitle.trim() || undefined,
        count: customCount,
        subjectIds: customSubjects.length ? customSubjects : undefined,
        chapterIds: singleSelectedSubject && customChapterId ? [customChapterId] : undefined,
        years: customYears.length ? customYears : undefined,
        marks: customMarks.length ? customMarks : undefined,
        questionTypes: customTypes.length ? customTypes : undefined,
        onlyKeyed: customOnlyKeyed,
        onlyUnattempted: customOnlyUnattempted,
        onlyWrong: customOnlyWrong,
        difficulties: customDifficulties.length ? customDifficulties : undefined,
        fillUntaggedOnShortfall: customDifficulties.length > 0 ? customFillUntagged : false,
        includeDescriptive: customIncludeDescriptive,
        untimed: customUntimed,
        ensureChapterCoverage: canEnsureCustomChapters ? customEnsureChapters : false,
      });
      if (t.chapterCoverage && t.chapterCoverage.coveredChapters < t.chapterCoverage.totalChapters) {
        const emptyCount = t.chapterCoverage.totalChapters - t.chapterCoverage.eligibleChapters;
        const overflowCount = t.chapterCoverage.eligibleChapters - t.chapterCoverage.coveredChapters;
        const reasons: string[] = [];
        if (emptyCount > 0) reasons.push(`${emptyCount} with no matching Qs`);
        if (overflowCount > 0) reasons.push(`${overflowCount} omitted due to count`);
        onNotify(
          `Covered ${t.chapterCoverage.coveredChapters}/${t.chapterCoverage.totalChapters} chapters (${reasons.join(', ')}).`,
          'amber',
        );
      }
      onLaunchTest(t.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No matching questions found.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleSavePreset = async () => {
    if (!onUpdateSettings || presetBusyRef.current) return;
    const name = presetName.trim() || customTitle.trim() || `${customCount}Q Custom Preset`;
    const preset: PyqTestPreset = {
      id: `preset-${Date.now().toString(36)}`,
      name,
      count: customCount,
      ...(customSubjects.length ? { subjectIds: customSubjects } : {}),
      ...(singleSelectedSubject && customChapterId ? { chapterIds: [customChapterId] } : {}),
      ...(customTypes.length ? { questionTypes: customTypes } : {}),
      ...(customYears.length ? { years: customYears } : {}),
      ...(customMarks.length ? { marks: customMarks } : {}),
      ...(customDifficulties.length ? { difficulties: customDifficulties } : {}),
      fillUntaggedOnShortfall: customDifficulties.length > 0 ? customFillUntagged : false,
      includeDescriptive: customIncludeDescriptive,
      onlyUnattempted: customOnlyUnattempted,
      onlyWrong: customOnlyWrong,
      onlyKeyed: customOnlyKeyed,
      untimed: customUntimed,
      ensureChapterCoverage: customEnsureChapters,
    };
    presetBusyRef.current = true;
    setPresetBusy(true);
    try {
      const ok = await onUpdateSettings({
        pyqSettings: {
          customPresets: [...customPresets, preset],
        } as PyqSettings,
      });
      if (ok === false) return;
      setPresetName('');
      onNotify(`Saved preset "${name}".`, 'olive');
    } finally {
      presetBusyRef.current = false;
      setPresetBusy(false);
    }
  };

  const handleLoadPreset = (p: PyqTestPreset) => {
    setCustomTitle(p.name);
    setCustomCount(p.count);
    setCustomSubjects(p.subjectIds ?? []);
    setCustomChapterId(p.chapterIds?.[0] ?? '');
    setCustomTypes(p.questionTypes ?? []);
    setCustomYears(p.years ?? []);
    setCustomMarks(p.marks ?? []);
    setCustomDifficulties(p.difficulties ?? []);
    setCustomFillUntagged(p.fillUntaggedOnShortfall ?? true);
    setCustomIncludeDescriptive(Boolean(p.includeDescriptive));
    setCustomOnlyUnattempted(Boolean(p.onlyUnattempted));
    setCustomOnlyWrong(Boolean(p.onlyWrong));
    setCustomOnlyKeyed(Boolean(p.onlyKeyed));
    setCustomUntimed(Boolean(p.untimed));
    setCustomEnsureChapters(p.ensureChapterCoverage ?? true);
    onNotify(`Loaded preset "${p.name}".`, 'cobalt');
  };

  const handleDeletePreset = async (id: string) => {
    if (!onUpdateSettings || presetBusyRef.current) return;
    presetBusyRef.current = true;
    setPresetBusy(true);
    try {
      const ok = await onUpdateSettings({
        pyqSettings: {
          customPresets: customPresets.filter((p) => p.id !== id),
        } as PyqSettings,
      });
      if (ok === false) return;
      onNotify('Deleted custom mock preset.', 'cobalt');
    } finally {
      presetBusyRef.current = false;
      setPresetBusy(false);
    }
  };

  const handleCreateSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    if (seriesSubjects.length === 0) {
      onNotify('Select at least one subject for the test series.', 'amber');
      return;
    }
    setBusy('series-create');
    try {
      const created = await api.post<PyqSeriesCollection>('/pyq/series', {
        name: seriesName.trim() || `${seriesSubjects.length}-Subject Series`,
        subjectIds: seriesSubjects,
        questionsPerPaper: seriesQPerPaper,
        paperCount: seriesPaperCount,
        onlyKeyed: seriesOnlyKeyed,
        ensureChapterCoverage: seriesEnsureChapters,
      });
      setSeriesName('');
      await loadAll();
      if (
        created.chapterCoverage &&
        created.chapterCoverage.coveredChapters < created.chapterCoverage.totalChapters
      ) {
        const emptyCount = created.chapterCoverage.totalChapters - created.chapterCoverage.eligibleChapters;
        const overflowCount = created.chapterCoverage.eligibleChapters - created.chapterCoverage.coveredChapters;
        const reasons: string[] = [];
        if (emptyCount > 0) reasons.push(`${emptyCount} with no matching Qs`);
        if (overflowCount > 0) reasons.push(`${overflowCount} omitted due to count`);
        onNotify(
          `Created series (covered ${created.chapterCoverage.coveredChapters}/${created.chapterCoverage.totalChapters} chapters: ${reasons.join(', ')}).`,
          'amber',
        );
      } else {
        onNotify('Created non-overlapping multi-subject test series.', 'olive');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create series.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleStartSeriesPaper = async (seriesId: string, index: number) => {
    setBusy(`sp:${seriesId}:${index}`);
    try {
      const t = await api.post<{ id: string }>(`/pyq/series/${seriesId}/papers/${index}/start`, {});
      onLaunchTest(t.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed starting paper.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleRegenSeries = async (seriesId: string) => {
    setBusy(`regen:${seriesId}`);
    try {
      await api.post(`/pyq/series/${seriesId}/regenerate`, {});
      await loadAll();
      onNotify('Regenerated fresh papers (completed tests preserved in History).', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed regenerating series.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteSeries = async (seriesId: string) => {
    try {
      await api.delete(`/pyq/series/${seriesId}`);
      await loadAll();
      onNotify('Removed series collection.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'red');
    }
  };

  const handleRetakeWrong = async (testId: string) => {
    try {
      const t = await api.post<{ id: string }>(`/pyq/tests/${testId}/retake-wrong`, {});
      onLaunchTest(t.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Nothing to retake.', 'amber');
    }
  };

  const handleDeleteDraft = async (testId: string) => {
    try {
      await api.delete(`/pyq/tests/${testId}`);
      await loadAll();
      onNotify('Deleted abandoned draft.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cannot delete completed test.', 'red');
    }
  };

  const toggleArr = <T,>(arr: T[], val: T): T[] =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  return (
    <div className="flex-col gap-4">
      <div className="grid-2" style={{ gap: '14px' }}>
        {/* 1. Regular Mock Test */}
        <SurfaceCard
          code="MODE 01 // FULL PAPERS"
          title="Regular Mock Test"
          status="cobalt"
          headerRight={
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={includePartial}
                  onClick={() => setIncludePartial((v) => !v)}
                >
                  {includePartial && <Check size={11} />} Older/partial
                </button>
                <InfoTip
                  align="end"
                  label="About Older/partial papers"
                  text="Include older or incomplete papers with fewer than 50 indexed questions."
                />
              </span>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={strictMode}
                  onClick={() => setStrictMode((v) => !v)}
                >
                  {strictMode && <Check size={11} />} Strict (no pause)
                </button>
                <InfoTip
                  align="end"
                  label="About Strict mode"
                  text="Disables pausing and stops auto-pause when switching tabs."
                />
              </span>
            </div>
          }
        >
          {papers.length === 0 ? (
            <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>
              No ≥50-question papers indexed yet. Toggle &ldquo;Older/partial&rdquo; or fetch official PDFs in Settings → PYQ Library.
            </span>
          ) : (
            <div style={{ position: 'relative', flex: 1, minHeight: '280px' }}>
              <div
                className="flex-col gap-2"
                style={{ position: 'absolute', inset: 0, overflowY: 'auto', paddingRight: '4px' }}
              >
                {papers.map((p) => (
                  <PanelFrame key={p.id} padding="sm" className="flex-between gap-2">
                    <div style={{ minWidth: 0 }}>
                      <div className="font-mono-tech text-bright" style={{ fontSize: '12.5px', fontWeight: 700 }}>
                        {p.title}
                      </div>
                      <div className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                        {p.totalQuestions} Qs · {p.totalMarks} marks · {p.recommendedMinutes}m · {p.keyedCount} keyed
                        {p.isPartial && ' · Partial'}
                      </div>
                    </div>
                    <ActionButton
                      size="sm"
                      variant="primary"
                      disabled={busy === `paper:${p.id}`}
                      onClick={() => void startRegularMock(p.id)}
                    >
                      <Play size={11} /> Start
                    </ActionButton>
                  </PanelFrame>
                ))}
              </div>
            </div>
          )}
        </SurfaceCard>

        {/* 2. Custom Mock Test */}
        <SurfaceCard
          code="MODE 02 // CUSTOM DRILL"
          title="Custom Mock Test"
          status="amber"
          headerRight={
            <span className="badge badge-neutral tabular-nums">
              {customUntimed ? 'Untimed' : `~${Math.round(customCount * 1.5 * 1.8)}m est.`}
            </span>
          }
        >
          <FieldInput
            label="Custom title (optional)"
            placeholder="e.g. Weekend DBMS + OS Sprint"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
          />

          <div className="flex-col gap-2">
            <span className="section-label-muted" style={{ fontSize: '11px' }}>QUESTION COUNT</span>
            <div className="flex-row gap-2 flex-wrap">
              {CUSTOM_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="declutter-chip tabular-nums"
                  aria-pressed={customCount === n}
                  onClick={() => setCustomCount(n)}
                >
                  {n} Qs
                </button>
              ))}
            </div>
          </div>

          <div className="flex-col gap-2">
            <span className="section-label-muted" style={{ fontSize: '11px' }}>
              SUBJECTS ({customSubjects.length === 0 ? 'ALL' : customSubjects.length})
            </span>
            <div className="flex-row gap-1 flex-wrap">
              {subjects.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="declutter-chip"
                  aria-pressed={customSubjects.includes(s.id)}
                  onClick={() =>
                    setCustomSubjects((prev) => {
                      const next = toggleArr(prev, s.id);
                      if (next.length !== 1) setCustomChapterId('');
                      return next;
                    })
                  }
                >
                  {s.code}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            {singleSelectedSubject && (
              <select
                className="field-select"
                aria-label="Filter custom mock by chapter"
                style={{ flex: '1 1 160px' }}
                value={customChapterId}
                onChange={(e) => setCustomChapterId(e.target.value)}
              >
                <option value="">All {singleSelectedSubject.code} chapters</option>
                {singleSelectedSubject.chapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.title}
                  </option>
                ))}
              </select>
            )}
            <YearMultiSelect
              availableYears={availableYears}
              selectedYears={customYears}
              ariaLabel="Filter custom mock by years"
              onChange={setCustomYears}
            />
            {([1, 2] as const).map((m) => (
              <button
                key={m}
                type="button"
                className="declutter-chip tabular-nums"
                aria-pressed={customMarks.includes(m)}
                onClick={() => setCustomMarks((prev) => toggleArr(prev, m))}
              >
                {m}M
              </button>
            ))}
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={customUntimed}
                onClick={() => setCustomUntimed((v) => !v)}
              >
                {customUntimed && <Check size={11} />} Untimed
              </button>
              <InfoTip
                align="end"
                label="About Untimed mode"
                text="Counts elapsed time upward with no countdown limit."
              />
            </span>
            {canEnsureCustomChapters && (
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={customEnsureChapters}
                  onClick={() => setCustomEnsureChapters((v) => !v)}
                >
                  {customEnsureChapters && <Check size={11} />} Every chapter
                </button>
                <InfoTip
                  align="end"
                  label="About Every chapter coverage"
                  text="Guarantees 1 question per eligible chapter first, then balances remaining slots round-robin across chapters (and Unassigned / General) before shuffling order."
                />
              </span>
            )}
          </div>

          <div className="flex-row gap-1 flex-wrap">
            {(['MCQ', 'MSQ', 'NAT'] as PyqQuestionType[]).map((qt) => (
              <button
                key={qt}
                type="button"
                className="declutter-chip"
                aria-pressed={customTypes.includes(qt)}
                onClick={() => setCustomTypes((prev) => toggleArr(prev, qt))}
              >
                {qt}
              </button>
            ))}
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={customOnlyKeyed}
                onClick={() => setCustomOnlyKeyed((v) => !v)}
              >
                Keyed only
              </button>
              <InfoTip
                label="About Keyed only"
                text="Only pull questions that have an extracted or verified answer key."
              />
            </span>
            <button
              type="button"
              className="declutter-chip"
              aria-pressed={customOnlyUnattempted}
              onClick={() => setCustomOnlyUnattempted((v) => !v)}
            >
              Unattempted
            </button>
            <button
              type="button"
              className="declutter-chip"
              aria-pressed={customOnlyWrong}
              onClick={() => setCustomOnlyWrong((v) => !v)}
            >
              Wrong only
            </button>
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={customIncludeDescriptive}
                onClick={() => setCustomIncludeDescriptive((v) => !v)}
              >
                Include descriptive
              </button>
              <InfoTip
                align="end"
                label="About Include descriptive"
                text="Also include older subjective/essay GATE questions (1987–2002)."
              />
            </span>
          </div>

          <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
            <span className="section-label-muted" style={{ fontSize: '11px', marginRight: '2px' }}>
              DIFFICULTY:
            </span>
            {(['easy', 'normal', 'difficult', 'untagged'] as PyqDifficulty[]).map((d) => (
              <button
                key={d}
                type="button"
                className="declutter-chip"
                aria-pressed={customDifficulties.includes(d)}
                onClick={() => setCustomDifficulties((prev) => toggleArr(prev, d))}
              >
                {d[0].toUpperCase() + d.slice(1)}
              </button>
            ))}
            {customDifficulties.length > 0 && !customDifficulties.includes('untagged') && (
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={customFillUntagged}
                  onClick={() => setCustomFillUntagged((v) => !v)}
                >
                  {customFillUntagged && <Check size={11} />} Fill w/ untagged if short
                </button>
                <InfoTip
                  align="end"
                  label="About Fill w/ untagged"
                  text="If too few questions match the chosen difficulty, top up with untagged questions."
                />
              </span>
            )}
          </div>

          {onUpdateSettings && (
            <div className="flex-col gap-2" style={{ paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                <input
                  className="field-input"
                  style={{ flex: '1 1 160px', padding: '4px 8px', fontSize: '11.5px' }}
                  placeholder="Preset name…"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                />
                <ActionButton size="sm" variant="ghost" disabled={presetBusy} onClick={() => void handleSavePreset()}>
                  <Save size={11} /> Save Preset
                </ActionButton>
              </div>
              {customPresets.length > 0 && (
                <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
                  <span className="section-label-muted" style={{ fontSize: '11px' }}>PRESETS:</span>
                  {customPresets.map((p) => (
                    <span
                      key={p.id}
                      className="flex-row"
                      style={{
                        alignItems: 'center',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 'var(--radius-panel)',
                        padding: '2px 6px',
                        gap: '4px',
                        fontSize: '11px',
                      }}
                    >
                      <button
                        type="button"
                        className="font-mono-tech"
                        style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', padding: 0, fontSize: '11px' }}
                        onClick={() => handleLoadPreset(p)}
                      >
                        {p.name} ({p.count}Q)
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete preset ${p.name}`}
                        disabled={presetBusy}
                        style={{ background: 'transparent', border: 'none', color: 'var(--text-tertiary)', cursor: presetBusy ? 'not-allowed' : 'pointer', opacity: presetBusy ? 0.5 : 1, padding: 0, display: 'flex' }}
                        onClick={() => void handleDeletePreset(p.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <ActionButton
            variant="primary"
            disabled={busy === 'custom'}
            onClick={() => void startCustomMock()}
          >
            <Play size={12} /> Start {customCount}-Q Custom Mock
          </ActionButton>
        </SurfaceCard>
      </div>

      {/* 3. Multi-Subject Test Series */}
      <SurfaceCard
        code="MODE 03 // NON-OVERLAPPING SERIES"
        title={`Subject Test Series (${series.length})`}
        status="olive"
      >
        <form onSubmit={(e) => void handleCreateSeries(e)} className="flex-col gap-3">
          <div className="grid-3" style={{ gap: '10px', alignItems: 'end' }}>
            <FieldInput
              label="Series name"
              placeholder="e.g. OS + DBMS Revision Series"
              value={seriesName}
              onChange={(e) => setSeriesName(e.target.value)}
            />
            <FieldInput
              label="Questions per paper"
              type="number"
              min={5}
              max={100}
              value={String(seriesQPerPaper)}
              onChange={(e) => setSeriesQPerPaper(Math.max(5, Math.min(100, Number(e.target.value) || 15)))}
            />
            <FieldInput
              label="Number of papers (1–10)"
              type="number"
              min={1}
              max={10}
              value={String(seriesPaperCount)}
              onChange={(e) => setSeriesPaperCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
            />
          </div>

          <div className="flex-between flex-wrap gap-2">
            <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
              {SERIES_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="declutter-chip tabular-nums"
                  aria-pressed={seriesQPerPaper === n}
                  onClick={() => setSeriesQPerPaper(n)}
                >
                  {n}Q
                </button>
              ))}
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={seriesSubjects.length === subjects.length && subjects.length > 0}
                onClick={() =>
                  setSeriesSubjects(
                    seriesSubjects.length === subjects.length ? [] : subjects.map((s) => s.id),
                  )
                }
              >
                ALL Subjects
              </button>
              {subjects.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="declutter-chip"
                  aria-pressed={seriesSubjects.includes(s.id)}
                  onClick={() => setSeriesSubjects((prev) => toggleArr(prev, s.id))}
                >
                  {s.code}
                </button>
              ))}
            </div>
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              {seriesSubjects.length >= 1 && (
                <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                  <button
                    type="button"
                    className="declutter-chip"
                    aria-pressed={seriesEnsureChapters}
                    onClick={() => setSeriesEnsureChapters((v) => !v)}
                  >
                    {seriesEnsureChapters && <Check size={11} />} Every chapter
                  </button>
                  <InfoTip
                    align="end"
                    label="About Every chapter coverage"
                    text="Balances every paper round-robin across eligible chapters (and Unassigned / General), dealing scarce chapters 1-per-paper globally while keeping papers strictly non-overlapping."
                  />
                </span>
              )}
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={seriesOnlyKeyed}
                  onClick={() => setSeriesOnlyKeyed((v) => !v)}
                >
                  {seriesOnlyKeyed && <Check size={11} />} Keyed
                </button>
                <InfoTip
                  align="end"
                  label="About Keyed filter"
                  text="Only pull questions that have an extracted or verified answer key."
                />
              </span>
              <ActionButton type="submit" size="sm" variant="primary" status="olive" disabled={busy === 'series-create'}>
                Create Series
              </ActionButton>
            </div>
          </div>
        </form>

        {series.length > 0 && (
          <div className="flex-col gap-3" style={{ paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
            {series.map((s) => (
              <PanelFrame key={s.id} padding="sm" className="flex-col gap-2">
                <div className="flex-between flex-wrap gap-2">
                  <div>
                    <strong className="font-mono-tech" style={{ fontSize: '13px' }}>{s.name}</strong>
                    <div className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                      {s.questionsPerPaper} Qs/paper · {s.papers.length} papers · {s.subjectIds.length} subject(s)
                      {s.ensureChapterCoverage && s.chapterCoverage
                        ? ` · ${s.chapterCoverage.coveredChapters}/${s.chapterCoverage.totalChapters} ch`
                        : s.ensureChapterCoverage
                          ? ' · Every chapter'
                          : ''}
                    </div>
                  </div>
                  <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                    <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        disabled={busy === `regen:${s.id}`}
                        onClick={() => void handleRegenSeries(s.id)}
                      >
                        <RefreshCw size={11} /> Regenerate
                      </ActionButton>
                      <InfoTip
                        align="end"
                        label="About Regenerate series"
                        text="Builds fresh non-overlapping papers while keeping completed attempts in History."
                      />
                    </span>
                    <ActionButton size="sm" variant="ghost" aria-label={`Delete series ${s.name}`} onClick={() => void handleDeleteSeries(s.id)}>
                      <Trash2 size={11} />
                    </ActionButton>
                  </div>
                </div>
                <div className="flex-row gap-2 flex-wrap">
                  {s.papers.map((slot) => (
                    <button
                      key={slot.index}
                      type="button"
                      className="btn-rect"
                      disabled={busy === `sp:${s.id}:${slot.index}`}
                      onClick={() => void handleStartSeriesPaper(s.id, slot.index)}
                    >
                      {slot.label}
                      {slot.status === 'completed'
                        ? ` · ${slot.score}/${slot.maxScore}`
                        : slot.status === 'in_progress'
                          ? ' · Resume'
                          : ` (${slot.questionIds.length}Q)`}
                    </button>
                  ))}
                </div>
              </PanelFrame>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Active Drafts & History */}
      {history.length > 0 && (
        <SurfaceCard code="TEST HISTORY" title={`Attempts & Drafts (${history.length})`} status="cobalt">
          <PanelFrame padding="sm">
            <div className="ui-table-wrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th>Test</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="font-mono-tech" style={{ fontWeight: 700, fontSize: '12px' }}>
                          {row.title}
                        </div>
                        <div className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                          {formatLocalDateTime(row.completedAt ?? row.startedAt)} · {row.questionCount} Qs
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-neutral" style={{ fontSize: '11px' }}>
                          {row.mode.replace('_', ' ')}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${row.status === 'completed' ? 'badge-olive' : 'badge-amber'}`}>
                          {row.status === 'completed' ? 'Completed' : `In progress (${row.answeredCount}/${row.questionCount})`}
                        </span>
                      </td>
                      <td className="font-mono-tech tabular-nums" style={{ fontWeight: 700 }}>
                        {row.status === 'completed'
                          ? `${row.score}/${row.maxScore}${row.accuracyPct !== undefined ? ` (${row.accuracyPct}%)` : ''}`
                          : '—'}
                      </td>
                      <td>
                        <div className="flex-row gap-1">
                          <ActionButton size="sm" variant="primary" onClick={() => onLaunchTest(row.id)}>
                            {row.status === 'completed' ? 'Review' : 'Resume'}
                          </ActionButton>
                          {row.status === 'completed' ? (
                            <ActionButton size="sm" variant="ghost" title="Retake wrong/skipped" onClick={() => void handleRetakeWrong(row.id)}>
                              <RotateCcw size={11} />
                            </ActionButton>
                          ) : (
                            <ActionButton size="sm" variant="ghost" title="Delete draft" onClick={() => void handleDeleteDraft(row.id)}>
                              <Trash2 size={11} />
                            </ActionButton>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelFrame>
        </SurfaceCard>
      )}
    </div>
  );
};
