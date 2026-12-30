import React from 'react';
import type {
  ConfidenceLevel,
  EnrichedRevisionRow,
  GateGrindSavedList,
} from '@shared/types';
import { addDays } from '@shared/services/dateUtils';
import {
  computeRetrievability,
  daysForRetrievability,
  remainingDaysForRetrievability,
} from '@shared/services/fsrs';
import {
  confidenceBadgeMeta as confidenceBadge,
  formatDateShort,
  isIsoDateInput,
} from '@/utils/format';
import { ActionButton, FieldInput, StatusDot } from '../ui';
import { ForgettingCurve } from './ForgettingCurve';
import {
  CONF_OPTIONS,
  buildOutlookMilestones,
  difficultyLabel,
  formatDecayDays,
  formatRelativeDays,
  passRuleLabel,
} from './revisionHelpers';
import { ExternalLink } from 'lucide-react';

export interface RevisionRowDateDraft {
  completedDate: string;
  lastRevisedDate: string;
  reviewDate: string;
}

export interface RevisionRowDetailsProps {
  row: EnrichedRevisionRow;
  isLastLogged: boolean;
  effectiveToday: string;
  effectiveDesiredRetention: number;
  draft: RevisionRowDateDraft;
  historyDrafts: Record<string, { value: string; originalDate: string }>;
  rowLists: GateGrindSavedList[];
  busyId: string | null;
  rowBusy?: boolean;
  onUpdateRowDraft: (row: EnrichedRevisionRow, patch: Partial<RevisionRowDateDraft>) => void;
  onSaveDates: (row: EnrichedRevisionRow) => void;
  onReview: (row: EnrichedRevisionRow, level: ConfidenceLevel, reviewDate?: string) => void;
  onChangeHistoryDraft: (key: string, value: string, originalDate: string) => void;
  onSaveHistoryDate: (row: EnrichedRevisionRow, index: number) => void;
}

export const RevisionRowDetails: React.FC<RevisionRowDetailsProps> = ({
  row,
  isLastLogged,
  effectiveToday,
  effectiveDesiredRetention,
  draft,
  historyDrafts,
  rowLists,
  busyId,
  rowBusy,
  onUpdateRowDraft,
  onSaveDates,
  onReview,
  onChangeHistoryDraft,
  onSaveHistoryDate,
}) => {
  const isRowBusy = rowBusy ?? busyId === row.id;
  const currentCompleted = row.completedDate ?? row.lastRevisedDate;
  const completedChanged = draft.completedDate !== currentCompleted;
  const lastRevisedChanged = draft.lastRevisedDate !== row.lastRevisedDate;
  const datesValid =
    (!completedChanged || isIsoDateInput(draft.completedDate)) &&
    (!lastRevisedChanged || isIsoDateInput(draft.lastRevisedDate));
  const canSaveDates =
    (completedChanged || lastRevisedChanged) &&
    datesValid &&
    !isRowBusy;

  const stability = Math.max(0.5, row.fsrs?.stability ?? row.fsrsStabilityDays ?? row.intervalDays);
  const elapsed = Math.max(0, row.daysSinceRevision);
  const difficulty = row.fsrsDifficulty ?? 5;
  const goalPct = Math.round(effectiveDesiredRetention * 100);
  const rTodayPct =
    row.retrievabilityPct ??
    Math.round(computeRetrievability(elapsed, stability) * 100);
  const daysToGoalTotal = daysForRetrievability(stability, effectiveDesiredRetention);
  const daysToGoalRemaining = remainingDaysForRetrievability(
    stability,
    elapsed,
    effectiveDesiredRetention,
  );
  const daysToGoalWhole = Math.ceil(daysToGoalRemaining);
  const goalDate = addDays(effectiveToday, daysToGoalWhole);
  const milestones = buildOutlookMilestones(goalPct);

  const headline =
    rTodayPct <= goalPct
      ? `Estimated recall is ~${rTodayPct}% — at or below your ${goalPct}% goal. Revise today to rebuild memory.`
      : row.isDue
        ? `Due today (estimated recall is ~${rTodayPct}%, still above your ${goalPct}% goal). Revise today to keep your schedule on track.`
        : daysToGoalWhole <= 1
          ? `Estimated recall is ~${rTodayPct}%. Revise tomorrow (${formatDateShort(goalDate)}) to stay above your ${goalPct}% goal.`
          : `Estimated recall is ~${rTodayPct}%. Revise in ${daysToGoalWhole} days (${formatDateShort(goalDate)}) to stay above your ${goalPct}% goal.`;

  return (
    <tr className={isLastLogged ? 'rev-row-saved' : undefined}>
      <td colSpan={8} style={{ paddingTop: '6px', paddingBottom: '12px' }}>
        <div
          className="font-mono-tech text-muted flex-col gap-3"
          style={{
            fontSize: '12px',
            lineHeight: 1.5,
            padding: '12px',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-panel)',
          }}
        >
          <div>
            <strong className="text-bright" style={{ fontSize: '10px', letterSpacing: '0.06em', textTransform: 'uppercase', marginRight: '8px' }}>
              Recommended Method:
            </strong>
            {row.actionMethod}
          </div>

          <div
            className="flex-col gap-3"
            style={{
              paddingTop: '10px',
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex-col" style={{ gap: '4px' }}>
              <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
                <span className="section-label-muted" style={{ fontSize: '9px' }}>
                  RETENTION OUTLOOK
                </span>
                <span className="text-dim tabular-nums" style={{ fontSize: '10.5px' }}>
                  Memory strength: {formatDecayDays(stability)} · Difficulty: {difficulty}/10 ({difficultyLabel(difficulty)})
                </span>
              </div>
              <div className="text-bright" style={{ fontSize: '12.5px', fontWeight: 600, lineHeight: 1.45 }}>
                {headline}
              </div>
            </div>

            <ForgettingCurve
              chapterTitle={row.chapterTitle}
              lastRevisedDate={row.lastRevisedDate}
              stability={stability}
              elapsedDays={elapsed}
              goalPct={goalPct}
              rTodayPct={rTodayPct}
              daysToGoalTotal={daysToGoalTotal}
            />

            <div className="flex-col" style={{ gap: '6px' }}>
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                WHEN RECALL DROPS (FROM TODAY)
              </span>
              <div className="grid-4" style={{ gap: '8px' }}>
                {milestones.map((m) => {
                  const remaining = remainingDaysForRetrievability(stability, elapsed, m.pct / 100);
                  const reached = remaining <= 0;
                  const targetDate = addDays(effectiveToday, Math.ceil(remaining));
                  return (
                    <div
                      key={m.pct}
                      className="tabular-nums"
                      style={{
                        padding: '9px 11px',
                        borderRadius: 'var(--radius-panel)',
                        border: m.isGoal
                          ? '1px solid var(--status-warning-border)'
                          : '1px solid var(--border-subtle)',
                        background: 'var(--bg-container)',
                      }}
                    >
                      <div
                        className={m.isGoal ? 'text-amber' : 'text-dim'}
                        style={{ fontSize: '9.5px', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}
                      >
                        {m.pct}% · {m.meaning}
                      </div>
                      <div
                        className={reached ? 'text-red' : m.isGoal ? 'text-bright' : 'text-cobalt'}
                        style={{ fontSize: '12.5px', fontWeight: 700, marginTop: '2px' }}
                      >
                        {formatRelativeDays(remaining)}
                      </div>
                      <div className="text-dim" style={{ fontSize: '10px', marginTop: '1px' }}>
                        {reached ? 'Due now' : formatDateShort(targetDate)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            className="flex-col gap-2"
            style={{
              paddingTop: '10px',
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            <span className="section-label-muted" style={{ fontSize: '9px' }}>
              CHAPTER DATES
            </span>
            <div className="grid-3" style={{ gap: '8px', alignItems: 'end' }}>
              <FieldInput
                id={`rev-completed-${row.id}`}
                label="Completed Date"
                type="date"
                value={draft.completedDate}
                onChange={(e) => onUpdateRowDraft(row, { completedDate: e.target.value })}
                hint={
                  (row.totalRevisions || 0) === 0
                    ? 'Syncs due date while unrevised'
                    : 'Original chapter completion date'
                }
              />
              <FieldInput
                id={`rev-last-${row.id}`}
                label="Last Revised Date"
                type="date"
                value={draft.lastRevisedDate}
                onChange={(e) => onUpdateRowDraft(row, { lastRevisedDate: e.target.value })}
                hint={`Interval ${row.intervalDays}d · Due ${row.nextDueDate}`}
              />
              <div className="flex-row gap-2" style={{ alignItems: 'center', paddingBottom: '2px' }}>
                <ActionButton
                  size="sm"
                  variant="primary"
                  disabled={!canSaveDates}
                  onClick={() => onSaveDates(row)}
                >
                  {isRowBusy ? 'Saving…' : 'Save dates'}
                </ActionButton>
              </div>
            </div>

            <div
              className="flex-row gap-2 flex-wrap"
              style={{ alignItems: 'end', marginTop: '4px' }}
            >
              <div style={{ minWidth: '170px' }}>
                <FieldInput
                  id={`rev-logdate-${row.id}`}
                  label="Log revision on date"
                  type="date"
                  value={draft.reviewDate}
                  onChange={(e) => onUpdateRowDraft(row, { reviewDate: e.target.value })}
                />
              </div>
              <div className="flex-row gap-1" style={{ paddingBottom: '2px' }}>
                {CONF_OPTIONS.map((opt) => (
                  <button
                    key={opt.level}
                    type="button"
                    className={`conf-btn conf-btn-${opt.level}`}
                    disabled={isRowBusy || !isIsoDateInput(draft.reviewDate)}
                    onClick={() => onReview(row, opt.level, draft.reviewDate)}
                    title={`Log ${opt.fullLabel} on ${draft.reviewDate}`}
                  >
                    Log {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {row.history && row.history.length > 0 && (
            <div
              className="flex-col gap-2"
              style={{
                paddingTop: '10px',
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                REVISION HISTORY ({row.history.length})
              </span>
              <div className="flex-col gap-1">
                {row.history.map((h, hIdx) => {
                  const hKey = `${row.id}:${hIdx}`;
                  const hDraft = historyDrafts[hKey];
                  const hValue = hDraft && hDraft.originalDate === h.date ? hDraft.value : h.date;
                  const hChanged = hValue !== h.date;
                  const hValid = isIsoDateInput(hValue);
                  const hBadge = confidenceBadge(h.confidence);
                  return (
                    <div
                      key={hKey}
                      className="flex-row gap-2 flex-wrap tabular-nums"
                      style={{ alignItems: 'center' }}
                    >
                      <input
                        type="date"
                        className="field-input"
                        aria-label={`History entry ${hIdx + 1} date for ${row.chapterTitle}`}
                        value={hValue}
                        onChange={(e) => onChangeHistoryDraft(hKey, e.target.value, h.date)}
                        style={{ width: '165px', padding: '5px 10px', fontSize: '12px' }}
                      />
                      <span className={hBadge.cls}>
                        <StatusDot color={hBadge.led} />
                        {hBadge.label}
                      </span>
                      <span className="text-dim" style={{ fontSize: '11px' }}>
                        {h.prevIntervalDays}d → {h.nextIntervalDays}d
                      </span>
                      <ActionButton
                        size="sm"
                        variant="default"
                        disabled={!hChanged || !hValid || isRowBusy}
                        onClick={() => onSaveHistoryDate(row, hIdx)}
                      >
                        {isRowBusy ? 'Saving…' : 'Save'}
                      </ActionButton>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {rowLists.length > 0 && (
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
              <span className="section-label-muted" style={{ fontSize: '9px' }}>
                SAVED LISTS:
              </span>
              {rowLists.map((list) => {
                const label = `${passRuleLabel(list.showOnPass)} · ${list.name} (${list.itemCount})`;
                return list.url ? (
                  <a
                    key={list.id}
                    href={list.url}
                    target="_blank"
                    rel="noreferrer"
                    className="badge badge-cobalt"
                    style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    {label}
                    <ExternalLink size={10} />
                  </a>
                ) : (
                  <span key={list.id} className="badge badge-cobalt">
                    {label}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </td>
    </tr>
  );
};
