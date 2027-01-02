import { useCallback, useEffect, useRef, useState } from 'react';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface NotifyOptions {
  durationMs?: number;
  action?: ToastAction;
}

export interface ToastItem {
  id: number;
  message: string;
  tone: 'olive' | 'amber' | 'cobalt' | 'red';
  exiting?: boolean;
  action?: ToastAction;
  durationMs: number;
}

const MAX_VISIBLE_TOASTS = 4;

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(1);
  const toastIdsRef = useRef<number[]>([]);
  const toastTimers = useRef<Map<number, number>>(new Map());
  const exitTimers = useRef<Map<number, number>>(new Map());
  const pausedToasts = useRef<Set<number>>(new Set());

  const clearToastTracking = useCallback((id: number) => {
    const existing = toastTimers.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      toastTimers.current.delete(id);
    }
    const exitTimer = exitTimers.current.get(id);
    if (exitTimer !== undefined) {
      window.clearTimeout(exitTimer);
      exitTimers.current.delete(id);
    }
    pausedToasts.current.delete(id);
  }, []);

  useEffect(() => {
    const timers = toastTimers.current;
    const exits = exitTimers.current;
    const paused = pausedToasts.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
      for (const timer of exits.values()) window.clearTimeout(timer);
      exits.clear();
      paused.clear();
      toastIdsRef.current = [];
    };
  }, []);

  const dismissToast = useCallback((id: number) => {
    clearToastTracking(id);
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    const exitTimer = window.setTimeout(() => {
      exitTimers.current.delete(id);
      toastIdsRef.current = toastIdsRef.current.filter((itemId) => itemId !== id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 150);
    exitTimers.current.set(id, exitTimer);
  }, [clearToastTracking]);

  const scheduleToastDismiss = useCallback((id: number, delayMs: number) => {
    const prev = toastTimers.current.get(id);
    if (prev !== undefined) window.clearTimeout(prev);
    const timer = window.setTimeout(() => dismissToast(id), delayMs);
    toastTimers.current.set(id, timer);
  }, [dismissToast]);

  const pauseToast = useCallback((id: number) => {
    pausedToasts.current.add(id);
    const timer = toastTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimers.current.delete(id);
    }
  }, []);

  const resumeToast = useCallback((t: ToastItem) => {
    if (
      pausedToasts.current.delete(t.id) &&
      !t.exiting &&
      !exitTimers.current.has(t.id) &&
      toastIdsRef.current.includes(t.id)
    ) {
      scheduleToastDismiss(t.id, 2200);
    }
  }, [scheduleToastDismiss]);

  const notify = useCallback(
    (
      message: string,
      tone: 'olive' | 'amber' | 'cobalt' | 'red' = 'cobalt',
      options?: NotifyOptions,
    ) => {
      const id = toastCounter.current++;
      const durationMs = options?.durationMs ?? (options?.action ? 6000 : 4600);
      const nextIds = [...toastIdsRef.current, id];
      const evicted =
        nextIds.length > MAX_VISIBLE_TOASTS
          ? nextIds.slice(0, nextIds.length - MAX_VISIBLE_TOASTS)
          : [];
      toastIdsRef.current =
        evicted.length > 0 ? nextIds.slice(-MAX_VISIBLE_TOASTS) : nextIds;
      for (const evictedId of evicted) {
        clearToastTracking(evictedId);
      }
      setToasts((prev) => [
        ...prev.slice(-(MAX_VISIBLE_TOASTS - 1)),
        { id, message, tone, action: options?.action, durationMs },
      ]);
      scheduleToastDismiss(id, durationMs);
    },
    [clearToastTracking, scheduleToastDismiss],
  );

  return { toasts, notify, dismissToast, pauseToast, resumeToast };
}
