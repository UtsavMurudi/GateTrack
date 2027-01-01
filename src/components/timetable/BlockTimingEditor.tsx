import React, { useEffect, useMemo, useState } from 'react';
import type { ScheduledBlock } from '@shared/types';
import { toLocalDateString } from '@shared/services/dateUtils';
import {
  MAX_CUSTOM_BLOCK_MINUTES,
  formatMinutes,
  formatTimeInOffset,
  localDateTimeToUtcIso,
  parseDurationMinutes,
} from '@/utils/format';
import { ActionButton, FieldInput } from '../ui';

export interface SaveBlockTimingPayload {
  /** Final total minutes to persist on the block, or null to clear. */
  actualMinutes: number | null;
  /** Optional Study Clock session to POST (Start–End mode only when checkbox is ON). */
  sessionRange?: { startTime: string; endTime: string };
  /** When true on a pending non-revision block, marks completed in the same PATCH. */
  markComplete?: boolean;
}

export interface BlockTimingEditorProps {
  block: ScheduledBlock;
  blockDate: string;
  today: string;
  timezoneOffset: string;
  onSave: (payload: SaveBlockTimingPayload) => Promise<boolean>;
  onCancel: () => void;
  /** Compact spacing for embedding inline inside FocusDrawer. */
  compact?: boolean;
}

type EditorMode = 'duration' | 'range';
type ApplyMode = 'replace' | 'add';

function computeDefaultRange(
  blockDate: string,
  today: string,
  timezoneOffset: string,
  durationMinutes: number,
): { startDate: string; startTime: string; endDate: string; endTime: string } {
  const safeDur = Math.max(1, Math.min(MAX_CUSTOM_BLOCK_MINUTES, Math.round(durationMinutes)));
  const defaultDate = blockDate > today ? today : blockDate;

  if (defaultDate === today) {
    const endMs = Date.now();
    const startMs = endMs - safeDur * 60_000;
    const endIso = new Date(endMs).toISOString();
    const startIso = new Date(startMs).toISOString();
    return {
      startDate: toLocalDateString(startIso, timezoneOffset),
      startTime: formatTimeInOffset(startIso, timezoneOffset),
      endDate: toLocalDateString(endIso, timezoneOffset),
      endTime: formatTimeInOffset(endIso, timezoneOffset),
    };
  }

  const startIso = localDateTimeToUtcIso(defaultDate, '09:00', timezoneOffset);
  if (!startIso) {
    return {
      startDate: defaultDate,
      startTime: '09:00',
      endDate: defaultDate,
      endTime: '10:00',
    };
  }
  const endIso = new Date(Date.parse(startIso) + safeDur * 60_000).toISOString();
  return {
    startDate: defaultDate,
    startTime: '09:00',
    endDate: toLocalDateString(endIso, timezoneOffset),
    endTime: formatTimeInOffset(endIso, timezoneOffset),
  };
}

export const BlockTimingEditor: React.FC<BlockTimingEditorProps> = ({
  block,
  blockDate,
  today,
  timezoneOffset,
  onSave,
  onCancel,
  compact = false,
}) => {
  const existingMinutes =
    block.actualMinutes !== undefined && block.actualMinutes > 0 ? block.actualMinutes : 0;
  const hasExisting = existingMinutes > 0;
  const canSaveAndComplete = block.status !== 'completed' && block.type !== 'revision';

  const [mode, setMode] = useState<EditorMode>('duration');
  const [applyMode, setApplyMode] = useState<ApplyMode>('replace');
  const [durationDraft, setDurationDraft] = useState<string>(() =>
    String(hasExisting ? existingMinutes : block.plannedMinutes),
  );
  const [range, setRange] = useState(() =>
    computeDefaultRange(
      blockDate,
      today,
      timezoneOffset,
      hasExisting ? existingMinutes : block.plannedMinutes,
    ),
  );
  const [syncStudyClock, setSyncStudyClock] = useState(true);
  const [busy, setBusy] = useState<'save' | 'complete' | 'clear' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const baseMinutes = existingMinutes > 0 ? existingMinutes : block.plannedMinutes;
    setMode('duration');
    setApplyMode('replace');
    setDurationDraft(String(baseMinutes));
    setRange(computeDefaultRange(blockDate, today, timezoneOffset, baseMinutes));
    setSyncStudyClock(true);
    setBusy(null);
    setError(null);
  }, [block.id, blockDate, today, timezoneOffset]);

  const presets = useMemo(() => {
    const values = new Set([30, 45, 60, 90, 120, block.plannedMinutes]);
    return [...values].filter((v) => v >= 1 && v <= MAX_CUSTOM_BLOCK_MINUTES).sort((a, b) => a - b);
  }, [block.plannedMinutes]);

  const handleApplyModeChange = (next: ApplyMode) => {
    if (next === applyMode) return;
    setApplyMode(next);
    setError(null);
    if (mode === 'duration') {
      setDurationDraft(next === 'add' ? '' : String(existingMinutes || block.plannedMinutes));
    }
  };

  const parsedEntryMinutes = useMemo(() => {
    if (mode === 'duration') {
      return parseDurationMinutes(durationDraft);
    }
    const startIso = localDateTimeToUtcIso(range.startDate, range.startTime, timezoneOffset);
    const endIso = localDateTimeToUtcIso(range.endDate, range.endTime, timezoneOffset);
    if (!startIso || !endIso) return null;
    const diffMs = Date.parse(endIso) - Date.parse(startIso);
    if (diffMs < 60_000) return null;
    const mins = Math.round(diffMs / 60_000);
    if (mins < 1 || mins > MAX_CUSTOM_BLOCK_MINUTES) return null;
    return mins;
  }, [mode, durationDraft, range, timezoneOffset]);

  const computedTotalMinutes = useMemo(() => {
    if (parsedEntryMinutes === null) return null;
    if (hasExisting && applyMode === 'add') return existingMinutes + parsedEntryMinutes;
    return parsedEntryMinutes;
  }, [parsedEntryMinutes, hasExisting, applyMode, existingMinutes]);

  const validationError = useMemo(() => {
    if (mode === 'duration') {
      if (!durationDraft.trim()) return null;
      if (parsedEntryMinutes === null) {
        return 'Enter a duration between 1m and 24h (e.g. 75, 1h 15m, or 1:15).';
      }
    } else {
      const startIso = localDateTimeToUtcIso(range.startDate, range.startTime, timezoneOffset);
      const endIso = localDateTimeToUtcIso(range.endDate, range.endTime, timezoneOffset);
      if (!startIso || !endIso) return 'Enter valid start and end dates and times.';
      const diffMs = Date.parse(endIso) - Date.parse(startIso);
      if (diffMs < 60_000) return 'End time must be at least 1 minute after start time.';
      const mins = Math.round(diffMs / 60_000);
      if (mins > MAX_CUSTOM_BLOCK_MINUTES) return 'Range cannot exceed 24h (1440m).';
    }
    if (computedTotalMinutes !== null && computedTotalMinutes > MAX_CUSTOM_BLOCK_MINUTES) {
      return `Total cannot exceed 24h (${MAX_CUSTOM_BLOCK_MINUTES}m).`;
    }
    return null;
  }, [mode, durationDraft, parsedEntryMinutes, range, timezoneOffset, computedTotalMinutes]);

  const canSubmit =
    busy === null &&
    computedTotalMinutes !== null &&
    computedTotalMinutes >= 1 &&
    computedTotalMinutes <= MAX_CUSTOM_BLOCK_MINUTES &&
    validationError === null;

  const submit = async (markComplete: boolean) => {
    if (!canSubmit || computedTotalMinutes === null) {
      if (mode === 'duration' && !durationDraft.trim()) {
        setError('Enter a duration (e.g. 75, 1h 15m, or 1:15).');
      } else if (validationError) {
        setError(validationError);
      }
      return;
    }

    let sessionRange: SaveBlockTimingPayload['sessionRange'];
    if (mode === 'range' && syncStudyClock) {
      const startIso = localDateTimeToUtcIso(range.startDate, range.startTime, timezoneOffset);
      const endIso = localDateTimeToUtcIso(range.endDate, range.endTime, timezoneOffset);
      if (!startIso || !endIso) {
        setError('Enter valid start and end dates and times.');
        return;
      }
      sessionRange = { startTime: startIso, endTime: endIso };
    }

    setError(null);
    setBusy(markComplete ? 'complete' : 'save');
    try {
      const ok = await onSave({
        actualMinutes: computedTotalMinutes,
        ...(sessionRange ? { sessionRange } : {}),
        ...(markComplete ? { markComplete: true } : {}),
      });
      if (ok) onCancel();
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    if (busy !== null) return;
    setError(null);
    setBusy('clear');
    try {
      const ok = await onSave({ actualMinutes: null });
      if (ok) onCancel();
    } finally {
      setBusy(null);
    }
  };

  const labelStyle: React.CSSProperties = {
    fontSize: '10.5px',
    fontWeight: 600,
    letterSpacing: '0.07em',
    textTransform: 'uppercase',
  };

  return (
    <div
      className={compact ? 'flex-col gap-2' : 'flex-col gap-3'}
      style={{
        width: '100%',
        textAlign: 'left',
        ...(compact
          ? {
              padding: '10px 12px',
              borderRadius: 'var(--radius-panel)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-container-elevated)',
              marginTop: '2px',
            }
          : {}),
      }}
    >
      {/* Mode + Replace/Add switchers */}
      <div className="flex-between flex-wrap gap-2">
        <div className="seg" role="tablist" aria-label="Custom timing input mode">
          <button
            type="button"
            role="tab"
            className="seg-btn"
            aria-selected={mode === 'duration'}
            onClick={() => {
              setMode('duration');
              setError(null);
            }}
          >
            Duration
          </button>
          <button
            type="button"
            role="tab"
            className="seg-btn"
            aria-selected={mode === 'range'}
            onClick={() => {
              setMode('range');
              setError(null);
            }}
          >
            Start – End
          </button>
        </div>

        {hasExisting && (
          <div className="seg" role="tablist" aria-label="How to apply custom timing">
            <button
              type="button"
              role="tab"
              className="seg-btn"
              aria-selected={applyMode === 'replace'}
              onClick={() => handleApplyModeChange('replace')}
            >
              Replace
            </button>
            <button
              type="button"
              role="tab"
              className="seg-btn"
              aria-selected={applyMode === 'add'}
              onClick={() => handleApplyModeChange('add')}
            >
              + Add ({existingMinutes}m)
            </button>
          </div>
        )}
      </div>

      {mode === 'duration' ? (
        <div className="flex-col gap-2">
          <div className="flex-col gap-1">
            <label htmlFor={`timing-dur-${block.id}`} className="font-mono-tech text-dim" style={labelStyle}>
              {hasExisting && applyMode === 'add' ? 'Minutes to add' : 'Actual duration'}
            </label>
            <FieldInput
              id={`timing-dur-${block.id}`}
              type="text"
              inputMode="text"
              value={durationDraft}
              onChange={(e) => {
                setDurationDraft(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void submit(false);
                }
              }}
              placeholder="e.g. 75, 1h 15m, or 1:15"
              autoFocus
            />
          </div>

          <div className="flex-row gap-1 flex-wrap" role="group" aria-label="Quick duration presets">
            {presets.map((mins) => {
              const isPlanned = mins === block.plannedMinutes;
              const isSelected = parsedEntryMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  className="btn-rect tabular-nums"
                  onClick={() => {
                    setDurationDraft(String(mins));
                    setError(null);
                  }}
                  style={{
                    padding: '3px 8px',
                    fontSize: '11px',
                    ...(isSelected
                      ? {
                          background: 'var(--control-selected)',
                          borderColor: 'var(--control-selected-line)',
                        }
                      : {}),
                  }}
                >
                  {mins}m{isPlanned ? ' (Plan)' : ''}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-col gap-2">
          <div className="grid-2" style={{ gap: '8px' }}>
            <div className="flex-col gap-1">
              <label htmlFor={`timing-sd-${block.id}`} className="font-mono-tech text-dim" style={labelStyle}>
                Start date
              </label>
              <FieldInput
                id={`timing-sd-${block.id}`}
                type="date"
                value={range.startDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setRange((prev) => ({
                    ...prev,
                    startDate: nextDate,
                    endDate: prev.endDate < nextDate ? nextDate : prev.endDate,
                  }));
                  setError(null);
                }}
              />
            </div>
            <div className="flex-col gap-1">
              <label htmlFor={`timing-st-${block.id}`} className="font-mono-tech text-dim" style={labelStyle}>
                Start time
              </label>
              <FieldInput
                id={`timing-st-${block.id}`}
                type="time"
                value={range.startTime}
                onChange={(e) => {
                  setRange((prev) => ({ ...prev, startTime: e.target.value }));
                  setError(null);
                }}
              />
            </div>
            <div className="flex-col gap-1">
              <label htmlFor={`timing-ed-${block.id}`} className="font-mono-tech text-dim" style={labelStyle}>
                End date
              </label>
              <FieldInput
                id={`timing-ed-${block.id}`}
                type="date"
                value={range.endDate}
                onChange={(e) => {
                  setRange((prev) => ({ ...prev, endDate: e.target.value }));
                  setError(null);
                }}
              />
            </div>
            <div className="flex-col gap-1">
              <label htmlFor={`timing-et-${block.id}`} className="font-mono-tech text-dim" style={labelStyle}>
                End time
              </label>
              <FieldInput
                id={`timing-et-${block.id}`}
                type="time"
                value={range.endTime}
                onChange={(e) => {
                  setRange((prev) => ({ ...prev, endTime: e.target.value }));
                  setError(null);
                }}
              />
            </div>
          </div>

          <label
            className="flex-row gap-2 font-mono-tech text-secondary"
            style={{ fontSize: '11.5px', cursor: 'pointer', alignItems: 'center' }}
          >
            <input
              type="checkbox"
              checked={syncStudyClock}
              onChange={(e) => setSyncStudyClock(e.target.checked)}
              style={{ accentColor: 'var(--accent-primary)', cursor: 'pointer' }}
            />
            Also add to Study Clock timeline
          </label>
        </div>
      )}

      {/* Live summary / validation feedback */}
      {(error || validationError) ? (
        <div
          className="font-mono-tech"
          role="alert"
          style={{ fontSize: '11.5px', color: 'var(--status-negative-ink)' }}
        >
          {error || validationError}
        </div>
      ) : computedTotalMinutes !== null && parsedEntryMinutes !== null ? (
        <div className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '11.5px' }}>
          {hasExisting && applyMode === 'add'
            ? `${existingMinutes}m + ${parsedEntryMinutes}m = ${formatMinutes(computedTotalMinutes)}${computedTotalMinutes >= 60 ? ` (${computedTotalMinutes}m total)` : ' total'}`
            : `Will save ${formatMinutes(computedTotalMinutes)}${computedTotalMinutes >= 60 ? ` (${computedTotalMinutes}m)` : ''}`}
        </div>
      ) : null}

      {/* Actions */}
      <div className="flex-between flex-wrap gap-2" style={{ paddingTop: '4px' }}>
        <div className="flex-row gap-2">
          <button
            type="button"
            className="btn-rect"
            disabled={busy !== null}
            onClick={onCancel}
          >
            Cancel
          </button>
          {block.actualMinutes !== undefined && (
            <button
              type="button"
              className="btn-rect"
              disabled={busy !== null}
              onClick={() => void handleClear()}
              title="Clears logged time on this block only (past Study Clock sessions stay editable in Reports)."
            >
              {busy === 'clear' ? 'Clearing…' : 'Clear'}
            </button>
          )}
        </div>

        <div className="flex-row gap-2 flex-wrap">
          <ActionButton
            size="sm"
            variant={canSaveAndComplete ? 'default' : 'primary'}
            status={canSaveAndComplete ? undefined : 'cobalt'}
            disabled={!canSubmit}
            onClick={() => void submit(false)}
          >
            {busy === 'save' ? 'Saving…' : 'Save Timing'}
          </ActionButton>
          {canSaveAndComplete && (
            <ActionButton
              size="sm"
              variant="primary"
              status="olive"
              disabled={!canSubmit}
              onClick={() => void submit(true)}
            >
              {busy === 'complete' ? 'Saving…' : 'Save & Complete'}
            </ActionButton>
          )}
        </div>
      </div>
    </div>
  );
};
