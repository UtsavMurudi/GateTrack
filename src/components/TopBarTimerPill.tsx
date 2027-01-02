import React, { useEffect, useState } from 'react';
import type { AppBootstrapResponse } from '@shared/types';
import { formatTimerShort } from '@/utils/format';
import { useStopwatchTitle } from '@/hooks/useStopwatchTitle';
import {
  dismissStopwatchFromBar,
  listActiveStopwatches,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  startExclusiveStopwatch,
  STOPWATCH_EVENT,
  type ActiveStopwatch,
} from '@/utils/stopwatch';
import { StatusDot } from './ui';
import { Pause, Play, Timer, X } from 'lucide-react';

export interface TopBarTimerPillProps {
  data: AppBootstrapResponse | null;
  pageTitle?: string;
  onOpenFocusBlock: (blockId: string) => void;
  onOpenQuickStopwatch: (freeformId: string | null) => void;
}

/**
 * Owns the 1-second stopwatch poll and live document.title readout so only
 * this pill re-renders each tick instead of the entire App shell and active view.
 */
export const TopBarTimerPill: React.FC<TopBarTimerPillProps> = ({
  data,
  pageTitle,
  onOpenFocusBlock,
  onOpenQuickStopwatch,
}) => {
  const [activeTimer, setActiveTimer] = useState<ActiveStopwatch | null>(null);

  useEffect(() => {
    const syncTimer = () => {
      const active = listActiveStopwatches();
      setActiveTimer(active[0] ?? null);
    };
    syncTimer();
    const interval = window.setInterval(syncTimer, 1000);
    window.addEventListener(STOPWATCH_EVENT, syncTimer);
    window.addEventListener('storage', syncTimer);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener(STOPWATCH_EVENT, syncTimer);
      window.removeEventListener('storage', syncTimer);
    };
  }, []);

  const findBlock = (blockId: string) => {
    const allPlans = data ? [data.todayPlan, ...data.futurePlans] : [];
    return allPlans.flatMap((p) => p?.blocks ?? []).find((b) => b.id === blockId);
  };

  const activeBlock =
    activeTimer && !activeTimer.isFreeform ? findBlock(activeTimer.blockId) : undefined;
  const activeLabel =
    activeTimer?.meta?.subjectCode ||
    activeBlock?.subjectCode ||
    activeTimer?.meta?.title ||
    activeBlock?.title ||
    'Focus';

  useStopwatchTitle(
    Boolean(activeTimer?.running),
    activeTimer?.elapsedSeconds ?? 0,
    activeLabel,
    pageTitle,
  );

  if (!activeTimer) {
    return (
      <button
        type="button"
        className="btn-rect hit-expand"
        aria-label="Start quick stopwatch"
        title="Start a freeform study stopwatch"
        onClick={() => onOpenQuickStopwatch(null)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '5px 10px',
          fontSize: '11.5px',
          fontFamily: 'var(--font-mono)',
          fontWeight: 600,
        }}
      >
        <Timer size={13} aria-hidden="true" />
        <span>Stopwatch</span>
      </button>
    );
  }

  return (
    <div
      className={`global-timer-pill${activeTimer.running ? '' : ' is-paused'}`}
      role="status"
      aria-live="off"
    >
      <button
        type="button"
        onClick={() => {
          if (activeTimer.isFreeform) {
            onOpenQuickStopwatch(activeTimer.blockId);
          } else {
            onOpenFocusBlock(activeTimer.blockId);
          }
        }}
        style={{
          appearance: 'none',
          border: 0,
          background: 'transparent',
          color: 'inherit',
          font: 'inherit',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '7px',
          cursor: 'pointer',
          padding: 0,
        }}
        title={
          activeTimer.isFreeform
            ? `${activeTimer.meta?.title ?? 'Study Session'} — click to open Quick Stopwatch`
            : activeTimer.running
              ? 'Open active Focus block'
              : 'Paused — click to open Focus block'
        }
      >
        <StatusDot
          color={activeTimer.running ? 'olive' : 'cobalt'}
          pulse={activeTimer.running}
        />
        <span>{formatTimerShort(activeTimer.elapsedSeconds)}</span>
      </button>
      <button
        type="button"
        className="global-timer-pause"
        aria-label={
          activeTimer.running ? 'Pause running stopwatch' : 'Resume paused stopwatch'
        }
        title={activeTimer.running ? 'Pause' : 'Resume'}
        onClick={(e) => {
          e.stopPropagation();
          const live = listActiveStopwatches().find((sw) => sw.blockId === activeTimer.blockId);
          if (!live) {
            setActiveTimer(listActiveStopwatches()[0] ?? null);
            return;
          }
          const current = readStopwatch(activeTimer.blockId);
          const meta = current.meta ?? live.meta ?? activeTimer.meta;
          if (current.running) {
            const segment = pauseStopwatch(activeTimer.blockId, current.elapsedSeconds, undefined, meta);
            if (segment) {
              const match = !activeTimer.isFreeform ? findBlock(activeTimer.blockId) : undefined;
              void recordStudySegment(
                match ?? {
                  id: activeTimer.isFreeform ? undefined : activeTimer.blockId,
                  title: meta?.title ?? 'Study Session',
                  subjectId: meta?.subjectId,
                  subjectCode: meta?.subjectCode,
                  type: meta?.kind ?? 'lecture',
                },
                segment,
              );
            }
          } else {
            startExclusiveStopwatch(activeTimer.blockId, current.elapsedSeconds, meta);
          }
        }}
      >
        {activeTimer.running ? (
          <Pause size={11} aria-hidden="true" />
        ) : (
          <Play size={11} aria-hidden="true" />
        )}
      </button>
      {!activeTimer.running && (
        <button
          type="button"
          className="global-timer-pause"
          aria-label="Hide paused timer from top bar"
          title="Hide from top bar (time stays saved)"
          onClick={(e) => {
            e.stopPropagation();
            dismissStopwatchFromBar(activeTimer.blockId);
          }}
        >
          <X size={11} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
