import React from 'react';
import type {
  ConfidenceLevel,
  EnrichedRevisionRow,
  GateGrindProgressSnapshot,
} from '@shared/types';
import { diffDays } from '@shared/services/dateUtils';
import { InfoTip, StatusDot } from '../ui';
import {
  CONF_OPTIONS,
  RSD_TOOLTIP_TEXT,
  formatStageBadge,
  gradeTooltip,
  listsForRevisionRow,
  passRuleLabel,
  previewDaysFor,
} from './revisionHelpers';
import { ExternalLink } from 'lucide-react';

export interface ActiveRevisionCardProps {
  nextDueRow?: EnrichedRevisionRow | null;
  nextUpcomingRow?: EnrichedRevisionRow | null;
  effectiveToday: string;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  busyId: string | null;
  rowBusy?: boolean;
  pendingReview: { id: string; confidence: ConfidenceLevel } | null;
  onReview: (row: EnrichedRevisionRow, level: ConfidenceLevel) => void;
  onExpandRow: (id: string) => void;
}

export const ActiveRevisionCard: React.FC<ActiveRevisionCardProps> = ({
  nextDueRow,
  nextUpcomingRow,
  effectiveToday,
  gateGrindSnapshot,
  busyId,
  rowBusy,
  pendingReview,
  onReview,
  onExpandRow,
}) => {
  if (nextDueRow) {
    const isBusy = rowBusy ?? busyId === nextDueRow.id;
    const promptLists = listsForRevisionRow(nextDueRow, gateGrindSnapshot);
    const highOpt = CONF_OPTIONS[2];
    const highPreviewDays = previewDaysFor(nextDueRow, 'high');

    return (
      <div className="stem-box flex-col gap-3" data-tour="rev-active-card">
        <div className="flex-between flex-wrap gap-2">
          <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
            <StatusDot color={nextDueRow.daysOverdue > 0 ? 'red' : 'amber'} pulse={nextDueRow.daysOverdue > 0} />
            <span className="section-label-muted" style={{ fontSize: '11px' }}>
              ACTIVE REVISION · {nextDueRow.subjectName}
            </span>
          </div>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            {nextDueRow.retrievabilityPct !== undefined && (
              <span
                className="badge badge-cobalt tabular-nums"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  maxWidth: '100%',
                  whiteSpace: 'normal',
                  lineHeight: 1.35,
                }}
              >
                <span>
                  Recall {nextDueRow.retrievabilityPct}% · Stability {nextDueRow.fsrsStabilityDays ?? nextDueRow.intervalDays}d · Diff {nextDueRow.fsrsDifficulty ?? 5}
                </span>
                <InfoTip
                  label="About R, S, and D memory metrics"
                  align="end"
                  placement="below"
                  text={RSD_TOOLTIP_TEXT}
                />
              </span>
            )}
            <span
              className="badge badge-neutral tabular-nums"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                maxWidth: '100%',
                whiteSpace: 'normal',
                lineHeight: 1.35,
              }}
            >
              <StatusDot
                color={
                  nextDueRow.confidence === 'low'
                    ? 'red'
                    : nextDueRow.confidence === 'medium'
                      ? 'amber'
                      : 'olive'
                }
              />
              <span>
                Last:{' '}
                {nextDueRow.confidence === 'low'
                  ? 'Low'
                  : nextDueRow.confidence === 'medium'
                    ? 'Med'
                    : 'High'}
              </span>
            </span>
            <span
              className="badge badge-neutral tabular-nums"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                maxWidth: '100%',
                whiteSpace: 'normal',
                lineHeight: 1.35,
              }}
            >
              <span>
                {formatStageBadge(nextDueRow.stageIndex, nextDueRow.stageLabel)} · {nextDueRow.daysSinceRevision}d elapsed
                {nextDueRow.daysOverdue > 0 ? ` (+${nextDueRow.daysOverdue}d overdue)` : ''}
              </span>
              <InfoTip
                label="About stage badge and elapsed days"
                align="end"
                placement="below"
                text={'S1–S8 snaps the FSRS interval to the nearest benchmark (3–240d) for the badge and study method.\nFSRS-6 sets the actual next interval adaptively.'}
              />
            </span>
          </div>
        </div>
        <div className="flex-between flex-wrap gap-3" style={{ alignItems: 'center' }}>
          <div className="flex-col gap-1" style={{ minWidth: 0, flex: 1 }}>
            <div className="font-mono-tech text-bright" style={{ fontSize: '18px', fontWeight: 700 }}>
              {nextDueRow.chapterTitle}
            </div>
            <div className="font-mono-tech text-muted" style={{ fontSize: '12.5px' }}>
              Method: {nextDueRow.actionMethod}
            </div>
            {nextDueRow.notes && (
              <div className="font-mono-tech text-body" style={{ fontSize: '12px', marginTop: '4px' }}>
                Notes: {nextDueRow.notes}
              </div>
            )}
            {promptLists.length > 0 && (
              <div className="flex-row gap-2 flex-wrap" style={{ marginTop: '6px', alignItems: 'center' }}>
                {promptLists.map((list) => {
                  const label = `${passRuleLabel(list.showOnPass)} · ${list.name} (${list.itemCount})`;
                  return list.url ? (
                    <a
                      key={list.id}
                      href={list.url}
                      target="_blank"
                      rel="noreferrer"
                      className="badge badge-cobalt"
                      style={{
                        textDecoration: 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        maxWidth: '100%',
                        whiteSpace: 'normal',
                        lineHeight: 1.35,
                      }}
                    >
                      {label}
                      <ExternalLink size={11} />
                    </a>
                  ) : (
                    <span
                      key={list.id}
                      className="badge badge-cobalt"
                      style={{ maxWidth: '100%', whiteSpace: 'normal', lineHeight: 1.35 }}
                    >
                      {label}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <InfoTip
              label="About grading buttons"
              align="end"
              placement="above"
              text={'Buttons show the live next interval if graded today.\nLow = Again (1–3d lapse repair)\nMed = Hard\nHigh = Good\n\nYour previous rating is shown as "Last" in the header above.'}
            />
            {CONF_OPTIONS.filter((opt) => opt.level !== 'high').map((opt) => {
              const isPending =
                pendingReview?.id === nextDueRow.id &&
                pendingReview.confidence === opt.level;
              const previewDays = previewDaysFor(nextDueRow, opt.level);
              return (
                <button
                  key={opt.level}
                  type="button"
                  data-kbd-grade={opt.level}
                  className={`conf-btn conf-btn-${opt.level} tabular-nums${isPending ? ' is-pending' : ''}`}
                  disabled={isBusy}
                  onClick={() => onReview(nextDueRow, opt.level)}
                  title={gradeTooltip(nextDueRow, opt)}
                >
                  {isPending
                    ? 'Saving…'
                    : previewDays !== undefined
                      ? `${opt.label} · ${previewDays}d`
                      : opt.label}
                </button>
              );
            })}
            <button
              type="button"
              data-kbd-grade="high"
              className="btn-pop tabular-nums"
              disabled={isBusy}
              onClick={() => onReview(nextDueRow, 'high')}
              title={gradeTooltip(nextDueRow, highOpt)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              {pendingReview?.id === nextDueRow.id &&
              pendingReview.confidence === 'high' ? (
                'Saving…'
              ) : (
                highPreviewDays !== undefined
                  ? `Mark High (Good) · ${highPreviewDays}d`
                  : 'Mark High (Good)'
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (nextUpcomingRow) {
    return (
      <div
        className="surface-card flex-between flex-wrap gap-3"
        data-tour="rev-active-card"
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 16px',
        }}
      >
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0, flex: '1 1 280px' }}>
          <StatusDot color="olive" />
          <span className="font-mono-tech text-bright" style={{ fontSize: '12.5px', fontWeight: 700 }}>
            All caught up
          </span>
          <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
            · Next up: {nextUpcomingRow.chapterTitle} ({nextUpcomingRow.subjectName}) in{' '}
            {Math.max(0, diffDays(effectiveToday, nextUpcomingRow.nextDueDate))}d ({nextUpcomingRow.nextDueDate})
          </span>
        </div>
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', flexShrink: 0 }}>
          {nextUpcomingRow.retrievabilityPct !== undefined && (
            <span className="badge badge-cobalt tabular-nums" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <span>
                R {nextUpcomingRow.retrievabilityPct}% · S {nextUpcomingRow.fsrsStabilityDays ?? nextUpcomingRow.intervalDays}d · D {nextUpcomingRow.fsrsDifficulty ?? 5}
              </span>
              <InfoTip
                label="About R, S, and D memory metrics"
                align="end"
                placement="below"
                text={RSD_TOOLTIP_TEXT}
              />
            </span>
          )}
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={() => onExpandRow(nextUpcomingRow.id)}
            style={{ padding: '4px 10px', fontSize: '11px' }}
          >
            View decay
          </button>
        </div>
      </div>
    );
  }

  return null;
};
