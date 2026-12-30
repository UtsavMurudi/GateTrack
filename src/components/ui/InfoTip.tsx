import React, { useEffect, useId, useRef, useState } from 'react';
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
  const wrapRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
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

  return (
    <span
      ref={wrapRef}
      className={`info-tip info-tip-${align} info-tip-${placement}${open ? ' is-open' : ''} ${className}`.trim()}
    >
      <button
        type="button"
        className="info-tip-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={tipId}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Info size={12} aria-hidden="true" />
      </button>
      <span id={tipId} role="tooltip" className="info-tip-bubble">
        {text}
      </span>
    </span>
  );
};
