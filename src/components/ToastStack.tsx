import React from 'react';
import type { ToastItem } from '@/hooks/useToasts';
import { StatusDot } from './ui';
import { X } from 'lucide-react';

export interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
  onPause: (id: number) => void;
  onResume: (toast: ToastItem) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({
  toasts,
  onDismiss,
  onPause,
  onResume,
}) => (
  <div className="toast-stack" role="status" aria-live="polite">
    {toasts.map((t) => (
      <div
        key={t.id}
        className={`toast-item toast-${t.tone} ${t.exiting ? 'is-exiting' : ''}`}
        onMouseEnter={() => onPause(t.id)}
        onMouseLeave={() => onResume(t)}
      >
        <StatusDot color={t.tone} />
        <span style={{ flex: 1, minWidth: 0 }}>{t.message}</span>
        {t.action && (
          <button
            type="button"
            className="toast-action-btn"
            onClick={() => {
              void t.action!.onClick();
              onDismiss(t.id);
            }}
          >
            {t.action.label}
          </button>
        )}
        <button
          type="button"
          className="toast-dismiss-btn"
          aria-label="Dismiss notification"
          onClick={() => onDismiss(t.id)}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    ))}
  </div>
);
