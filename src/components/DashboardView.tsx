import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppBootstrapResponse,
  ConfidenceLevel,
  ScheduledBlock,
  StudyClockResponse,
} from '@shared/types';
import { api } from '@/utils/api';
import { STUDY_SESSION_EVENT } from '@/utils/stopwatch';
import {
  blockStatusTone,
  confidenceBadgeMeta as confidenceBadge,
  formatClosedTime,
  formatDateShort,
  getWrappedNudgeMonth,
} from '@/utils/format';
import { readStringPref, writeStringPref } from '@/utils/theme';
import {
  SurfaceCard,
  RangeSlider,
  PanelFrame,
  StatusDot,
  ActionButton,
  InfoTip,
} from './ui';
import { ArrowRight, Check, CheckCircle2, ChevronDown, Lock, Sparkles, X } from 'lucide-react';
import { ActivityHeatmapCard } from './dashboard/ActivityHeatmapCard';
import { DoneListAndWinsCard } from './dashboard/DoneListAndWinsCard';
import { SetupBannersCard } from './dashboard/SetupBannersCard';
import { DashboardRingsGrid } from './dashboard/DashboardRingsGrid';
import { FullDayTimeline } from './FullDayTimeline';
import { OnThisDayCard } from './highlights/OnThisDayCard';

export interface DashboardViewProps {
  data: AppBootstrapResponse;
  onNavigate: (tab: string) => void;
  onToggleBlock: (
    date: string,
    block: ScheduledBlock,
    actualMinutes?: number,
    confidence?: ConfidenceLevel,
  ) => Promise<boolean>;
  onCapacityChange: (minutes: number) => Promise<boolean | void>;
  onOpenCloseDay: () => void;
  onOpenSyncModal: () => void;
  onLoadDemo: () => Promise<void>;
  onSeedTemplate: () => Promise<void>;
  onOpenOnboarding: () => void;
  onOpenWalkthroughs: () => void;
  onOpenWrapped?: () => void;
  onDismissChecklist: () => Promise<void>;
  busyAction?: string | null;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  onNavigate,
  onToggleBlock,
  onCapacityChange,
  onOpenCloseDay,
  onOpenSyncModal,
  onLoadDemo,
  onSeedTemplate,
  onOpenOnboarding,
  onOpenWalkthroughs,
  onOpenWrapped,
  onDismissChecklist,
  busyAction,
}) => {
  const { countdown, mastery, settings, todayPlan, revisions, effortSummary, setupChecklist, meta } =
    data;

  const [expandedRevIds, setExpandedRevIds] = useState<Set<string>>(() => new Set());
  const [gradingBlockId, setGradingBlockId] = useState<string | null>(null);
  const [dayClock, setDayClock] = useState<StudyClockResponse | null>(null);
  const [dayClockLoading, setDayClockLoading] = useState(true);
  const [dayClockError, setDayClockError] = useState<string | null>(null);
  const todayDow = new Date(`${data.today}T00:00:00Z`).getUTCDay();
  const isTodayWeekend = todayDow === 0 || todayDow === 6;
  const todayCapacityMinutes = isTodayWeekend
    ? settings.weekendCapacityMinutes
    : settings.weekdayCapacityMinutes;
  const [draftCapacityMin, setDraftCapacityMin] = useState(todayCapacityMinutes);
  const dayClockSeqRef = useRef(0);

  useEffect(() => {
    setDraftCapacityMin(todayCapacityMinutes);
  }, [todayCapacityMinutes]);

  const todayCompletedCount = todayPlan
    ? todayPlan.blocks.filter((b) => b.status === 'completed').length
    : 0;

  const loadDayClock = useCallback(async (targetDate: string) => {
    const seq = ++dayClockSeqRef.current;
    setDayClockLoading(true);
    setDayClockError(null);
    try {
      const res = await api.get<StudyClockResponse>(
        `/ticktick/clock?date=${encodeURIComponent(targetDate)}&clockRange=week`,
        { snapshotKey: `reports:${targetDate}:week`, useSnapshotOnOffline: true },
      );
      if (seq !== dayClockSeqRef.current) return;
      setDayClock(res);
    } catch (err) {
      if (seq !== dayClockSeqRef.current) return;
      setDayClockError(err instanceof Error ? err.message : 'Failed to load day timeline.');
    } finally {
      if (seq === dayClockSeqRef.current) {
        setDayClockLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDayClock(data.today);
  }, [data.today, todayCompletedCount, effortSummary.dailyTotalMinutes, loadDayClock]);

  useEffect(() => {
    const onSession = () => {
      void loadDayClock(data.today);
    };
    window.addEventListener(STUDY_SESSION_EVENT, onSession);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadDayClock(data.today);
      }
    }, 60_000);
    return () => {
      window.removeEventListener(STUDY_SESSION_EVENT, onSession);
      window.clearInterval(timer);
    };
  }, [data.today, loadDayClock]);

  const toggleRevExpanded = (id: string) => {
    setExpandedRevIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const isEmpty = data.subjects.length === 0 && revisions.length === 0;
  const wrappedNudge = getWrappedNudgeMonth(data.today);
  const [wrappedNudgeDismissedKey, setWrappedNudgeDismissedKey] = useState<string | null>(() =>
    wrappedNudge ? (readStringPref(`gcc-wrapped-nudge-dismissed:${wrappedNudge.key}`) ? wrappedNudge.key : null) : null,
  );
  const showWrappedNudge = Boolean(
    !isEmpty &&
      onOpenWrapped &&
      wrappedNudge &&
      wrappedNudgeDismissedKey !== wrappedNudge.key,
  );
  const capacityHours = +(draftCapacityMin / 60).toFixed(1);
  const effortPct =
    settings.dailyEffortTargetMinutes > 0
      ? Math.min(100, Math.round((effortSummary.dailyTotalMinutes / settings.dailyEffortTargetMinutes) * 100))
      : 0;
  const weeklyEffortPct =
    settings.weeklyEffortTargetMinutes > 0
      ? Math.min(100, Math.round((effortSummary.weeklyTotalMinutes / settings.weeklyEffortTargetMinutes) * 100))
      : 0;
  const topRevisions = revisions.slice(0, 5);
  const dueCount = revisions.filter((r) => r.isDue).length;
  const todayPendingCount = todayPlan
    ? todayPlan.blocks.filter((b) => b.status !== 'completed').length
    : 0;
  const todayTotalCount = todayPlan ? todayPlan.blocks.length : 0;

  const activeIds = settings.activeSubjectIds ?? [];
  const activeSet = new Set(activeIds);
  const activeOrder = new Map(activeIds.map((id, idx) => [id, idx]));
  const activeMatches = mastery.subjects
    .filter((s) => activeSet.has(s.subjectId))
    .sort((a, b) => (activeOrder.get(a.subjectId) ?? 0) - (activeOrder.get(b.subjectId) ?? 0));
  const featuredSubjects = activeMatches.length > 0 ? activeMatches : mastery.subjects.slice(0, 3);
  const showingActiveSubjects = activeMatches.length > 0;
  const ringColors: Array<'olive' | 'amber' | 'cobalt' | 'red'> = ['olive', 'amber', 'cobalt', 'red'];

  const checklistSteps: Array<{
    done: boolean;
    title: string;
    desc: string;
    actionLabel: string;
    onClick: () => void;
    optional?: boolean;
  }> = [
    {
      done: setupChecklist.hasSubjects,
      title: 'Load Subjects & Syllabus',
      desc: 'Seed the sanitized 11-subject CS/IT catalog in one click, add manually, or import JSON.',
      actionLabel: setupChecklist.hasSubjects ? 'View Syllabus' : 'Load Template',
      onClick: setupChecklist.hasSubjects ? () => onNavigate('curriculum') : () => void onSeedTemplate(),
    },
    {
      done: setupChecklist.hasActiveSubjects,
      title: 'Pick 2–3 Starter Subjects',
      desc: 'Choose active subjects so your daily queue stays focused instead of overwhelming.',
      actionLabel: 'Open Timetable',
      onClick: () => onNavigate('timetable'),
    },
    {
      done: setupChecklist.hasCompletedBlock,
      title: 'Complete Your First Study Block',
      desc: 'Check off one lecture or DPP to start EWMA pace and study heatmap tracking.',
      actionLabel: 'Go to Today',
      onClick: () => onNavigate('timetable'),
    },
    {
      done: setupChecklist.hasPyqData || setupChecklist.hasGateGrindKey,
      title: 'Link GATE Grind or Log PYQs',
      desc: 'Connect your pyq_... key for direct sync or quick-log solved questions per subject.',
      actionLabel: 'Open PYQ Grind',
      onClick: () => onNavigate('pyq'),
    },
    {
      done: setupChecklist.hasTickTickToken,
      title: 'Optional: TickTick Effort Ring',
      desc: 'Save your Personal API Token in server/.env for Stopwatch effort telemetry.',
      actionLabel: 'Open Settings',
      onClick: () => onNavigate('settings'),
      optional: true,
    },
    {
      done: setupChecklist.examDateSet,
      title: 'Confirm Target Exam Date',
      desc: `Currently locked to ${formatDateShort(settings.examDate)} (${countdown.daysRemaining}d remaining).`,
      actionLabel: 'Adjust in Settings',
      onClick: () => onNavigate('settings'),
      optional: true,
    },
  ];
  const coreChecklistDone = checklistSteps.filter((s) => !s.optional).every((s) => s.done);
  const completedCount = checklistSteps.filter((s) => s.done).length;
  const showCompactChecklist = !isEmpty && !meta.setupDismissed && !coreChecklistDone;

  return (
    <div className="flex-col gap-3">
      <h1 className="sr-only">Dashboard</h1>
      {/* COMPACT BLUEPRINT STRIP: Heading, Readiness Snapshot & Single Pop CTA */}
      {(() => {
        const phaseMeta: Record<typeof countdown.phase, { ctaLabel: string; ctaTab: string }> = {
          Foundation: { ctaLabel: "Open Today's Plan", ctaTab: 'timetable' },
          'Deep PYQ Grind': { ctaLabel: 'Open PYQ Grind', ctaTab: 'pyq' },
          'Mock & Revision': { ctaLabel: 'Open Revision Queue', ctaTab: 'revision' },
          'Exam Sprint': { ctaLabel: 'Open PYQ & War Sheet', ctaTab: 'pyq' },
        };
        const pm = phaseMeta[countdown.phase];
        return (
          <section
            className="blueprint-panel blueprint-panel-compact"
            data-tour="dash-hero"
            style={{
              color: '#ffffff',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px 16px',
            }}
          >
            <div
              className="flex-row flex-wrap tabular-nums"
              style={{
                minWidth: 0,
                flex: '1 1 260px',
                alignItems: 'center',
                gap: '4px 14px',
                fontFamily: 'var(--font-mono)',
                fontSize: '13px',
                fontWeight: 600,
                color: '#ffffff',
                lineHeight: 1.3,
              }}
            >
              <span>{countdown.phase}</span>
              <span>
                <strong>{Math.round(mastery.overallPct)}%</strong> overall ({data.subjects.length} subj)
              </span>
              <span>
                <strong>{todayPendingCount}</strong>/{todayTotalCount} left today
              </span>
              <span>
                <strong>{dueCount}</strong> due
              </span>
            </div>

            <button
              type="button"
              className="btn-pop"
              onClick={() => onNavigate(pm.ctaTab)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              {pm.ctaLabel}
              <ArrowRight size={14} className="nudge-arrow" />
            </button>
          </section>
        );
      })()}

      {/* MONTH-END GATE WRAPPED NUDGE */}
      {showWrappedNudge && wrappedNudge && onOpenWrapped && (
        <div
          role="status"
          className="flex-between flex-wrap gap-2"
          style={{
            padding: '8px 14px',
            borderRadius: '10px',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-container)',
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
          }}
        >
          <span className="flex-row gap-2" style={{ alignItems: 'center', color: 'var(--text-primary)' }}>
            <Sparkles size={13} aria-hidden="true" style={{ color: 'var(--status-warning)' }} />
            <span>
              Your <strong>{wrappedNudge.label}</strong> GATE Wrapped is ready
            </span>
          </span>
          <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
            <ActionButton size="sm" status="cobalt" onClick={onOpenWrapped}>
              Open Wrapped
              <ArrowRight size={12} aria-hidden="true" />
            </ActionButton>
            <button
              type="button"
              className="btn-rect"
              aria-label="Dismiss GATE Wrapped notice"
              onClick={() => {
                writeStringPref(`gcc-wrapped-nudge-dismissed:${wrappedNudge.key}`, '1');
                setWrappedNudgeDismissedKey(wrappedNudge.key);
              }}
              style={{ padding: '4px 6px' }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* FULL-DAY TIMING TAPE FROM REPORTS */}
      <FullDayTimeline
        date={data.today}
        report={dayClock}
        loading={dayClockLoading}
        error={dayClockError}
        onRetry={() => void loadDayClock(data.today)}
        compact
        dataTour="dash-day-timeline"
      />

      <SetupBannersCard
        isEmpty={isEmpty}
        showCompactChecklist={showCompactChecklist}
        examDate={settings.examDate}
        daysRemaining={countdown.daysRemaining}
        checklistSteps={checklistSteps}
        completedCount={completedCount}
        busyAction={busyAction}
        onOpenOnboarding={onOpenOnboarding}
        onSeedTemplate={onSeedTemplate}
        onLoadDemo={onLoadDemo}
        onOpenWalkthroughs={onOpenWalkthroughs}
        onOpenSyncModal={onOpenSyncModal}
        onDismissChecklist={onDismissChecklist}
      />

      <DashboardRingsGrid
        todayPlan={todayPlan}
        meta={meta}
        settings={settings}
        dueCount={dueCount}
        effortSummary={effortSummary}
        effortPct={effortPct}
        weeklyEffortPct={weeklyEffortPct}
        mastery={mastery}
        featuredSubjects={featuredSubjects}
        showingActiveSubjects={showingActiveSubjects}
        ringColors={ringColors}
        onNavigate={onNavigate}
      />

      <section className="corkboard-panel" data-tour="dash-corkboard" aria-label="Quick Sprint Launchers" style={{ padding: '18px' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '16px',
          }}
        >
          <button
            type="button"
            className="note-card note-yellow"
            onClick={() => onNavigate('timetable')}
          >
            <div className="flex-between" style={{ width: '100%' }}>
              <div className="note-title">Today&apos;s Queue</div>
              <ArrowRight size={14} className="nudge-arrow" />
            </div>
            <div
              className="tabular-nums"
              style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', marginTop: '6px' }}
            >
              {data.goalSummary?.status === 'no_active_subjects'
                ? 'Pick active subjects'
                : `${todayPendingCount} pending · ${capacityHours.toFixed(1)}h cap`}
            </div>
          </button>

          <button
            type="button"
            className="note-card note-sky"
            onClick={() => onNavigate('revision')}
          >
            <div className="flex-between" style={{ width: '100%' }}>
              <div className="note-title">Revision Sprint</div>
              <ArrowRight size={14} className="nudge-arrow" />
            </div>
            <div
              className="tabular-nums"
              style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', marginTop: '6px' }}
            >
              {dueCount} due · {revisions.length} tracked
            </div>
          </button>

          <button
            type="button"
            className="note-card note-mint"
            onClick={() => onNavigate('pyq')}
          >
            <div className="flex-between" style={{ width: '100%' }}>
              <div className="note-title">PYQ Grind</div>
              <ArrowRight size={14} className="nudge-arrow" />
            </div>
            <div
              className="tabular-nums"
              style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', marginTop: '6px' }}
            >
              {mastery.pyqSolved}/{mastery.pyqTarget} PYQs · {Math.round(mastery.overallPct)}% mastery
              {data.gateGrindSnapshot?.aptitude?.topics?.length
                ? ` · ${data.gateGrindSnapshot.aptitude.topics.length} apt`
                : data.gateGrindSnapshot?.tests?.length
                  ? ` · ${data.gateGrindSnapshot.tests.length} tests`
                  : ''}
            </div>
          </button>
        </div>
      </section>

      {/* CONSISTENCY HEATMAP, DONE TODAY & NEXT WINS */}
      {data.activityHeatmap && (
        <div className="bento-grid">
          <div className="col-span-12" data-tour="dash-heatmap">
            <ActivityHeatmapCard heatmap={data.activityHeatmap} />
          </div>
          <div className="col-span-12" data-tour="dash-wins">
            <DoneListAndWinsCard
              doneList={data.doneListToday ?? []}
              nextWins={data.nextNearestWins ?? []}
              onNavigate={onNavigate}
            />
          </div>
          <div className="col-span-12">
            <OnThisDayCard />
          </div>
        </div>
      )}

      {/* LOWER INSTRUMENT GRID: M-02 Today's Timetable + M-05 Spaced Repetition */}
      <div className="bento-grid">
        {/* M-02: Today's Frozen / Closed Timetable */}
        <SurfaceCard
          className="col-span-5"
          title="Today's Timetable"
          titleBadge={
            todayPlan?.closed ? (
              <span className="badge badge-olive">
                <CheckCircle2 size={10} aria-hidden="true" />
                Closed{formatClosedTime(todayPlan.closedAt) ? ` · ${formatClosedTime(todayPlan.closedAt)}` : ''}
              </span>
            ) : (
              <span className="badge badge-cobalt">
                <Lock size={10} aria-hidden="true" />
                {todayPlan?.frozen ? 'Frozen' : 'Active'}
              </span>
            )
          }
          headerRight={
            <ActionButton
              size="sm"
              variant={todayPlan?.closed ? 'default' : 'primary'}
              onClick={onOpenCloseDay}
              disabled={!todayPlan}
            >
              {todayPlan?.closed ? 'Re-close Day' : 'Close Day'}
            </ActionButton>
          }
        >
          <PanelFrame padding="sm" className="flex-col gap-2 flex-1">
            {!todayPlan || todayPlan.blocks.length === 0 ? (
              <div className="ui-empty-state" style={{ padding: '26px 12px' }}>
                <CheckCircle2 size={20} className="text-dim" />
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  {data.goalSummary?.status === 'no_active_subjects'
                    ? 'Pick active subjects in Timetable to build your daily study list.'
                    : 'No blocks queued for today.'}
                </span>
                <ActionButton size="sm" variant="ghost" onClick={() => onNavigate('timetable')}>
                  {data.goalSummary?.status === 'no_active_subjects' ? 'Pick Active Subjects' : 'View Timetable'}
                </ActionButton>
              </div>
            ) : (
              (() => {
                const firstPendingIdx = todayPlan.blocks.findIndex((b) => b.status !== 'completed');
                return todayPlan.blocks.slice(0, 6).map((block, idx) => {
                  const done = block.status === 'completed';
                  const isFocusActive = !done && idx === firstPendingIdx;
                  return (
                    <div
                      key={block.id}
                      className={`ui-list-item flex-col ${done ? 'ui-list-item-done' : ''} ${isFocusActive ? 'focus-active' : ''}`}
                      style={{ alignItems: 'stretch', gap: '6px' }}
                    >
                      <div className="flex-between gap-2" style={{ width: '100%' }}>
                        <div className="flex-row gap-2 flex-1" style={{ minWidth: 0 }}>
                          <button
                            type="button"
                            className={`ui-checkbox hit-expand ${done ? 'ui-checkbox-checked' : ''}`}
                            aria-label={`Toggle ${block.title}`}
                            onClick={() => {
                              if (!done && block.type === 'revision') {
                                setGradingBlockId((prev) => (prev === block.id ? null : block.id));
                              } else {
                                setGradingBlockId(null);
                                void onToggleBlock(todayPlan.date, block);
                              }
                            }}
                          >
                            {done ? <Check size={12} className="check-morph" /> : null}
                          </button>
                          <div className="flex-1" style={{ minWidth: 0 }}>
                            <div className="ui-list-item-title">
                              {block.subjectCode} · {block.title}
                            </div>
                            <div className="ui-list-item-meta">
                              {block.plannedMinutes}m planned · {block.meta ? `${block.meta} · ` : ''}
                              {block.type.toUpperCase()}
                            </div>
                          </div>
                        </div>
                        <StatusDot color={blockStatusTone(block.type, done)} />
                      </div>
                      {!done && block.type === 'revision' && gradingBlockId === block.id && (
                        <div
                          className="flex-row gap-1 flex-wrap"
                          role="group"
                          aria-label={`Grade confidence for ${block.title}`}
                          style={{ paddingLeft: '30px', alignItems: 'center' }}
                        >
                          {(['low', 'medium', 'high'] as const).map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              className={`conf-btn conf-btn-${lvl}`}
                              onClick={() => {
                                setGradingBlockId(null);
                                void onToggleBlock(todayPlan.date, block, undefined, lvl);
                              }}
                            >
                              {lvl === 'low' ? 'Low' : lvl === 'medium' ? 'Med' : 'High'}
                            </button>
                          ))}
                          <button
                            type="button"
                            className="btn-rect"
                            aria-label="Cancel grading"
                            onClick={() => setGradingBlockId(null)}
                            style={{ padding: '4px 6px' }}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                });
              })()
            )}
            {todayPlan && todayPlan.blocks.length > 6 && (
              <button
                type="button"
                className="btn-rect"
                onClick={() => onNavigate('timetable')}
                style={{ width: '100%', justifyContent: 'center', marginTop: '4px' }}
              >
                +{todayPlan.blocks.length - 6} more in Timetable →
              </button>
            )}
          </PanelFrame>

          <RangeSlider
            min={3.5}
            max={8}
            step={0.5}
            value={capacityHours}
            onChange={(val) => setDraftCapacityMin(Math.round(val * 60))}
            onCommit={(val) => {
              void onCapacityChange(Math.round(val * 60)).then((ok) => {
                if (ok === false) setDraftCapacityMin(todayCapacityMinutes);
              });
            }}
            label={`Daily Capacity · ${capacityHours.toFixed(1)} hrs`}
            valueDisplay={`Pace: ${meta.currentPaceFactor.toFixed(2)}×`}
            footerLeft="Whole blocks only · Never split"
            footerRight="3.5h — 8.0h"
            accentColor="cobalt"
          />
        </SurfaceCard>

        {/* Spaced Repetition Due First */}
        <SurfaceCard
          className="col-span-7"
          title="Revision Queue"
          headerRight={
            <button
              type="button"
              className="ui-tab"
              style={{ padding: '3px 10px', fontSize: '11px' }}
              onClick={() => onNavigate('revision')}
            >
              Open Full Queue
            </button>
          }
          footer={
            <div className="flex-between">
              <span className="text-dim" style={{ fontSize: '11px' }}>Auto-sorted oldest &amp; overdue first</span>
              <div className="flex-row gap-2">
                {revisions.length > topRevisions.length && (
                  <button
                    type="button"
                    className="tip-dismiss"
                    onClick={() => onNavigate('revision')}
                  >
                    +{revisions.length - topRevisions.length} more →
                  </button>
                )}
                <span
                  className={
                    dueCount === 0
                      ? 'text-muted'
                      : dueCount <= 2
                        ? 'text-olive'
                        : dueCount <= 4
                          ? 'text-amber'
                          : 'text-red'
                  }
                  style={{ fontSize: '11px', fontWeight: 600 }}
                >
                  {dueCount} due
                </span>
              </div>
            </div>
          }
        >
          <PanelFrame padding="md" className="flex-col gap-3 flex-1" style={{ justifyContent: 'space-between' }}>
            {topRevisions.length === 0 ? (
              <div className="ui-empty-state">
                <StatusDot color="olive" />
                <h3 className="ui-empty-title">Queue clear</h3>
                <p className="ui-empty-desc">
                  Chapters auto-enroll here when their last PW lecture is completed, or you can add any chapter manually.
                </p>
                <ActionButton size="sm" onClick={() => onNavigate('revision')}>
                  Open Revision Queue
                </ActionButton>
              </div>
            ) : (
              <div className="ui-table-wrap">
                <table className="ui-table">
                  <thead>
                    <tr>
                      <th>Chapter</th>
                      <th>Days</th>
                      <th>Stage</th>
                      <th>Confidence</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topRevisions.map((row, idx) => {
                      const badge = confidenceBadge(row.confidence);
                      const isExpanded = expandedRevIds.has(row.id);
                      const rowCls =
                        idx === 0 && row.isDue
                          ? 'row-focus-active'
                          : !row.isDue
                            ? 'row-focus-dimmed'
                            : '';
                      const rowAccentStyle = {
                        boxShadow:
                          row.daysOverdue > 0 || row.confidence === 'low'
                            ? 'inset 3px 0 0 #e5484d'
                            : row.confidence === 'medium'
                              ? 'inset 3px 0 0 #ffe066'
                              : 'inset 3px 0 0 #34d399',
                      };
                      return (
                        <React.Fragment key={row.id}>
                          <tr className={rowCls} style={rowAccentStyle}>
                            <td className="text-bright" style={{ fontWeight: 600 }}>
                              {row.chapterTitle}{' '}
                              <span className="text-muted font-mono-tech" style={{ fontSize: '11px', fontWeight: 400 }}>
                                ({row.subjectName})
                              </span>
                            </td>
                            <td
                              className={`font-mono-tech ${row.daysOverdue > 0 ? 'text-red' : row.isDue ? 'text-amber' : 'text-body'}`}
                              style={{ fontWeight: 600 }}
                            >
                              {row.daysSinceRevision}d
                            </td>
                            <td className="font-mono-tech" style={{ whiteSpace: 'nowrap' }}>{row.stageLabel}</td>
                            <td>
                              <span className={badge.cls}>
                                <StatusDot color={badge.led} />
                                {badge.text}
                              </span>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-expand hit-expand"
                                aria-expanded={isExpanded}
                                onClick={() => toggleRevExpanded(row.id)}
                              >
                                {isExpanded ? 'Hide' : 'Method'}
                                <ChevronDown size={12} className="expand-chevron" />
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className={rowCls}>
                              <td
                                colSpan={5}
                                style={{
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: '12px',
                                  lineHeight: 1.5,
                                  color: 'var(--text-secondary)',
                                  paddingTop: '6px',
                                  paddingBottom: '12px',
                                  borderTop: 'none',
                                }}
                              >
                                <span className="text-dim" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em', marginRight: '8px' }}>
                                  METHOD:
                                </span>
                                {row.actionMethod}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div
              className="flex-between flex-wrap gap-2"
              style={{
                paddingTop: '10px',
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <span className="flex-row gap-1 font-mono-tech text-dim" style={{ fontSize: '10px', alignItems: 'center', minWidth: 0 }}>
                <span style={{ overflowWrap: 'anywhere' }}>
                  QUEUE LOAD:{' '}
                  <strong
                    className={
                      dueCount === 0
                        ? 'text-muted'
                        : dueCount <= 2
                          ? 'text-olive'
                          : dueCount <= 4
                            ? 'text-amber'
                            : 'text-red'
                    }
                  >
                    {dueCount} DUE BLOCK{dueCount === 1 ? '' : 'S'}
                  </strong>{' '}
                  · Repair due before advancing
                </span>
                <InfoTip
                  label="About the queue load meter"
                  align="end"
                  placement="above"
                  text="Queue load meter: 1–2 low (green) · 3–4 moderate (amber) · 5–6+ heavy (red)."
                />
              </span>
              <div className="meter-strip" aria-hidden="true" style={{ flexShrink: 0 }}>
                {Array.from({ length: 6 }).map((_, idx) => {
                  const active = idx < Math.min(6, dueCount);
                  const tone = idx < 2 ? 'olive' : idx < 4 ? 'amber' : 'red';
                  return (
                    <span
                      key={idx}
                      className={`meter-seg ${active ? `meter-seg-${tone}` : ''}`}
                    />
                  );
                })}
              </div>
            </div>
          </PanelFrame>
        </SurfaceCard>
      </div>
    </div>
  );
};
