import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

export interface OverflowMenuItem {
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface OverflowMenuProps {
  label?: string;
  items: OverflowMenuItem[];
}

export const OverflowMenu: React.FC<OverflowMenuProps> = ({
  label = 'More actions',
  items,
}) => {
  const [open, setOpen] = useState(false);
  const [flipLeft, setFlipLeft] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const measuredWidth = menuRef.current?.offsetWidth ?? 0;
      const menuWidth = measuredWidth > 0 ? measuredWidth : Math.min(260, window.innerWidth - 24);
      const spaceLeft = rect.right - 12;
      const spaceRight = window.innerWidth - rect.left - 12;
      setFlipLeft(spaceLeft < menuWidth && spaceRight >= spaceLeft);
    }
    const menuItems = () =>
      Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
      );
    const first = menuItems()[0];
    first?.focus();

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
        if (e.shiftKey) {
          e.preventDefault();
          closeAndRestore();
        } else {
          triggerRef.current?.focus();
          setOpen(false);
        }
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
  }, [open]);

  if (items.length === 0) return null;

  return (
    <span ref={wrapRef} className="row-overflow-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="action-btn action-btn-ghost action-btn-sm hit-expand"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        style={{ padding: '0 8px' }}
      >
        <MoreHorizontal size={14} aria-hidden="true" />
      </button>
      {open && (
        <div ref={menuRef} role="menu" className={`row-overflow-menu${flipLeft ? ' is-flip-left' : ''}`}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`row-overflow-item ${item.danger ? 'is-danger' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                triggerRef.current?.focus();
                item.onSelect();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
};
