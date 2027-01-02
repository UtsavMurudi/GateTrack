import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { WalkthroughItem, WalkthroughStep } from '@/data/walkthroughs';
import { clamp } from '@/utils/format';
import { ActionButton } from './ui';
import { ArrowLeft, ArrowRight, Check, LayoutGrid, X } from 'lucide-react';

export interface WalkthroughSpotlightProps {
  walkthrough: WalkthroughItem | null;
  stepIndex: number;
  sequenceInfo?: {
    current: number;
    total: number;
    nextTitle?: string;
  };
  onStepChange: (nextIndex: number) => void;
  onNavigateTab: (tab: WalkthroughStep['tab']) => void;
  onExpandGoalPlanner: () => void;
  onComplete: (walkthroughId: string) => void;
  onBackToHub: () => void;
  onClose: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const WalkthroughSpotlight: React.FC<WalkthroughSpotlightProps> = ({
  walkthrough,
  stepIndex,
  sequenceInfo,
  onStepChange,
  onNavigateTab,
  onExpandGoalPlanner,
  onComplete,
  onBackToHub,
  onClose,
}) => {
  const step = walkthrough?.steps[stepIndex] ?? null;
  const popoverRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({
    top: 120,
    left: 120,
  });

  const measureTarget = useCallback(() => {
    if (!step) {
      setRect(null);
      return;
    }
    const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    if (!el) {
      setRect(null);
      return;
    }
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setRect(null);
      return;
    }
    const pad = 6;
    setRect({
      top: Math.max(4, box.top - pad),
      left: Math.max(4, box.left - pad),
      width: Math.min(window.innerWidth - 8, box.width + pad * 2),
      height: Math.min(window.innerHeight - 8, box.height + pad * 2),
    });
  }, [step]);

  const onNavigateTabRef = useRef(onNavigateTab);
  const onExpandGoalPlannerRef = useRef(onExpandGoalPlanner);
  onNavigateTabRef.current = onNavigateTab;
  onExpandGoalPlannerRef.current = onExpandGoalPlanner;

  // Navigate to the right tab, expand any prerequisite panel, scroll into view, and measure
  useEffect(() => {
    if (!step) return;
    onNavigateTabRef.current(step.tab);
    if (step.expandGoalPlanner) {
      onExpandGoalPlannerRef.current();
    }

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const findAndScroll = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
      if (el) {
        el.scrollIntoView({
          behavior: reduceMotion ? 'auto' : 'smooth',
          block: 'center',
          inline: 'nearest',
        });
      }
      measureTarget();
    };

    const t1 = window.setTimeout(findAndScroll, 120);
    const t2 = window.setTimeout(measureTarget, 420);
    const t3 = window.setTimeout(measureTarget, 700);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [step, measureTarget]);

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  // Re-measure on resize/scroll
  useEffect(() => {
    if (!step) return;
    const handler = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      measureTarget();
    };
    window.addEventListener('resize', handler);
    window.addEventListener('scroll', handler, true);
    return () => {
      window.removeEventListener('resize', handler);
      window.removeEventListener('scroll', handler, true);
    };
  }, [step, measureTarget]);

  // Compute safe popover coordinates that avoid covering the highlighted target
  useLayoutEffect(() => {
    if (!step) return;
    const popEl = popoverRef.current;
    const popW = popEl?.offsetWidth ?? 390;
    const popH = popEl?.offsetHeight ?? 230;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 14;

    if (!rect) {
      setPopoverPos({
        top: Math.max(margin, Math.round((vh - popH) / 2)),
        left: Math.max(margin, Math.round((vw - popW) / 2)),
      });
      return;
    }

    // Prefer below target if room
    const spaceBelow = vh - (rect.top + rect.height) - margin;
    const spaceAbove = rect.top - margin;
    const spaceRight = vw - (rect.left + rect.width) - margin;
    const spaceLeft = rect.left - margin;

    let top = margin;
    let left = margin;

    if (spaceBelow >= popH + 10) {
      top = rect.top + rect.height + 12;
      left = rect.left;
    } else if (spaceAbove >= popH + 10) {
      top = rect.top - popH - 12;
      left = rect.left;
    } else if (spaceRight >= popW + 10) {
      top = rect.top;
      left = rect.left + rect.width + 12;
    } else if (spaceLeft >= popW + 10) {
      top = rect.top;
      left = rect.left - popW - 12;
    } else {
      top = vh - popH - margin;
      left = vw - popW - margin;
    }

    setPopoverPos({
      top: clamp(Math.round(top), margin, Math.max(margin, vh - popH - margin)),
      left: clamp(Math.round(left), margin, Math.max(margin, vw - popW - margin)),
    });
  }, [rect, step, viewport.w, viewport.h]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!walkthrough || !step) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable ||
          target.getAttribute('role') === 'slider' ||
          Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="slider"]'))
        ) {
          return;
        }
      }
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (stepIndex < walkthrough.steps.length - 1) onStepChange(stepIndex + 1);
        else onComplete(walkthrough.id);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (stepIndex > 0) onStepChange(stepIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [walkthrough, step, stepIndex, onStepChange, onComplete, onClose]);

  if (!walkthrough || !step) return null;

  const total = walkthrough.steps.length;
  const isLast = stepIndex >= total - 1;

  return (
    <>
      {rect ? (
        <div
          className="wt-spotlight-ring"
          aria-hidden="true"
          style={{
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
          }}
        />
      ) : (
        <div className="wt-fallback-backdrop" aria-hidden="true" />
      )}

      <aside
        ref={popoverRef}
        className="wt-popover"
        role="region"
        aria-label={`${walkthrough.title} — Step ${stepIndex + 1} of ${total}`}
        style={{ top: `${popoverPos.top}px`, left: `${popoverPos.left}px` }}
      >
        <div className="wt-popover-top">
          <span className="wt-popover-tour-name">
            {sequenceInfo
              ? `Tour ${sequenceInfo.current}/${sequenceInfo.total} · ${walkthrough.title}`
              : walkthrough.title}
          </span>
          <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '10.5px' }}>
              {stepIndex + 1}/{total}
            </span>
            <ActionButton
              variant="ghost"
              size="sm"
              aria-label="Close walkthrough"
              onClick={onClose}
              style={{ padding: '2px 5px', height: '24px' }}
            >
              <X size={13} aria-hidden="true" />
            </ActionButton>
          </div>
        </div>

        <progress
          className="wt-progress"
          value={stepIndex + 1}
          max={total}
          aria-label="Tour step progress"
        />

        <div className="sr-only" aria-live="polite">
          {walkthrough.title}, Step {stepIndex + 1} of {total}: {step.title}
        </div>

        <h2 className="wt-popover-title">{step.title}</h2>
        <p className="wt-popover-desc">{step.description}</p>

        {step.action && (
          <div className="wt-popover-box">
            <strong>Action:</strong> {step.action}
          </div>
        )}

        {step.tip && (
          <div className="font-mono-tech text-muted" style={{ fontSize: '11px', lineHeight: 1.45 }}>
            <strong>Tip:</strong> {step.tip}
          </div>
        )}

        {!rect && (
          <div className="wt-popover-note">
            {step.emptyNote ?? 'This section appears once matching data is present in your workspace.'}
          </div>
        )}

        {isLast && sequenceInfo?.nextTitle && (
          <div className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
            Up next: <strong className="text-bright">{sequenceInfo.nextTitle}</strong>
          </div>
        )}

        <div className="wt-popover-footer">
          <div className="flex-row gap-1">
            <ActionButton
              variant="ghost"
              size="sm"
              onClick={onBackToHub}
              title="Back to all walkthroughs"
            >
              <LayoutGrid size={12} aria-hidden="true" />
              All Tours
            </ActionButton>
          </div>

          <div className="flex-row gap-2">
            <ActionButton
              variant="ghost"
              size="sm"
              disabled={stepIndex === 0}
              onClick={() => onStepChange(stepIndex - 1)}
            >
              <ArrowLeft size={12} aria-hidden="true" />
              Prev
            </ActionButton>
            {isLast ? (
              <button
                type="button"
                className="btn-pop"
                onClick={() => onComplete(walkthrough.id)}
                style={{ padding: '6px 12px', fontSize: '12px' }}
              >
                {sequenceInfo?.nextTitle ? (
                  <>
                    Next Tour
                    <ArrowRight size={13} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <Check size={13} aria-hidden="true" />
                    {sequenceInfo ? 'Finish All' : 'Done'}
                  </>
                )}
              </button>
            ) : (
              <ActionButton
                variant="primary"
                size="sm"
                onClick={() => onStepChange(stepIndex + 1)}
              >
                Next
                <ArrowRight size={12} aria-hidden="true" />
              </ActionButton>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};
