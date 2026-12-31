import React, { useEffect, useState } from 'react';
import { api } from '@/utils/api';
import { ActionButton, Modal } from '../ui';
import { Play } from 'lucide-react';

export interface PracticeListTarget {
  kind: 'bookmarked' | 'list';
  id?: string;
  name: string;
  totalCount: number;
}

export interface PracticeListModalProps {
  target: PracticeListTarget | null;
  onClose: () => void;
  onLaunchTest: (testId: string) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

type StatusScope = 'all' | 'unsolved' | 'wrong';

export const PracticeListModal: React.FC<PracticeListModalProps> = ({
  target,
  onClose,
  onLaunchTest,
  onNotify,
}) => {
  const [count, setCount] = useState(10);
  const [statusScope, setStatusScope] = useState<StatusScope>('all');
  const [untimed, setUntimed] = useState(false);
  const [preserveOrder, setPreserveOrder] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    setCount(Math.max(1, Math.min(100, target.totalCount || 10)));
    setStatusScope('all');
    setUntimed(false);
    setPreserveOrder(false);
  }, [target]);

  if (!target) return null;

  const maxCount = Math.max(1, Math.min(100, target.totalCount));
  const presetCounts = [...new Set([Math.min(10, maxCount), Math.min(20, maxCount), Math.min(30, maxCount), maxCount])]
    .filter((n) => n > 0)
    .sort((a, b) => a - b);

  const handleStart = async () => {
    setBusy(true);
    try {
      const created = await api.post<{ id: string }>('/pyq/tests', {
        mode: 'custom_mock',
        title: `${target.name} · Practice`,
        count: Math.max(1, Math.min(maxCount, Math.round(count) || maxCount)),
        ...(target.kind === 'bookmarked' ? { bookmarkedOnly: true } : { listId: target.id }),
        onlyUnattempted: statusScope === 'unsolved',
        onlyWrong: statusScope === 'wrong',
        includeDescriptive: true,
        untimed,
        preserveOrder: target.kind === 'list' ? preserveOrder : false,
      });
      onClose();
      onLaunchTest(created.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No matching questions to start a test.', 'amber');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={busy ? () => {} : onClose}
      code="PRACTICE TEST // QUICK LAUNCH"
      title={`Practice: ${target.name}`}
      width="sm"
      footer={
        <div className="flex-row gap-2" style={{ justifyContent: 'flex-end', width: '100%' }}>
          <ActionButton size="sm" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </ActionButton>
          <ActionButton
            size="sm"
            variant="primary"
            disabled={busy || target.totalCount === 0}
            onClick={() => void handleStart()}
          >
            <Play size={12} aria-hidden="true" />
            {busy ? 'Starting…' : 'Start Practice Test'}
          </ActionButton>
        </div>
      }
    >
      <div className="flex-col gap-3">
        <div className="flex-col gap-1">
          <span className="section-label-muted" style={{ fontSize: '11px' }}>
            QUESTIONS ({target.totalCount} saved)
          </span>
          <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
            {presetCounts.map((n) => (
              <button
                key={n}
                type="button"
                className="declutter-chip tabular-nums"
                aria-pressed={count === n}
                onClick={() => setCount(n)}
              >
                {n === maxCount ? `All (${n})` : n}
              </button>
            ))}
            <input
              type="number"
              className="field-input tabular-nums"
              aria-label="Custom question count"
              min={1}
              max={maxCount}
              style={{ width: '74px', padding: '4px 8px', fontSize: '12px' }}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(maxCount, Number(e.target.value) || 1)))}
            />
          </div>
        </div>

        <div className="flex-col gap-1">
          <span className="section-label-muted" style={{ fontSize: '11px' }}>
            FILTER
          </span>
          <div className="flex-row gap-1 flex-wrap">
            {([
              { key: 'all', label: 'All' },
              { key: 'unsolved', label: 'Unsolved' },
              { key: 'wrong', label: 'Wrong' },
            ] as const).map((opt) => (
              <button
                key={opt.key}
                type="button"
                className="declutter-chip"
                aria-pressed={statusScope === opt.key}
                onClick={() => setStatusScope(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-col gap-1">
          <span className="section-label-muted" style={{ fontSize: '11px' }}>
            MODE
          </span>
          <div className="flex-row gap-1 flex-wrap">
            <button
              type="button"
              className="declutter-chip"
              aria-pressed={!untimed}
              onClick={() => setUntimed(false)}
            >
              Timed
            </button>
            <button
              type="button"
              className="declutter-chip"
              aria-pressed={untimed}
              onClick={() => setUntimed(true)}
            >
              Untimed
            </button>
          </div>
        </div>

        {target.kind === 'list' && (
          <div className="flex-col gap-1">
            <span className="section-label-muted" style={{ fontSize: '11px' }}>
              ORDER
            </span>
            <div className="flex-row gap-1 flex-wrap">
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={!preserveOrder}
                onClick={() => setPreserveOrder(false)}
              >
                Shuffled
              </button>
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={preserveOrder}
                onClick={() => setPreserveOrder(true)}
              >
                Newest-added first
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
