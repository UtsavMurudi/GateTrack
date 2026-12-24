import React, { useEffect, useMemo, useState } from 'react';
import type { CloseDayResult, DayPlan } from '@shared/types';
import { api } from '@/utils/api';
import { clamp } from '@/utils/format';
import { FieldInput, InfoTip, PanelFrame, StatusDot, ActionButton, Modal } from './ui';

export interface CloseDayModalProps {
  open: boolean;
  onClose: () => void;
  todayPlan: DayPlan | null;
  currentPaceFactor: number;
  ewmaAlpha: number;
  onClosed: (result: CloseDayResult) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const CloseDayModal: React.FC<CloseDayModalProps> = ({
  open,
  onClose,
  todayPlan,
  currentPaceFactor,
  ewmaAlpha,
  onClosed,
  onNotify,
}) => {
  const blocks = useMemo(() => todayPlan?.blocks ?? [], [todayPlan]);
  const [totalActual, setTotalActual] = useState('');
  const [showOverrides, setShowOverrides] = useState(false);
  const [blockMinutes, setBlockMinutes] = useState<Record<string, string>>({});
  const [blockDone, setBlockDone] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState('');
  const [sleepScore, setSleepScore] = useState<number>(3);
  const [energyScore, setEnergyScore] = useState<number>(3);
  const [moodScore, setMoodScore] = useState<number>(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !todayPlan) return;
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
    setTotalActual(String(plannedSum > 0 ? plannedSum : todayPlan.plannedMinutes || 0));
    setNote('');
    setError(null);
    setShowOverrides(false);
  }, [open, todayPlan]);

  const projection = useMemo(() => {
    const completedBlocks = blocks.filter((b) => blockDone[b.id]);
    const rolledBlocks = blocks.filter((b) => !blockDone[b.id]);

    const overrideSum = completedBlocks.reduce((acc, b) => {
      const val = Number(blockMinutes[b.id]);
      return acc + (Number.isFinite(val) && val > 0 ? val : b.plannedMinutes);
    }, 0);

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

    const dailyFactor =
      plannedBase > 0 && effectiveActual > 0
        ? clamp(effectiveActual / plannedBase, 0.4, 2.5)
        : currentPaceFactor;

    const projectedEwma =
      plannedBase > 0 && effectiveActual > 0
        ? clamp(ewmaAlpha * dailyFactor + (1 - ewmaAlpha) * currentPaceFactor, 0.4, 2.5)
        : currentPaceFactor;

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
      const overrides = showOverrides
        ? blocks.map((b) => ({
            blockId: b.id,
            actualMinutes: Math.max(1, Math.round(Number(blockMinutes[b.id]) || b.plannedMinutes)),
            completed: Boolean(blockDone[b.id]),
          }))
        : blocks.map((b) => ({
            blockId: b.id,
            actualMinutes: Math.max(1, Math.round(b.actualMinutes ?? b.plannedMinutes)),
            completed: Boolean(blockDone[b.id]),
          }));

      const result = await api.post<CloseDayResult>('/timetable/close-day', {
        date: todayPlan.date,
        totalActualMinutes:
          !showOverrides && Number(totalActual) > 0
            ? Math.round(Number(totalActual))
            : undefined,
        blockOverrides: overrides,
        note: note.trim() || undefined,
      });

      // Best-effort optional daily sleep/energy/mood check-in (MH-04)
      void api
        .post('/settings/check-in', {
          date: todayPlan.date,
          sleep: sleepScore,
          energy: energyScore,
          mood: moodScore,
          note: note.trim() || undefined,
        })
        .catch(() => {});

      onClosed(result);
      onNotify(
        `Day closed · Pace ${result.previousEwma.toFixed(2)}× → ${result.newEwma.toFixed(2)}× · ${result.rolledOverBlocks} block(s) rolled smoothly into tomorrow+`,
        'olive'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close day.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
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
            <ActionButton variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </ActionButton>
            <ActionButton
              variant="primary"
              size="sm"
              status="olive"
              disabled={busy || !todayPlan}
              onClick={() => void handleCloseDay()}
            >
              {busy ? 'Closing Day...' : 'Close Day & Roll Forward'}
            </ActionButton>
          </div>
        </div>
      }
    >
      <div className="flex-col gap-3">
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
                {projection.effectiveActual}m / {projection.plannedBase || 0}m planned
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

        <div className="grid-2">
          <FieldInput
            label="Total Actual Study Time (Minutes)"
            type="number"
            min={0}
            max={960}
            value={totalActual}
            disabled={showOverrides}
            onChange={(e) => setTotalActual(e.target.value)}
            hint="Used for aggregate EOD pace unless per-block override is enabled."
          />
          <FieldInput
            label="Day Note (optional)"
            placeholder="e.g. Heavy college lab, paused after DPP"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <PanelFrame padding="sm" className="flex-between flex-wrap gap-3">
          <span className="section-label-muted" style={{ fontSize: '9.5px' }}>
            DAILY CHECK-IN (1–5 · CORRELATES VS PACE)
          </span>
          <div className="flex-row gap-3 flex-wrap font-mono-tech tabular-nums" style={{ fontSize: '11px' }}>
            {[
              { label: 'Sleep', value: sleepScore, set: setSleepScore },
              { label: 'Energy', value: energyScore, set: setEnergyScore },
              { label: 'Mood', value: moodScore, set: setMoodScore },
            ].map((item) => (
              <div key={item.label} className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <span className="text-muted">{item.label}</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`${item.label} ${n} of 5`}
                    aria-pressed={item.value === n}
                    onClick={() => item.set(n)}
                    className={`ui-tab ${item.value === n ? 'active' : ''}`}
                    style={{ height: '24px', minWidth: '24px', padding: '0 6px', fontSize: '10.5px' }}
                  >
                    {n}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </PanelFrame>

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
                    className={`ui-checkbox ${checked ? 'ui-checkbox-checked' : ''}`}
                    aria-label={`Mark ${block.title} ${checked ? 'incomplete' : 'complete'}`}
                    onClick={() =>
                      setBlockDone((prev) => ({ ...prev, [block.id]: !prev[block.id] }))
                    }
                  >
                    {checked ? '✓' : ''}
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
