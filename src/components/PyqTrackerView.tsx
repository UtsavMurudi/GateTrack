import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  GateGrindTestAttempt,
  ListPassRule,
  OverallMasterySummary,
  PyqDeepLink,
  PyqStatusResponse,
  PyqSubTab,
  Subject,
  SubjectPyqStat,
  SyncPreviewResult,
} from '@shared/types';
import { readBoolPref, writeBoolPref } from '@/utils/theme';
import { api } from '@/utils/api';
import { formatLocalDateTime, normalizeMatchText as normMatch } from '@/utils/format';
import { listsForSubject } from '@/utils/gategrind';
import {
  SurfaceCard,
  PanelFrame,
  StatusDot,
  ActionButton,
  OverflowMenu,
  ProgressRing,
} from './ui';
import { QuestionBankPanel } from './pyq/QuestionBankPanel';
import { TestsHubPanel } from './pyq/TestsHubPanel';
import { PyqTestPlayer } from './pyq/PyqTestPlayer';
import { DailyChallengePanel } from './pyq/DailyChallengePanel';
import { Check, ClipboardCheck, ExternalLink, Library, Plus, RefreshCw, Target, Upload } from 'lucide-react';

function formatLocalIndexTime(iso?: string): string {
  return formatLocalDateTime(iso, 'Not indexed yet');
}

function testsForSubject(
  subject: Subject,
  snapshot?: GateGrindProgressSnapshot
): GateGrindTestAttempt[] {
  if (!snapshot?.tests?.length) return [];
  const subjNorm = normMatch(subject.name);
  return snapshot.tests.filter((test) => {
    if (test.subjectId && test.subjectId === subject.id) return true;
    if (subjNorm && test.subjectName && normMatch(test.subjectName) === subjNorm) return true;
    return false;
  });
}

export interface PyqTrackerViewProps {
  subjects: Subject[];
  mastery: OverallMasterySummary;
  settings?: AppSettings;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  deepLink?: PyqDeepLink;
  onDeepLinkChange?: (next: PyqDeepLink) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefresh: () => Promise<void>;
  onOpenSyncModal: (initialTab?: 'preview' | 'paste' | 'json') => void;
  onOpenSyncPreview?: (preview: SyncPreviewResult) => void;
  onOpenAutoSync?: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PyqTrackerView: React.FC<PyqTrackerViewProps> = ({
  subjects,
  mastery,
  settings,
  gateGrindSnapshot,
  deepLink,
  onDeepLinkChange,
  onUpdateSettings,
  onRefresh,
  onOpenSyncModal,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<PyqSubTab>(
    deepLink?.subTab ?? (deepLink?.subjectId || deepLink?.search ? 'bank' : 'tracker'),
  );
  const [activeTestId, setActiveTestId] = useState<string | null>(deepLink?.testId ?? null);

  useEffect(() => {
    if (deepLink?.subTab) setSubTab(deepLink.subTab);
    else if (deepLink?.subjectId || deepLink?.search) setSubTab('bank');
  }, [deepLink?.subTab, deepLink?.subjectId, deepLink?.chapterId, deepLink?.search]);

  useEffect(() => {
    setActiveTestId(deepLink?.testId ?? null);
  }, [deepLink?.testId]);

  const changeSubTab = (tab: PyqSubTab) => {
    setSubTab(tab);
    setActiveTestId(null);
    onDeepLinkChange?.({ subTab: tab });
  };

  const launchTest = (id: string) => {
    setActiveTestId(id);
    onDeepLinkChange?.({ subTab, testId: id });
  };

  const exitTest = () => {
    setActiveTestId(null);
    onDeepLinkChange?.({ subTab });
  };
  const [targetDrafts, setTargetDrafts] = useState<Record<string, string>>({});
  const [solvedDrafts, setSolvedDrafts] = useState<Record<string, string>>({});
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [busyListIds, setBusyListIds] = useState<Set<string>>(() => new Set());
  const inFlightSubjectRef = useRef<Set<string>>(new Set());
  const inFlightListRef = useRef<Set<string>>(new Set());

  const startSubjectBusy = (id: string): boolean => {
    if (inFlightSubjectRef.current.has(id)) return false;
    inFlightSubjectRef.current.add(id);
    setBusyIds(new Set(inFlightSubjectRef.current));
    return true;
  };
  const endSubjectBusy = (id: string) => {
    inFlightSubjectRef.current.delete(id);
    setBusyIds(new Set(inFlightSubjectRef.current));
  };
  const startListBusy = (id: string): boolean => {
    if (inFlightListRef.current.has(id)) return false;
    inFlightListRef.current.add(id);
    setBusyListIds(new Set(inFlightListRef.current));
    return true;
  };
  const endListBusy = (id: string) => {
    inFlightListRef.current.delete(id);
    setBusyListIds(new Set(inFlightListRef.current));
  };
  const [curriculumStats, setCurriculumStats] = useState<Record<string, SubjectPyqStat>>({});
  const [pyqStatus, setPyqStatus] = useState<PyqStatusResponse | null>(null);
  const [syncingTargets, setSyncingTargets] = useState(false);
  const [showProgress, setShowProgress] = useState<boolean>(() =>
    readBoolPref('gcc-pyq-show-progress', true)
  );
  const [incompleteOnly, setIncompleteOnly] = useState<boolean>(() =>
    readBoolPref('gcc-pyq-incomplete-only', false)
  );
  const [tipDismissed, setTipDismissed] = useState<boolean>(() =>
    readBoolPref('gcc-pyq-tip-dismissed', false)
  );

  const loadPyqIndexStats = useCallback(async () => {
    try {
      const [statsRes, statusRes] = await Promise.all([
        api.get<{ stats: Record<string, SubjectPyqStat> }>('/pyq/curriculum-stats'),
        api.get<PyqStatusResponse>('/pyq/status'),
      ]);
      setCurriculumStats(statsRes.stats ?? {});
      setPyqStatus(statusRes);
    } catch {
      // Ignore offline status lookup errors
    }
  }, []);

  useEffect(() => {
    void loadPyqIndexStats();
  }, [loadPyqIndexStats, subjects]);

  const hasIndex = Boolean(pyqStatus?.overview.hasIndex);

  const mismatchedSubjects = hasIndex
    ? subjects.filter((s) => {
        const st = curriculumStats[s.id];
        return st !== undefined && st.total !== s.pyqTarget;
      })
    : [];

  const handleSyncTargetsToIndex = async () => {
    if (mismatchedSubjects.length === 0) {
      onNotify('All subject targets already match the indexed PDF counts.', 'olive');
      return;
    }
    setSyncingTargets(true);
    try {
      await Promise.all(
        mismatchedSubjects.map((s) => api.post(`/pyq/subjects/${encodeURIComponent(s.id)}/sync-target`, {})),
      );
      await Promise.all([onRefresh(), loadPyqIndexStats()]);
      setTargetDrafts({});
      onNotify(`Synced PYQ targets for ${mismatchedSubjects.length} subject(s) to indexed PDF counts.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed syncing targets to index.', 'red');
    } finally {
      setSyncingTargets(false);
    }
  };

  const toggleShowProgress = () => {
    setShowProgress((prev) => {
      const next = !prev;
      writeBoolPref('gcc-pyq-show-progress', next);
      return next;
    });
  };

  const toggleIncompleteOnly = () => {
    setIncompleteOnly((prev) => {
      const next = !prev;
      writeBoolPref('gcc-pyq-incomplete-only', next);
      return next;
    });
  };

  const dismissTip = () => {
    setTipDismissed(true);
    writeBoolPref('gcc-pyq-tip-dismissed', true);
  };

  const getDisplayTarget = (s: Subject) =>
    hasIndex && curriculumStats[s.id] !== undefined ? curriculumStats[s.id].total : s.pyqTarget;

  const totalDisplayTarget = hasIndex
    ? subjects.reduce((sum, s) => sum + getDisplayTarget(s), 0)
    : mastery.pyqTarget;
  const totalDisplaySolved = mastery.pyqSolved;
  const overallPyqPct =
    totalDisplayTarget > 0
      ? Math.min(100, Math.round((totalDisplaySolved / totalDisplayTarget) * 100))
      : 0;

  const handleQuickLog = async (subject: Subject, delta: number) => {
    if (!startSubjectBusy(subject.id)) return;
    try {
      await api.post(`/curriculum/subjects/${subject.id}/pyqs`, {
        count: delta,
        note: `Quick log +${delta}`,
      });
      await onRefresh();
      onNotify(`Logged +${delta} PYQ${delta === 1 ? '' : 's'} for ${subject.code}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log PYQs.', 'red');
    } finally {
      endSubjectBusy(subject.id);
    }
  };

  const handleSaveTarget = async (subject: Subject) => {
    const raw = targetDrafts[subject.id];
    if (raw === undefined || raw.trim() === '') return;
    const nextTarget = Math.max(0, Math.round(Number(raw)));
    if (!Number.isFinite(nextTarget)) return;
    if (!startSubjectBusy(subject.id)) return;
    try {
      await api.patch(`/curriculum/subjects/${subject.id}`, {
        pyqTarget: nextTarget,
      });
      await onRefresh();
      setTargetDrafts((prev) => {
        if (!(subject.id in prev)) return prev;
        const next = { ...prev };
        delete next[subject.id];
        return next;
      });
      onNotify(`Updated ${subject.code} PYQ target to ${nextTarget}.`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update target.', 'red');
    } finally {
      endSubjectBusy(subject.id);
    }
  };

  const handleSaveSolved = async (subject: Subject) => {
    const raw = solvedDrafts[subject.id];
    if (raw === undefined || raw.trim() === '') return;
    const nextSolved = Math.max(0, Math.round(Number(raw)));
    if (!Number.isFinite(nextSolved)) return;
    if (!startSubjectBusy(subject.id)) return;
    try {
      await api.patch(`/curriculum/subjects/${subject.id}`, {
        pyqSolved: nextSolved,
      });
      await onRefresh();
      setSolvedDrafts((prev) => {
        if (!(subject.id in prev)) return prev;
        const next = { ...prev };
        delete next[subject.id];
        return next;
      });
      onNotify(`Updated ${subject.code} PYQs solved to ${nextSolved}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update solved count.', 'red');
    } finally {
      endSubjectBusy(subject.id);
    }
  };

  const handleUpdateList = async (
    list: GateGrindSavedList,
    patch: { subjectId?: string | null; showOnPass?: ListPassRule }
  ) => {
    if (!startListBusy(list.id)) return;
    try {
      await api.patch(`/sync/gategrind/lists/${encodeURIComponent(list.id)}`, patch);
      await onRefresh();
      onNotify(`Updated "${list.name}" mapping.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update list mapping.', 'red');
    } finally {
      endListBusy(list.id);
    }
  };

  const topSubjectPct = subjects.reduce((max, s) => {
    const target = getDisplayTarget(s);
    const p = target > 0 ? Math.min(100, Math.round((s.pyqSolved / target) * 100)) : 0;
    return p > max ? p : max;
  }, 0);

  const visibleSubjects = incompleteOnly
    ? subjects.filter((s) => {
        const target = getDisplayTarget(s);
        return !(target > 0 && s.pyqSolved >= target);
      })
    : subjects;

  if (activeTestId) {
    return (
      <PyqTestPlayer
        testId={activeTestId}
        onExit={exitTest}
        onSwitchTest={launchTest}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="flex-col gap-4">
      <div className="flex-col gap-3">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">GATE OVERFLOW // PYQ &amp; MOCK WORKBENCH</span>
          <h1 className="page-title-mono" style={{ margin: 0 }}>
            PYQ Grind
          </h1>
        </div>
        <div className="pyq-mode-switcher" role="tablist" aria-label="PYQ Workbench Modes">
          {([
            {
              key: 'tracker',
              title: 'Subject Tracker',
              sub: 'Targets · Progress · Per-Subject Qs',
              Icon: Target,
            },
            {
              key: 'tests',
              title: 'Tests & Daily 15',
              sub: 'Daily 15 · Mocks · Custom · Series',
              Icon: ClipboardCheck,
            },
            {
              key: 'bank',
              title: 'Question Bank',
              sub: 'Browse · Filter · Tags · Bookmarks',
              Icon: Library,
            },
          ] as const).map(({ key, title, sub, Icon }) => {
            const active = subTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`pyq-mode-tab${active ? ' is-active' : ''}`}
                onClick={() => changeSubTab(key)}
              >
                <span className="pyq-mode-tab-icon" aria-hidden="true">
                  <Icon size={17} />
                </span>
                <span className="pyq-mode-tab-copy">
                  <span className="pyq-mode-tab-title">{title}</span>
                  <span className="pyq-mode-tab-sub">{sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'tests' && (
        <div className="flex-col gap-4">
          <DailyChallengePanel
            onLaunchTest={launchTest}
            onNotify={onNotify}
          />
          <TestsHubPanel
            subjects={subjects}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onLaunchTest={launchTest}
            onNotify={onNotify}
          />
        </div>
      )}

      {subTab === 'bank' && (
        <QuestionBankPanel
          subjects={subjects}
          initialSubjectId={deepLink?.subjectId}
          initialChapterId={deepLink?.chapterId}
          initialSearch={deepLink?.search}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}

      <div style={{ display: subTab === 'tracker' ? 'contents' : 'none' }}>
      <div className="flex-between flex-wrap gap-2">
        <span className="section-label-muted">SUBJECT COUNTERS &amp; TARGETS</span>
        <div className="flex-row gap-2 flex-wrap" data-tour="pyq-header-controls" style={{ alignItems: 'center' }}>
          {hasIndex && mismatchedSubjects.length > 0 && (
            <ActionButton
              size="sm"
              variant="primary"
              title="Update saved per-subject PYQ targets to match the indexed PDF question counts"
              disabled={syncingTargets}
              onClick={() => void handleSyncTargetsToIndex()}
            >
              <RefreshCw size={12} />
              {syncingTargets
                ? 'Syncing…'
                : `Sync Targets to Index (${mismatchedSubjects.length})`}
            </ActionButton>
          )}
          <OverflowMenu
            label="Import options"
            items={[
              {
                label: 'Paste Text / CSV',
                icon: <Upload size={12} />,
                onSelect: () => onOpenSyncModal('paste'),
              },
              {
                label: 'Import JSON',
                icon: <Upload size={12} />,
                onSelect: () => onOpenSyncModal('json'),
              },
            ]}
          />
        </div>
      </div>

      <div data-tour="pyq-summary">
      <SurfaceCard
        code="SUMMARY"
        title="Overall PYQ Progress"
        status="cobalt"
        headerRight={
          <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
            {hasIndex
              ? `Indexed: ${formatLocalIndexTime(pyqStatus?.overview.indexedAt)} · ${pyqStatus?.overview.totalQuestions ?? 0} Qs (${pyqStatus?.overview.keyedQuestions ?? 0} keyed)`
              : 'No PDF index built yet'}
          </span>
        }
      >
        <div className="stem-box flex-col gap-3">
          <div className="grid-3" style={{ alignItems: 'center' }}>
            <div className="flex-row gap-3" style={{ alignItems: 'center' }}>
              <ProgressRing
                percent={overallPyqPct}
                color="cobalt"
                size={78}
                valueText={`${overallPyqPct}%`}
              />
              <div className="flex-col gap-1">
                <span className="section-label-muted" style={{ fontSize: '11px' }}>
                  TOTAL SOLVED
                </span>
                <span className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '20px', fontWeight: 700 }}>
                  {totalDisplaySolved} / {totalDisplayTarget}
                </span>
                <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                  40% default mastery weight
                </span>
              </div>
            </div>

            <div className="flex-col gap-1">
              <span className="section-label-muted" style={{ fontSize: '11px' }}>
                {hasIndex ? 'INDEXED SUBJECTS' : 'TRACKED SUBJECTS'}
              </span>
              <span className="font-mono-tech text-olive tabular-nums" style={{ fontSize: '22px', fontWeight: 700 }}>
                {subjects.length}
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                {hasIndex ? 'GATE Overflow PDF index' : 'Index PDFs in Settings'}
              </span>
            </div>

            <div className="flex-col gap-1">
              <span className="section-label-muted" style={{ fontSize: '11px' }}>
                REMAINING
              </span>
              <span className="font-mono-tech text-amber tabular-nums" style={{ fontSize: '22px', fontWeight: 700 }}>
                {Math.max(0, totalDisplayTarget - totalDisplaySolved)}
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                {overallPyqPct}% of total solved
              </span>
            </div>
          </div>

          {showProgress && (
            <div className="flex-col gap-1">
              <div className="flex-between">
                <span className="section-label-muted" style={{ fontSize: '11px' }}>
                  COMPLETION BAR
                </span>
                <span className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '11px', fontWeight: 700 }}>
                  {overallPyqPct}%
                </span>
              </div>
              <div className="weightage-track">
                <div
                  className={`weightage-fill ${overallPyqPct > 0 ? 'is-top' : ''}`}
                  style={{ transform: `scaleX(${overallPyqPct / 100})` }}
                />
              </div>
            </div>
          )}
        </div>
      </SurfaceCard>
      </div>

      {subjects.length === 0 ? (
        <div className="feedback-callout flex-col gap-3" style={{ alignItems: 'center', textAlign: 'center', padding: '28px 24px' }}>
          <Target size={22} />
          <h3 className="ui-empty-title" style={{ color: 'inherit' }}>
            Add a subject or index GATE Overflow PDFs
          </h3>
          <p className="ui-empty-desc" style={{ color: 'inherit', opacity: 0.9 }}>
            Select your branch and fetch official PDFs in Settings → PYQ Library, or paste PYQ ratios/JSON in Smart Import.
          </p>
          <ActionButton variant="primary" size="sm" onClick={() => onOpenSyncModal('paste')}>
            Open Smart Import
          </ActionButton>
        </div>
      ) : (
        <>
          {!tipDismissed && (
            <div className="feedback-callout flex-between flex-wrap gap-2" style={{ padding: '12px 16px' }}>
              <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit' }}>
                HIGH-YIELD TIP: Use <strong>+1 / +5 / +10</strong> for rapid post-session logging, or practice directly in <strong>Tests &amp; Daily 15</strong> and <strong>Question Bank</strong> to auto-track progress.
              </span>
              <button
                type="button"
                className="tip-dismiss hit-expand"
                onClick={dismissTip}
              >
                Got it
              </button>
            </div>
          )}

          {visibleSubjects.length === 0 ? (
            <div className="feedback-callout flex-col gap-2" style={{ alignItems: 'center', textAlign: 'center', padding: '24px 20px' }}>
              <span className="font-mono-tech" style={{ fontSize: '13px', fontWeight: 700, color: 'inherit' }}>
                All tracked subjects have hit their PYQ targets!
              </span>
              <button
                type="button"
                className="declutter-chip"
                onClick={toggleIncompleteOnly}
              >
                Show all subjects
              </button>
            </div>
          ) : (
            <>
          <div className="flex-between flex-wrap gap-2" style={{ marginBottom: '10px', alignItems: 'center' }}>
            <span className="section-label-muted">SUBJECTS ({visibleSubjects.length})</span>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="declutter-chip"
                title="Show or hide horizontal completion bars on each card"
                aria-pressed={showProgress}
                onClick={toggleShowProgress}
              >
                {showProgress && <Check size={11} />}
                Show progress
              </button>
              <button
                type="button"
                className="declutter-chip"
                title="Hide subjects that have already reached their target"
                aria-pressed={incompleteOnly}
                onClick={toggleIncompleteOnly}
              >
                {incompleteOnly && <Check size={11} />}
                Incomplete only
              </button>
            </div>
          </div>
          <div className="grid-2" data-tour="pyq-subjects-grid" style={{ gap: '14px' }}>
              {visibleSubjects.map((subject) => {
                const idxStat = hasIndex ? curriculumStats[subject.id] : undefined;
                const displayTarget = idxStat ? idxStat.total : subject.pyqTarget;
                const pct =
                  displayTarget > 0
                    ? Math.min(100, Math.round((subject.pyqSolved / displayTarget) * 100))
                    : 0;
                const isTop = pct > 0 && (pct === topSubjectPct || pct >= 70);
                const ringColor = subject.accent ?? (pct >= 70 ? 'olive' : pct >= 40 ? 'amber' : 'cobalt');
                const accuracyPct =
                  idxStat && idxStat.graded > 0 ? idxStat.accuracyPct : subject.pyqAccuracyPct;
                const matchedLists = listsForSubject(subject, gateGrindSnapshot);
                const matchedTests = testsForSubject(subject, gateGrindSnapshot);
                const doneTests = matchedTests.filter((t) => t.status === 'completed').length;
                const latestTest = matchedTests.find((t) => t.score !== undefined);
                return (
                  <SurfaceCard
                    key={subject.id}
                    code={`${subject.code} // PYQ COUNTER`}
                    title={subject.name}
                    status={ringColor}
                    headerRight={
                      <div className="flex-row gap-1 flex-wrap" style={{ justifyContent: 'flex-end' }}>
                        {accuracyPct !== null && accuracyPct !== undefined && (
                          <span
                            className="badge badge-olive tabular-nums"
                            title="Accuracy across graded PYQ attempts"
                          >
                            ACC {Math.round(accuracyPct)}%
                          </span>
                        )}
                        {idxStat && (
                          <span
                            className="badge badge-neutral tabular-nums"
                            title="Questions in this subject that have an extracted or verified answer key"
                          >
                            {idxStat.keyed} keyed
                          </span>
                        )}
                        {subject.syllabusCheckpoints && (
                          <span
                            className="badge badge-cobalt tabular-nums"
                            title="Imported syllabus checkpoints completed"
                          >
                            CP {subject.syllabusCheckpoints.done}/{subject.syllabusCheckpoints.total}
                          </span>
                        )}
                        {subject.mockStats && (
                          <span className="badge badge-neutral tabular-nums">
                            Mocks: {subject.mockStats.completed}/{subject.mockStats.total}
                          </span>
                        )}
                      </div>
                    }
                  >
                    <PanelFrame padding="md" className="flex-row gap-4" style={{ alignItems: 'center' }}>
                      <ProgressRing percent={pct} color={ringColor} size={78} />
                      <div className="flex-col gap-2 flex-1" style={{ minWidth: 0 }}>
                        <div className="flex-between">
                          <span className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                            {subject.pyqSolved} / {displayTarget}
                          </span>
                          <StatusDot color={pct >= 75 ? 'olive' : 'cobalt'} />
                        </div>
                        {showProgress && (
                          <div className="weightage-track">
                            <div
                              className={`weightage-fill ${isTop ? 'is-top' : ''}`}
                              style={{ transform: `scaleX(${pct / 100})` }}
                            />
                          </div>
                        )}
                        <div className="flex-row gap-2 flex-wrap">
                          {[1, 5, 10].map((delta) => (
                            <ActionButton
                              key={delta}
                              size="sm"
                              className="hit-expand"
                              disabled={busyIds.has(subject.id)}
                              onClick={() => void handleQuickLog(subject, delta)}
                            >
                              <Plus size={11} />
                              {delta}
                            </ActionButton>
                          ))}
                          {idxStat && idxStat.total > 0 && (
                            <ActionButton
                              size="sm"
                              variant="ghost"
                              className="hit-expand"
                              title="Open Question Bank filtered to this subject"
                              onClick={() => onDeepLinkChange?.({ subTab: 'bank', subjectId: subject.id })}
                            >
                              <Library size={11} />
                              Browse Qs
                            </ActionButton>
                          )}
                        </div>
                      </div>
                    </PanelFrame>

                    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                      <span className="section-label-muted" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                        SOLVED:
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        className="field-input tabular-nums"
                        style={{ width: '84px', padding: '5px 8px' }}
                        title="Set exact solved PYQ count directly"
                        value={solvedDrafts[subject.id] ?? String(subject.pyqSolved)}
                        onChange={(e) =>
                          setSolvedDrafts((prev) => ({
                            ...prev,
                            [subject.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSaveSolved(subject);
                        }}
                        aria-label={`Solved PYQs for ${subject.name}`}
                      />
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        className="hit-expand"
                        title="Set exact solved PYQ count directly"
                        disabled={busyIds.has(subject.id)}
                        onClick={() => void handleSaveSolved(subject)}
                      >
                        Set
                      </ActionButton>
                      <span className="section-label-muted" style={{ fontSize: '11px', whiteSpace: 'nowrap', marginLeft: '4px' }}>
                        TARGET:
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        className="field-input tabular-nums"
                        style={{ width: '84px', padding: '5px 8px' }}
                        value={targetDrafts[subject.id] ?? String(displayTarget)}
                        onChange={(e) =>
                          setTargetDrafts((prev) => ({
                            ...prev,
                            [subject.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSaveTarget(subject);
                        }}
                        aria-label={`Target PYQs for ${subject.name}`}
                      />
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        className="hit-expand"
                        disabled={busyIds.has(subject.id)}
                        onClick={() => void handleSaveTarget(subject)}
                      >
                        Save
                      </ActionButton>
                      <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px', marginLeft: 'auto' }}>
                        {subject.pyqLogs.length} log(s)
                      </span>
                    </div>

                    {(matchedTests.length > 0 || matchedLists.length > 0) && (
                      <div
                        className="flex-row gap-2 flex-wrap"
                        style={{
                          paddingTop: '8px',
                          borderTop: '1px solid var(--border-subtle)',
                          alignItems: 'center',
                        }}
                      >
                        {matchedTests.length > 0 && (
                          <span className="badge badge-neutral tabular-nums" style={{ fontSize: '11px' }}>
                            Tests: {doneTests}/{matchedTests.length}
                            {latestTest?.score !== undefined
                              ? ` · ${latestTest.score}${latestTest.maxScore ? `/${latestTest.maxScore}` : ''}`
                              : ''}
                          </span>
                        )}
                        {matchedLists.map((list) =>
                          list.url ? (
                            <a
                              key={list.id}
                              href={list.url}
                              target="_blank"
                              rel="noreferrer"
                              className="badge badge-cobalt"
                              style={{ textDecoration: 'none', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            >
                              {list.name} ({list.itemCount})
                              <ExternalLink size={10} />
                            </a>
                          ) : (
                            <span key={list.id} className="badge badge-cobalt" style={{ fontSize: '11px' }}>
                              {list.name} ({list.itemCount})
                            </span>
                          )
                        )}
                      </div>
                    )}
                  </SurfaceCard>
                );
              })}
            </div>
          </>
          )}

          {gateGrindSnapshot?.lists && gateGrindSnapshot.lists.length > 0 && (
            <div data-tour="pyq-lists">
            <SurfaceCard
              code="SAVED LISTS // MAPPING"
              title={`Saved Lists (${gateGrindSnapshot.lists.length})`}
              status="cobalt"
            >
              <PanelFrame padding="sm">
                <div className="ui-table-wrap">
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th>List</th>
                        <th>Items</th>
                        <th>Subject</th>
                        <th>Show on Pass</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gateGrindSnapshot.lists.map((list) => (
                        <tr key={list.id}>
                          <td>
                            {list.url ? (
                              <a
                                href={list.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-bright"
                                style={{ fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                              >
                                {list.name}
                                <ExternalLink size={11} />
                              </a>
                            ) : (
                              <span className="text-bright" style={{ fontWeight: 600 }}>
                                {list.name}
                              </span>
                            )}
                          </td>
                          <td className="font-mono-tech text-cobalt tabular-nums" style={{ fontWeight: 700 }}>
                            {list.itemCount}
                          </td>
                          <td style={{ minWidth: '170px' }}>
                            <select
                              className="field-select"
                              aria-label={`Subject for list ${list.name}`}
                              value={list.subjectId ?? ''}
                              disabled={busyListIds.has(list.id)}
                              onChange={(e) =>
                                void handleUpdateList(list, {
                                  subjectId: e.target.value || null,
                                })
                              }
                            >
                              <option value="">Unpinned</option>
                              {subjects.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.code} · {s.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td style={{ minWidth: '136px' }}>
                            <select
                              className="field-select"
                              aria-label={`Show on pass for list ${list.name}`}
                              value={list.showOnPass}
                              disabled={busyListIds.has(list.id)}
                              onChange={(e) =>
                                void handleUpdateList(list, {
                                  showOnPass: e.target.value as ListPassRule,
                                })
                              }
                            >
                              <option value="all">All passes</option>
                              <option value="2plus">2nd+ pass</option>
                              <option value="3plus">3rd+ pass</option>
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </PanelFrame>
            </SurfaceCard>
            </div>
          )}
        </>
      )}
      </div>
    </div>
  );
};
