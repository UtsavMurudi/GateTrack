import { useCallback, useRef, useState } from 'react';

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

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(1);
  const toastTimers = useRef<Map<number, number>>(new Map());
  const pausedToasts = useRef<Set<number>>(new Set());

  const dismissToast = useCallback((id: number) => {
    const existing = toastTimers.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      toastTimers.current.delete(id);
    }
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 150);
  }, []);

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
    if (pausedToasts.current.delete(t.id) && !t.exiting) {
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
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, message, tone, action: options?.action, durationMs },
      ]);
      scheduleToastDismiss(id, durationMs);
    },
    [scheduleToastDismiss],
  );

  return { toasts, notify, dismissToast, pauseToast, resumeToast };
}
