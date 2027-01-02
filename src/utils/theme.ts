import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'gcc-theme-mode';
export const SIDEBAR_COLLAPSED_KEY = 'gcc-sidebar-collapsed';

function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === 'auto' || value === 'light' || value === 'dark';
}

export function readStoredThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeMode(raw)) return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'dark';
}

export function getSystemPrefersDark(): boolean {
  try {
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'auto') {
    return getSystemPrefersDark() ? 'dark' : 'light';
  }
  return mode;
}

export function applyTheme(mode: ThemeMode, persist = true): ResolvedTheme {
  const resolved = resolveTheme(mode);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themeMode = mode;
  root.style.colorScheme = resolved;

  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }
  return resolved;
}

export function readStringPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function tryWriteStringPref(key: string, value: string): { ok: boolean; error?: string } {
  let storage: Storage | null = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      storage = window.localStorage;
    } else if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      storage = globalThis.localStorage;
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `${err.name}: ${err.message}` : 'Unable to access browser localStorage.',
    };
  }
  if (!storage) return { ok: true };
  try {
    storage.setItem(key, value);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `${err.name}: ${err.message}` : 'Failed to write to localStorage.',
    };
  }
}

export function writeStringPref(key: string, value: string): void {
  tryWriteStringPref(key, value);
}

export function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === '1' || raw === 'true';
  } catch {
    return fallback;
  }
}

export function writeBoolPref(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export interface UseThemeResult {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (next: ThemeMode) => void;
}

export function useTheme(): UseThemeResult {
  const [mode, setModeState] = useState<ThemeMode>(() => readStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(readStoredThemeMode())
  );

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    const resolved = applyTheme(next, true);
    setResolvedTheme(resolved);
  }, []);

  useEffect(() => {
    setResolvedTheme(applyTheme(mode, false));
  }, [mode]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const handleChange = () => {
      if (mode === 'auto') {
        setResolvedTheme(applyTheme('auto', false));
      }
    };

    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, [mode]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        const next: ThemeMode = isValidThemeMode(event.newValue) ? event.newValue : 'dark';
        setModeState(next);
        setResolvedTheme(applyTheme(next, false));
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  return { mode, resolvedTheme, setMode };
}
