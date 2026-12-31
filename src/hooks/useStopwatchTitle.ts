import { useEffect, useRef } from 'react';
import { formatTimerShort } from '@/utils/format';

/**
 * Formats the browser tab title for the current page and optional running stopwatch.
 */
export function formatDocumentTitle(
  running: boolean,
  elapsedSeconds: number,
  label?: string,
  pageTitle?: string,
): string {
  if (running) {
    const cleanLabel = label?.trim();
    const short = cleanLabel ? cleanLabel.slice(0, 24) : 'Focus';
    return `${formatTimerShort(elapsedSeconds)} · ${short} | GateTrack`;
  }
  const cleanPage = pageTitle?.trim();
  return cleanPage ? `${cleanPage} | GateTrack` : 'GateTrack';
}

/**
 * Updates document.title with the live elapsed stopwatch readout while running,
 * and shows the active page title when paused, stopped, or unmounted.
 */
export function useStopwatchTitle(
  running: boolean,
  elapsedSeconds: number,
  label?: string,
  pageTitle?: string,
): void {
  const fallbackTitleRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (fallbackTitleRef.current === null) {
      fallbackTitleRef.current = document.title;
    }
    const cleanPage = pageTitle?.trim();
    const idleTitle = cleanPage
      ? formatDocumentTitle(false, elapsedSeconds, label, cleanPage)
      : fallbackTitleRef.current;
    if (cleanPage) {
      fallbackTitleRef.current = idleTitle;
    }
    document.title = running
      ? formatDocumentTitle(true, elapsedSeconds, label)
      : idleTitle;
  }, [running, elapsedSeconds, label, pageTitle]);

  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && fallbackTitleRef.current !== null) {
        document.title = fallbackTitleRef.current;
      }
    };
  }, []);
}
