import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  GateGrindDirectStatus,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  GateGrindTestAttempt,
  ListPassRule,
  OverallMasterySummary,
  PyqDeepLink,
  PyqSubTab,
  Subject,
  SyncPreviewResult,
} from '@shared/types';
import { readBoolPref, writeBoolPref } from '@/utils/theme';
import { IS_DEMO_MODE } from '@/demo/isDemoMode';
import { api } from '@/utils/api';
import { formatLocalDateTime, normalizeMatchText as normMatch } from '@/utils/format';
import { formatGateGrindSyncMessage, listsForSubject, pullGateGrind } from '@/utils/gategrind';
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

function formatLocalSyncTime(iso?: string): string {
  return formatLocalDateTime(iso, 'Never');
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
  onOpenSyncPreview,
  onOpenAutoSync,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<PyqSubTab>(
    deepLink?.subTab ?? (deepLink?.subjectId || deepLink?.search ? 'bank' : 'tests'),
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
  const [syncingDirect, setSyncingDirect] = useState(false);
  const [directStatus, setDirectStatus] = useState<GateGrindDirectStatus | null>(null);
  const [showProgress, setShowProgress] = useState<boolean>(() =>
    readBoolPref('gcc-pyq-show-progress', true)
  );
  const [incompleteOnly, setIncompleteOnly] = useState<boolean>(() =>
    readBoolPref('gcc-pyq-incomplete-only', false)
  );
  const [tipDismissed, setTipDismissed] = useState<boolean>(() =>
    readBoolPref('gcc-pyq-tip-dismissed', false)
  );

  const loadDirectStatus = useCallback(async () => {
    try {
      const res = await api.get<GateGrindDirectStatus>('/sync/gategrind/status');
      setDirectStatus(res);
    } catch {
      // Ignore offline status lookup errors
    }
  }, []);

  useEffect(() => {
    void loadDirectStatus();
  }, [loadDirectStatus]);

  const handleSyncNow = async () => {
    if (IS_DEMO_MODE) {
      setSyncingDirect(true);
      try {
        const preview = await api.post<SyncPreviewResult>('/sync/preview/gategrind', {});
        if (onOpenSyncPreview) {
          onOpenSyncPreview(preview);
        } else {
          onOpenSyncModal('preview');
        }
        onNotify('Generated a sample GATE Grind sync diff preview.', 'cobalt');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Sample sync failed.', 'red');
      } finally {
        setSyncingDirect(false);
      }
      return;
    }
    if (!directStatus?.configured) {
      if (onOpenAutoSync) onOpenAutoSync();
      else onOpenSyncModal('json');
      return;
    }
    setSyncingDirect(true);
    try {
      const res = await pullGateGrind();
      setDirectStatus(res.status);
      await onRefresh();
      onNotify(formatGateGrindSyncMessage(res.counts, res.warnings), 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'GATE Grind sync failed.', 'red');
    } finally {
      setSyncingDirect(false);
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

  const overallPyqPct =
    mastery.pyqTarget > 0 ? Math.min(100, Math.round((mastery.pyqSolved / mastery.pyqTarget) * 100)) : 0;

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
    const p = s.pyqTarget > 0 ? Math.min(100, Math.round((s.pyqSolved / s.pyqTarget) * 100)) : 0;
    return p > max ? p : max;
  }, 0);

  const visibleSubjects = incompleteOnly
    ? subjects.filter((s) => !(s.pyqTarget > 0 && s.pyqSolved >= s.pyqTarget))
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
            {
              key: 'tracker',
              title: 'Subject Tracker',
              sub: 'Targets · Progress · Legacy Sync',
              Icon: Target,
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
        <span className="section-label-muted">SUBJECT COUNTERS &amp; LEGACY SYNC</span>
        <div className="flex-row gap-2 flex-wrap" data-tour="pyq-header-controls" style={{ alignItems: 'center' }}>
          <button
            type="button"
            className="btn-pop"
            disabled={syncingDirect}
            onClick={() => void handleSyncNow()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <RefreshCw size={12} />
            {syncingDirect
              ? 'Syncing...'
              : IS_DEMO_MODE
                ? 'Run Sample Sync'
                : directStatus?.configured
                  ? 'Sync Now'
                  : 'GATE Grind Sync'}
          </button>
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
          <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10.5px' }}>
            Last synced: {formatLocalSyncTime(directStatus?.lastSyncedAt ?? gateGrindSnapshot?.capturedAt)}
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
                <span className="section-label-muted" style={{ fontSize: '9px' }}>
                  TOTAL SOLVED
                </span>
                <span className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '20px', fontWeight: 700 }}>
                  {mastery.pyqSolved} / {mastery.pyqTarget}
                </span>
                <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                  40% default mastery weight
                </span>
              </div>
            </div>

            <div className="flex-col gap-1">
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                SYNCED SUBJECTS
              </span>
              <span className="font-mono-tech text-olive tabular-nums" style={{ fontSize: '22px', fontWeight: 700 }}>
                {subjects.length}
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                Non-destructive preview merge
              </span>
            </div>

            <div className="flex-col gap-1">
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                REMAINING TARGET
              </span>
              <span className="font-mono-tech text-amber tabular-nums" style={{ fontSize: '22px', fontWeight: 700 }}>
                {Math.max(0, mastery.pyqTarget - mastery.pyqSolved)}
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                {overallPyqPct}% of target solved
              </span>
            </div>
          </div>

          {showProgress && (
            <div className="flex-col gap-1">
              <div className="flex-between">
                <span className="section-label-muted" style={{ fontSize: '10px' }}>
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

      {gateGrindSnapshot?.aptitude ? (
        <div data-tour="pyq-aptitude">
        <SurfaceCard
          code="THE GATE GRIND // APTITUDE READINESS"
          title="Aptitude"
          status={gateGrindSnapshot.aptitude.dailyCompleted ? 'olive' : 'cobalt'}
          headerRight={
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <span className={`badge ${gateGrindSnapshot.aptitude.dailyCompleted ? 'badge-olive' : 'badge-neutral'}`}>
                Daily: {gateGrindSnapshot.aptitude.dailyCompleted ? 'Done' : 'Pending'}
              </span>
              {onOpenAutoSync && (
                <button type="button" className="btn-rect hit-expand" onClick={onOpenAutoSync}>
                  Sync Setup
                </button>
              )}
            </div>
          }
        >
          <div className="grid-3" style={{ gap: '12px' }}>
            <PanelFrame padding="sm" className="flex-col" style={{ gap: '2px' }}>
              <span className="section-label-muted" style={{ fontSize: '9px' }}>DAILY CHALLENGE</span>
              <span className="font-mono-tech text-bright" style={{ fontSize: '16px', fontWeight: 700 }}>
                {gateGrindSnapshot.aptitude.dailyCompleted === undefined
                  ? '—'
                  : gateGrindSnapshot.aptitude.dailyCompleted
                    ? 'Completed'
                    : 'Not Done'}
              </span>
            </PanelFrame>
            <PanelFrame padding="sm" className="flex-col" style={{ gap: '2px' }}>
              <span className="section-label-muted" style={{ fontSize: '9px' }}>CONCEPT TOPICS</span>
              <span className="font-mono-tech text-cobalt tabular-nums" style={{ fontSize: '16px', fontWeight: 700 }}>
                {gateGrindSnapshot.aptitude.topics.filter((t) => t.completed).length} / {gateGrindSnapshot.aptitude.topics.length}
              </span>
            </PanelFrame>
            <PanelFrame padding="sm" className="flex-col" style={{ gap: '2px' }}>
              <span className="section-label-muted" style={{ fontSize: '9px' }}>TIMED TESTS</span>
              <span className="font-mono-tech text-amber tabular-nums" style={{ fontSize: '16px', fontWeight: 700 }}>
                {gateGrindSnapshot.aptitude.timedTestsTaken ?? 0}
              </span>
            </PanelFrame>
          </div>
        </SurfaceCard>
        </div>
      ) : (
        onOpenAutoSync && (
          <div className="flex-between flex-wrap gap-2" style={{ padding: '6px 2px' }}>
            <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
              Configure your GATE Grind access key (pyq_...) in Settings for Direct Sync of authenticated API progress.
            </span>
            <button type="button" className="btn-rect hit-expand" onClick={onOpenAutoSync}>
              GATE Grind Sync
            </button>
          </div>
        )
      )}

      {subjects.length === 0 ? (
        <div className="feedback-callout flex-col gap-3" style={{ alignItems: 'center', textAlign: 'center', padding: '28px 24px' }}>
          <Target size={22} />
          <h3 className="ui-empty-title" style={{ color: 'inherit' }}>
            Connect The GATE Grind or add a subject
          </h3>
          <p className="ui-empty-desc" style={{ color: 'inherit', opacity: 0.9 }}>
            Configure Direct Sync in Settings with your pyq_... key, or paste PYQ ratios/JSON in Smart Import.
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
                HIGH-YIELD TIP: Use <strong>+1 / +5 / +10</strong> for rapid post-session logging, or sync directly from <strong>thegategrind.online</strong> via non-destructive preview merge.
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
                aria-pressed={showProgress}
                onClick={toggleShowProgress}
              >
                {showProgress && <Check size={11} />}
                Show progress
              </button>
              <button
                type="button"
                className="declutter-chip"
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
                const pct =
                  subject.pyqTarget > 0
                    ? Math.min(100, Math.round((subject.pyqSolved / subject.pyqTarget) * 100))
                    : 0;
                const isTop = pct > 0 && (pct === topSubjectPct || pct >= 70);
                const ringColor = subject.accent ?? (pct >= 70 ? 'olive' : pct >= 40 ? 'amber' : 'cobalt');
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
                        {subject.pyqAccuracyPct !== undefined && (
                          <span className="badge badge-olive tabular-nums">
                            ACC {Math.round(subject.pyqAccuracyPct)}%
                          </span>
                        )}
                        {subject.syllabusCheckpoints && (
                          <span className="badge badge-cobalt tabular-nums">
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
                            {subject.pyqSolved} / {subject.pyqTarget}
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
                        </div>
                      </div>
                    </PanelFrame>

                    <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                      <span className="section-label-muted" style={{ fontSize: '10px', whiteSpace: 'nowrap' }}>
                        TARGET:
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        className="field-input tabular-nums"
                        style={{ width: '96px', padding: '5px 8px' }}
                        value={targetDrafts[subject.id] ?? String(subject.pyqTarget)}
                        onChange={(e) =>
                          setTargetDrafts((prev) => ({
                            ...prev,
                            [subject.id]: e.target.value,
                          }))
                        }
                        aria-label={`Target PYQs for ${subject.name}`}
                      />
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        className="hit-expand"
                        disabled={busyIds.has(subject.id)}
                        onClick={() => void handleSaveTarget(subject)}
                      >
                        Save Target
                      </ActionButton>
                      <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px', marginLeft: 'auto' }}>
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
                          <span className="badge badge-neutral tabular-nums" style={{ fontSize: '10px' }}>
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
                              style={{ textDecoration: 'none', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            >
                              {list.name} ({list.itemCount})
                              <ExternalLink size={10} />
                            </a>
                          ) : (
                            <span key={list.id} className="badge badge-cobalt" style={{ fontSize: '10px' }}>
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
              code="THE GATE GRIND // SAVED LISTS MAPPING"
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
