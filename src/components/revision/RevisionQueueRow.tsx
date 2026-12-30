import React from 'react';
import type { ConfidenceLevel, EnrichedRevisionRow, GateGrindSavedList } from '@shared/types';
import { confidenceBadgeMeta as confidenceBadge } from '@/utils/format';
import { ActionButton, StatusDot } from '../ui';
import { RevisionRowDetails } from './RevisionRowDetails';
import { CONF_OPTIONS, formatStageBadge, gradeTooltip, previewDaysFor } from './revisionHelpers';
import { Check, ChevronDown, Trash2 } from 'lucide-react';

export interface RevisionQueueRowProps {
  row: EnrichedRevisionRow;
  isFirstDue: boolean;
  isLastLogged: boolean;
  isSelected: boolean;
  isExpanded: boolean;
  pendingConfidence?: ConfidenceLevel;
  rowBusy: boolean;
  busyId: string | null;
  effectiveToday: string;
  effectiveDesiredRetention: number;
  draft: { completedDate: string; lastRevisedDate: string; reviewDate: string };
  historyDrafts: Record<string, { value: string; originalDate: string }>;
  rowLists: GateGrindSavedList[];
  onToggleSelect: (id: string) => void;
  onToggleExpand: (id: string) => void;
  onOpenDateEditor: (id: string) => void;
  onReview: (row: EnrichedRevisionRow, level: ConfidenceLevel, customDate?: string) => void;
  onDelete: (row: EnrichedRevisionRow) => void;
  onUpdateRowDraft: (
    row: EnrichedRevisionRow,
    patch: Partial<{ completedDate: string; lastRevisedDate: string; reviewDate: string }>,
  ) => void;
  onSaveDates: (row: EnrichedRevisionRow) => void;
  onChangeHistoryDraft: (key: string, value: string, originalDate: string) => void;
  onSaveHistoryDate: (row: EnrichedRevisionRow, index: number) => void;
}

export const RevisionQueueRow: React.FC<RevisionQueueRowProps> = ({
  row,
  isFirstDue,
  isLastLogged,
  isSelected,
  isExpanded,
  pendingConfidence,
  rowBusy,
  busyId,
  effectiveToday,
  effectiveDesiredRetention,
  draft,
  historyDrafts,
  rowLists,
  onToggleSelect,
  onToggleExpand,
  onOpenDateEditor,
  onReview,
  onDelete,
  onUpdateRowDraft,
  onSaveDates,
  onChangeHistoryDraft,
  onSaveHistoryDate,
}) => {
  const badge = confidenceBadge(row.confidence);
  const rowCls = [
    isFirstDue && row.isDue
      ? 'row-focus-active'
      : !row.isDue && !isLastLogged
        ? 'row-focus-dimmed'
        : '',
    isLastLogged ? 'rev-row-saved' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <React.Fragment>
      <tr
        data-kbd-row="true"
        className={rowCls}
        style={{
          boxShadow:
            row.daysOverdue > 0 || row.confidence === 'low'
              ? 'inset 3px 0 0 #e5484d'
              : row.confidence === 'medium'
                ? 'inset 3px 0 0 #ffe066'
                : 'inset 3px 0 0 #34d399',
        }}
      >
        <td>
          <input
            type="checkbox"
            aria-label={`Select ${row.chapterTitle}`}
            checked={isSelected}
            onChange={() => onToggleSelect(row.id)}
          />
        </td>
        <td>
          <div className="text-bright" style={{ fontWeight: 600 }}>
            {row.chapterTitle}
          </div>
          <div className="font-mono-tech text-dim flex-row flex-wrap tabular-nums" style={{ fontSize: '10px', alignItems: 'center', gap: '2px 8px' }}>
            <span style={{ whiteSpace: 'nowrap' }}>{row.subjectName}</span>
            <button
              type="button"
              onClick={() => onOpenDateEditor(row.id)}
              aria-label={`Edit completion date for ${row.chapterTitle}`}
              title="Click to edit chapter completion and revision dates"
              style={{
                appearance: 'none',
                background: 'transparent',
                border: 0,
                padding: 0,
                font: 'inherit',
                color: 'var(--control-selected-line, #9ac5ff)',
                textDecoration: 'underline',
                textUnderlineOffset: '2px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              Completed {row.completedDate ?? row.lastRevisedDate}
            </button>
            {(row.totalRevisions || 0) > 0 &&
              row.completedDate &&
              row.completedDate !== row.lastRevisedDate && (
                <span style={{ whiteSpace: 'nowrap' }}>· Revised {row.lastRevisedDate}</span>
              )}
            <span style={{ whiteSpace: 'nowrap' }}>
              · Due {row.nextDueDate}
              {row.autoAdded ? ' · AUTO' : ''}
            </span>
            {rowLists.length > 0 && (
              <span className="badge badge-cobalt" style={{ fontSize: '9px', padding: '1px 6px' }}>
                {rowLists.length} list{rowLists.length === 1 ? '' : 's'} ready
              </span>
            )}
          </div>
        </td>
        <td
          className={`font-mono-tech tabular-nums ${row.isDue ? 'text-amber' : 'text-body'}`}
          style={{ fontWeight: 700 }}
        >
          {row.daysSinceRevision}d
          {row.daysOverdue > 0 && (
            <div className="text-red" style={{ fontSize: '9px' }}>
              +{row.daysOverdue}d overdue
            </div>
          )}
        </td>
        <td className="font-mono-tech">
          <span className="badge badge-neutral">
            {formatStageBadge(row.stageIndex, row.stageLabel)}
          </span>
          {row.retrievabilityPct !== undefined && (
            <div className="text-dim tabular-nums" style={{ fontSize: '10px', marginTop: '3px', whiteSpace: 'nowrap' }}>
              <span
                className={
                  row.retrievabilityPct >= 90
                    ? 'text-olive'
                    : row.retrievabilityPct >= 75
                      ? 'text-amber'
                      : 'text-red'
                }
                style={{ fontWeight: 700 }}
              >
                R {row.retrievabilityPct}%
              </span>{' '}
              · S {row.fsrsStabilityDays ?? row.intervalDays}d
            </div>
          )}
        </td>
        <td>
          <span className={badge.cls}>
            <StatusDot color={badge.led} />
            {badge.label}
          </span>
        </td>
        <td>
          <button
            type="button"
            className="btn-expand hit-expand"
            aria-expanded={isExpanded}
            onClick={() => onToggleExpand(row.id)}
          >
            {isExpanded ? 'Hide' : 'Method'}
            <ChevronDown size={12} className="expand-chevron" />
          </button>
        </td>
        <td>
          <div className="flex-row gap-1">
            {CONF_OPTIONS.map((opt) => {
              const isSelectedLevel = row.confidence === opt.level;
              const isPending = pendingConfidence === opt.level;
              const previewDays = previewDaysFor(row, opt.level);
              return (
                <button
                  key={opt.level}
                  type="button"
                  className={`conf-btn conf-btn-${opt.level} tabular-nums${isSelectedLevel ? ' is-selected' : ''}${isPending ? ' is-pending' : ''}`}
                  aria-pressed={isSelectedLevel}
                  disabled={rowBusy}
                  onClick={() => onReview(row, opt.level)}
                  title={gradeTooltip(row, opt)}
                  style={{ padding: '0 7px', fontSize: '11px', gap: '3px' }}
                >
                  {isSelectedLevel && <Check size={10} />}
                  {previewDays !== undefined ? `${opt.label} ${previewDays}d` : opt.label}
                </button>
              );
            })}
          </div>
        </td>
        <td>
          <ActionButton
            size="sm"
            variant="ghost"
            className="hit-expand"
            disabled={rowBusy}
            onClick={() => onDelete(row)}
            aria-label={`Remove ${row.chapterTitle}`}
          >
            <Trash2 size={12} />
          </ActionButton>
        </td>
      </tr>
      {isExpanded && (
        <RevisionRowDetails
          row={row}
          isLastLogged={isLastLogged}
          effectiveToday={effectiveToday}
          effectiveDesiredRetention={effectiveDesiredRetention}
          draft={draft}
          historyDrafts={historyDrafts}
          rowLists={rowLists}
          busyId={busyId}
          rowBusy={rowBusy}
          onUpdateRowDraft={onUpdateRowDraft}
          onSaveDates={onSaveDates}
          onReview={onReview}
          onChangeHistoryDraft={onChangeHistoryDraft}
          onSaveHistoryDate={onSaveHistoryDate}
        />
      )}
    </React.Fragment>
  );
};
