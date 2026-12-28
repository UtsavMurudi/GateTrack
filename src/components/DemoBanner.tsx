import React from 'react';
import { Compass, ExternalLink, RotateCcw } from 'lucide-react';
import { ActionButton, StatusDot } from './ui';

export interface DemoBannerProps {
  resetting?: boolean;
  onReset: () => void;
  onStartTour?: () => void;
}

export const DemoBanner: React.FC<DemoBannerProps> = ({
  resetting = false,
  onReset,
  onStartTour,
}) => {
  return (
    <div
      role="status"
      aria-label="Interactive demo notice"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '8px 14px',
        borderRadius: '12px',
        border: '1px solid var(--feedback-line, #507185)',
        background: 'var(--feedback-ice, #193442)',
        color: 'var(--feedback-accent, #c3dfef)',
        fontSize: '12px',
        lineHeight: 1.4,
      }}
    >
      <div className="flex-row gap-2" style={{ alignItems: 'center', minWidth: 0 }}>
        <StatusDot color="amber" />
        <span>
          <strong style={{ color: 'var(--ink-heading, #ffffff)' }}>Interactive Demo</strong>
          {' — '}
          lived-in fake data stored privately in your browser.
        </span>
      </div>
      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
        {onStartTour && (
          <ActionButton
            size="sm"
            onClick={onStartTour}
            aria-label="Start quick tour"
          >
            <Compass size={12} aria-hidden="true" />
            Quick Tour
          </ActionButton>
        )}
        <ActionButton
          size="sm"
          disabled={resetting}
          onClick={onReset}
          aria-label="Reset demo data"
        >
          <RotateCcw size={12} aria-hidden="true" />
          {resetting ? 'Resetting…' : 'Reset Demo'}
        </ActionButton>
        <a
          href="https://github.com/UtsavMurudi/GateTrack"
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '5px 12px',
            borderRadius: '999px',
            border: '1px solid var(--feedback-line, #507185)',
            color: 'var(--ink-heading, #ffffff)',
            textDecoration: 'none',
            fontSize: '12px',
            fontWeight: 500,
          }}
        >
          Run Locally
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
};
