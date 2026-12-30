import React from 'react';
import type { ConfidenceLevel, EnrichedRevisionRow } from '@shared/types';
import { CONF_OPTIONS } from './revisionHelpers';

export interface RevisionMobileBarProps {
  selectedCount: number;
  batchBusy: boolean;
  nextDueRow: EnrichedRevisionRow | null;
  nextDueBusy: boolean;
  onBatchGrade: (level: ConfidenceLevel) => void;
  onReview: (row: EnrichedRevisionRow, level: ConfidenceLevel) => void;
}

export const RevisionMobileBar: React.FC<RevisionMobileBarProps> = ({
  selectedCount,
  batchBusy,
  nextDueRow,
  nextDueBusy,
  onBatchGrade,
  onReview,
}) => {
  if (selectedCount === 0 && !nextDueRow) return null;

  return (
    <div className="mobile-thumb-bar" role="region" aria-label="Quick revision actions">
      {selectedCount > 0 ? (
        <>
          <span className="font-mono-tech tabular-nums" style={{ fontSize: '11px', fontWeight: 700 }}>
            {selectedCount} sel
          </span>
          <div className="flex-row gap-1">
            {CONF_OPTIONS.map((opt) => (
              <button
                key={opt.level}
                type="button"
                className={`conf-btn conf-btn-${opt.level}`}
                disabled={batchBusy}
                onClick={() => onBatchGrade(opt.level)}
                style={{ padding: '0 8px', fontSize: '11px' }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </>
      ) : nextDueRow ? (
        <>
          <span
            className="font-mono-tech"
            style={{ fontSize: '11px', fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {nextDueRow.chapterTitle}
          </span>
          <div className="flex-row gap-1" style={{ flexShrink: 0 }}>
            {CONF_OPTIONS.map((opt) => (
              <button
                key={opt.level}
                type="button"
                className={`conf-btn conf-btn-${opt.level}`}
                disabled={nextDueBusy}
                onClick={() => onReview(nextDueRow, opt.level)}
                style={{ padding: '0 8px', fontSize: '11px' }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
};
