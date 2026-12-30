import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ConfidenceLevel,
  EnrichedRevisionRow,
  GateGrindProgressSnapshot,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  DEFAULT_DESIRED_RETENTION,
  clampDesiredRetention,
} from '@shared/services/fsrs';
import {
  confidenceBadgeMeta as confidenceBadge,
  confidenceLabel,
  getLocalTodayIso,
  isIsoDateInput,
  triggerTextDownload as triggerDownload,
} from '@/utils/format';
import type { NotifyOptions } from '@/App';
import {
  SurfaceCard,
  FieldInput,
  FieldSelect,
  InfoTip,
  PanelFrame,
  StatusDot,
  ActionButton,
} from './ui';
import { ActiveRevisionCard } from './revision/ActiveRevisionCard';
import { RevisionRowDetails } from './revision/RevisionRowDetails';
import {
  CONF_OPTIONS,
  formatStageBadge,
  gradeTooltip,
  listsForRevisionRow,
  previewDaysFor,
} from './revision/revisionHelpers';
import { Check, ChevronDown, Download, Plus, Trash2, X } from 'lucide-react';

export interface RevisionViewProps {
  rows: EnrichedRevisionRow[];
  subjects: Subject[];
  today?: string;
  desiredRetention?: number;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void;
}

export const RevisionView: React.FC<RevisionViewProps> = ({
  rows,
  subjects,
  today,
  desiredRetention,
  gateGrindSnapshot,
  onRefresh,
  onNotify,
}) => {
  const effectiveToday = today && isIsoDateInput(today) ? today : getLocalTodayIso();
  const effectiveDesiredRetention = clampDesiredRetention(desiredRetention ?? DEFAULT_DESIRED_RETENTION);
  const [chapterTitle, setChapterTitle] = useState('');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? '');
  const [confidence, setConfidence] = useState<ConfidenceLevel>('medium');
  const [addCompletedDate, setAddCompletedDate] = useState(effectiveToday);
  const [addDateTouched, setAddDateTouched] = useState(false);
  const [dateDrafts, setDateDrafts] = useState<
    Record<string, { completedDate: string; lastRevisedDate: string; reviewDate: string }>
  >({});
  const [historyDrafts, setHistoryDrafts] = useState<
    Record<string, { value: string; originalDate: string }>
  >({});
  const [focusDateRowId, setFocusDateRowId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyRowIds, setBusyRowIds] = useState<Set<string>>(() => new Set());
  const inFlightRowsRef = useRef<Set<string>>(new Set());

  const startRowBusy = (rowId: string): boolean => {
    if (inFlightRowsRef.current.has(rowId)) return false;
    inFlightRowsRef.current.add(rowId);
    setBusyRowIds(new Set(inFlightRowsRef.current));
    setBusyId(rowId);
    return true;
  };

  const endRowBusy = (rowId: string) => {
    inFlightRowsRef.current.delete(rowId);
    setBusyRowIds(new Set(inFlightRowsRef.current));
    setBusyId((prev) => (prev === rowId ? null : prev));
  };
  const [adding, setAdding] = useState(false);
  const [pendingReviews, setPendingReviews] = useState<Record<string, ConfidenceLevel>>({});
  const [lastLogged, setLastLogged] = useState<{
    id: string;
    chapterTitle: string;
    confidence: ConfidenceLevel;
    summary: string;
  } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [filterMode, setFilterMode] = useState<'all' | 'due' | 'overdue'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const [interleaved, setInterleaved] = useState<Array<{ subjectCode: string; chapterTitle: string; questionQuota: number; reason: string }> | null>(null);

  const loadInterleaved = async () => {
    try {
      const res = await api.get<{ items: Array<{ subjectCode: string; chapterTitle: string; questionQuota: number; reason: string }> }>('/revision/interleaved-drill?count=15');
      setInterleaved(res.items);
      onNotify(`Generated interleaved 15-Q drill across ${res.items.length} subject(s).`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to build interleaved drill.', 'red');
    }
  };

  const filteredRows = rows.filter((r) => {
    if (filterMode === 'due' && !r.isDue) return false;
    if (filterMode === 'overdue' && r.daysOverdue <= 0) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return (
        r.chapterTitle.toLowerCase().includes(q) ||
        r.subjectName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allExpanded = rows.length > 0 && rows.every((r) => expandedIds.has(r.id));
  const toggleExpandAll = () => {
    setExpandedIds(allExpanded ? new Set() : new Set(rows.map((r) => r.id)));
  };

  useEffect(() => {
    if (!lastLogged) return;
    const timer = window.setTimeout(() => {
      setLastLogged(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [lastLogged]);

  useEffect(() => {
    if (!addDateTouched) {
      setAddCompletedDate(effectiveToday);
    }
  }, [effectiveToday, addDateTouched]);

  const historySignature = useMemo(
    () =>
      rows
        .map((r) => `${r.id}:${(r.history ?? []).length}:${(r.history ?? []).map((h) => h.date).join(',')}`)
        .join('|'),
    [rows],
  );

  // Drop stale index-based history drafts whenever a row's history array shifts (CV-12).
  useEffect(() => {
    setHistoryDrafts((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next: Record<string, { value: string; originalDate: string }> = {};
      for (const k of keys) {
        const sepIdx = k.lastIndexOf(':');
        const rId = sepIdx >= 0 ? k.slice(0, sepIdx) : k;
        const idx = sepIdx >= 0 ? Number(k.slice(sepIdx + 1)) : -1;
        const row = rows.find((r) => r.id === rId);
        const entry = row?.history?.[idx];
        if (entry && entry.date === prev[k].originalDate) {
          next[k] = prev[k];
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [historySignature, rows]);

  useEffect(() => {
    if (!focusDateRowId || !expandedIds.has(focusDateRowId)) return;
    const el = document.getElementById(`rev-completed-${focusDateRowId}`);
    if (el instanceof HTMLInputElement) {
      el.focus();
    }
    setFocusDateRowId(null);
  }, [focusDateRowId, expandedIds]);

  const getRowDraft = (row: EnrichedRevisionRow) =>
    dateDrafts[row.id] ?? {
      completedDate: row.completedDate ?? row.lastRevisedDate,
      lastRevisedDate: row.lastRevisedDate,
      reviewDate: effectiveToday,
    };

  const updateRowDraft = (
    row: EnrichedRevisionRow,
    patch: Partial<{ completedDate: string; lastRevisedDate: string; reviewDate: string }>
  ) => {
    setDateDrafts((prev) => ({
      ...prev,
      [row.id]: {
        ...(prev[row.id] ?? {
          completedDate: row.completedDate ?? row.lastRevisedDate,
          lastRevisedDate: row.lastRevisedDate,
          reviewDate: effectiveToday,
        }),
        ...patch,
      },
    }));
  };

  const openDateEditor = (rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.add(rowId);
      return next;
    });
    setFocusDateRowId(rowId);
  };

  const handleSaveDates = async (row: EnrichedRevisionRow) => {
    const draft = getRowDraft(row);
    const currentCompleted = row.completedDate ?? row.lastRevisedDate;
    const completedChanged = draft.completedDate !== currentCompleted;
    const lastRevisedChanged = draft.lastRevisedDate !== row.lastRevisedDate;
    if (!completedChanged && !lastRevisedChanged) return;

    if (
      (completedChanged && !isIsoDateInput(draft.completedDate)) ||
      (lastRevisedChanged && !isIsoDateInput(draft.lastRevisedDate))
    ) {
      onNotify('Please enter a valid YYYY-MM-DD date.', 'red');
      return;
    }

    const payload: { completedDate?: string; lastRevisedDate?: string } = {};
    if (completedChanged) payload.completedDate = draft.completedDate;
    if (lastRevisedChanged) payload.lastRevisedDate = draft.lastRevisedDate;

    if (!startRowBusy(row.id)) return;
    try {
      await api.patch(`/revision/${row.id}`, payload);
      setDateDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      await onRefresh();
      onNotify(`Updated dates for "${row.chapterTitle}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update dates.', 'red');
    } finally {
      endRowBusy(row.id);
    }
  };

  const handleSaveHistoryDate = async (row: EnrichedRevisionRow, index: number) => {
    const key = `${row.id}:${index}`;
    const entry = row.history[index];
    const draft = historyDrafts[key];
    if (!entry) return;
    if (draft && draft.originalDate !== entry.date) {
      setHistoryDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      onNotify('Revision history changed — please review and save again.', 'amber');
      return;
    }
    const nextDate = draft?.value ?? entry.date;
    if (!isIsoDateInput(nextDate)) {
      onNotify('Please enter a valid YYYY-MM-DD history date.', 'red');
      return;
    }
    if (!startRowBusy(row.id)) return;
    try {
      await api.patch(`/revision/${row.id}`, {
        historyDateUpdate: { index, date: nextDate },
      });
      setHistoryDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      await onRefresh();
      onNotify(`Updated revision history date for "${row.chapterTitle}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update history date.', 'red');
    } finally {
      endRowBusy(row.id);
    }
  };

  const dueCount = rows.filter((r) => r.isDue).length;
  const overdueCount = rows.filter((r) => r.daysOverdue > 0).length;
  const highConfCount = rows.filter((r) => r.confidence === 'high').length;
  const nextDueRow = rows.find((r) => r.isDue) ?? null;
  const hideActiveFromTable =
    Boolean(nextDueRow) &&
    !searchQuery.trim() &&
    !expandedIds.has(nextDueRow!.id);
  const tableRows = hideActiveFromTable
    ? filteredRows.filter((r) => r.id !== nextDueRow!.id)
    : filteredRows;
  const visibleSelectedIds = useMemo(
    () => tableRows.filter((r) => selectedIds.has(r.id)).map((r) => r.id),
    [tableRows, selectedIds],
  );

  const handleBatchGrade = async (level: ConfidenceLevel) => {
    const ids = visibleSelectedIds.filter((id) => !inFlightRowsRef.current.has(id));
    if (ids.length === 0 || batchBusy) return;
    setBatchBusy(true);
    for (const id of ids) inFlightRowsRef.current.add(id);
    setBusyRowIds(new Set(inFlightRowsRef.current));
    const succeeded: string[] = [];
    try {
      for (const id of ids) {
        await api.post(`/revision/${id}/review`, {
          confidence: level,
          date: effectiveToday,
        });
        succeeded.push(id);
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of succeeded) next.delete(id);
        return next;
      });
      await onRefresh();
      onNotify(
        `Batch-graded ${succeeded.length} chapter${succeeded.length === 1 ? '' : 's'} as ${confidenceLabel(level)}.`,
        'olive',
      );
    } catch (err) {
      if (succeeded.length > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of succeeded) next.delete(id);
          return next;
        });
        await onRefresh();
      }
      const msg = err instanceof Error ? err.message : 'Batch review failed.';
      onNotify(
        succeeded.length > 0
          ? `Graded ${succeeded.length} of ${ids.length} chapter(s) before error: ${msg}`
          : msg,
        'red',
      );
    } finally {
      for (const id of ids) inFlightRowsRef.current.delete(id);
      setBusyRowIds(new Set(inFlightRowsRef.current));
      setBatchBusy(false);
    }
  };
  const showAddForm = addFormOpen || rows.length === 0;
  const nextUpcomingRow =
    !nextDueRow && rows.length > 0
      ? [...rows].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))[0]
      : null;

  const handleReview = async (
    row: EnrichedRevisionRow,
    nextConf: ConfidenceLevel,
    customDate?: string
  ) => {
    if (customDate && !isIsoDateInput(customDate)) {
      onNotify('Please enter a valid YYYY-MM-DD review date.', 'red');
      return;
    }
    if (!startRowBusy(row.id)) return;
    setPendingReviews((prev) => ({ ...prev, [row.id]: nextConf }));
    try {
      const payload: { confidence: ConfidenceLevel; date?: string } = { confidence: nextConf };
      if (customDate) payload.date = customDate;
      const res = await api.post<{ transitionSummary: string }>(
        `/revision/${row.id}/review`,
        payload
      );
      setDateDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      await onRefresh();
      setLastLogged({
        id: row.id,
        chapterTitle: row.chapterTitle,
        confidence: nextConf,
        summary: customDate ? `${res.transitionSummary} (${customDate})` : res.transitionSummary,
      });
      const tone = nextConf === 'low' ? 'red' : nextConf === 'medium' ? 'amber' : 'olive';
      onNotify(`${row.chapterTitle}: ${res.transitionSummary}`, tone);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log revision.', 'red');
    } finally {
      endRowBusy(row.id);
      setPendingReviews((prev) => {
        if (!(row.id in prev)) return prev;
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapterTitle.trim() || adding) return;
    if (addCompletedDate && !isIsoDateInput(addCompletedDate)) {
      onNotify('Please enter a valid YYYY-MM-DD completion date.', 'red');
      return;
    }
    setAdding(true);
    try {
      const subj = subjects.find((s) => s.id === subjectId);
      const chosenDate = addCompletedDate || effectiveToday;
      await api.post('/revision', {
        subjectId: subj?.id ?? 'general',
        subjectName: subj?.name ?? 'General',
        chapterTitle: chapterTitle.trim(),
        confidence,
        date: chosenDate,
        completedDate: chosenDate,
      });
      setChapterTitle('');
      setAddCompletedDate(effectiveToday);
      setAddDateTouched(false);
      await onRefresh();
      onNotify('Chapter added to Spaced Repetition queue.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add chapter.', 'red');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (row: EnrichedRevisionRow) => {
    if (!startRowBusy(row.id)) return;
    try {
      await api.delete(`/revision/${row.id}`);
      setSelectedIds((prev) => {
        if (!prev.has(row.id)) return prev;
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      await onRefresh();
      onNotify(`Removed "${row.chapterTitle}" from queue.`, 'amber', {
        durationMs: 6000,
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await api.post('/revision/restore', row);
              await onRefresh();
              onNotify(`Restored "${row.chapterTitle}" to queue.`, 'olive');
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Undo failed.', 'red');
            }
          },
        },
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove row.', 'red');
    } finally {
      endRowBusy(row.id);
    }
  };

  const handleExport = async (format: 'csv' | 'tsv') => {
    try {
      const text = await api.downloadText(`/revision/export-csv?format=${format}`);
      const todayStr = effectiveToday || getLocalTodayIso();
      triggerDownload(
        text,
        `gcc-revisions-${todayStr}.${format}`,
        format === 'tsv' ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8'
      );
      onNotify(`Exported ${rows.length} rows as ${format.toUpperCase()} for Google Sheets.`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export revisions.', 'red');
    }
  };

  return (
    <div className="flex-col gap-4">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">SPACED REPETITION ENGINE</span>
          <h1 className="page-title-mono" style={{ margin: 0 }}>
            Revision Queue
          </h1>
        </div>
        <div className="flex-row gap-2 flex-wrap" data-tour="rev-header-controls" style={{ alignItems: 'center' }}>
          <span className={`badge ${dueCount > 0 ? 'badge-red' : 'badge-olive'}`}>
            {dueCount} DUE / {rows.length} TOTAL
          </span>
          <button
            type="button"
            className="btn-rect"
            onClick={() => void handleExport('csv')}
            title="Download your revision queue as a CSV file"
          >
            <Download size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
            Export CSV
          </button>
          <button
            type="button"
            className="btn-rect"
            onClick={() => void handleExport('tsv')}
            title="Download as tab-separated values for pasting into Google Sheets"
          >
            Export TSV (Sheets)
          </button>
          <button
            type="button"
            className="btn-rect"
            onClick={() => void loadInterleaved()}
            title="Generate a 15-question mixed-subject drill prioritizing due and lapsed chapters"
          >
            Interleaved Drill
          </button>
        </div>
      </div>

      <div className="feedback-callout flex-between flex-wrap gap-3" data-tour="rev-insights" style={{ padding: '14px 18px' }}>
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="font-mono-tech flex-row gap-1" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'inherit', alignItems: 'center' }}>
            Retention Insights
            <InfoTip
              label="About FSRS-6 Retention Insights"
              align="start"
              placement="below"
              text={'FSRS-6 adapts intervals from your recall history and Desired Retention (0.85–0.94 in Settings).\n\nQueue order uses urgency:\ndue/overdue days, stored confidence, recent lapse boost, and elapsed days.'}
            />
          </span>
          <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit', opacity: 0.92 }}>
            FSRS-6 adaptive DSR scheduler · Low = Lapse Repair (Again), Med = Hard, High = Good.
          </span>
        </div>
        <div className="flex-row gap-3 font-mono-tech tabular-nums" style={{ fontSize: '12px', fontWeight: 700, color: 'inherit', alignItems: 'center' }}>
          <span>{dueCount} due</span>
          <span>·</span>
          <span>{overdueCount} overdue</span>
          <span>·</span>
          <span>{highConfCount} high</span>
          <InfoTip
            label="About queue summary counts"
            align="end"
            placement="below"
            text={'due: scheduled for today or earlier.\noverdue: 1+ day past its next due date.\nhigh: last saved rating is High (Good), whether due or not.'}
          />
        </div>
      </div>

      {interleaved && interleaved.length > 0 && (
        <PanelFrame padding="sm" className="flex-col gap-2">
          <div className="flex-between">
            <span className="section-label-muted" style={{ fontSize: '10px' }}>
              INTERLEAVED MIXED-SUBJECT DRILL (15 Qs · STRATEGY DISCRIMINATION)
            </span>
            <ActionButton size="sm" variant="ghost" onClick={() => setInterleaved(null)}>
              <X size={11} />
              Close
            </ActionButton>
          </div>
          <div className="flex-row gap-2 flex-wrap">
            {interleaved.map((it, idx) => (
              <span key={`${it.subjectCode}-${idx}`} className="badge badge-cobalt">
                {it.questionQuota}Q · {it.subjectCode}: {it.chapterTitle} ({it.reason})
              </span>
            ))}
          </div>
        </PanelFrame>
      )}

      <ActiveRevisionCard
        nextDueRow={nextDueRow}
        nextUpcomingRow={nextUpcomingRow}
        effectiveToday={effectiveToday}
        gateGrindSnapshot={gateGrindSnapshot}
        busyId={busyId}
        rowBusy={nextDueRow ? busyRowIds.has(nextDueRow.id) : false}
        pendingReview={
          nextDueRow && nextDueRow.id in pendingReviews
            ? { id: nextDueRow.id, confidence: pendingReviews[nextDueRow.id] }
            : null
        }
        onReview={(row, level) => void handleReview(row, level)}
        onExpandRow={(id) =>
          setExpandedIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            return next;
          })
        }
      />

      <div data-tour="rev-queue-list">
      <SurfaceCard
        code="REVISION METHOD GUIDE"
        title={`Scheduled Chapters (${rows.length})`}
        status={dueCount > 0 ? 'red' : 'olive'}
        headerRight={
          rows.length > 0 ? (
            <button
              type="button"
              className="btn-expand hit-expand"
              aria-expanded={allExpanded}
              onClick={toggleExpandAll}
            >
              {allExpanded ? 'Collapse all' : 'Expand all'}
              <ChevronDown size={12} className="expand-chevron" />
            </button>
          ) : undefined
        }
        footer={
          <div className="flex-between flex-wrap gap-2">
            <span className="section-label-muted">METHOD BENCHMARKS (S1–S8): 3 · 7 · 14 · 30 · 60 · 120 · 180 · 240 DAYS</span>
            <span className="section-label-muted">FSRS-6: LOW = AGAIN (1–3D) · MED = HARD · HIGH = GOOD (ADAPTIVE)</span>
          </div>
        }
      >
        <div data-tour="rev-add-form" className="flex-col gap-2">
          <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
            <div className="seg" role="tablist" aria-label="Filter revision queue">
              {([
                ['all', `All (${rows.length})`],
                ['due', `Due (${dueCount})`],
                ['overdue', `Overdue (${overdueCount})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  className="seg-btn"
                  aria-selected={filterMode === key}
                  onClick={() => setFilterMode(key)}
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
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search revision queue"
                  data-shortcut-search="true"
                />
              </div>
              {rows.length > 0 && (
                <button
                  type="button"
                  className="btn-rect"
                  aria-expanded={showAddForm}
                  onClick={() => setAddFormOpen((prev) => !prev)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', flexShrink: 0, height: '38px' }}
                >
                  {showAddForm ? <X size={12} /> : <Plus size={12} />}
                  {showAddForm ? 'Close' : 'Add Chapter'}
                </button>
              )}
            </div>
          </div>

          {showAddForm && (
            <form
              onSubmit={(e) => void handleAdd(e)}
              className="panel-frame panel-sm flex-col gap-2"
            >
              <div className="grid-4" style={{ gap: '8px', alignItems: 'end' }}>
                <FieldInput
                  label="Add Chapter Manually"
                  placeholder="e.g. Deadlocks"
                  value={chapterTitle}
                  onChange={(e) => setChapterTitle(e.target.value)}
                />
                <FieldSelect
                  label="Subject"
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  options={[
                    { value: 'general', label: 'General' },
                    ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
                  ]}
                />
                <FieldSelect
                  label="Initial Confidence"
                  value={confidence}
                  onChange={(e) => setConfidence(e.target.value as ConfidenceLevel)}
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
                  onChange={(e) => {
                    setAddDateTouched(true);
                    setAddCompletedDate(e.target.value);
                  }}
                />
              </div>
              <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
                <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                  Type or pick when the chapter was completed (defaults to {effectiveToday}).
                </span>
                {nextDueRow ? (
                  <ActionButton
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={adding || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate)}
                  >
                    <Plus size={13} />
                    Add to Queue
                  </ActionButton>
                ) : (
                  <button
                    type="submit"
                    className="btn-pop"
                    disabled={adding || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate)}
                    style={{
                      opacity:
                        adding || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate)
                          ? 0.5
                          : 1,
                    }}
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
              onClick={() => setLastLogged(null)}
              aria-label="Dismiss confirmation"
              style={{ padding: '3px 8px', display: 'inline-flex', alignItems: 'center' }}
            >
              <X size={12} />
            </button>
          </div>
        )}

        <PanelFrame padding="sm">
          {tableRows.length === 0 ? (
            <div className="ui-empty-state">
              <StatusDot color="olive" />
              <h3 className="ui-empty-title">
                {rows.length === 0
                  ? 'No chapters in revision queue'
                  : hideActiveFromTable && filteredRows.length > 0
                    ? 'Active chapter is shown above'
                    : 'No matching revisions'}
              </h3>
              <p className="ui-empty-desc">
                {rows.length === 0
                  ? 'Finish the last PW lecture of any chapter to auto-enroll it here, or add a chapter manually above.'
                  : hideActiveFromTable && filteredRows.length > 0
                    ? 'No other chapters match this filter.'
                    : 'Try clearing the search query or switching back to All.'}
              </p>
            </div>
          ) : (
            <div className="ui-table-wrap">
              {hideActiveFromTable && (
                <div className="section-label-muted" style={{ fontSize: '10px', padding: '2px 10px 6px' }}>
                  UP NEXT ({tableRows.length} OTHER{tableRows.length === 1 ? '' : 'S'} · ACTIVE CHAPTER ABOVE)
                </div>
              )}
              {visibleSelectedIds.length > 0 && (
                <div
                  className="flex-between flex-wrap gap-2"
                  role="region"
                  aria-label="Batch revision actions"
                  style={{
                    padding: '8px 12px',
                    marginBottom: '8px',
                    background: 'var(--control-selected)',
                    border: '1px solid var(--control-selected-line)',
                    borderRadius: '8px',
                  }}
                >
                  <span className="font-mono-tech tabular-nums" style={{ fontSize: '12px', fontWeight: 700 }}>
                    {visibleSelectedIds.length} selected
                  </span>
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    {CONF_OPTIONS.map((opt) => (
                      <button
                        key={opt.level}
                        type="button"
                        className={`conf-btn conf-btn-${opt.level}`}
                        disabled={batchBusy}
                        onClick={() => void handleBatchGrade(opt.level)}
                      >
                        Grade {opt.label}
                      </button>
                    ))}
                    <ActionButton size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                      Clear
                    </ActionButton>
                  </div>
                </div>
              )}
              <div className="mobile-swipe-hint" style={{ marginBottom: '6px' }}>Swipe table →</div>
              <table className="ui-table">
                <thead>
                  <tr>
                    <th style={{ width: '32px' }}>
                      <input
                        type="checkbox"
                        aria-label="Select all visible chapters"
                        checked={tableRows.length > 0 && tableRows.every((r) => selectedIds.has(r.id))}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedIds(new Set(tableRows.map((r) => r.id)));
                          } else {
                            setSelectedIds(new Set());
                          }
                        }}
                      />
                    </th>
                    <th>Chapter</th>
                    <th>
                      <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                        Days
                        <InfoTip
                          label="About Days column"
                          placement="below"
                          align="start"
                          text="Days elapsed since the chapter was completed or last revised. Red (+Nd overdue) means it is past its FSRS due date."
                        />
                      </span>
                    </th>
                    <th>
                      <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                        Stage
                        <InfoTip
                          label="About Stage column"
                          placement="below"
                          align="center"
                          text="Nearest S1–S8 method benchmark and current FSRS-6 scheduled interval in days."
                        />
                      </span>
                    </th>
                    <th>
                      <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                        Confidence
                        <InfoTip
                          label="About Confidence column"
                          placement="below"
                          align="center"
                          text="Stored confidence from the most recent review (Low / Medium / High)."
                        />
                      </span>
                    </th>
                    <th>Method</th>
                    <th>
                      <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                        Mark Revised
                        <InfoTip
                          label="About Mark Revised buttons"
                          placement="below"
                          align="end"
                          text="Log today's review with FSRS-6. Numbers show the next scheduled interval; ✓ highlights your previous saved confidence."
                        />
                      </span>
                    </th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((row, idx) => {
                    const badge = confidenceBadge(row.confidence);
                    const isExpanded = expandedIds.has(row.id);
                    const rowLists = listsForRevisionRow(row, gateGrindSnapshot);
                    const rowCls = [
                      idx === 0 && row.isDue
                        ? 'row-focus-active'
                        : !row.isDue && row.id !== lastLogged?.id
                          ? 'row-focus-dimmed'
                          : '',
                      row.id === lastLogged?.id ? 'rev-row-saved' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <React.Fragment key={row.id}>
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
                              checked={selectedIds.has(row.id)}
                              onChange={() => toggleSelectRow(row.id)}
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
                                onClick={() => openDateEditor(row.id)}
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
                              onClick={() => toggleExpand(row.id)}
                            >
                              {isExpanded ? 'Hide' : 'Method'}
                              <ChevronDown size={12} className="expand-chevron" />
                            </button>
                          </td>
                          <td>
                            <div className="flex-row gap-1">
                              {CONF_OPTIONS.map((opt) => {
                                const isSelected = row.confidence === opt.level;
                                const isPending =
                                  pendingReviews[row.id] === opt.level;
                                const previewDays = previewDaysFor(row, opt.level);
                                return (
                                  <button
                                    key={opt.level}
                                    type="button"
                                    className={`conf-btn conf-btn-${opt.level} tabular-nums${isSelected ? ' is-selected' : ''}${isPending ? ' is-pending' : ''}`}
                                    aria-pressed={isSelected}
                                    disabled={busyRowIds.has(row.id)}
                                    onClick={() => void handleReview(row, opt.level)}
                                    title={gradeTooltip(row, opt)}
                                    style={{ padding: '0 7px', fontSize: '11px', gap: '3px' }}
                                  >
                                    {isSelected && <Check size={10} />}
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
                              disabled={busyRowIds.has(row.id)}
                              onClick={() => void handleDelete(row)}
                              aria-label={`Remove ${row.chapterTitle}`}
                            >
                              <Trash2 size={12} />
                            </ActionButton>
                          </td>
                        </tr>
                        {isExpanded && (
                          <RevisionRowDetails
                            row={row}
                            isLastLogged={row.id === lastLogged?.id}
                            effectiveToday={effectiveToday}
                            effectiveDesiredRetention={effectiveDesiredRetention}
                            draft={getRowDraft(row)}
                            historyDrafts={historyDrafts}
                            rowLists={rowLists}
                            busyId={busyId}
                            rowBusy={busyRowIds.has(row.id)}
                            onUpdateRowDraft={updateRowDraft}
                            onSaveDates={(r) => void handleSaveDates(r)}
                            onReview={(r, level, reviewDate) => void handleReview(r, level, reviewDate)}
                            onChangeHistoryDraft={(key, value, originalDate) =>
                              setHistoryDrafts((prev) => ({
                                ...prev,
                                [key]: { value, originalDate },
                              }))
                            }
                            onSaveHistoryDate={(r, idx) => void handleSaveHistoryDate(r, idx)}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </PanelFrame>
      </SurfaceCard>
      </div>

      {/* Sticky mobile thumb-zone quick-grade bar (<= 640px) */}
      {(visibleSelectedIds.length > 0 || nextDueRow) && (
        <div className="mobile-thumb-bar" role="region" aria-label="Quick revision actions">
          {visibleSelectedIds.length > 0 ? (
            <>
              <span className="font-mono-tech tabular-nums" style={{ fontSize: '11px', fontWeight: 700 }}>
                {visibleSelectedIds.length} sel
              </span>
              <div className="flex-row gap-1">
                {CONF_OPTIONS.map((opt) => (
                  <button
                    key={opt.level}
                    type="button"
                    className={`conf-btn conf-btn-${opt.level}`}
                    disabled={batchBusy}
                    onClick={() => void handleBatchGrade(opt.level)}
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
                    disabled={busyRowIds.has(nextDueRow.id)}
                    onClick={() => void handleReview(nextDueRow, opt.level)}
                    style={{ padding: '0 8px', fontSize: '11px' }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
};
