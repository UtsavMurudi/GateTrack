import { useEffect, useRef } from 'react';
import { formatTimerShort } from '@/utils/format';

/**
 * Updates document.title with the live elapsed stopwatch readout while running,
 * and restores the original title cleanly when paused, stopped, or unmounted.
 */
export function useStopwatchTitle(
  running: boolean,
  elapsedSeconds: number,
  label?: string,
): void {
  const baseTitleRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (baseTitleRef.current === null) {
      baseTitleRef.current = document.title;
    }
    if (running) {
      const cleanLabel = label?.trim();
      const short = cleanLabel ? cleanLabel.slice(0, 24) : 'Focus';
      document.title = `${formatTimerShort(elapsedSeconds)} · ${short} | GateTrack`;
    } else if (baseTitleRef.current !== null) {
      document.title = baseTitleRef.current;
    }
  }, [running, elapsedSeconds, label]);

  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && baseTitleRef.current !== null) {
        document.title = baseTitleRef.current;
      }
    };
  }, []);
}
