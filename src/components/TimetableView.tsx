import React, { useEffect, useRef, useState } from 'react';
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
  formatMinutes,
  resolveBlockConfidence,
  resolveBlockRevision,
} from '@/utils/format';
import { recordStudySegment, syncStopwatchActualMinutes } from '@/utils/stopwatch';
import type { NotifyOptions } from '@/App';
import {
  InfoTip,
  PanelFrame,
  Sparkline,
  StatusDot,
  SurfaceCard,
  ActionButton,
} from './ui';
import { ChevronDown, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { FocusDrawer } from './FocusDrawer';
import { GoalPlannerPanel, type GoalPatchPayload } from './GoalPlannerPanel';
import { AddBlockModal } from './AddBlockModal';
import { TodayPlanCard } from './timetable/TodayPlanCard';
import { FuturePlansSection } from './timetable/FuturePlansSection';
import { BlockTimingModal } from './timetable/BlockTimingModal';
import type { SaveBlockTimingPayload } from './timetable/BlockTimingEditor';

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
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onOpenCloseDay: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void;
  openFocusBlockId?: string | null;
  onFocusRequestHandled?: () => void;
  tourExpandGoalSeq?: number;
  onLaunchPyqBlock?: (block: ScheduledBlock) => void;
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
  onLaunchPyqBlock,
}) => {
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [goalBusy, setGoalBusy] = useState(false);
  const goalPatchInFlightRef = useRef(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [expandedBlockIds, setExpandedBlockIds] = useState<Set<string>>(() => new Set());
  const [focusTarget, setFocusTarget] = useState<{ date: string; blockId: string } | null>(null);
  const [timingModalTarget, setTimingModalTarget] = useState<{ date: string; blockId: string } | null>(null);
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

  const resolvedFocusDayClosed = (() => {
    if (!focusTarget) return false;
    if (todayPlan && todayPlan.date === focusTarget.date) return Boolean(todayPlan.closed);
    return Boolean(futurePlans.find((d) => d.date === focusTarget.date)?.closed);
  })();
  const resolvedTimingBlock = (() => {
    if (!timingModalTarget) return null;
    if (todayPlan && todayPlan.date === timingModalTarget.date) {
      return todayPlan.blocks.find((b) => b.id === timingModalTarget.blockId) ?? null;
    }
    const day = futurePlans.find((d) => d.date === timingModalTarget.date);
    return day?.blocks.find((b) => b.id === timingModalTarget.blockId) ?? null;
  })();

  const handleSaveBlockTiming = async (
    date: string,
    block: ScheduledBlock,
    payload: SaveBlockTimingPayload,
  ): Promise<boolean> => {
    const patchBody: { actualMinutes: number | null; status?: 'completed' } = {
      actualMinutes: payload.actualMinutes,
      ...(payload.markComplete ? { status: 'completed' } : {}),
    };
    let patchRes: { autoAddedRevision?: boolean };
    try {
      patchRes = await api.patch<{ autoAddedRevision?: boolean }>(
        `/timetable/days/${date}/blocks/${block.id}`,
        patchBody,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save custom timing.', 'red');
      return false;
    }

    const capturedSegment = syncStopwatchActualMinutes(
      block.id,
      payload.actualMinutes,
      {
        title: block.title,
        subjectId: block.subjectId,
        subjectCode: block.subjectCode,
        kind: block.type,
        isFreeform: false,
      },
      { preserveRunningSegment: !payload.sessionRange },
    );
    if (capturedSegment) {
      await recordStudySegment(block, capturedSegment);
    }

    let sessionError: string | null = null;
    let exceedsSixHours = false;
    if (payload.sessionRange && payload.actualMinutes !== null) {
      const hasValidSubject = subjects.some((s) => s.id === block.subjectId);
      try {
        const sessionRes = await api.post<{ exceedsSixHours?: boolean }>('/study/sessions', {
          blockId: block.id,
          ...(hasValidSubject ? { subjectId: block.subjectId } : {}),
          subjectCode: block.subjectCode,
          kind: block.type,
          title: block.title,
          startTime: payload.sessionRange.startTime,
          endTime: payload.sessionRange.endTime,
        });
        exceedsSixHours = Boolean(sessionRes.exceedsSixHours);
      } catch (err) {
        sessionError = err instanceof Error ? err.message : 'Unknown error';
      }
    }

    await onRefresh();

    if (payload.actualMinutes === null) {
      onNotify(`Cleared logged timing for "${block.title}".`, 'cobalt');
    } else if (sessionError) {
      onNotify(
        `Saved ${formatMinutes(payload.actualMinutes)} on block, but failed to log Study Clock session: ${sessionError}`,
        'amber',
      );
    } else if (patchRes.autoAddedRevision) {
      onNotify(
        `Logged ${formatMinutes(payload.actualMinutes)} and completed — chapter auto-added to Spaced Repetition queue!`,
        'olive',
      );
    } else if (exceedsSixHours) {
      onNotify(
        `Logged ${formatMinutes(payload.actualMinutes)} for "${block.title}" (session exceeds 6h — double-check if unintended).`,
        'amber',
      );
    } else if (payload.markComplete) {
      onNotify(`Logged ${formatMinutes(payload.actualMinutes)} and completed "${block.title}".`, 'olive');
    } else if (payload.sessionRange) {
      onNotify(`Saved ${formatMinutes(payload.actualMinutes)} and added to Study Clock.`, 'olive');
    } else {
      onNotify(`Saved ${formatMinutes(payload.actualMinutes)} for "${block.title}".`, 'olive');
    }

    return true;
  };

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
    if (goalPatchInFlightRef.current) return;
    goalPatchInFlightRef.current = true;
    setGoalBusy(true);
    try {
      await api.patch('/timetable/goal', patch);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update study goal.', 'red');
    } finally {
      goalPatchInFlightRef.current = false;
      setGoalBusy(false);
    }
  };

  const handleRebuildToday = async () => {
    if (goalPatchInFlightRef.current) return;
    goalPatchInFlightRef.current = true;
    setGoalBusy(true);
    try {
      await api.post('/timetable/rebuild-today');
      await onRefresh();
      onNotify('Rebuilt Today keeping completed and pinned items.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to rebuild Today.', 'red');
    } finally {
      goalPatchInFlightRef.current = false;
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

  const removingBlockIdsRef = useRef<Set<string>>(new Set());

  const handleRemoveBlock = async (date: string, block: ScheduledBlock) => {
    const key = `${date}:${block.id}`;
    if (removingBlockIdsRef.current.has(key)) return;
    removingBlockIdsRef.current.add(key);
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
    } finally {
      removingBlockIdsRef.current.delete(key);
    }
  };

  const handleDeferBlocks = async (fromDate: string, blocks: ScheduledBlock[]) => {
    const nextDay = futurePlans.find((d) => d.date > fromDate);
    if (!nextDay) {
      onNotify('No future day available to defer into.', 'amber');
      return;
    }
    let deferred = 0;
    try {
      for (const block of blocks) {
        await api.post(`/timetable/days/${fromDate}/blocks/${block.id}/defer`, {
          toDate: nextDay.date,
        });
        deferred += 1;
      }
      await onRefresh();
      onNotify(
        deferred === 1
          ? `Deferred "${blocks[0].title}" → ${nextDay.date}.`
          : `Deferred ${deferred} blocks → ${nextDay.date}.`,
        'olive',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to defer block.';
      onNotify(
        deferred > 0
          ? `Deferred ${deferred} of ${blocks.length} block(s) before error: ${msg}`
          : msg,
        'red',
      );
      await onRefresh();
      throw err;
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

  const isTodayClosed = Boolean(todayPlan?.closed);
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

      {/* Collapsible Goal Summary Strip */}
      <div
        className="surface-card"
        data-tour="tt-goal-strip"
        style={{
          padding: '12px 16px',
          display: 'flex',
          flexDirection: 'row',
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

      <TodayPlanCard
        today={today}
        todayPlan={todayPlan}
        settings={settings}
        meta={meta}
        revisions={revisions}
        reopenBusy={reopenBusy}
        expandedBlockIds={expandedBlockIds}
        onOpenAddModal={setAddModalDate}
        onReopenDay={(d) => void handleReopenDay(d)}
        onSetFocusTarget={setFocusTarget}
        onToggleExpanded={toggleExpanded}
        onToggleBlock={onToggleBlock}
        onUpdateBlockConfidence={onUpdateBlockConfidence}
        onToggleLock={onToggleLock}
        onDeferBlock={(d, block) => void handleDeferBlocks(d, [block])}
        onDeferBlocks={handleDeferBlocks}
        onRemoveBlock={(d, block) => void handleRemoveBlock(d, block)}
        onEditTiming={(d, block) => setTimingModalTarget({ date: d, blockId: block.id })}
        onLaunchPyqBlock={onLaunchPyqBlock}
      />

      <FuturePlansSection
        today={today}
        futurePlans={futurePlans}
        futureDaysRange={futureDaysRange}
        collapsedFutureDates={collapsedFutureDates}
        expandedBlockIds={expandedBlockIds}
        revisions={revisions}
        onSetFutureDaysRange={setFutureDaysRange}
        onOpenAddModal={setAddModalDate}
        onToggleFutureDayCollapse={toggleFutureDayCollapse}
        onToggleExpanded={toggleExpanded}
        onSetFocusTarget={setFocusTarget}
        onToggleLock={onToggleLock}
        onRemoveBlock={(d, block) => void handleRemoveBlock(d, block)}
      />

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
        today={today}
        timezoneOffset={settings.timezoneOffset}
        dayClosed={resolvedFocusDayClosed}
        revision={resolvedFocusRevision}
        loggedConfidence={resolvedFocusConfidence}
        nextBlock={nextBlockAfterFocus}
        onSelectBlock={(next) => {
          if (focusTarget) setFocusTarget({ date: focusTarget.date, blockId: next.id });
        }}
        onClose={() => setFocusTarget(null)}
        onToggleComplete={onToggleBlock}
        onUpdateConfidence={onUpdateBlockConfidence}
        onSaveTiming={handleSaveBlockTiming}
      />

      <BlockTimingModal
        open={timingModalTarget !== null && resolvedTimingBlock !== null}
        block={resolvedTimingBlock}
        blockDate={timingModalTarget?.date ?? today}
        today={today}
        timezoneOffset={settings.timezoneOffset}
        onClose={() => setTimingModalTarget(null)}
        onSave={handleSaveBlockTiming}
      />

      <AddBlockModal
        open={addModalDate !== null}
        date={addModalDate ?? today}
        subjects={subjects}
        revisions={revisions}
        existingBlocks={
          addModalDate === todayPlan?.date
            ? todayPlan?.blocks ?? []
            : futurePlans.find((p) => p.date === addModalDate)?.blocks ?? []
        }
        onClose={() => setAddModalDate(null)}
        onAdded={onRefresh}
        onNotify={onNotify}
      />

      {/* Sticky mobile thumb-zone bar (<= 640px) */}
      <div className="mobile-thumb-bar" role="region" aria-label="Quick timetable actions">
        <button
          type="button"
          className="btn-rect"
          onClick={() => setAddModalDate(todayPlan?.date ?? today)}
        >
          + Add Item
        </button>
        <ActionButton
          size="sm"
          variant={isTodayClosed ? 'default' : 'primary'}
          status={isTodayClosed ? 'olive' : 'amber'}
          disabled={!todayPlan}
          onClick={onOpenCloseDay}
        >
          {isTodayClosed ? 'Re-close Day' : 'Close Day'}
        </ActionButton>
      </div>
    </div>
  );
};
