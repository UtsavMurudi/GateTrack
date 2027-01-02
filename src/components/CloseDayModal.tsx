import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CloseDayResult, DayPlan, ReopenDayResult } from '@shared/types';
import { api } from '@/utils/api';
import { clamp, formatClosedTime } from '@/utils/format';
import { buildCloseDayOverrides, parsePositiveMinutesOrFallback } from '@/utils/closeDay';
import type { NotifyOptions } from '@/App';
import { FieldInput, InfoTip, PanelFrame, StatusDot, ActionButton, Modal } from './ui';
import { Check } from 'lucide-react';

export interface CloseDayModalProps {
  open: boolean;
  onClose: () => void;
  todayPlan: DayPlan | null;
  currentPaceFactor: number;
  ewmaAlpha: number;
  onClosed: (result: CloseDayResult) => void | Promise<void>;
  onViewLog?: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void;
}

export const CloseDayModal: React.FC<CloseDayModalProps> = ({
  open,
  onClose,
  todayPlan,
  currentPaceFactor,
  ewmaAlpha,
  onClosed,
  onViewLog,
  onNotify,
}) => {
  const blocks = useMemo(() => todayPlan?.blocks ?? [], [todayPlan]);
  const isAlreadyClosed = Boolean(todayPlan?.closed);
  const closedTimeLabel = formatClosedTime(todayPlan?.closedAt);
  const [totalActual, setTotalActual] = useState('');
  const [totalActualEdited, setTotalActualEdited] = useState(false);
  const [showOverrides, setShowOverrides] = useState(false);
  const [blockMinutes, setBlockMinutes] = useState<Record<string, string>>({});
  const [blockDone, setBlockDone] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prevOpenRef = useRef(false);
  const prevDateRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      prevDateRef.current = null;
      return;
    }
    if (!todayPlan) return;
    const justOpened = !prevOpenRef.current;
    const dateChanged = prevDateRef.current !== todayPlan.date;
    if (!justOpened && !dateChanged) return;

    prevOpenRef.current = true;
    prevDateRef.current = todayPlan.date;

    const initMinutes: Record<string, string> = {};
    const initDone: Record<string, boolean> = {};
    let plannedSum = 0;
    for (const b of todayPlan.blocks) {
      initMinutes[b.id] = String(b.actualMinutes ?? b.plannedMinutes);
      initDone[b.id] = b.status === 'completed';
      if (b.status === 'completed') {
        plannedSum += b.actualMinutes ?? b.plannedMinutes;
      }
    }
    setBlockMinutes(initMinutes);
    setBlockDone(initDone);
    setTotalActual(plannedSum > 0 ? String(plannedSum) : '');
    setTotalActualEdited(false);
    setError(null);
    setShowOverrides(false);
  }, [open, todayPlan]);

  const projection = useMemo(() => {
    const completedBlocks = blocks.filter((b) => blockDone[b.id]);
    const rolledBlocks = blocks.filter((b) => !blockDone[b.id]);

    const overrideSum = completedBlocks.reduce(
      (acc, b) => acc + parsePositiveMinutesOrFallback(blockMinutes[b.id], b.plannedMinutes),
      0,
    );

    const parsedTotal = Number(totalActual);
    const effectiveActual = showOverrides
      ? overrideSum
      : Number.isFinite(parsedTotal) && parsedTotal > 0
        ? parsedTotal
        : overrideSum;

    const plannedBase =
      completedBlocks.reduce((acc, b) => acc + b.plannedMinutes, 0) ||
      todayPlan?.plannedMinutes ||
      0;

    const plannedForPace = plannedBase > 0 ? plannedBase : 1;
    const hasActual = effectiveActual > 0;
    const dailyFactor = hasActual
      ? clamp(effectiveActual / plannedForPace, 0.4, 2.5)
      : 1.0;

    const projectedEwma = clamp(
      ewmaAlpha * dailyFactor + (1 - ewmaAlpha) * currentPaceFactor,
      0.4,
      2.5,
    );

    return {
      completedCount: completedBlocks.length,
      rolledCount: rolledBlocks.length,
      plannedBase,
      effectiveActual,
      dailyFactor,
      projectedEwma,
    };
  }, [blocks, blockDone, blockMinutes, showOverrides, totalActual, todayPlan, currentPaceFactor, ewmaAlpha]);

  const handleCloseDay = async () => {
    if (!todayPlan) return;
    setBusy(true);
    setError(null);
    try {
      const overrides = buildCloseDayOverrides(blocks, blockDone, blockMinutes, showOverrides);

      const parsedTotal = Number(totalActual);
      const result = await api.post<CloseDayResult>('/timetable/close-day', {
        date: todayPlan.date,
        totalActualMinutes:
          !showOverrides && totalActual.trim() !== '' && Number.isFinite(parsedTotal) && parsedTotal > 0
            ? Math.round(parsedTotal)
            : undefined,
        blockOverrides: overrides,
      });

      await onClosed(result);
      onNotify(
        `Day closed · Pace ${result.previousEwma.toFixed(2)}× → ${result.newEwma.toFixed(2)}× · ${result.rolledOverBlocks} block(s) rolled smoothly into tomorrow+`,
        'olive',
        onViewLog
          ? { durationMs: 8000, action: { label: 'View Log', onClick: onViewLog } }
          : { durationMs: 8000 },
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close day.');
    } finally {
      setBusy(false);
    }
  };

  const handleReopenDay = async () => {
    if (!todayPlan) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<ReopenDayResult>(`/timetable/days/${todayPlan.date}/reopen`);
      await onClosed({
        closedDate: result.reopenedDate,
        nextToday: todayPlan.date,
        plannedMinutes: todayPlan.plannedMinutes,
        actualMinutes: 0,
        dailyPaceFactor: result.restoredEwma,
        previousEwma: result.previousEwma,
        newEwma: result.restoredEwma,
        completedBlocks: 0,
        rolledOverBlocks: 0,
        recalculatedDates: result.recalculatedDates,
        timetable: result.timetable,
      });
      onNotify(
        `Day reopened · Pace restored ${result.previousEwma.toFixed(2)}× → ${result.restoredEwma.toFixed(2)}×`,
        'olive',
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reopen day.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      code="END-OF-DAY ROLLOVER"
      title="Close Day & Update Pace EWMA"
      status="amber"
      width="lg"
      footer={
        <div className="flex-between" style={{ width: '100%', flexWrap: 'wrap' }}>
          <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
            RECALCULATES ONLY DATE &gt; TODAY · α = {ewmaAlpha.toFixed(2)}
          </span>
          <div className="flex-row gap-2">
            {isAlreadyClosed && (
              <ActionButton
                variant="default"
                size="sm"
                disabled={busy || !todayPlan}
                onClick={() => void handleReopenDay()}
              >
                Undo Close / Reopen Day
              </ActionButton>
            )}
            <ActionButton variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              Cancel
            </ActionButton>
            <ActionButton
              variant="primary"
              size="sm"
              status="olive"
              disabled={busy || !todayPlan}
              onClick={() => void handleCloseDay()}
            >
              {busy
                ? isAlreadyClosed
                  ? 'Updating...'
                  : 'Closing Day...'
                : isAlreadyClosed
                  ? 'Update Closed Day & Re-pack'
                  : 'Close Day & Roll Forward'}
            </ActionButton>
          </div>
        </div>
      }
    >
      <div className="flex-col gap-3">
        {isAlreadyClosed && (
          <div className="ui-alert ui-alert-info" role="status">
            <StatusDot color="olive" />
            <span>
              Today was already closed
              {closedTimeLabel ? ` at ${closedTimeLabel}` : ''}
              {todayPlan?.ewmaAfter !== undefined ? ` (EWMA ${todayPlan.ewmaAfter.toFixed(2)}×)` : ''}.
              {' '}Submitting again updates today&apos;s pace and re-packs future days.
            </span>
          </div>
        )}

        {error && (
          <div className="ui-alert ui-alert-danger">
            <StatusDot color="red" />
            <span>{error}</span>
          </div>
        )}

        <PanelFrame padding="md">
          <div className="grid-3">
            <div className="flex-col gap-1">
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                DAILY FACTOR
              </span>
              <span className="font-mono-tech text-cobalt" style={{ fontSize: '20px', fontWeight: 700 }}>
                {projection.dailyFactor.toFixed(2)}×
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                {projection.completedCount === 0 && projection.effectiveActual === 0
                  ? 'No blocks completed — neutral 1.00× factor applied'
                  : `${projection.effectiveActual}m / ${projection.plannedBase || 0}m planned`}
              </span>
            </div>

            <div className="flex-col gap-1">
              <span className="section-label-muted flex-row gap-1" style={{ fontSize: '9px' }}>
                PROJECTED EWMA
                <InfoTip
                  label="About Projected EWMA"
                  text={`Smoothed pace multiplier: α (${ewmaAlpha.toFixed(2)}) × Daily Factor + (1 − α) × Current Pace (${currentPaceFactor.toFixed(2)}×).`}
                />
              </span>
              <span className="font-mono-tech text-amber" style={{ fontSize: '20px', fontWeight: 700 }}>
                {currentPaceFactor.toFixed(2)}× → {projection.projectedEwma.toFixed(2)}×
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                Clamped 0.40× – 2.50×
              </span>
            </div>

            <div className="flex-col gap-1">
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                ROLLOVER QUEUE
              </span>
              <span className="font-mono-tech text-olive" style={{ fontSize: '20px', fontWeight: 700 }}>
                {projection.completedCount} done · {projection.rolledCount} push
              </span>
              <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                Smooth cap-respecting shift
              </span>
            </div>
          </div>
        </PanelFrame>

        <FieldInput
          label="Total Actual Study Time (Minutes)"
          type="number"
          min={0}
          max={960}
          value={totalActual}
          placeholder={projection.completedCount === 0 ? '0 (uses 1.00× neutral)' : undefined}
          disabled={showOverrides}
          onChange={(e) => {
            setTotalActual(e.target.value);
            setTotalActualEdited(true);
          }}
          hint={
            projection.completedCount === 0
              ? 'No blocks completed — leaving blank applies a neutral 1.00× daily factor (pulls EWMA toward 1.00×).'
              : 'Used for aggregate EOD pace unless per-block override is enabled.'
          }
        />

        <div className="flex-between flex-wrap gap-2">
          <span className="section-label-muted" style={{ fontSize: '10px' }}>
            TODAY&apos;S BLOCKS ({blocks.length})
          </span>
          <ActionButton
            variant="ghost"
            size="sm"
            active={showOverrides}
            onClick={() => setShowOverrides((v) => !v)}
          >
            {showOverrides ? 'Hide Per-Lecture Overrides' : 'Edit Per-Lecture Minutes'}
          </ActionButton>
        </div>

        <PanelFrame padding="sm" className="flex-col gap-2">
          {blocks.length === 0 ? (
            <div className="ui-empty-state" style={{ padding: '16px' }}>
              <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                No scheduled blocks on today&apos;s plan.
              </span>
            </div>
          ) : (
            blocks.map((block) => {
              const checked = Boolean(blockDone[block.id]);
              return (
                <div
                  key={block.id}
                  className={`ui-list-item ${checked ? 'ui-list-item-done' : ''}`}
                >
                  <button
                    type="button"
                    className={`ui-checkbox hit-expand ${checked ? 'ui-checkbox-checked' : ''}`}
                    aria-label={`Mark ${block.title} ${checked ? 'incomplete' : 'complete'}`}
                    onClick={() => {
                      const nextDone = { ...blockDone, [block.id]: !blockDone[block.id] };
                      setBlockDone(nextDone);
                      if (!totalActualEdited) {
                        const sum = blocks.reduce(
                          (acc, b) =>
                            nextDone[b.id] ? acc + (b.actualMinutes ?? b.plannedMinutes) : acc,
                          0,
                        );
                        setTotalActual(String(sum));
                      }
                    }}
                  >
                    {checked ? <Check size={12} aria-hidden="true" /> : null}
                  </button>

                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <div className="ui-list-item-title">{block.title}</div>
                    <div className="ui-list-item-meta">
                      {block.subjectCode} · {block.plannedMinutes}m planned · {block.type.toUpperCase()}
                    </div>
                  </div>

                  {showOverrides ? (
                    <div style={{ width: '96px' }}>
                      <FieldInput
                        type="number"
                        min={1}
                        max={600}
                        value={blockMinutes[block.id] ?? String(block.plannedMinutes)}
                        onChange={(e) =>
                          setBlockMinutes((prev) => ({
                            ...prev,
                            [block.id]: e.target.value,
                          }))
                        }
                        aria-label={`Actual minutes for ${block.title}`}
                      />
                    </div>
                  ) : (
                    <span className={`badge ${checked ? 'badge-olive' : 'badge-amber'}`}>
                      {checked ? 'Done' : 'Roll Forward'}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </PanelFrame>
      </div>
    </Modal>
  );
};
