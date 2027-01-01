import React from 'react';
import type { ScheduledBlock } from '@shared/types';
import { Modal } from '../ui';
import { BlockTimingEditor, type SaveBlockTimingPayload } from './BlockTimingEditor';

export interface BlockTimingModalProps {
  open: boolean;
  block: ScheduledBlock | null;
  blockDate: string;
  today: string;
  timezoneOffset: string;
  onClose: () => void;
  onSave: (
    date: string,
    block: ScheduledBlock,
    payload: SaveBlockTimingPayload,
  ) => Promise<boolean>;
}

export const BlockTimingModal: React.FC<BlockTimingModalProps> = ({
  open,
  block,
  blockDate,
  today,
  timezoneOffset,
  onClose,
  onSave,
}) => {
  if (!block) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      code={`CUSTOM TIMING · ${blockDate}`}
      title={`${block.subjectCode} · ${block.title}`}
      status="cobalt"
      width="sm"
    >
      <BlockTimingEditor
        block={block}
        blockDate={blockDate}
        today={today}
        timezoneOffset={timezoneOffset}
        onSave={(payload) => onSave(blockDate, block, payload)}
        onCancel={onClose}
      />
    </Modal>
  );
};
