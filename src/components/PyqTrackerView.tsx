import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  OverallMasterySummary,
  PyqDeepLink,
  PyqStatusResponse,
  PyqSubTab,
  Subject,
  SubjectPyqStat,
} from '@shared/types';
import { readBoolPref, writeBoolPref } from '@/utils/theme';
import { buildSubjectColorMap } from '@/utils/subjectColors';
import { api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import {
  SurfaceCard,
  PanelFrame,
  StatusDot,
  ActionButton,
  InfoTip,
  ProgressRing,
} from './ui';
import { QuestionBankPanel } from './pyq/QuestionBankPanel';
import { TestsHubPanel } from './pyq/TestsHubPanel';
import { PyqTestPlayer } from './pyq/PyqTestPlayer';
import { DailyChallengePanel } from './pyq/DailyChallengePanel';
import { Check, ClipboardCheck, Library, Plus, RefreshCw, Target } from 'lucide-react';

function formatLocalIndexTime(iso?: string): string {
  return formatLocalDateTime(iso, 'Not indexed yet');
}

export interface PyqTrackerViewProps {
  subjects: Subject[];
  mastery: OverallMasterySummary;
  settings?: AppSettings;
  deepLink?: PyqDeepLink;
  onDeepLinkChange?: (next: PyqDeepLink) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefresh: () => Promise<void>;
  onOpenSettings?: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PyqTrackerView: React.FC<PyqTrackerViewProps> = ({
  subjects,
  mastery,
  settings,
  deepLink,
  onDeepLinkChange,
  onUpdateSettings,
  onRefresh,
  onOpenSettings,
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
  const inFlightSubjectRef = useRef<Set<string>>(new Set());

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
      const results = await Promise.allSettled(
        mismatchedSubjects.map((s) => api.post(`/pyq/subjects/${encodeURIComponent(s.id)}/sync-target`, {})),
      );
      const succeededIds: string[] = [];
      let failedCount = 0;
      let firstError = '';
      results.forEach((res, i) => {
        if (res.status === 'fulfilled') {
          succeededIds.push(mismatchedSubjects[i].id);
        } else {
          failedCount += 1;
          if (!firstError) {
            firstError = res.reason instanceof Error ? res.reason.message : 'Failed syncing target.';
          }
        }
      });

      if (succeededIds.length > 0) {
        await Promise.all([onRefresh(), loadPyqIndexStats()]);
        setTargetDrafts((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const id of succeededIds) {
            if (id in next) {
              delete next[id];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      if (failedCount === 0) {
        onNotify(`Synced PYQ targets for ${succeededIds.length} subject(s) to indexed PDF counts.`, 'olive');
      } else if (succeededIds.length > 0) {
        onNotify(
          `Synced ${succeededIds.length} subject(s); ${failedCount} failed${firstError ? ` (${firstError})` : ''}.`,
          'amber',
        );
      } else {
        onNotify(firstError || 'Failed syncing targets to index.', 'red');
      }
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

  const topSubjectPct = subjects.reduce((max, s) => {
    const target = getDisplayTarget(s);
    const p = target > 0 ? Math.min(100, Math.round((s.pyqSolved / target) * 100)) : 0;
    return p > max ? p : max;
  }, 0);

  const subjectColorMap = useMemo(() => buildSubjectColorMap(subjects), [subjects]);

  const visibleSubjects = incompleteOnly
    ? subjects.filter((s) => {
        const target = getDisplayTarget(s);
        return !(target > 0 && s.pyqSolved >= target);
      })
    : subjects;

  if (activeTestId) {
    return (
      <PyqTestPlayer
        key={activeTestId}
        testId={activeTestId}
        subjects={subjects}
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
              sub: 'Browse · Filter · Bookmarks · Lists',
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
          onLaunchTest={launchTest}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}

      <div style={{ display: subTab === 'tracker' ? 'contents' : 'none' }}>
      <div className="flex-between flex-wrap gap-2">
        <span className="section-label-muted">SUBJECT COUNTERS &amp; TARGETS</span>
        <div className="flex-row gap-2 flex-wrap" data-tour="pyq-header-controls" style={{ alignItems: 'center' }}>
          {hasIndex && mismatchedSubjects.length > 0 && (
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <ActionButton
                size="sm"
                variant="primary"
                disabled={syncingTargets}
                onClick={() => void handleSyncTargetsToIndex()}
              >
                <RefreshCw size={12} />
                {syncingTargets
                  ? 'Syncing…'
                  : `Sync Targets to Index (${mismatchedSubjects.length})`}
              </ActionButton>
              <InfoTip
                align="end"
                label="About Sync Targets to Index"
                text="Updates saved per-subject PYQ targets to match the indexed PDF question counts."
              />
            </span>
          )}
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
            Select your branch and fetch official PDFs in Settings → PYQ Library.
          </p>
          {onOpenSettings && (
            <ActionButton variant="primary" size="sm" onClick={onOpenSettings}>
              Open Settings → PYQ Library
            </ActionButton>
          )}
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
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={showProgress}
                  onClick={toggleShowProgress}
                >
                  {showProgress && <Check size={11} />}
                  Show progress
                </button>
                <InfoTip
                  align="end"
                  label="About Show progress"
                  text="Shows or hides horizontal completion bars on each card."
                />
              </span>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip"
                  aria-pressed={incompleteOnly}
                  onClick={toggleIncompleteOnly}
                >
                  {incompleteOnly && <Check size={11} />}
                  Incomplete only
                </button>
                <InfoTip
                  align="end"
                  label="About Incomplete only"
                  text="Hides subjects that have already reached their target."
                />
              </span>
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
                const subjectColor = subjectColorMap[subject.id];
                const accuracyPct =
                  idxStat && idxStat.graded > 0 ? idxStat.accuracyPct : subject.pyqAccuracyPct;
                return (
                  <SurfaceCard
                    key={subject.id}
                    code={`${subject.code} // PYQ COUNTER`}
                    title={subject.name}
                    status={ringColor}
                    statusColor={subjectColor}
                    headerRight={
                      <div className="flex-row gap-1 flex-wrap" style={{ justifyContent: 'flex-end' }}>
                        {accuracyPct !== null && accuracyPct !== undefined && (
                          <span className="badge badge-olive tabular-nums">
                            ACC {Math.round(accuracyPct)}%
                            <InfoTip
                              align="end"
                              label="About ACC badge"
                              text="Accuracy across graded PYQ attempts."
                            />
                          </span>
                        )}
                        {idxStat && (
                          <span className="badge badge-neutral tabular-nums">
                            {idxStat.keyed} keyed
                            <InfoTip
                              align="end"
                              label="About keyed badge"
                              text="Questions in this subject that have an extracted or verified answer key."
                            />
                          </span>
                        )}
                        {subject.syllabusCheckpoints && (
                          <span className="badge badge-cobalt tabular-nums">
                            CP {subject.syllabusCheckpoints.done}/{subject.syllabusCheckpoints.total}
                            <InfoTip
                              align="end"
                              label="About CP badge"
                              text="Imported syllabus checkpoints completed."
                            />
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
                      <ProgressRing
                        percent={pct}
                        color={ringColor}
                        strokeColor={subjectColor}
                        size={78}
                      />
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
                      <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                        <span className="section-label-muted" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                          SOLVED:
                        </span>
                        <InfoTip
                          label="About custom solved count"
                          text="Set your exact solved PYQ count directly and press Set or Enter."
                        />
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        className="field-input tabular-nums"
                        style={{ width: '84px', padding: '5px 8px' }}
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
                        disabled={busyIds.has(subject.id)}
                        onClick={() => void handleSaveSolved(subject)}
                      >
                        Set
                      </ActionButton>
                      <span className="flex-row gap-1" style={{ alignItems: 'center', marginLeft: '4px' }}>
                        <span className="section-label-muted" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                          TARGET:
                        </span>
                        <InfoTip
                          label="About PYQ target"
                          text="Total PYQ goal for this subject. Defaults to indexed PDF count when synced."
                        />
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
                  </SurfaceCard>
                );
              })}
            </div>
          </>
          )}
        </>
      )}
      </div>
    </div>
  );
};
