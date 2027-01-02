import { useEffect, useRef } from 'react';

export const CHORD_NAV_MAP: Record<string, string> = {
  d: 'dashboard',
  c: 'curriculum',
  t: 'timetable',
  p: 'pyq',
  r: 'revision',
  o: 'reports',
  s: 'settings',
};

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function resolveChordTab(secondKey: string): string | null {
  return CHORD_NAV_MAP[secondKey.toLowerCase()] ?? null;
}

export interface UseGlobalShortcutsOptions {
  activeTab: string;
  onNavigate: (tab: string) => void;
  onToggleHelp: () => void;
}

export function useGlobalShortcuts({
  activeTab,
  onNavigate,
  onToggleHelp,
}: UseGlobalShortcutsOptions): void {
  const gPendingRef = useRef(false);
  const gTimerRef = useRef<number | null>(null);
  const rowIndexRef = useRef(-1);

  useEffect(() => {
    rowIndexRef.current = -1;
    document.querySelectorAll('.is-kbd-focused').forEach((el) => el.classList.remove('is-kbd-focused'));
  }, [activeTab]);

  useEffect(() => {
    const clearG = () => {
      gPendingRef.current = false;
      if (gTimerRef.current !== null) {
        window.clearTimeout(gTimerRef.current);
        gTimerRef.current = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;
      if (document.querySelector('.modal-backdrop, [aria-modal="true"]')) return;

      const key = e.key;

      if (gPendingRef.current) {
        const dest = resolveChordTab(key);
        clearG();
        if (dest) {
          e.preventDefault();
          onNavigate(dest);
        }
        return;
      }

      if (key === 'g') {
        gPendingRef.current = true;
        gTimerRef.current = window.setTimeout(clearG, 1000);
        return;
      }

      if (key === '?') {
        e.preventDefault();
        onToggleHelp();
        return;
      }

      if (key === '/') {
        const search = document.querySelector<HTMLInputElement>('[data-shortcut-search="true"], input[placeholder*="Search" i]');
        if (search) {
          e.preventDefault();
          search.focus();
          search.select?.();
        }
        return;
      }

      if (key === 'j' || key === 'k') {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-kbd-row="true"]'));
        if (rows.length === 0) return;
        e.preventDefault();
        const current = Math.min(rowIndexRef.current, rows.length - 1);
        const nextIdx =
          key === 'j'
            ? Math.min(rows.length - 1, current + 1)
            : Math.max(0, current <= 0 ? 0 : current - 1);
        rows.forEach((el) => el.classList.remove('is-kbd-focused'));
        const target = rows[nextIdx];
        if (target) {
          target.classList.add('is-kbd-focused');
          target.scrollIntoView({ block: 'nearest' });
          rowIndexRef.current = nextIdx;
        }
        return;
      }

      if (activeTab === 'revision' && (key === '1' || key === '2' || key === '3')) {
        const level = key === '1' ? 'low' : key === '2' ? 'medium' : 'high';
        const btn = document.querySelector<HTMLButtonElement>(
          `[data-tour="rev-active-card"] [data-kbd-grade="${level}"]`,
        );
        if (btn && !btn.disabled) {
          e.preventDefault();
          btn.click();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearG();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeTab, onNavigate, onToggleHelp]);
}
