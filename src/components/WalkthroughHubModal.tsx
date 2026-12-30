import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  WALKTHROUGH_CATEGORIES,
  WALKTHROUGHS,
  type WalkthroughCategory,
  type WalkthroughItem,
} from '@/data/walkthroughs';
import { ActionButton, FieldInput, StatusDot } from './ui';
import { CheckCircle2, Play, RotateCcw, Search, X } from 'lucide-react';

export interface WalkthroughHubModalProps {
  open: boolean;
  completedIds: Set<string>;
  onClose: () => void;
  onStartWalkthrough: (item: WalkthroughItem) => void;
  onStartFullTour?: () => void;
  onResetProgress: () => void;
  onOpenSetupWizard?: () => void;
}

export const WalkthroughHubModal: React.FC<WalkthroughHubModalProps> = ({
  open,
  completedIds,
  onClose,
  onStartWalkthrough,
  onStartFullTour,
  onResetProgress,
  onOpenSetupWizard,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [category, setCategory] = useState<'All' | WalkthroughCategory>('All');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setQuery('');
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return WALKTHROUGHS.filter((w) => {
      if (category !== 'All' && w.category !== category) return false;
      if (!q) return true;
      return (
        w.title.toLowerCase().includes(q) ||
        w.summary.toLowerCase().includes(q) ||
        w.category.toLowerCase().includes(q) ||
        w.keywords.some((k) => k.toLowerCase().includes(q)) ||
        w.steps.some(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.description.toLowerCase().includes(q),
        )
      );
    });
  }, [category, query]);

  const completedCount = WALKTHROUGHS.filter((w) => completedIds.has(w.id)).length;
  const totalSteps = WALKTHROUGHS.reduce((sum, w) => sum + w.steps.length, 0);

  return (
    <dialog
      ref={dialogRef}
      className="wt-hub-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wt-hub-header">
        <div style={{ minWidth: 0 }}>
          <h2 id={titleId} className="wt-hub-title">
            Interactive Feature Walkthroughs
          </h2>
          <p className="wt-hub-sub">
            Step-by-step live spotlights for every day-to-day workflow ({WALKTHROUGHS.length} tours · {totalSteps} steps).
          </p>
        </div>
        <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
          <span className={`badge ${completedCount === WALKTHROUGHS.length ? 'badge-olive' : 'badge-cobalt'} tabular-nums`}>
            <StatusDot color={completedCount === WALKTHROUGHS.length ? 'olive' : 'cobalt'} />
            {completedCount}/{WALKTHROUGHS.length} done
          </span>
          <ActionButton
            variant="ghost"
            size="sm"
            aria-label="Close walkthrough hub"
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </ActionButton>
        </div>
      </div>

      <div className="wt-hub-controls">
        <progress
          className="wt-progress"
          value={completedCount}
          max={WALKTHROUGHS.length}
          aria-label="Walkthrough completion progress"
        />
        <div className="wt-hub-filter-row">
          <div className="flex-row gap-1 flex-wrap" style={{ flex: '1 1 360px' }}>
            {(['All', ...WALKTHROUGH_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                className="onboarding-chip"
                aria-pressed={category === cat}
                onClick={() => setCategory(cat)}
                style={{ fontSize: '10.5px', padding: '4px 10px' }}
              >
                {cat}
              </button>
            ))}
          </div>
          <div style={{ width: 'min(260px, 100%)', position: 'relative', flexShrink: 0 }}>
            <FieldInput
              aria-label="Search walkthroughs"
              placeholder="Search walkthroughs…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="wt-hub-body">
        {filtered.length === 0 ? (
          <div className="ui-empty-state">
            <Search size={18} className="text-dim" aria-hidden="true" />
            <p className="ui-empty-desc">
              No walkthrough matched &ldquo;{query}&rdquo;. Try searching &ldquo;timetable&rdquo;, &ldquo;lecture&rdquo;, &ldquo;revision&rdquo;, or &ldquo;backup&rdquo;.
            </p>
            <ActionButton size="sm" variant="ghost" onClick={() => { setQuery(''); setCategory('All'); }}>
              Clear Filters
            </ActionButton>
          </div>
        ) : (
          <div className="wt-hub-grid">
            {filtered.map((item) => {
              const done = completedIds.has(item.id);
              return (
                <div key={item.id} className={`wt-hub-card ${done ? 'is-done' : ''}`}>
                  <div className="flex-between gap-2">
                    <span className="badge badge-neutral" style={{ fontSize: '9.5px', padding: '2px 8px' }}>
                      {item.category}
                    </span>
                    {done ? (
                      <span className="badge badge-olive" style={{ fontSize: '9.5px', padding: '2px 7px' }}>
                        <CheckCircle2 size={10} aria-hidden="true" />
                        Done
                      </span>
                    ) : (
                      <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px' }}>
                        {item.durationLabel}
                      </span>
                    )}
                  </div>
                  <div className="wt-hub-card-title">{item.title}</div>
                  <div className="wt-hub-card-summary">{item.summary}</div>
                  <div className="wt-hub-card-footer">
                    <span className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '10.5px' }}>
                      {item.steps.length} steps
                    </span>
                    <ActionButton
                      size="sm"
                      variant={done ? 'ghost' : 'primary'}
                      onClick={() => onStartWalkthrough(item)}
                    >
                      <Play size={11} aria-hidden="true" />
                      {done ? 'Replay' : 'Start Tour'}
                    </ActionButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="wt-hub-footer">
        <div className="flex-row gap-2 flex-wrap">
          {onStartFullTour && (
            <button
              type="button"
              className="btn-pop"
              onClick={onStartFullTour}
              style={{ padding: '6px 12px', fontSize: '12px' }}
            >
              <Play size={12} aria-hidden="true" />
              Start Full Tour (all {WALKTHROUGHS.length})
            </button>
          )}
          {onOpenSetupWizard && (
            <ActionButton
              size="sm"
              variant="ghost"
              onClick={() => {
                onClose();
                onOpenSetupWizard();
              }}
            >
              Replay Setup Wizard
            </ActionButton>
          )}
          {completedCount > 0 && (
            <ActionButton size="sm" variant="ghost" onClick={onResetProgress}>
              <RotateCcw size={11} aria-hidden="true" />
              Reset Progress
            </ActionButton>
          )}
        </div>
        <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>
          Keyboard inside tours: ← Prev · → Next · Esc Close
        </span>
      </div>
    </dialog>
  );
};
