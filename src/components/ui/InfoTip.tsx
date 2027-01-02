import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export interface InfoTipProps {
  text: string;
  label?: string;
  align?: 'center' | 'start' | 'end';
  placement?: 'above' | 'below';
  className?: string;
}

export const InfoTip: React.FC<InfoTipProps> = ({
  text,
  label = 'More info',
  align = 'center',
  placement = 'above',
  className = '',
}) => {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; transform: string } | null>(null);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const bubbleRef = useRef<HTMLSpanElement | null>(null);

  const visible = !dismissed && (open || hovered || focused);

  const updatePosition = useCallback(() => {
    if (!visible || !triggerRef.current || typeof window === 'undefined') {
      setCoords(null);
      return;
    }
    const isMobile = window.innerWidth <= 640;
    if (isMobile) {
      setCoords(null);
      return;
    }
    const r = triggerRef.current.getBoundingClientRect();
    const gap = 8;
    const placeBelow = placement === 'below' || r.top < 110;
    const top = placeBelow ? r.bottom + gap : r.top - gap;
    const baseLeft = align === 'start' ? r.left : align === 'end' ? r.right : r.left + r.width / 2;
    const maxAllowedW = Math.min(340, Math.max(0, window.innerWidth - 24));
    const measuredW = bubbleRef.current?.getBoundingClientRect().width ?? 0;
    const maxW = measuredW > 0 ? Math.min(measuredW, maxAllowedW) : maxAllowedW;
    const clampedLeft =
      align === 'center'
        ? Math.max(maxW / 2 + 12, Math.min(window.innerWidth - maxW / 2 - 12, baseLeft))
        : align === 'start'
          ? Math.max(12, Math.min(window.innerWidth - maxW - 12, baseLeft))
          : Math.max(maxW + 12, Math.min(window.innerWidth - 12, baseLeft));
    const tx = align === 'center' ? '-50%' : align === 'end' ? '-100%' : '0%';
    const ty = placeBelow ? '0%' : '-100%';
    setCoords({ top, left: clampedLeft, transform: `translate(${tx}, ${ty})` });
  }, [visible, align, placement]);

  useLayoutEffect(() => {
    updatePosition();
  }, [updatePosition, text]);

  useEffect(() => {
    if (!visible || typeof window === 'undefined') return;
    let rafId = 0;
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updatePosition();
      });
    };
    window.addEventListener('scroll', scheduleUpdate, true);
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleUpdate, true);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [visible, updatePosition]);

  useEffect(() => {
    if (!visible && !open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHovered(false);
        setFocused(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        setDismissed(true);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [visible, open]);

  const bubble = (
    <span
      ref={bubbleRef}
      id={tipId}
      role="tooltip"
      className="info-tip-bubble"
      style={
        coords
          ? {
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              bottom: 'auto',
              right: 'auto',
              transform: coords.transform,
              visibility: visible ? 'visible' : 'hidden',
              opacity: visible ? 1 : 0,
              zIndex: 130,
              pointerEvents: 'none',
            }
          : visible
            ? { visibility: 'visible', opacity: 1, zIndex: 130, pointerEvents: 'none' }
            : { visibility: 'hidden', opacity: 0, pointerEvents: 'none' }
      }
    >
      {text}
    </span>
  );

  return (
    <span
      ref={wrapRef}
      className={`info-tip info-tip-${align} info-tip-${placement}${open ? ' is-open' : ''}${dismissed ? ' is-dismissed' : ''} ${className}`.trim()}
      onMouseEnter={() => {
        setDismissed(false);
        setHovered(true);
      }}
      onMouseLeave={() => {
        setHovered(false);
        setDismissed(false);
      }}
      onFocus={() => {
        setDismissed(false);
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        setDismissed(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="info-tip-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={tipId}
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            setOpen(false);
            setDismissed(true);
          } else {
            setDismissed(false);
            setOpen(true);
          }
        }}
      >
        <Info size={12} aria-hidden="true" />
      </button>
      {typeof document !== 'undefined' && visible ? createPortal(bubble, document.body) : null}
    </span>
  );
};
