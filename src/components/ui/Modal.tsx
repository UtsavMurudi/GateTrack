import React, { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { SurfaceCard } from './SurfaceCard';
import { ActionButton } from './ActionButton';
import type { StatusTone } from './StatusDot';

export type ModalWidth = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  code?: string;
  status?: StatusTone;
  width?: ModalWidth;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  code,
  status = 'cobalt',
  width = 'md',
  footer,
  children,
}) => {
  const titleId = useId();
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 145);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  const dialogRef = useDialogFocus(open, onClose);

  if (!rendered) return null;

  return (
    <div
      className={`modal-backdrop ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      inert={closing || undefined}
      onMouseDown={(e) => {
        if (closing) return;
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`modal-dialog modal-width-${width}`}
      >
        <SurfaceCard
          code={code}
          title={<span id={titleId}>{title}</span>}
          status={status}
          headerRight={
            <ActionButton
              variant="ghost"
              size="sm"
              onClick={onClose}
              aria-label="Close modal"
            >
              <X size={15} aria-hidden="true" />
            </ActionButton>
          }
          footer={footer}
        >
          <div className="modal-scroll-body">{children}</div>
        </SurfaceCard>
      </div>
    </div>
  );
};
