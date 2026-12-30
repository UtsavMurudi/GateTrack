import React from 'react';
import { Modal } from './ui';

export interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const GROUPS: Array<{ title: string; items: Array<{ keys: string[]; desc: string }> }> = [
  {
    title: 'Navigation',
    items: [
      { keys: ['g', 'd'], desc: 'Go to Dashboard' },
      { keys: ['g', 'c'], desc: 'Go to Curriculum & DPPs' },
      { keys: ['g', 't'], desc: 'Go to Timetable' },
      { keys: ['g', 'p'], desc: 'Go to PYQ Grind' },
      { keys: ['g', 'r'], desc: 'Go to Revision Queue' },
      { keys: ['g', 'o'], desc: 'Go to Reports (Stopwatch)' },
      { keys: ['g', 'e'], desc: 'Go to Reports (TickTick Effort)' },
      { keys: ['g', 's'], desc: 'Go to Settings' },
    ],
  },
  {
    title: 'List & Revision',
    items: [
      { keys: ['/'], desc: 'Focus search input' },
      { keys: ['j', 'k'], desc: 'Move focus down / up through rows' },
      { keys: ['1'], desc: 'Grade active revision: Low (Again)' },
      { keys: ['2'], desc: 'Grade active revision: Med (Hard)' },
      { keys: ['3'], desc: 'Grade active revision: High (Good)' },
    ],
  },
  {
    title: 'General',
    items: [
      { keys: ['?'], desc: 'Toggle this shortcuts modal' },
      { keys: ['Esc'], desc: 'Close active dialog, menu, or tooltip' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => (
  <Modal open={open} onClose={onClose} code="WORKBENCH" title="Keyboard Shortcuts" width="md">
    <div className="flex-col gap-3">
      {GROUPS.map((group) => (
        <div key={group.title} className="flex-col gap-2">
          <div className="section-label-muted">{group.title}</div>
          <div className="flex-col gap-1">
            {group.items.map((item) => (
              <div
                key={item.desc}
                className="flex-between gap-3"
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-subtle)',
                  borderRadius: '6px',
                  fontSize: '12px',
                }}
              >
                <span className="font-mono-tech text-body">{item.desc}</span>
                <span className="flex-row gap-1" style={{ alignItems: 'center', flexShrink: 0 }}>
                  {item.keys.map((k, idx) => (
                    <React.Fragment key={`${item.desc}-${k}`}>
                      {idx > 0 && <span className="text-dim" style={{ fontSize: '11px' }}>then</span>}
                      <kbd className="kbd-cap">{k}</kbd>
                    </React.Fragment>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  </Modal>
);
