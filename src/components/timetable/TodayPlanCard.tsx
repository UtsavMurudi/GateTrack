import React, { useState } from 'react';
import type {
  AppMeta,
  AppSettings,
  ConfidenceLevel,
  DayPlan,
  EnrichedRevisionRow,
  ScheduledBlock,
} from '@shared/types';
import {
  blockBadgeClass as blockBadge,
  blockStatusTone as blockLed,
  confidenceBadgeMeta,
  confidenceLabel,
  formatBlockDetailTime,
  formatBlockPrimaryTime,
  formatClosedTime,
  formatWeekdayDateShort,
  resolveBlockConfidence,
  resolveBlockRevision,
} from '@/utils/format';
import {
  ActionButton,
  OverflowMenu,
  PanelFrame,
  StatusDot,
  SurfaceCard,
} from '../ui';
import {
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Lock,
  Play,
  Plus,
  Unlock,
  X,
} from 'lucide-react';

export { formatBlockPrimaryTime, formatBlockDetailTime };

export function formatDayHeading(iso: string, today: string): string {
  const base = formatWeekdayDateShort(iso);
  return iso === today ? `TODAY · ${base}` : base;
}

export interface TodayPlanCardProps {
  today: string;
  todayPlan: DayPlan | null;
  settings: AppSettings;
  meta: AppMeta;
  revisions: EnrichedRevisionRow[];
  reopenBusy: boolean;
  expandedBlockIds: Set<string>;
  onOpenAddModal: (date: string) => void;
  onReopenDay: (date: string) => void;
  onSetFocusTarget: (target: { date: string; blockId: string }) => void;
  onToggleExpanded: (id: string) => void;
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
  onDeferBlock: (date: string, block: ScheduledBlock) => void;
  onDeferBlocks?: (date: string, blocks: ScheduledBlock[]) => Promise<void>;
  onRemoveBlock: (date: string, block: ScheduledBlock) => void;
  onEditTiming?: (date: string, block: ScheduledBlock) => void;
  onLaunchPyqBlock?: (block: ScheduledBlock) => void;
}

export const TodayPlanCard: React.FC<TodayPlanCardProps> = ({
  today,
  todayPlan,
  settings,
  meta,
  revisions,
  reopenBusy,
  expandedBlockIds,
  onOpenAddModal,
  onReopenDay,
  onSetFocusTarget,
  onToggleExpanded,
  onToggleBlock,
  onUpdateBlockConfidence,
  onToggleLock,
  onDeferBlock,
  onDeferBlocks,
  onRemoveBlock,
  onEditTiming,
  onLaunchPyqBlock,
}) => {
  const [gradingBlockId, setGradingBlockId] = useState<string | null>(null);
  const [selectedBlockIds, setSelectedBlockIds] = useState<Set<string>>(() => new Set());
  const [batchDeferBusy, setBatchDeferBusy] = useState(false);
  const isTodayClosed = Boolean(todayPlan?.closed);
  const activeFocusBlock =
    todayPlan?.blocks.find((b) => b.status !== 'completed') ?? null;
  const remainingBlocks = todayPlan
    ? activeFocusBlock
      ? todayPlan.blocks.filter((b) => b.id !== activeFocusBlock.id)
      : todayPlan.blocks
    : [];
  const eligibleRemainingIds = remainingBlocks
    .filter(
      (b) =>
        b.status !== 'completed' &&
        (b.type === 'lecture' || b.type === 'dpp' || b.type === 'revision' || b.type === 'test'),
    )
    .map((b) => b.id);
  const visibleSelectedIds = eligibleRemainingIds.filter((id) => selectedBlockIds.has(id));

  React.useEffect(() => {
    setSelectedBlockIds(new Set());
    setGradingBlockId(null);
  }, [todayPlan?.date, isTodayClosed]);

  React.useEffect(() => {
    if (!gradingBlockId) return;
    const match = todayPlan?.blocks.find((b) => b.id === gradingBlockId);
    if (!match || match.status === 'completed') {
      setGradingBlockId(null);
    }
  }, [gradingBlockId, todayPlan?.blocks]);

  const toggleSelectBlock = (id: string) => {
    setSelectedBlockIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const handleBatchDefer = async () => {
    if (!todayPlan || todayPlan.closed || batchDeferBusy) return;
    const toDefer = remainingBlocks.filter((b) => visibleSelectedIds.includes(b.id));
    if (toDefer.length === 0) return;
    setBatchDeferBusy(true);
    try {
      if (onDeferBlocks) {
        await onDeferBlocks(todayPlan.date, toDefer);
      } else {
        for (const block of toDefer) {
          onDeferBlock(todayPlan.date, block);
        }
      }
      setSelectedBlockIds(new Set());
    } catch {
      // Partial failure already reported by handler; keep remaining selection visible
    } finally {
      setBatchDeferBusy(false);
    }
  };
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
  const sortedPaceHistory = [...meta.paceHistory].sort((a, b) => a.date.localeCompare(b.date));
  const todayHistoryIdx = todayPlan
    ? sortedPaceHistory.findIndex((h) => h.date === todayPlan.date)
    : -1;
  const todayClosedEntry = todayHistoryIdx >= 0 ? sortedPaceHistory[todayHistoryIdx] : null;
  const previousEwma =
    todayHistoryIdx > 0
      ? sortedPaceHistory[todayHistoryIdx - 1].ewmaAfter
      : todayClosedEntry?.prevEwma;
  const effectiveDailyFactor = todayPlan?.dailyPaceFactor ?? todayClosedEntry?.dailyFactor;
  const effectiveEwmaAfter = todayPlan?.ewmaAfter ?? todayClosedEntry?.ewmaAfter;
  const closedTimeLabel = formatClosedTime(todayPlan?.closedAt);

  const renderPyqLaunchButton = (block: ScheduledBlock, primary = false) =>
    (block.pyqDailyDate || block.pyqTestId) && onLaunchPyqBlock ? (
      <button
        type="button"
        className="btn-rect hit-expand"
        onClick={() => onLaunchPyqBlock(block)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: primary ? '5px 12px' : '4px 9px',
          ...(primary ? { borderColor: 'var(--control-selected-line)' } : {}),
        }}
      >
        <Play size={primary ? 11 : 10} />
        Launch
      </button>
    ) : null;

  return (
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
            onClick={() => onOpenAddModal(todayPlan?.date ?? today)}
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
              onClick={() => todayPlan && onReopenDay(todayPlan.date)}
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
                  fontSize: '11px',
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
                {activeFocusBlock.actualMinutes !== undefined
                  ? ` · ${activeFocusBlock.actualMinutes}m logged`
                  : ''}
                {activeFocusBlock.meta ? ` · ${activeFocusBlock.meta}` : ''}
              </div>
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0 }}>
              <span className={blockBadge(activeFocusBlock.type)}>
                {activeFocusBlock.type.toUpperCase()}
              </span>
              {renderPyqLaunchButton(activeFocusBlock, true)}
              <button
                type="button"
                className="btn-rect hit-expand"
                data-tour="tt-focus-btn"
                onClick={() => onSetFocusTarget({ date: todayPlan.date, blockId: activeFocusBlock.id })}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <Play size={11} />
                Focus
              </button>
              {!isTodayClosed && activeFocusBlock.type === 'revision' && gradingBlockId === activeFocusBlock.id ? (
                <div className="flex-row gap-1" style={{ alignItems: 'center' }} role="group" aria-label="Select revision confidence">
                  {(['low', 'medium', 'high'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      disabled={isTodayClosed}
                      className={`conf-btn conf-btn-${lvl}`}
                      onClick={() => {
                        if (isTodayClosed) return;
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
                  disabled={isTodayClosed}
                  title={isTodayClosed ? 'Undo close to edit completed blocks.' : undefined}
                  onClick={() => {
                    if (isTodayClosed) return;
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
              <OverflowMenu
                label={`More actions for ${activeFocusBlock.title}`}
                items={[
                  ...(!todayPlan.closed && onEditTiming
                    ? [
                        {
                          label:
                            activeFocusBlock.actualMinutes !== undefined
                              ? 'Edit logged time'
                              : 'Log custom time',
                          icon: <Clock size={12} />,
                          onSelect: () => onEditTiming(todayPlan.date, activeFocusBlock),
                        },
                      ]
                    : []),
                  ...(!todayPlan.closed
                    ? [
                        {
                          label: activeFocusBlock.locked ? 'Unlock block' : 'Lock block',
                          icon: activeFocusBlock.locked ? <Unlock size={12} /> : <Lock size={12} />,
                          onSelect: () => void onToggleLock(todayPlan.date, activeFocusBlock),
                        },
                      ]
                    : []),
                  ...(!todayPlan.closed && (activeFocusBlock.type === 'lecture' || activeFocusBlock.type === 'dpp' || activeFocusBlock.type === 'revision' || activeFocusBlock.type === 'test')
                    ? [
                        {
                          label: 'Defer → Tomorrow',
                          icon: <ArrowRight size={12} />,
                          onSelect: () => onDeferBlock(todayPlan.date, activeFocusBlock),
                        },
                      ]
                    : []),
                  ...(!todayPlan.closed
                    ? [
                        {
                          label: 'Remove from today',
                          icon: <X size={12} />,
                          danger: true,
                          onSelect: () => onRemoveBlock(todayPlan.date, activeFocusBlock),
                        },
                      ]
                    : []),
                ]}
              />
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

      {!todayPlan || todayPlan.blocks.length === 0 ? (
        <PanelFrame padding="md" className="flex-col gap-2">
          <div className="ui-empty-state" style={{ padding: '18px' }}>
            <CalendarDays size={20} className="text-dim" />
            <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
              Pick active subjects above or click + Add Item to build today&apos;s study list.
            </span>
            <ActionButton size="sm" variant="primary" status="olive" onClick={() => onOpenAddModal(todayPlan?.date ?? today)}>
              <Plus size={12} />
              Add Item to Today
            </ActionButton>
          </div>
        </PanelFrame>
      ) : remainingBlocks.length === 0 ? null : (
        <PanelFrame padding="md" className="flex-col gap-2">
          {activeFocusBlock && (
            <span className="section-label-muted" style={{ fontSize: '10px', marginBottom: '2px' }}>
              UP NEXT ({remainingBlocks.filter((b) => b.status !== 'completed').length} PENDING
              {remainingBlocks.some((b) => b.status === 'completed')
                ? ` · ${remainingBlocks.filter((b) => b.status === 'completed').length} DONE`
                : ''}
              )
            </span>
          )}
          {visibleSelectedIds.length > 0 && todayPlan && !todayPlan.closed && (
            <div
              className="flex-between flex-wrap gap-2"
              role="region"
              aria-label="Batch timetable actions"
              style={{
                padding: '7px 10px',
                background: 'var(--control-selected)',
                border: '1px solid var(--control-selected-line)',
                borderRadius: '6px',
              }}
            >
              <span className="font-mono-tech tabular-nums" style={{ fontSize: '12px', fontWeight: 700 }}>
                {visibleSelectedIds.length} selected
              </span>
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0 }}>
                <ActionButton size="sm" variant="primary" disabled={batchDeferBusy} onClick={() => void handleBatchDefer()}>
                  {batchDeferBusy ? 'Deferring…' : 'Defer → Tomorrow'}
                </ActionButton>
                <ActionButton size="sm" variant="ghost" onClick={() => setSelectedBlockIds(new Set())}>
                  Clear
                </ActionButton>
              </div>
            </div>
          )}
          {remainingBlocks.map((block) => {
            const done = block.status === 'completed';
            const isExpanded = expandedBlockIds.has(block.id);
            const linkedRev = resolveBlockRevision(block, revisions);
            const loggedConf = resolveBlockConfidence(block, todayPlan.date, linkedRev);
            const confMeta = loggedConf ? confidenceBadgeMeta(loggedConf) : null;
            const canDefer =
              !done &&
              !isTodayClosed &&
              (block.type === 'lecture' || block.type === 'dpp' || block.type === 'revision' || block.type === 'test');
            return (
              <div
                key={block.id}
                data-kbd-row="true"
                className={`ui-list-item flex-col tt-block-${block.type} ${done ? 'ui-list-item-done' : ''}`}
                style={{ alignItems: 'stretch', gap: '8px' }}
              >
                <div className="flex-between gap-2 flex-wrap" style={{ width: '100%' }}>
                  <div className="flex-row gap-2 flex-1" style={{ minWidth: 0 }}>
                    {canDefer && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${block.title} for batch defer`}
                        title="Select for batch defer"
                        checked={selectedBlockIds.has(block.id)}
                        onChange={() => toggleSelectBlock(block.id)}
                        style={{
                          width: '14px',
                          height: '14px',
                          marginRight: '4px',
                          accentColor: 'var(--accent-primary)',
                          cursor: 'pointer',
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className={`ui-checkbox hit-expand ${done ? 'ui-checkbox-checked' : ''}`}
                      disabled={isTodayClosed}
                      title={isTodayClosed ? 'Undo close to edit completed blocks.' : undefined}
                      onClick={() => {
                        if (isTodayClosed) return;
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
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0 }}>
                    {block.type === 'revision' && done && confMeta && (
                      <span className={confMeta.cls} title={`Recall confidence: ${confMeta.label}`}>
                        <StatusDot color={confMeta.led} />
                        {confMeta.label}
                      </span>
                    )}
                    <span className={blockBadge(block.type)}>{block.type.toUpperCase()}</span>
                    {renderPyqLaunchButton(block)}
                    <button
                      type="button"
                      className="btn-expand hit-expand"
                      aria-expanded={isExpanded}
                      onClick={() => onToggleExpanded(block.id)}
                    >
                      {isExpanded ? 'Hide' : 'Details'}
                      <ChevronDown size={12} className="expand-chevron" />
                    </button>
                    <button
                      type="button"
                      className="btn-rect hit-expand"
                      onClick={() => onSetFocusTarget({ date: todayPlan.date, blockId: block.id })}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 9px' }}
                    >
                      <Play size={10} />
                      Focus
                    </button>
                    <OverflowMenu
                      label={`More actions for ${block.title}`}
                      items={[
                        ...(!todayPlan.closed && onEditTiming
                          ? [
                              {
                                label:
                                  block.actualMinutes !== undefined
                                    ? 'Edit logged time'
                                    : 'Log custom time',
                                icon: <Clock size={12} />,
                                onSelect: () => onEditTiming(todayPlan.date, block),
                              },
                            ]
                          : []),
                        ...(!todayPlan.closed
                          ? [
                              {
                                label: block.locked ? 'Unlock block' : 'Lock block',
                                icon: block.locked ? <Unlock size={12} /> : <Lock size={12} />,
                                onSelect: () => void onToggleLock(todayPlan.date, block),
                              },
                            ]
                          : []),
                        ...(!done && !todayPlan.closed && (block.type === 'lecture' || block.type === 'dpp' || block.type === 'revision' || block.type === 'test')
                          ? [
                              {
                                label: 'Defer → Tomorrow',
                                icon: <ArrowRight size={12} />,
                                onSelect: () => onDeferBlock(todayPlan.date, block),
                              },
                            ]
                          : []),
                        ...(!done && !todayPlan.closed
                          ? [
                              {
                                label: 'Remove from today',
                                icon: <X size={12} />,
                                danger: true,
                                onSelect: () => onRemoveBlock(todayPlan.date, block),
                              },
                            ]
                          : []),
                      ]}
                    />
                    <StatusDot color={blockLed(block.type, done)} />
                  </div>
                </div>
                {!done && !isTodayClosed && block.type === 'revision' && gradingBlockId === block.id && (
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
                          disabled={isTodayClosed}
                          className={`conf-btn conf-btn-${lvl}`}
                          onClick={() => {
                            if (isTodayClosed) return;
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
                    {!isTodayClosed && onEditTiming && (
                      <div className="flex-row gap-2">
                        <button
                          type="button"
                          className="btn-rect"
                          onClick={() => onEditTiming(todayPlan.date, block)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 8px',
                            fontSize: '11px',
                          }}
                        >
                          <Clock size={11} />
                          Edit timing
                        </button>
                      </div>
                    )}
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
                              disabled={isTodayClosed}
                              title={isTodayClosed ? 'Undo close to edit recall confidence.' : undefined}
                              aria-pressed={selected}
                              onClick={() => {
                                if (!isTodayClosed && !selected) void onUpdateBlockConfidence(todayPlan.date, block, lvl);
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
          })}
        </PanelFrame>
      )}
    </SurfaceCard>
  </div>
  );
};
