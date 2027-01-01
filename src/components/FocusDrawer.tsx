import React, { useEffect, useRef, useState } from 'react';
import type { ConfidenceLevel, EnrichedRevisionRow, ScheduledBlock } from '@shared/types';
import {
  blockBadgeClass,
  confidenceBadgeMeta,
  confidenceLabel,
  formatTimerShort,
} from '@/utils/format';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import {
  STOPWATCH_EVENT,
  elapsedToActualMinutes,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  resetStopwatch,
  startExclusiveStopwatch,
} from '@/utils/stopwatch';
import { StatusDot, ActionButton } from './ui';
import { BlockTimingEditor, type SaveBlockTimingPayload } from './timetable/BlockTimingEditor';
import { ArrowRight, Check, CheckCircle2, Clock, Pause, Play, RotateCcw, X } from 'lucide-react';

export interface FocusDrawerProps {
  block: ScheduledBlock | null;
  date: string;
  today?: string;
  timezoneOffset?: string;
  dayClosed?: boolean;
  revision?: EnrichedRevisionRow | null;
  loggedConfidence?: ConfidenceLevel;
  nextBlock?: ScheduledBlock | null;
  onSelectBlock?: (block: ScheduledBlock) => void;
  onClose: () => void;
  onToggleComplete: (
    date: string,
    block: ScheduledBlock,
    actualMinutes?: number,
    confidence?: ConfidenceLevel,
  ) => Promise<boolean>;
  onUpdateConfidence?: (
    date: string,
    block: ScheduledBlock,
    confidence: ConfidenceLevel,
  ) => Promise<boolean>;
  onSaveTiming?: (
    date: string,
    block: ScheduledBlock,
    payload: SaveBlockTimingPayload,
  ) => Promise<boolean>;
}

export const FocusDrawer: React.FC<FocusDrawerProps> = ({
  block,
  date,
  today,
  timezoneOffset = '+0530',
  dayClosed = false,
  revision = null,
  loggedConfidence,
  nextBlock = null,
  onSelectBlock,
  onClose,
  onToggleComplete,
  onUpdateConfidence,
  onSaveTiming,
}) => {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editingTiming, setEditingTiming] = useState(false);
  const [confidence, setConfidence] = useState<ConfidenceLevel>(loggedConfidence ?? 'medium');
  const [justCompleted, setJustCompleted] = useState<number | null>(null);
  const [renderedBlock, setRenderedBlock] = useState<ScheduledBlock | null>(block);
  const [closing, setClosing] = useState(false);
  const latestBlockIdRef = useRef<string | null>(block?.id ?? null);
  latestBlockIdRef.current = block?.id ?? null;
  const justCompletedBlockIdRef = useRef<string | null>(null);
  const prevSyncedBlockIdRef = useRef<string | null>(null);
  const timingEditorWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!editingTiming) return;
    const frame = window.requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      timingEditorWrapRef.current?.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editingTiming]);

  useEffect(() => {
    if (block) {
      setRenderedBlock(block);
      setClosing(false);
      return;
    }
    if (!renderedBlock) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRenderedBlock(null);
      setClosing(false);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [block, renderedBlock]);

  const activeBlock = block ?? renderedBlock;
  const syncedActual =
    activeBlock?.status === 'completed' ? activeBlock.actualMinutes : undefined;

  useEffect(() => {
    if (!block) {
      setElapsedSeconds(0);
      setRunning(false);
      setBusy(false);
      setEditingTiming(false);
      setJustCompleted(null);
      justCompletedBlockIdRef.current = null;
      prevSyncedBlockIdRef.current = null;
      return;
    }
    const blockChanged = prevSyncedBlockIdRef.current !== block.id;
    prevSyncedBlockIdRef.current = block.id;
    const state = readStopwatch(block.id, syncedActual);
    setElapsedSeconds(state.elapsedSeconds);
    setRunning(state.running);
    if (blockChanged) {
      setBusy(false);
      setEditingTiming(false);
      setConfidence(loggedConfidence ?? 'medium');
    }
    if (justCompletedBlockIdRef.current !== block.id) {
      justCompletedBlockIdRef.current = null;
      setJustCompleted(null);
    }
  }, [block?.id, syncedActual]);

  useEffect(() => {
    if (loggedConfidence) {
      setConfidence(loggedConfidence);
    }
  }, [loggedConfidence]);

  useEffect(() => {
    if (!block) return;
    const syncState = () => {
      const state = readStopwatch(block.id);
      setElapsedSeconds(state.elapsedSeconds);
      setRunning(state.running);
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === `gcc-stopwatch:${block.id}`) syncState();
    };
    window.addEventListener(STOPWATCH_EVENT, syncState);
    window.addEventListener('storage', onStorage);
    const timer = running ? window.setInterval(syncState, 1000) : null;
    return () => {
      window.removeEventListener(STOPWATCH_EVENT, syncState);
      window.removeEventListener('storage', onStorage);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [running, block?.id]);

  const drawerRef = useDialogFocus(Boolean(block), onClose);

  if (!activeBlock) return null;

  const done = activeBlock.status === 'completed';
  const displayedConfidence = done ? loggedConfidence : confidence;
  const displayedConfMeta =
    activeBlock.type === 'revision' && done && loggedConfidence
      ? confidenceBadgeMeta(loggedConfidence)
      : null;
  const pendingActualPreview = elapsedToActualMinutes(elapsedSeconds);

  const handleToggleRun = () => {
    if (!block) return;
    const meta = {
      title: block.title,
      subjectId: block.subjectId,
      subjectCode: block.subjectCode,
      kind: block.type,
      isFreeform: false,
    };
    if (running) {
      const latest = readStopwatch(block.id).elapsedSeconds;
      const segment = pauseStopwatch(block.id, latest, undefined, meta);
      if (segment) void recordStudySegment(block, segment);
      setElapsedSeconds(latest);
      setRunning(false);
    } else {
      startExclusiveStopwatch(block.id, elapsedSeconds, meta);
      setRunning(true);
    }
  };

  const handleSaveTiming = async (payload: SaveBlockTimingPayload): Promise<boolean> => {
    if (!block || !onSaveTiming) return false;
    const targetBlock = block;
    const targetBlockId = targetBlock.id;
    if (payload.markComplete && payload.actualMinutes !== null) {
      justCompletedBlockIdRef.current = targetBlockId;
    }
    try {
      const ok = await onSaveTiming(date, targetBlock, payload);
      if (!ok) {
        if (payload.markComplete && justCompletedBlockIdRef.current === targetBlockId) {
          justCompletedBlockIdRef.current = null;
        }
        return false;
      }
      if (latestBlockIdRef.current !== targetBlockId) return true;
      setRunning(false);
      setElapsedSeconds(payload.actualMinutes !== null ? payload.actualMinutes * 60 : 0);
      if (payload.markComplete && payload.actualMinutes !== null) {
        setJustCompleted(payload.actualMinutes);
      }
      return true;
    } catch (err) {
      if (payload.markComplete && justCompletedBlockIdRef.current === targetBlockId) {
        justCompletedBlockIdRef.current = null;
      }
      throw err;
    }
  };

  const handleReset = () => {
    if (!block) return;
    resetStopwatch(block.id, syncedActual);
    setRunning(false);
    setElapsedSeconds(0);
  };

  const handleToggle = async () => {
    if (!block) return;
    const targetBlock = block;
    const targetBlockId = targetBlock.id;
    setBusy(true);
    try {
      const latestSeconds = running
        ? readStopwatch(targetBlockId).elapsedSeconds
        : elapsedSeconds;
      if (!done) {
        const loggedMinutes = elapsedToActualMinutes(latestSeconds);
        justCompletedBlockIdRef.current = targetBlockId;
        const ok = await onToggleComplete(
          date,
          targetBlock,
          loggedMinutes,
          targetBlock.type === 'revision' ? confidence : undefined,
        );
        if (!ok) {
          if (justCompletedBlockIdRef.current === targetBlockId) {
            justCompletedBlockIdRef.current = null;
          }
          return;
        }
        if (latestBlockIdRef.current !== targetBlockId) return;
        setRunning(false);
        setElapsedSeconds(loggedMinutes !== undefined ? loggedMinutes * 60 : latestSeconds);
        setJustCompleted(loggedMinutes ?? targetBlock.plannedMinutes);
      } else {
        const ok = await onToggleComplete(date, targetBlock);
        if (!ok || latestBlockIdRef.current !== targetBlockId) return;
        justCompletedBlockIdRef.current = null;
        setJustCompleted(null);
      }
    } catch (err) {
      if (justCompletedBlockIdRef.current === targetBlockId) {
        justCompletedBlockIdRef.current = null;
      }
      throw err;
    } finally {
      if (latestBlockIdRef.current === targetBlockId) {
        setBusy(false);
      }
    }
  };

  return (
    <div
      className={`focus-drawer-backdrop ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="focus-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div ref={drawerRef} tabIndex={-1} className="focus-drawer">
        {/* Header */}
        <div className="flex-between" style={{ alignItems: 'flex-start', gap: '12px' }}>
          <div style={{ minWidth: 0 }}>
            <div
              className="section-label"
              style={{ marginBottom: '6px', letterSpacing: '0.08em' }}
            >
              FOCUS · {activeBlock.subjectCode}
            </div>
            <h2
              id="focus-drawer-title"
              style={{
                margin: 0,
                fontFamily: 'var(--font-mono)',
                fontSize: '18px',
                fontWeight: 700,
                lineHeight: 1.3,
                color: 'var(--text-primary)',
              }}
            >
              {activeBlock.title}
            </h2>
          </div>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={onClose}
            aria-label="Close focus drawer"
            style={{ padding: '6px 8px', flexShrink: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Peak-End Completion Banner */}
        {justCompleted !== null && (
          <div className="completion-card" role="status">
            <div className="flex-row gap-2">
              <CheckCircle2 size={18} className="text-olive check-morph" aria-hidden="true" />
              <div className="flex-col" style={{ gap: '2px' }}>
                <span className="font-mono-tech text-bright" style={{ fontSize: '13px', fontWeight: 700 }}>
                  Block complete · {justCompleted}m logged
                </span>
                <span className="font-mono-tech text-muted" style={{ fontSize: '11.5px' }}>
                  {activeBlock.type === 'revision'
                    ? `Logged as ${confidenceLabel(loggedConfidence ?? confidence)}${revision?.nextDueDate ? ` · Next due ${revision.nextDueDate}` : ' · Synced with Revision Queue.'}`
                    : 'Synced with Curriculum & Timetable.'}
                </span>
              </div>
            </div>
            {nextBlock && onSelectBlock && (
              <button
                type="button"
                className="btn-pop"
                onClick={() => onSelectBlock(nextBlock)}
                style={{ width: '100%', justifyContent: 'center' }}
              >
                Start Next: {nextBlock.subjectCode} · {nextBlock.title}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {/* Metadata Stem Box */}
        <div className="stem-box flex-col gap-3">
          <div className="flex-row gap-2 flex-wrap">
            <span className={blockBadgeClass(activeBlock.type)}>
              {activeBlock.type.toUpperCase()}
            </span>
            <span className={`badge ${done ? 'badge-olive' : 'badge-neutral'}`}>
              <StatusDot color={done ? 'olive' : 'cobalt'} />
              {done ? 'Completed' : 'Pending'}
            </span>
            {displayedConfMeta && (
              <span className={displayedConfMeta.cls} title={`Recall confidence: ${displayedConfMeta.label}`}>
                <StatusDot color={displayedConfMeta.led} />
                Confidence: {displayedConfMeta.label}
              </span>
            )}
            <span className="badge badge-neutral tabular-nums">{date}</span>
          </div>

          <div
            className="tabular-nums"
            style={{
              display: 'grid',
              gridTemplateColumns:
                !done && activeBlock.actualMinutes !== undefined
                  ? 'repeat(3, minmax(0, 1fr))'
                  : 'repeat(2, minmax(0, 1fr))',
              gap: '12px',
              paddingTop: '10px',
              borderTop: '1px solid var(--border-subtle)',
              fontFamily: 'var(--font-mono)',
            }}
          >
            <div>
              <div className="text-dim" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.08em' }}>
                PLANNED
              </div>
              <div className="text-bright" style={{ fontSize: '16px', fontWeight: 700, marginTop: '2px' }}>
                {activeBlock.plannedMinutes}m
              </div>
            </div>
            <div>
              <div className="text-dim" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.08em' }}>
                {done && activeBlock.actualMinutes !== undefined ? 'ACTUAL (SYNCED)' : 'PACE-ADJUSTED'}
              </div>
              <div className="text-bright" style={{ fontSize: '16px', fontWeight: 700, marginTop: '2px' }}>
                {done && activeBlock.actualMinutes !== undefined ? `${activeBlock.actualMinutes}m` : `${activeBlock.adjustedMinutes}m`}
              </div>
            </div>
            {!done && activeBlock.actualMinutes !== undefined && (
              <div>
                <div className="text-dim" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.08em' }}>
                  LOGGED
                </div>
                <div className="text-olive" style={{ fontSize: '16px', fontWeight: 700, marginTop: '2px' }}>
                  {activeBlock.actualMinutes}m
                </div>
              </div>
            )}
          </div>

          {activeBlock.meta && (
            <div
              style={{
                paddingTop: '10px',
                borderTop: '1px solid var(--border-subtle)',
                fontFamily: 'var(--font-mono)',
                fontSize: '12px',
                lineHeight: 1.55,
                color: 'var(--text-secondary)',
              }}
            >
              <div className="text-dim" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.08em', marginBottom: '4px' }}>
                NOTES / METADATA
              </div>
              {activeBlock.meta}
              {activeBlock.type === 'revision' && revision?.nextDueDate
                ? ` · Next due ${revision.nextDueDate}`
                : ''}
            </div>
          )}
        </div>

        {/* Live Stopwatch Pace Timer */}
        <div
          className={`flex-col ${editingTiming ? 'gap-2' : 'gap-3'}`}
          style={{
            padding: editingTiming ? '14px 16px' : '20px',
            borderRadius: 'var(--radius-card)',
            border: '1px solid var(--surface-line)',
            background: 'var(--bg-container)',
            alignItems: 'center',
            textAlign: 'center',
          }}
        >
          <div className="section-label" style={{ fontSize: '11px' }}>
            STOPWATCH PACE TIMER
          </div>

          <span
            className="pace-timer-pill tabular-nums"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '10px',
              padding: '10px 22px',
              fontFamily: 'var(--font-mono)',
              fontSize: '28px',
              fontWeight: 700,
              letterSpacing: '0.04em',
            }}
          >
            <StatusDot color={running ? 'olive' : 'cobalt'} pulse={running} />
            {formatTimerShort(elapsedSeconds)}
          </span>

          <div
            className="text-muted tabular-nums"
            style={{
              fontSize: '12px',
              fontFamily: 'var(--font-mono)',
              maxWidth: '340px',
              textWrap: 'balance',
            }}
          >
            {done && activeBlock.actualMinutes !== undefined
              ? `Logged: ${activeBlock.actualMinutes}m actual (synced with Curriculum & Timetable)`
              : !done && activeBlock.actualMinutes !== undefined && !running
                ? `Custom time logged: ${activeBlock.actualMinutes}m (kept on complete)`
                : pendingActualPreview !== undefined
                  ? `Target: ${activeBlock.plannedMinutes}m planned · Will log ${pendingActualPreview}m actual on complete`
                  : `Target: ${activeBlock.plannedMinutes}m planned (${Math.max(0, activeBlock.plannedMinutes - Math.floor(elapsedSeconds / 60))}m remaining)`}
          </div>

          <div className="flex-row gap-2 flex-wrap" style={{ justifyContent: 'center', marginTop: '4px' }}>
            <ActionButton
              size="sm"
              variant="primary"
              status={running ? 'amber' : 'olive'}
              onClick={handleToggleRun}
            >
              {running ? <Pause size={13} /> : <Play size={13} />}
              {running ? 'Pause' : elapsedSeconds > 0 ? 'Resume' : 'Start'}
            </ActionButton>
            <button
              type="button"
              className="btn-rect hit-expand"
              disabled={elapsedSeconds === 0 && !running}
              onClick={handleReset}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <RotateCcw size={12} />
              Reset
            </button>
            {onSaveTiming && (
              <button
                type="button"
                className="btn-rect hit-expand"
                disabled={dayClosed}
                aria-expanded={editingTiming}
                title={dayClosed ? 'Undo close to edit block timings.' : undefined}
                onClick={() => setEditingTiming((prev) => !prev)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  ...(editingTiming
                    ? {
                        background: 'var(--control-selected)',
                        borderColor: 'var(--control-selected-line)',
                      }
                    : {}),
                }}
              >
                <Clock size={12} />
                {activeBlock.actualMinutes !== undefined ? 'Edit Time' : 'Log Time'}
              </button>
            )}
          </div>

          {onSaveTiming && editingTiming && !dayClosed && (
            <div ref={timingEditorWrapRef} style={{ width: '100%' }}>
              <BlockTimingEditor
                block={activeBlock}
                blockDate={date}
                today={today ?? date}
                timezoneOffset={timezoneOffset}
                onSave={handleSaveTiming}
                onCancel={() => setEditingTiming(false)}
                compact
              />
            </div>
          )}
        </div>

        {/* Bottom Actions */}
        <div
          className="flex-col gap-3"
          style={{
            marginTop: 'auto',
            paddingTop: '16px',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          {activeBlock.type === 'revision' && (!done || Boolean(onUpdateConfidence) || Boolean(loggedConfidence)) && (
            <div className="flex-between gap-2 flex-wrap">
              <span className="font-mono-tech text-muted" style={{ fontSize: '11px', fontWeight: 600 }}>
                {done ? 'LOGGED CONFIDENCE' : 'RECALL CONFIDENCE'}
              </span>
              <div className="flex-row gap-1" role="group" aria-label={done ? 'Logged recall confidence' : 'Recall confidence'}>
                {(['low', 'medium', 'high'] as const).map((lvl) => {
                  const selected = displayedConfidence === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      className={`conf-btn conf-btn-${lvl}${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      disabled={busy || (done && !onUpdateConfidence)}
                      onClick={() => {
                        if (!done) {
                          setConfidence(lvl);
                          return;
                        }
                        if (!onUpdateConfidence || selected || !block) return;
                        const targetBlockId = block.id;
                        setBusy(true);
                        void onUpdateConfidence(date, block, lvl)
                          .then((ok) => {
                            if (ok && latestBlockIdRef.current === targetBlockId) {
                              setConfidence(lvl);
                            }
                          })
                          .finally(() => {
                            if (latestBlockIdRef.current === targetBlockId) {
                              setBusy(false);
                            }
                          });
                      }}
                    >
                      {selected && <Check size={11} />}
                      {lvl === 'low' ? 'Low' : lvl === 'medium' ? 'Med' : 'High'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex-between gap-2 flex-wrap">
            <button
              type="button"
              className="btn-rect hit-expand"
              onClick={onClose}
            >
              Close
            </button>
            <button
              type="button"
              className="btn-pop"
              disabled={busy}
              onClick={() => void handleToggle()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                cursor: busy ? 'wait' : 'pointer',
              }}
            >
              <Check size={15} className={done ? 'check-morph' : undefined} />
              {busy ? 'Saving...' : done ? 'Mark Pending' : 'Mark Complete'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
