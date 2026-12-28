import React, { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { ActionButton } from './ActionButton';
import { FieldInput } from './FieldInput';

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  requireText?: string;
  busy?: boolean;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  requireText,
  busy = false,
}) => {
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (open) setTyped('');
  }, [open]);

  const canConfirm = !busy && (!requireText || typed.trim() === requireText);

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      code={danger ? 'CONFIRM ACTION' : 'CONFIRM'}
      status={danger ? 'red' : 'amber'}
      width="sm"
      footer={
        <div className="flex-row gap-2" style={{ justifyContent: 'flex-end', width: '100%' }}>
          <ActionButton variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </ActionButton>
          <ActionButton
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
          >
            {busy ? 'Working...' : confirmLabel}
          </ActionButton>
        </div>
      }
    >
      <div className="flex-col gap-3">
        <div style={{ fontSize: '13px', lineHeight: 1.55, color: 'var(--text-primary)' }}>
          {description}
        </div>
        {requireText && (
          <FieldInput
            label={`Type "${requireText}" to confirm`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={requireText}
            autoComplete="off"
          />
        )}
      </div>
    </Modal>
  );
};
