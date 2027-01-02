import React, { useEffect, useState } from 'react';
import type { BlockType, Subject } from '@shared/types';
import { formatTimerShort } from '@/utils/format';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import {
  STOPWATCH_EVENT,
  createFreeformStopwatchId,
  elapsedToActualMinutes,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  removeStopwatch,
  resetStopwatch,
  startExclusiveStopwatch,
  updateStopwatchMeta,
  type StopwatchMeta,
} from '@/utils/stopwatch';
import { ActionButton, FieldInput, FieldSelect, StatusDot } from './ui';
import { Check, Pause, Play, RotateCcw, X } from 'lucide-react';

const KIND_OPTIONS: Array<{ value: BlockType; label: string }> = [
  { value: 'lecture', label: 'Lecture' },
  { value: 'dpp', label: 'DPP' },
  { value: 'pyq', label: 'PYQ' },
  { value: 'revision', label: 'Revision' },
  { value: 'test', label: 'Mock / Test' },
];

export interface QuickStopwatchDrawerProps {
  open: boolean;
  /** Non-null when controlling an existing freeform stopwatch ID. */
  stopwatchId: string | null;
  subjects: Subject[];
  onClose: () => void;
  onActiveIdChange: (id: string | null) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const QuickStopwatchDrawer: React.FC<QuickStopwatchDrawerProps> = ({
  open,
  stopwatchId,
  subjects,
  onClose,
  onActiveIdChange,
  onNotify,
}) => {
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [kind, setKind] = useState<BlockType>('lecture');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (!stopwatchId) {
      setTitle('');
      setSubjectId('');
      setKind('lecture');
      setElapsedSeconds(0);
      setRunning(false);
      return;
    }
    const state = readStopwatch(stopwatchId);
    setElapsedSeconds(state.elapsedSeconds);
    setRunning(state.running);
    setTitle(state.meta?.title ?? '');
    setSubjectId(state.meta?.subjectId ?? '');
    setKind(state.meta?.kind ?? 'lecture');
  }, [open, stopwatchId]);

  useEffect(() => {
    if (!open || !stopwatchId) return;
    const sync = () => {
      const state = readStopwatch(stopwatchId);
      setElapsedSeconds(state.elapsedSeconds);
      setRunning(state.running);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === `gcc-stopwatch:${stopwatchId}`) {
        sync();
      }
    };
    window.addEventListener(STOPWATCH_EVENT, sync);
    window.addEventListener('storage', onStorage);
    const timer = running ? window.setInterval(sync, 1000) : null;
    return () => {
      window.removeEventListener(STOPWATCH_EVENT, sync);
      window.removeEventListener('storage', onStorage);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [open, stopwatchId, running]);

  const drawerRef = useDialogFocus(open, onClose);

  if (!open) return null;

  const buildMeta = (): StopwatchMeta => {
    const subj = subjectId ? subjects.find((s) => s.id === subjectId) : undefined;
    const cleanTitle = title.trim() || (subj ? `${subj.code} Study` : 'Study Session');
    return {
      title: cleanTitle.slice(0, 160),
      ...(subj ? { subjectId: subj.id, subjectCode: subj.code } : {}),
      kind,
      isFreeform: true,
    };
  };

  const handleMetaBlur = () => {
    if (!stopwatchId) return;
    updateStopwatchMeta(stopwatchId, buildMeta());
  };

  const handleToggleRun = () => {
    const meta = buildMeta();
    if (!stopwatchId) {
      const nextId = createFreeformStopwatchId();
      const autoPaused = startExclusiveStopwatch(nextId, 0, meta);
      onActiveIdChange(nextId);
      setTitle(meta.title);
      setElapsedSeconds(0);
      setRunning(true);
      if (autoPaused.length > 0) {
        onNotify('Paused your previous stopwatch and saved its segment.', 'cobalt');
      }
      return;
    }

    const current = readStopwatch(stopwatchId);
    if (current.running) {
      const segment = pauseStopwatch(stopwatchId, current.elapsedSeconds, undefined, meta);
      if (segment) {
        void recordStudySegment(
          {
            title: meta.title,
            subjectId: meta.subjectId,
            subjectCode: meta.subjectCode,
            type: meta.kind,
          },
          segment,
        ).then((result) => {
          if (result.status === 'failed') {
            onNotify(`Could not save session: ${result.message}`, 'red');
          } else if (result.status === 'queued') {
            onNotify('Session queued offline — will sync when online.', 'amber');
          } else if (result.status === 'saved' && result.droppedSubject) {
            onNotify('Saved session (tagged subject no longer exists).', 'amber');
          }
        });
      }
      setElapsedSeconds(current.elapsedSeconds);
      setRunning(false);
    } else {
      const autoPaused = startExclusiveStopwatch(stopwatchId, current.elapsedSeconds, meta);
      setElapsedSeconds(current.elapsedSeconds);
      setRunning(true);
      if (autoPaused.length > 0) {
        onNotify('Paused your previous stopwatch and saved its segment.', 'cobalt');
      }
    }
  };

  const handleReset = () => {
    if (!stopwatchId) {
      setElapsedSeconds(0);
      setRunning(false);
      return;
    }
    resetStopwatch(stopwatchId);
    setRunning(false);
    setElapsedSeconds(0);
  };

  const handleFinish = () => {
    if (stopwatchId) {
      const meta = buildMeta();
      const current = readStopwatch(stopwatchId);
      if (current.running) {
        const segment = pauseStopwatch(stopwatchId, current.elapsedSeconds, undefined, meta);
        if (segment) {
          const mins = elapsedToActualMinutes(segment.durationSeconds) ?? 1;
          void recordStudySegment(
            {
              title: meta.title,
              subjectId: meta.subjectId,
              subjectCode: meta.subjectCode,
              type: meta.kind,
            },
            segment,
          ).then((result) => {
            if (result.status === 'saved') {
              onNotify(
                result.droppedSubject
                  ? `Saved session (${mins}m; tagged subject no longer exists).`
                  : `Saved session (${mins}m).`,
                result.droppedSubject ? 'amber' : 'olive',
              );
            } else if (result.status === 'queued') {
              onNotify(`Session queued offline (${mins}m) — will sync when online.`, 'amber');
            } else if (result.status === 'failed') {
              onNotify(`Session not saved: ${result.message}`, 'red');
            }
          });
        } else if (current.elapsedSeconds < 60) {
          onNotify('Timer closed (runs under 60s are not recorded).', 'cobalt');
        }
      }
      removeStopwatch(stopwatchId);
    }
    onActiveIdChange(null);
    onClose();
  };

  return (
    <div
      className="focus-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-stopwatch-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={drawerRef} tabIndex={-1} className="focus-drawer">
        <div className="flex-between" style={{ alignItems: 'flex-start', gap: '12px' }}>
          <div style={{ minWidth: 0 }}>
            <div className="section-label" style={{ marginBottom: '6px', letterSpacing: '0.08em' }}>
              QUICK STOPWATCH
            </div>
            <h2
              id="quick-stopwatch-title"
              style={{
                margin: 0,
                fontFamily: 'var(--font-mono)',
                fontSize: '18px',
                fontWeight: 700,
                lineHeight: 1.3,
                color: 'var(--text-primary)',
              }}
            >
              {stopwatchId ? buildMeta().title : 'Start a Study Session'}
            </h2>
          </div>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={onClose}
            aria-label="Close quick stopwatch"
            style={{ padding: '6px 8px', flexShrink: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Live Stopwatch Display */}
        <div
          className="flex-col gap-3"
          style={{
            padding: '22px 20px',
            borderRadius: 'var(--radius-card)',
            border: '1px solid var(--surface-line)',
            background: 'var(--bg-container)',
            alignItems: 'center',
            textAlign: 'center',
          }}
        >
          <div className="section-label" style={{ fontSize: '11px' }}>
            {running ? 'RECORDING SESSION' : elapsedSeconds > 0 ? 'PAUSED' : 'READY'}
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
          <div className="text-muted font-mono-tech" style={{ fontSize: '11.5px' }}>
            Segments ≥ 60s save automatically on pause &amp; feed Reports &amp; Dashboard.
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
          </div>
        </div>

        {/* Freeform Session Metadata */}
        <div className="stem-box flex-col gap-3">
          <div className="flex-col gap-1">
            <label htmlFor="qsw-title" className="field-label">
              What are you studying?
            </label>
            <FieldInput
              id="qsw-title"
              placeholder="e.g., OS Paging Notes, PYQ Review..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={handleMetaBlur}
              maxLength={160}
            />
          </div>

          <div className="grid-2" style={{ gap: '10px' }}>
            <div className="flex-col gap-1">
              <label htmlFor="qsw-subject" className="field-label">
                Subject
              </label>
              <FieldSelect
                id="qsw-subject"
                value={subjectId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSubjectId(nextId);
                  if (stopwatchId) {
                    const subj = nextId ? subjects.find((s) => s.id === nextId) : undefined;
                    updateStopwatchMeta(stopwatchId, {
                      title: title.trim() || (subj ? `${subj.code} Study` : 'Study Session'),
                      ...(subj ? { subjectId: subj.id, subjectCode: subj.code } : {}),
                      kind,
                      isFreeform: true,
                    });
                  }
                }}
                options={[
                  { value: '', label: 'Unassigned' },
                  ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
                ]}
              />
            </div>

            <div className="flex-col gap-1">
              <label htmlFor="qsw-kind" className="field-label">
                Type
              </label>
              <FieldSelect
                id="qsw-kind"
                value={kind}
                onChange={(e) => {
                  const nextKind = e.target.value as BlockType;
                  setKind(nextKind);
                  if (stopwatchId) {
                    const subj = subjectId ? subjects.find((s) => s.id === subjectId) : undefined;
                    updateStopwatchMeta(stopwatchId, {
                      title: title.trim() || (subj ? `${subj.code} Study` : 'Study Session'),
                      ...(subj ? { subjectId: subj.id, subjectCode: subj.code } : {}),
                      kind: nextKind,
                      isFreeform: true,
                    });
                  }
                }}
                options={KIND_OPTIONS}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex-between gap-2 flex-wrap"
          style={{
            marginTop: 'auto',
            paddingTop: '16px',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <button type="button" className="btn-rect hit-expand" onClick={onClose}>
            Keep in Bar
          </button>
          {stopwatchId && (
            <button
              type="button"
              className="btn-pop"
              onClick={handleFinish}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}
            >
              <Check size={14} />
              {running ? 'Save & Finish' : 'Clear from Bar'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
