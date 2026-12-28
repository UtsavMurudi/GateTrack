import React, { useEffect, useState } from 'react';
import type { AppBootstrapResponse } from '@shared/types';
import { formatTimerShort } from '@/utils/format';
import {
  dismissStopwatchFromBar,
  listActiveStopwatches,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  startStopwatch,
  STOPWATCH_EVENT,
  type ActiveStopwatch,
} from '@/utils/stopwatch';
import { StatusDot } from './ui';
import { Pause, Play, X } from 'lucide-react';

export interface TopBarTimerPillProps {
  data: AppBootstrapResponse | null;
  onOpenFocusBlock: (blockId: string) => void;
}

/**
 * Owns the 1-second stopwatch poll so only this pill re-renders each tick
 * instead of the entire App shell and active view.
 */
export const TopBarTimerPill: React.FC<TopBarTimerPillProps> = ({
  data,
  onOpenFocusBlock,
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

  if (!activeTimer) return null;

  return (
    <div
      className={`global-timer-pill${activeTimer.running ? '' : ' is-paused'}`}
      role="status"
      aria-live="off"
    >
      <button
        type="button"
        onClick={() => onOpenFocusBlock(activeTimer.blockId)}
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
          activeTimer.running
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
          const latestElapsed = readStopwatch(activeTimer.blockId).elapsedSeconds;
          if (activeTimer.running) {
            const segment = pauseStopwatch(activeTimer.blockId, latestElapsed);
            if (segment) {
              const allPlans = data ? [data.todayPlan, ...data.futurePlans] : [];
              const match = allPlans
                .flatMap((p) => p?.blocks ?? [])
                .find((b) => b.id === activeTimer.blockId);
              void recordStudySegment(
                match ?? { id: activeTimer.blockId, title: 'Study Session', type: 'lecture' },
                segment,
              );
            }
          } else {
            startStopwatch(activeTimer.blockId, latestElapsed);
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
