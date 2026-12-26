import React, { useEffect, useState } from 'react';
import type {
  AppMeta,
  AppSettings,
  ConfidenceLevel,
  DayPlan,
  EnrichedRevisionRow,
  GoalSummary,
  ScheduledBlock,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  blockBadgeClass as blockBadge,
  blockStatusTone as blockLed,
  confidenceBadgeMeta,
  confidenceLabel,
  formatClosedTime,
  formatWeekdayDateShort,
  resolveBlockConfidence,
  resolveBlockRevision,
} from '@/utils/format';
import type { NotifyOptions } from '@/App';
import {
  SurfaceCard,
  InfoTip,
  OverflowMenu,
  PanelFrame,
  Sparkline,
  StatusDot,
  ActionButton,
} from './ui';
import { ArrowRight, CalendarDays, Check, CheckCircle2, ChevronDown, Lock, Play, Plus, RefreshCw, SlidersHorizontal, Unlock, X } from 'lucide-react';
import { FocusDrawer } from './FocusDrawer';
import { GoalPlannerPanel, type GoalPatchPayload } from './GoalPlannerPanel';
import { AddBlockModal } from './AddBlockModal';

export interface TimetableViewProps {
  today: string;
  todayPlan: DayPlan | null;
  futurePlans: DayPlan[];
  subjects: Subject[];
  revisions: EnrichedRevisionRow[];
  meta: AppMeta;
  settings: AppSettings;
  goalSummary?: GoalSummary;
  onToggleBlock: (
    date: string,
    block: ScheduledBlock,
    actualMinutes?: number,
    confidence?: ConfidenceLevel,
  ) => Promise<boolean>;
  onUpdateBlockConfidence?: (
    date: string,
    block: ScheduledBlock,
    confidence: ConfidenceLevel,
  ) => Promise<boolean>;
  onToggleLock: (date: string, block: ScheduledBlock) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenCloseDay: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void;
  openFocusBlockId?: string | null;
  onFocusRequestHandled?: () => void;
  tourExpandGoalSeq?: number;
}

function formatDayHeading(iso: string, today: string): string {
  const base = formatWeekdayDateShort(iso);
  return iso === today ? `TODAY · ${base}` : base;
}

function formatBlockPrimaryTime(block: ScheduledBlock): string {
  if (block.status === 'completed' && block.actualMinutes !== undefined) {
    return `${block.actualMinutes}m actual`;
  }
  return `${block.plannedMinutes}m`;
}

function formatBlockDetailTime(block: ScheduledBlock): string {
  if (block.status === 'completed' && block.actualMinutes !== undefined) {
    return `${block.plannedMinutes}m planned · ${block.actualMinutes}m actual (pace-adj)`;
  }
  return `${block.plannedMinutes}m planned · ${block.adjustedMinutes}m pace-adj`;
}

export const TimetableView: React.FC<TimetableViewProps> = ({
  today,
  todayPlan,
  futurePlans,
  subjects,
  revisions,
  meta,
  settings,
  goalSummary,
  onToggleBlock,
  onUpdateBlockConfidence,
  onToggleLock,
  onUpdateSettings,
  onOpenCloseDay,
  onRefresh,
  onNotify,
  openFocusBlockId,
  onFocusRequestHandled,
  tourExpandGoalSeq = 0,
}) => {
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [prereqInfo, setPrereqInfo] = useState<{
    recommendedOrder: Array<{ id: string; code: string; name: string }>;
    warnings: Array<{ subjectId: string; subjectCode: string; message: string }>;
  } | null>(null);

  React.useEffect(() => {
    void api
      .get<{
        recommendedOrder: Array<{ id: string; code: string; name: string }>;
        warnings: Array<{ subjectId: string; subjectCode: string; message: string }>;
      }>('/timetable/prerequisites')
      .then((res) => setPrereqInfo(res))
      .catch(() => {});
  }, [settings.activeSubjectIds]);
  const [goalBusy, setGoalBusy] = useState(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [gradingBlockId, setGradingBlockId] = useState<string | null>(null);
  const [expandedBlockIds, setExpandedBlockIds] = useState<Set<string>>(() => new Set());
  const [focusTarget, setFocusTarget] = useState<{ date: string; blockId: string } | null>(null);
  const [addModalDate, setAddModalDate] = useState<string | null>(null);
  const [goalExpanded, setGoalExpanded] = useState(
    () => goalSummary?.status === 'no_active_subjects' || (settings.activeSubjectIds?.length ?? 0) === 0,
  );
  const [futureDaysRange, setFutureDaysRange] = useState<3 | 7 | 14>(7);
  const [collapsedFutureDates, setCollapsedFutureDates] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (tourExpandGoalSeq > 0) setGoalExpanded(true);
  }, [tourExpandGoalSeq]);

  useEffect(() => {
    if (!openFocusBlockId) return;
    const matchDay = [todayPlan, ...futurePlans].find((day) =>
      day?.blocks.some((b) => b.id === openFocusBlockId),
    );
    if (matchDay) {
      setFocusTarget({ date: matchDay.date, blockId: openFocusBlockId });
    }
    onFocusRequestHandled?.();
  }, [openFocusBlockId, todayPlan, futurePlans, onFocusRequestHandled]);

  const toggleExpanded = (blockId: string) => {
    setExpandedBlockIds((prev) => {
      const next = new Set(prev);
      if (next.has(blockId)) next.delete(blockId);
      else next.add(blockId);
      return next;
    });
  };

  const resolvedFocusBlock = (() => {
    if (!focusTarget) return null;
    if (todayPlan && todayPlan.date === focusTarget.date) {
      return todayPlan.blocks.find((b) => b.id === focusTarget.blockId) ?? null;
    }
    const day = futurePlans.find((d) => d.date === focusTarget.date);
    return day?.blocks.find((b) => b.id === focusTarget.blockId) ?? null;
  })();
  const resolvedFocusRevision = resolvedFocusBlock
    ? resolveBlockRevision(resolvedFocusBlock, revisions)
    : null;
  const resolvedFocusConfidence =
    resolvedFocusBlock && focusTarget
      ? resolveBlockConfidence(resolvedFocusBlock, focusTarget.date, resolvedFocusRevision)
      : undefined;

  const handleRecalcFuture = async () => {
    setRecalcBusy(true);
    try {
      await api.post('/timetable/recalculate');
      await onRefresh();
      onNotify('Recalculated future days only (Today unchanged).', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to recalculate future days.', 'red');
    } finally {
      setRecalcBusy(false);
    }
  };

  const handlePatchGoal = async (patch: GoalPatchPayload) => {
    setGoalBusy(true);
    try {
      await api.patch('/timetable/goal', patch);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update study goal.', 'red');
    } finally {
      setGoalBusy(false);
    }
  };

  const handleRebuildToday = async () => {
    setGoalBusy(true);
    try {
      await api.post('/timetable/rebuild-today');
      await onRefresh();
      onNotify('Rebuilt Today keeping completed and pinned items.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to rebuild Today.', 'red');
    } finally {
      setGoalBusy(false);
    }
  };

  const handleReopenDay = async (date: string) => {
    setReopenBusy(true);
    try {
      const res = await api.post<{ previousEwma: number; restoredEwma: number }>(
        `/timetable/days/${date}/reopen`,
      );
      await onRefresh();
      onNotify(
        `Day reopened · Pace restored ${res.previousEwma.toFixed(2)}× → ${res.restoredEwma.toFixed(2)}×`,
        'olive',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reopen day.', 'red');
    } finally {
      setReopenBusy(false);
    }
  };

  const handleRemoveBlock = async (date: string, block: ScheduledBlock) => {
    try {
      await api.delete(`/timetable/days/${date}/blocks/${block.id}`);
      await onRefresh();
      const canReAdd =
        block.type === 'lecture' ||
        block.type === 'dpp' ||
        block.type === 'revision' ||
        block.type === 'test';
      onNotify(
        `Removed "${block.title}" from ${date}.`,
        'cobalt',
        canReAdd
          ? {
              durationMs: 6000,
              action: {
                label: 'Undo',
                onClick: async () => {
                  try {
                    await api.post(`/timetable/days/${date}/blocks`, {
                      type: block.type,
                      subjectId: block.subjectId,
                      chapterId: block.chapterId,
                      lectureId: block.lectureId,
                      dppId: block.dppId,
                      revisionId: block.revisionId,
                      testId: block.testId,
                    });
                    await onRefresh();
                    onNotify(`Restored "${block.title}" to ${date}.`, 'olive');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Undo failed.', 'red');
                  }
                },
              },
            }
          : undefined,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove block.', 'red');
    }
  };

  const handleDeferBlock = async (fromDate: string, block: ScheduledBlock) => {
    const nextDay = futurePlans.find((d) => d.date > fromDate);
    if (!nextDay) {
      onNotify('No future day available to defer into.', 'amber');
      return;
    }
    try {
      await api.post(`/timetable/days/${fromDate}/blocks/${block.id}/defer`, {
        toDate: nextDay.date,
      });
      await onRefresh();
      onNotify(`Deferred "${block.title}" → ${nextDay.date}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to defer block.', 'red');
      await onRefresh();
    }
  };

  const toggleFutureDayCollapse = (date: string) => {
    setCollapsedFutureDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const activeFocusBlock =
    todayPlan?.blocks.find((b) => b.status !== 'completed') ?? null;
  const todayCompletedMinutes = todayPlan
    ? todayPlan.blocks
        .filter((b) => b.status === 'completed')
        .reduce((acc, b) => acc + (b.actualMinutes ?? b.plannedMinutes), 0)
    : 0;
  const todayPlannedMinutes = todayPlan
    ? todayPlan.blocks.reduce((acc, b) => acc + b.plannedMinutes, 0)
    : 0;
  const todayDonePct = todayPlannedMinutes > 0
    ? Math.min(100, Math.round((todayCompletedMinutes / todayPlannedMinutes) * 100))
    : 0;
  const isTodayClosed = Boolean(todayPlan?.closed);
  const sortedPaceHistory = [...meta.paceHistory].sort((a, b) => a.date.localeCompare(b.date));
  const todayHistoryIdx = todayPlan
    ? sortedPaceHistory.findIndex((h) => h.date === todayPlan.date)
    : -1;
  const todayClosedEntry = todayHistoryIdx >= 0 ? sortedPaceHistory[todayHistoryIdx] : null;
  const previousEwma = todayHistoryIdx > 0 ? sortedPaceHistory[todayHistoryIdx - 1].ewmaAfter : undefined;
  const effectiveDailyFactor = todayPlan?.dailyPaceFactor ?? todayClosedEntry?.dailyFactor;
  const effectiveEwmaAfter = todayPlan?.ewmaAfter ?? todayClosedEntry?.ewmaAfter;
  const closedTimeLabel = formatClosedTime(todayPlan?.closedAt);
  const activeCount = settings.activeSubjectIds?.length ?? 0;
  const capHours = (settings.weekdayCapacityMinutes / 60).toFixed(1);
  const nextBlockAfterFocus = (() => {
    if (!resolvedFocusBlock || !focusTarget) return null;
    const plan = focusTarget.date === todayPlan?.date
      ? todayPlan
      : futurePlans.find((d) => d.date === focusTarget.date);
    if (!plan) return null;
    return plan.blocks.find((b) => b.id !== resolvedFocusBlock.id && b.status !== 'completed') ?? null;
  })();

  return (
    <div className="flex-col gap-4">
      {/* Page Title Header */}
      <div className="flex-between flex-wrap gap-3" style={{ alignItems: 'flex-end' }}>
        <div>
          <div className="section-label" style={{ marginBottom: '4px' }}>
            ADAPTIVE SCHEDULER
          </div>
          <h1 className="page-title-mono" style={{ margin: 0 }}>
            Timetable
          </h1>
        </div>
        <div className="flex-row gap-2 flex-wrap">
          <span
            className="pace-timer-pill tabular-nums"
            data-tour="tt-pace-pill"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              fontFamily: 'var(--font-mono)',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            Pace {meta.currentPaceFactor.toFixed(2)}× · α={settings.paceEwmaAlpha.toFixed(2)}
            <InfoTip
              label="About pace EWMA"
              align="end"
              text={`EWMA (Exponentially Weighted Moving Average) blends today's actual÷planned ratio (weight α=${settings.paceEwmaAlpha.toFixed(2)}) with your prior pace factor, clamped to 0.40×–2.50×, to size future days realistically.`}
            />
          </span>
          <button
            type="button"
            className="btn-rect"
            data-tour="tt-recalc-btn"
            disabled={recalcBusy}
            onClick={() => void handleRecalcFuture()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: recalcBusy ? 'wait' : 'pointer' }}
          >
            <RefreshCw size={12} />
            {recalcBusy ? 'Packing...' : 'Recalc Future Only'}
          </button>
          <span data-tour="tt-close-day-btn" style={{ display: 'inline-flex' }}>
          <ActionButton
            size="sm"
            variant={isTodayClosed ? 'default' : 'primary'}
            status={isTodayClosed ? 'olive' : 'amber'}
            disabled={!todayPlan}
            onClick={onOpenCloseDay}
          >
            {isTodayClosed ? 'Day Closed · Re-close' : 'Close Day & Update Pace'}
          </ActionButton>
          </span>
        </div>
      </div>

      {prereqInfo && prereqInfo.warnings.length > 0 && (
        <div className="feedback-callout flex-between flex-wrap gap-2" style={{ padding: '10px 14px' }}>
          <div className="flex-col gap-1">
            <span className="font-mono-tech" style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>
              Prerequisite Sequence Check
            </span>
            <span className="font-mono-tech" style={{ fontSize: '11.5px' }}>
              {prereqInfo.warnings.map((w) => w.message).join(' · ')}
            </span>
          </div>
          <span className="badge badge-neutral" style={{ fontSize: '9.5px' }}>
            Order: {prereqInfo.recommendedOrder.map((s) => s.code).join(' → ')}
          </span>
        </div>
      )}

      {/* Collapsible Goal Summary Strip */}
      <div
        className="surface-card"
        data-tour="tt-goal-strip"
        style={{
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div className="flex-row gap-2 flex-wrap font-mono-tech" style={{ fontSize: '12px' }}>
          <StatusDot
            color={
              goalSummary?.status === 'on_track' || goalSummary?.status === 'all_done'
                ? 'olive'
                : goalSummary?.status === 'behind'
                  ? 'red'
                  : 'amber'
            }
          />
          <span className="text-bright" style={{ fontWeight: 700 }}>
            {goalSummary?.status === 'on_track'
              ? 'On Track'
              : goalSummary?.status === 'all_done'
                ? 'All Done'
                : goalSummary?.status === 'behind'
                  ? 'Behind Schedule'
                  : goalSummary?.status === 'tight'
                    ? 'Tight Pace'
                    : goalSummary?.status === 'no_active_subjects'
                      ? 'No Active Subjects'
                      : 'Goal Configured'}
          </span>
          <span className="text-muted">· {capHours}h/d cap</span>
          <span className="text-muted">· {activeCount} active {activeCount === 1 ? 'subject' : 'subjects'}</span>
          {goalSummary?.activeProjectedFinishDate && (
            <span className="text-cobalt">· Est. finish {goalSummary.activeProjectedFinishDate}</span>
          )}
        </div>
        <button
          type="button"
          className="btn-expand hit-expand"
          aria-expanded={goalExpanded}
          onClick={() => setGoalExpanded((v) => !v)}
        >
          <SlidersHorizontal size={12} aria-hidden="true" />
          {goalExpanded ? 'Hide Goal Planner' : 'Configure Goal'}
          <ChevronDown size={12} className="expand-chevron" aria-hidden="true" />
        </button>
      </div>

      {goalExpanded && (
        <div className="view-transition-in" data-tour="tt-goal-panel">
          <GoalPlannerPanel
            today={today}
            subjects={subjects}
            settings={settings}
            meta={meta}
            goalSummary={goalSummary}
            busy={goalBusy}
            onPatchGoal={handlePatchGoal}
            onUpdateSettings={onUpdateSettings}
            onRebuildToday={handleRebuildToday}
          />
        </div>
      )}

      {/* Today's Study List Card */}
      <div data-tour="tt-today-card">
      <SurfaceCard
        code="TODAY"
        title={todayPlan ? formatDayHeading(todayPlan.date, today) : 'Today'}
        titleBadge={
          isTodayClosed ? (
            <span className="badge badge-olive">
              <CheckCircle2 size={11} aria-hidden="true" />
              Closed{closedTimeLabel ? ` · ${closedTimeLabel}` : ''}
            </span>
          ) : undefined
        }
        status={isTodayClosed ? 'olive' : todayPlan && todayPlan.blocks.length > 0 ? 'cobalt' : 'amber'}
        headerRight={
          <div className="flex-row gap-2 flex-wrap">
            <button
              type="button"
              className="btn-rect hit-expand"
              data-tour="tt-add-item-btn"
              disabled={!todayPlan}
              title={
                todayPlan?.closed
                  ? 'Adds a locked item to today without altering closed pace until you re-close.'
                  : undefined
              }
              onClick={() => setAddModalDate(todayPlan?.date ?? today)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: !todayPlan ? 'not-allowed' : 'pointer' }}
            >
              <Plus size={12} />
              Add Item
            </button>
            <span
              className="pace-timer-pill tabular-nums"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '5px 12px',
                fontFamily: 'var(--font-mono)',
                fontSize: '11.5px',
                fontWeight: 600,
              }}
            >
              {todayPlan?.adjustedMinutes ?? 0}m / {todayPlan?.capacityMinutes ?? settings.weekdayCapacityMinutes}m
            </span>
          </div>
        }
      >
        {isTodayClosed && (
          <div
            className="ui-alert ui-alert-success flex-between flex-wrap gap-2 tabular-nums"
            role="status"
            style={{ marginBottom: '12px' }}
          >
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <StatusDot color="olive" />
              <span className="font-mono-tech" style={{ fontSize: '12px' }}>
                <strong>Day closed</strong>
                {closedTimeLabel ? ` at ${closedTimeLabel}` : ''}
                {effectiveDailyFactor !== undefined ? ` · Daily ${effectiveDailyFactor.toFixed(2)}×` : ''}
                {effectiveEwmaAfter !== undefined
                  ? previousEwma !== undefined
                    ? ` · EWMA ${previousEwma.toFixed(2)}× → ${effectiveEwmaAfter.toFixed(2)}×`
                    : ` · EWMA ${effectiveEwmaAfter.toFixed(2)}×`
                  : ''}
                {todayClosedEntry
                  ? ` · ${todayClosedEntry.completedBlocks} completed, ${todayClosedEntry.rolledOverBlocks} rolled forward`
                  : ''}
              </span>
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="btn-rect"
                disabled={reopenBusy}
                onClick={() => todayPlan && void handleReopenDay(todayPlan.date)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 10px' }}
              >
                <Unlock size={11} />
                {reopenBusy ? 'Reopening...' : 'Undo Close'}
              </button>
              {meta.paceHistory.length > 0 && (
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                    document
                      .getElementById('closed-days-log')
                      ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
                  }}
                >
                  View Log ↓
                </ActionButton>
              )}
            </div>
          </div>
        )}

        {activeFocusBlock && todayPlan && (
          <div className="stem-box" style={{ marginBottom: '12px' }}>
            <div className="flex-between flex-wrap gap-3">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '10.5px',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    opacity: 0.78,
                    marginBottom: '4px',
                  }}
                >
                  Active Focus Block · {activeFocusBlock.subjectCode}
                </div>
                <div
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '15px',
                    fontWeight: 700,
                  }}
                >
                  {activeFocusBlock.title}
                </div>
                <div
                  className="tabular-nums"
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '12px',
                    marginTop: '4px',
                    opacity: 0.85,
                  }}
                >
                  {activeFocusBlock.plannedMinutes}m planned · {activeFocusBlock.adjustedMinutes}m pace-adj
                  {activeFocusBlock.meta ? ` · ${activeFocusBlock.meta}` : ''}
                </div>
              </div>
              <div className="flex-row gap-2">
                <span className={blockBadge(activeFocusBlock.type)}>
                  {activeFocusBlock.type.toUpperCase()}
                </span>
                <button
                  type="button"
                  className="btn-rect hit-expand"
                  data-tour="tt-focus-btn"
                  onClick={() => setFocusTarget({ date: todayPlan.date, blockId: activeFocusBlock.id })}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  <Play size={11} />
                  Focus
                </button>
                {activeFocusBlock.type === 'revision' && gradingBlockId === activeFocusBlock.id ? (
                  <div className="flex-row gap-1" style={{ alignItems: 'center' }} role="group" aria-label="Select revision confidence">
                    {(['low', 'medium', 'high'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={`conf-btn conf-btn-${lvl}`}
                        onClick={() => {
                          setGradingBlockId(null);
                          void onToggleBlock(todayPlan.date, activeFocusBlock, undefined, lvl);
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
                ) : (
                  <ActionButton
                    size="sm"
                    variant="primary"
                    status="olive"
                    onClick={() => {
                      if (activeFocusBlock.type === 'revision') {
                        setGradingBlockId(activeFocusBlock.id);
                      } else {
                        void onToggleBlock(todayPlan.date, activeFocusBlock);
                      }
                    }}
                  >
                    Mark Complete
                  </ActionButton>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Today completion linear meter */}
        {todayPlan && todayPlan.blocks.length > 0 && (
          <div className="flex-col gap-1">
            <div className="flex-between font-mono-tech tabular-nums" style={{ fontSize: '11px' }}>
              <span className="text-muted">
                Today&apos;s progress · {todayPlan.blocks.filter((b) => b.status === 'completed').length} / {todayPlan.blocks.length} blocks
              </span>
              <span className={todayDonePct >= 100 ? 'text-olive' : 'text-cobalt'} style={{ fontWeight: 700 }}>
                {todayCompletedMinutes}m / {todayPlannedMinutes}m ({todayDonePct}%)
              </span>
            </div>
            <div className="ui-meter-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={todayDonePct} aria-label="Today's study completion">
              <div
                className={`ui-meter-fill ${todayDonePct >= 100 ? 'ui-meter-fill-olive' : ''}`}
                style={{ transform: `scaleX(${todayDonePct / 100})` }}
              />
            </div>
          </div>
        )}

        <PanelFrame padding="md" className="flex-col gap-2">
          {!todayPlan || todayPlan.blocks.length === 0 ? (
            <div className="ui-empty-state" style={{ padding: '18px' }}>
              <CalendarDays size={20} className="text-dim" />
              <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                Pick active subjects above or click + Add Item to build today&apos;s study list.
              </span>
              <ActionButton size="sm" variant="primary" status="olive" onClick={() => setAddModalDate(todayPlan?.date ?? today)}>
                <Plus size={12} />
                Add Item to Today
              </ActionButton>
            </div>
          ) : (
            todayPlan.blocks.map((block) => {
              const done = block.status === 'completed';
              const isExpanded = expandedBlockIds.has(block.id);
              const linkedRev = resolveBlockRevision(block, revisions);
              const loggedConf = resolveBlockConfidence(block, todayPlan.date, linkedRev);
              const confMeta = loggedConf ? confidenceBadgeMeta(loggedConf) : null;
              return (
                <div
                  key={block.id}
                  className={`ui-list-item flex-col ${done ? 'ui-list-item-done' : ''}`}
                  style={{ alignItems: 'stretch', gap: '8px' }}
                >
                  <div className="flex-between gap-2 flex-wrap" style={{ width: '100%' }}>
                    <div className="flex-row gap-2 flex-1" style={{ minWidth: 0 }}>
                      <button
                        type="button"
                        className={`ui-checkbox hit-expand ${done ? 'ui-checkbox-checked' : ''}`}
                        onClick={() => {
                          if (!done && block.type === 'revision') {
                            setGradingBlockId((prev) => (prev === block.id ? null : block.id));
                          } else {
                            setGradingBlockId(null);
                            void onToggleBlock(todayPlan.date, block);
                          }
                        }}
                        aria-label={`Toggle ${block.title}`}
                      >
                        {done ? <Check size={12} className="check-morph" /> : null}
                      </button>
                      <div className="flex-1" style={{ minWidth: 0 }}>
                        <div className="ui-list-item-title">
                          {block.subjectCode} · {block.title}
                        </div>
                        <div className="ui-list-item-meta tabular-nums">
                          {formatBlockPrimaryTime(block)}
                        </div>
                      </div>
                    </div>
                    <div className="flex-row gap-2">
                      {block.type === 'revision' && done && confMeta && (
                        <span className={confMeta.cls} title={`Recall confidence: ${confMeta.label}`}>
                          <StatusDot color={confMeta.led} />
                          {confMeta.label}
                        </span>
                      )}
                      <span className={blockBadge(block.type)}>{block.type.toUpperCase()}</span>
                      <button
                        type="button"
                        className="btn-expand hit-expand"
                        aria-expanded={isExpanded}
                        onClick={() => toggleExpanded(block.id)}
                      >
                        {isExpanded ? 'Hide' : 'Details'}
                        <ChevronDown size={12} className="expand-chevron" />
                      </button>
                      <button
                        type="button"
                        className="btn-rect hit-expand"
                        onClick={() => setFocusTarget({ date: todayPlan.date, blockId: block.id })}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 9px' }}
                      >
                        <Play size={10} />
                        Focus
                      </button>
                      <OverflowMenu
                        label={`More actions for ${block.title}`}
                        items={[
                          {
                            label: block.locked ? 'Unlock block' : 'Lock block',
                            icon: block.locked ? <Unlock size={12} /> : <Lock size={12} />,
                            onSelect: () => void onToggleLock(todayPlan.date, block),
                          },
                          ...(!done && !todayPlan.closed && (block.type === 'lecture' || block.type === 'dpp' || block.type === 'revision' || block.type === 'test')
                            ? [
                                {
                                  label: 'Defer → Tomorrow',
                                  icon: <ArrowRight size={12} />,
                                  onSelect: () => void handleDeferBlock(todayPlan.date, block),
                                },
                              ]
                            : []),
                          ...(!done && !todayPlan.closed
                            ? [
                                {
                                  label: 'Remove from today',
                                  icon: <X size={12} />,
                                  danger: true,
                                  onSelect: () => void handleRemoveBlock(todayPlan.date, block),
                                },
                              ]
                            : []),
                        ]}
                      />
                      <StatusDot color={blockLed(block.type, done)} />
                    </div>
                  </div>
                  {!done && block.type === 'revision' && gradingBlockId === block.id && (
                    <div
                      className="flex-between flex-wrap gap-2"
                      role="group"
                      aria-label={`Grade confidence for ${block.title}`}
                      style={{
                        paddingTop: '8px',
                        paddingLeft: '30px',
                        borderTop: '1px solid var(--border-subtle)',
                      }}
                    >
                      <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                        How confident was your recall?
                      </span>
                      <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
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
                    </div>
                  )}
                  {isExpanded && (
                    <div
                      className="font-mono-tech tabular-nums text-muted flex-col gap-2"
                      style={{
                        fontSize: '11.5px',
                        lineHeight: 1.5,
                        paddingTop: '8px',
                        paddingLeft: '30px',
                        borderTop: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div>
                        {formatBlockDetailTime(block)} · Status: {block.status}
                        {block.meta ? ` · ${block.meta}` : ''}
                        {block.type === 'revision' && done && loggedConf
                          ? ` · Confidence: ${confidenceLabel(loggedConf)}`
                          : ''}
                        {block.type === 'revision' && linkedRev
                          ? ` · Next due: ${linkedRev.nextDueDate}`
                          : ''}
                      </div>
                      {block.type === 'revision' && done && onUpdateBlockConfidence && (
                        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }} role="group" aria-label={`Edit recall confidence for ${block.title}`}>
                          <span className="text-dim" style={{ fontSize: '10.5px', fontWeight: 600 }}>
                            CONFIDENCE:
                          </span>
                          {(['low', 'medium', 'high'] as const).map((lvl) => {
                            const selected = loggedConf === lvl;
                            return (
                              <button
                                key={lvl}
                                type="button"
                                className={`conf-btn conf-btn-${lvl}${selected ? ' is-selected' : ''}`}
                                aria-pressed={selected}
                                onClick={() => {
                                  if (!selected) void onUpdateBlockConfidence(todayPlan.date, block, lvl);
                                }}
                                style={{ padding: '0 8px', fontSize: '10.5px' }}
                              >
                                {selected && <Check size={10} />}
                                {lvl === 'low' ? 'Low' : lvl === 'medium' ? 'Med' : 'High'}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </PanelFrame>
      </SurfaceCard>
      </div>

      {/* Future Days Range Switcher + Grid */}
      <div className="flex-between flex-wrap gap-2" data-tour="tt-future-section">
        <div className="section-label">UPCOMING DAYS ({Math.min(futureDaysRange, futurePlans.length)})</div>
        <div className="seg" role="tablist" aria-label="Upcoming days range">
          {([3, 7, 14] as const).map((days) => (
            <button
              key={days}
              type="button"
              role="tab"
              className="seg-btn"
              aria-selected={futureDaysRange === days}
              onClick={() => setFutureDaysRange(days)}
            >
              Next {days}d
            </button>
          ))}
        </div>
      </div>

      <div className="grid-2" style={{ gap: '14px' }}>
        {futurePlans.slice(0, futureDaysRange).map((day) => {
          const loadPct =
            day.capacityMinutes > 0
              ? Math.min(100, Math.round((day.adjustedMinutes / day.capacityMinutes) * 100))
              : 0;
          const isCollapsed = collapsedFutureDates.has(day.date);
          return (
            <SurfaceCard
              key={day.date}
              code="UPCOMING DAYS"
              title={formatDayHeading(day.date, today)}
              status={day.blocks.length > 0 ? 'amber' : 'off'}
              headerRight={
                <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setAddModalDate(day.date)}
                    title={`Add item to ${day.date}`}
                  >
                    <Plus size={11} />
                    Add
                  </ActionButton>
                  <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                    {day.adjustedMinutes}m / {day.capacityMinutes}m ({loadPct}%)
                  </span>
                  <button
                    type="button"
                    className="btn-expand hit-expand"
                    aria-expanded={!isCollapsed}
                    aria-label={isCollapsed ? `Expand ${day.date}` : `Collapse ${day.date}`}
                    onClick={() => toggleFutureDayCollapse(day.date)}
                  >
                    <ChevronDown size={12} className="expand-chevron" />
                  </button>
                </div>
              }
            >
              <div className="ui-meter-bar">
                <div
                  className={`ui-meter-fill ${loadPct > 92 ? 'ui-meter-fill-amber' : ''}`}
                  style={{ transform: `scaleX(${loadPct / 100})` }}
                />
              </div>
              {!isCollapsed && (
              <PanelFrame padding="sm" className="flex-col gap-2">
                {day.blocks.length === 0 ? (
                  <span className="font-mono-tech text-dim" style={{ fontSize: '11px', padding: '6px' }}>
                    Buffer / open day
                  </span>
                ) : (
                  day.blocks.map((block) => {
                    const isExpanded = expandedBlockIds.has(block.id);
                    const linkedRev = resolveBlockRevision(block, revisions);
                    const loggedConf = resolveBlockConfidence(block, day.date, linkedRev);
                    const confMeta = loggedConf ? confidenceBadgeMeta(loggedConf) : null;
                    return (
                      <div
                        key={block.id}
                        className={`ui-list-item flex-col ${block.status === 'completed' ? 'ui-list-item-done' : ''}`}
                        style={{ padding: '8px 10px', alignItems: 'stretch', gap: '6px' }}
                      >
                        <div className="flex-between gap-2" style={{ width: '100%' }}>
                          <div className="flex-1" style={{ minWidth: 0 }}>
                            <div className="ui-list-item-title" style={{ fontSize: '12px' }}>
                              {block.subjectCode} · {block.title}
                            </div>
                            <div className="ui-list-item-meta tabular-nums">
                              {formatBlockPrimaryTime(block)} · {block.type.toUpperCase()}
                            </div>
                          </div>
                          <div className="flex-row gap-1">
                            {block.type === 'revision' && block.status === 'completed' && confMeta && (
                              <span className={confMeta.cls} title={`Recall confidence: ${confMeta.label}`}>
                                <StatusDot color={confMeta.led} />
                                {confMeta.label}
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn-expand hit-expand"
                              aria-expanded={isExpanded}
                              onClick={() => toggleExpanded(block.id)}
                            >
                              {isExpanded ? 'Hide' : 'Details'}
                              <ChevronDown size={11} className="expand-chevron" />
                            </button>
                            <button
                              type="button"
                              className="btn-rect hit-expand"
                              onClick={() => setFocusTarget({ date: day.date, blockId: block.id })}
                              style={{ padding: '3px 7px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                            >
                              <Play size={9} />
                              Focus
                            </button>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              active={block.locked}
                              className="hit-expand"
                              onClick={() => void onToggleLock(day.date, block)}
                              title={block.locked ? 'Unlock block' : 'Lock block'}
                              aria-label={block.locked ? 'Unlock block' : 'Lock block'}
                            >
                              {block.locked ? <Lock size={11} /> : <Unlock size={11} />}
                            </ActionButton>
                            {block.status !== 'completed' && (
                              <ActionButton
                                variant="ghost"
                                size="sm"
                                className="hit-expand"
                                onClick={() => void handleRemoveBlock(day.date, block)}
                                title="Remove from this day"
                                aria-label={`Remove ${block.title}`}
                              >
                                <X size={11} />
                              </ActionButton>
                            )}
                          </div>
                        </div>
                        {isExpanded && (
                          <div
                            className="font-mono-tech tabular-nums text-muted"
                            style={{
                              fontSize: '11px',
                              paddingTop: '6px',
                              borderTop: '1px solid var(--border-subtle)',
                            }}
                          >
                            {formatBlockDetailTime(block)}
                            {block.meta ? ` · ${block.meta}` : ''}
                            {block.type === 'revision' && block.status === 'completed' && loggedConf
                              ? ` · Confidence: ${confidenceLabel(loggedConf)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </PanelFrame>
              )}
            </SurfaceCard>
          );
        })}
      </div>

      {/* Recent Pace EWMA History */}
      {meta.paceHistory.length > 0 && (
        <div id="closed-days-log" data-tour="tt-closed-log" style={{ scrollMarginTop: '72px' }}>
          <SurfaceCard code="PACE HISTORY" title="Closed Days Log" status="olive">
          {meta.paceHistory.length >= 2 && (
            <PanelFrame padding="sm" className="flex-col gap-1">
              <div className="flex-between font-mono-tech" style={{ fontSize: '11px' }}>
                <span className="text-muted">EWMA Pace Trend</span>
                <span className="text-amber">Target 1.00×</span>
              </div>
              <Sparkline
                variant="line"
                height={52}
                color="var(--status-warning)"
                referenceValue={1}
                ariaLabel="EWMA pace trend over recent closed days"
                data={[...meta.paceHistory].slice(-14).map((e) => ({
                  label: e.date,
                  value: e.ewmaAfter,
                  detail: `${e.date}: ${e.ewmaAfter.toFixed(2)}× (daily ${e.dailyFactor.toFixed(2)}×)`,
                }))}
              />
            </PanelFrame>
          )}
          <PanelFrame padding="sm">
            <div className="ui-table-wrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Planned</th>
                    <th>Actual</th>
                    <th>Daily Factor</th>
                    <th>
                      <span className="flex-row gap-1" style={{ display: 'inline-flex' }}>
                        EWMA After
                        <InfoTip
                          label="About EWMA After"
                          align="end"
                          placement="below"
                          text="Updated smoothed pace factor after closing this day: α × Daily Factor + (1 − α) × Previous EWMA (clamped 0.40×–2.50×)."
                        />
                      </span>
                    </th>
                    <th>Completed</th>
                    <th>Rolled</th>
                  </tr>
                </thead>
                <tbody>
                  {[...meta.paceHistory].reverse().slice(0, 10).map((entry) => {
                    const isTodayRow = entry.date === today;
                    return (
                      <tr key={entry.date} className={isTodayRow ? 'row-focus-active' : undefined}>
                        <td className="font-mono-tech text-bright">
                          <span className="flex-row gap-2" style={{ alignItems: 'center' }}>
                            {entry.date}
                            {isTodayRow && <span className="badge badge-olive">Today</span>}
                          </span>
                        </td>
                        <td className="font-mono-tech">{entry.plannedMinutes}m</td>
                        <td className="font-mono-tech">{entry.actualMinutes}m</td>
                        <td className="font-mono-tech text-cobalt">{entry.dailyFactor.toFixed(2)}×</td>
                        <td className="font-mono-tech text-amber">{entry.ewmaAfter.toFixed(2)}×</td>
                        <td className="font-mono-tech text-olive">{entry.completedBlocks}</td>
                        <td className="font-mono-tech">{entry.rolledOverBlocks}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </PanelFrame>
          </SurfaceCard>
        </div>
      )}

      <FocusDrawer
        block={resolvedFocusBlock}
        date={focusTarget?.date ?? today}
        revision={resolvedFocusRevision}
        loggedConfidence={resolvedFocusConfidence}
        nextBlock={nextBlockAfterFocus}
        onSelectBlock={(next) => {
          if (focusTarget) setFocusTarget({ date: focusTarget.date, blockId: next.id });
        }}
        onClose={() => setFocusTarget(null)}
        onToggleComplete={onToggleBlock}
        onUpdateConfidence={onUpdateBlockConfidence}
      />

      <AddBlockModal
        open={addModalDate !== null}
        date={addModalDate ?? today}
        subjects={subjects}
        revisions={revisions}
        onClose={() => setAddModalDate(null)}
        onAdded={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
};
