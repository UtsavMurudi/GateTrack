import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Monitor, Moon, Sun } from 'lucide-react';

export type ThemeMode = 'auto' | 'light' | 'dark';

export interface ThemeSwitchProps {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  label?: string;
  variant?: 'pills' | 'dropdown';
}

const OPTIONS: Array<{ value: ThemeMode; text: string; icon: React.ReactNode }> = [
  { value: 'auto', text: 'Auto', icon: <Monitor size={13} aria-hidden="true" /> },
  { value: 'light', text: 'Day', icon: <Sun size={13} aria-hidden="true" /> },
  { value: 'dark', text: 'Night', icon: <Moon size={13} aria-hidden="true" /> },
];

export const ThemeSwitch: React.FC<ThemeSwitchProps> = ({
  mode,
  onChange,
  label = 'Theme mode',
  variant = 'pills',
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (variant !== 'dropdown' || !open) return;
    const menuItems = () =>
      Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [],
      );
    const activeItem =
      menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]') ??
      menuItems()[0];
    activeItem?.focus();

    const closeAndRestore = () => {
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        setOpen(false);
        return;
      }
      if (!wrapRef.current?.contains(document.activeElement)) return;
      const els = menuItems();
      const idx = els.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeAndRestore();
      } else if (e.key === 'ArrowDown' && els.length > 0) {
        e.preventDefault();
        els[(idx + 1 + els.length) % els.length]?.focus();
      } else if (e.key === 'ArrowUp' && els.length > 0) {
        e.preventDefault();
        els[(idx - 1 + els.length) % els.length]?.focus();
      } else if (e.key === 'Home' && els.length > 0) {
        e.preventDefault();
        els[0]?.focus();
      } else if (e.key === 'End' && els.length > 0) {
        e.preventDefault();
        els[els.length - 1]?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [variant, open]);

  if (variant === 'dropdown') {
    const current = OPTIONS.find((opt) => opt.value === mode) ?? OPTIONS[0];
    return (
      <div ref={wrapRef} className="row-overflow-wrap">
        <button
          ref={triggerRef}
          type="button"
          className="mode-dropdown-trigger"
          aria-label={`${label}: ${current.text}`}
          title={`Theme: ${current.text}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {current.icon}
          <ChevronDown size={11} aria-hidden="true" className="mode-dropdown-chevron" />
        </button>
        {open && (
          <div ref={menuRef} role="menu" aria-label={label} className="row-overflow-menu mode-dropdown-menu">
            {OPTIONS.map((opt) => {
              const active = mode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`row-overflow-item${active ? ' is-active' : ''}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  {opt.icon}
                  <span style={{ flex: 1 }}>{opt.text}</span>
                  {active && <Check size={12} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mode-switch" role="group" aria-label={label}>
      {OPTIONS.map((opt) => {
        const active = mode === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            className={`mode-switch-btn ${active ? 'active' : ''}`}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.text}</span>
          </button>
        );
      })}
    </div>
  );
};
