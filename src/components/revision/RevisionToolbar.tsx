import React from 'react';
import type { ConfidenceLevel, Subject } from '@shared/types';
import { confidenceLabel, isIsoDateInput } from '@/utils/format';
import { ActionButton, FieldInput, FieldSelect } from '../ui';
import { Check, Plus, X } from 'lucide-react';

export interface RevisionToolbarProps {
  totalRows: number;
  dueCount: number;
  overdueCount: number;
  filterMode: 'all' | 'due' | 'overdue';
  onFilterModeChange: (mode: 'all' | 'due' | 'overdue') => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  showAddForm: boolean;
  onToggleAddForm: () => void;
  subjects: Subject[];
  chapterTitle: string;
  onChapterTitleChange: (v: string) => void;
  subjectId: string;
  onSubjectIdChange: (v: string) => void;
  confidence: ConfidenceLevel;
  onConfidenceChange: (v: ConfidenceLevel) => void;
  addCompletedDate: string;
  onAddCompletedDateChange: (v: string) => void;
  effectiveToday: string;
  adding: boolean;
  hasNextDueRow: boolean;
  onSubmitAdd: (e: React.FormEvent) => void;
  lastLogged: {
    id: string;
    chapterTitle: string;
    confidence: ConfidenceLevel;
    summary: string;
  } | null;
  onDismissLastLogged: () => void;
}

export const RevisionToolbar: React.FC<RevisionToolbarProps> = ({
  totalRows,
  dueCount,
  overdueCount,
  filterMode,
  onFilterModeChange,
  searchQuery,
  onSearchQueryChange,
  showAddForm,
  onToggleAddForm,
  subjects,
  chapterTitle,
  onChapterTitleChange,
  subjectId,
  onSubjectIdChange,
  confidence,
  onConfidenceChange,
  addCompletedDate,
  onAddCompletedDateChange,
  effectiveToday,
  adding,
  hasNextDueRow,
  onSubmitAdd,
  lastLogged,
  onDismissLastLogged,
}) => {
  const submitDisabled = adding || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate);

  return (
    <>
      <div data-tour="rev-add-form" className="flex-col gap-2">
        <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
          <div className="seg" role="tablist" aria-label="Filter revision queue">
            {([
              ['all', `All (${totalRows})`],
              ['due', `Due (${dueCount})`],
              ['overdue', `Overdue (${overdueCount})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={filterMode === key}
                onClick={() => onFilterModeChange(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ width: '240px', maxWidth: '100%' }} data-shortcut-search-wrap="true">
              <FieldInput
                placeholder="Search chapter or subject…"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                aria-label="Search revision queue"
                data-shortcut-search="true"
              />
            </div>
            {totalRows > 0 && (
              <button
                type="button"
                className="btn-rect"
                aria-expanded={showAddForm}
                onClick={onToggleAddForm}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', flexShrink: 0, height: '38px' }}
              >
                {showAddForm ? <X size={12} /> : <Plus size={12} />}
                {showAddForm ? 'Close' : 'Add Chapter'}
              </button>
            )}
          </div>
        </div>

        {showAddForm && (
          <form onSubmit={onSubmitAdd} className="panel-frame panel-sm flex-col gap-2">
            <div className="grid-4" style={{ gap: '8px', alignItems: 'end' }}>
              <FieldInput
                label="Add Chapter Manually"
                placeholder="e.g. Deadlocks"
                value={chapterTitle}
                onChange={(e) => onChapterTitleChange(e.target.value)}
              />
              <FieldSelect
                label="Subject"
                value={subjectId}
                onChange={(e) => onSubjectIdChange(e.target.value)}
                options={[
                  { value: 'general', label: 'General' },
                  ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
                ]}
              />
              <FieldSelect
                label="Initial Confidence"
                value={confidence}
                onChange={(e) => onConfidenceChange(e.target.value as ConfidenceLevel)}
                options={[
                  { value: 'low', label: 'Low (Repair)' },
                  { value: 'medium', label: 'Medium (Repeat)' },
                  { value: 'high', label: 'High (Advance)' },
                ]}
              />
              <FieldInput
                label="Completed Date"
                type="date"
                value={addCompletedDate}
                onChange={(e) => onAddCompletedDateChange(e.target.value)}
              />
            </div>
            <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                Type or pick when the chapter was completed (defaults to {effectiveToday}).
              </span>
              {hasNextDueRow ? (
                <ActionButton type="submit" variant="primary" size="md" disabled={submitDisabled}>
                  <Plus size={13} />
                  Add to Queue
                </ActionButton>
              ) : (
                <button
                  type="submit"
                  className="btn-pop"
                  disabled={submitDisabled}
                  style={{ opacity: submitDisabled ? 0.5 : 1 }}
                >
                  <Plus size={13} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
                  Add to Queue
                </button>
              )}
            </div>
          </form>
        )}
      </div>

      {lastLogged && (
        <div
          role="status"
          aria-live="polite"
          className="feedback-callout flex-between flex-wrap gap-2"
          style={{ padding: '10px 14px' }}
        >
          <span
            className="font-mono-tech"
            style={{
              fontSize: '12px',
              color: 'inherit',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Check size={13} />
            <span>
              Logged <strong>&ldquo;{lastLogged.chapterTitle}&rdquo;</strong> as{' '}
              <strong>{confidenceLabel(lastLogged.confidence)}</strong> · {lastLogged.summary}
            </span>
          </span>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={onDismissLastLogged}
            aria-label="Dismiss confirmation"
            style={{ padding: '3px 8px', display: 'inline-flex', alignItems: 'center' }}
          >
            <X size={12} />
          </button>
        </div>
      )}
    </>
  );
};
