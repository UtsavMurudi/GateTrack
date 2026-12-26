import React, { useEffect, useState } from 'react';
import type {
  ConfidenceLevel,
  EnrichedRevisionRow,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import { addDays, diffDays } from '@shared/services/dateUtils';
import {
  DEFAULT_DESIRED_RETENTION,
  clampDesiredRetention,
  computeRetrievability,
  daysForRetrievability,
  remainingDaysForRetrievability,
} from '@shared/services/fsrs';
import {
  confidenceBadgeMeta as confidenceBadge,
  confidenceLabel,
  formatDateShort,
  getLocalTodayIso,
  isIsoDateInput,
  normalizeMatchText as normMatch,
  triggerTextDownload as triggerDownload,
} from '@/utils/format';
import type { NotifyOptions } from '@/App';
import {
  SurfaceCard,
  FieldInput,
  FieldSelect,
  InfoTip,
  PanelFrame,
  RangeSlider,
  Sparkline,
  StatusDot,
  ActionButton,
} from './ui';
import { Check, ChevronDown, Download, ExternalLink, Plus, Trash2, X } from 'lucide-react';

export interface RevisionViewProps {
  rows: EnrichedRevisionRow[];
  subjects: Subject[];
  today?: string;
  desiredRetention?: number;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void;
}

const DECAY_THRESHOLDS = [90, 80, 70, 50] as const;

function formatDecayDays(days: number): string {
  if (days <= 0) return '0d';
  if (days < 10) return `${(Math.round(days * 10) / 10).toFixed(1).replace(/\.0$/, '')}d`;
  return `${Math.round(days)}d`;
}

const CONF_OPTIONS: ReadonlyArray<{
  level: ConfidenceLevel;
  label: string;
  fullLabel: string;
  title: string;
}> = [
  {
    level: 'low',
    label: 'Low',
    fullLabel: 'Low (Lapse Repair)',
    title: 'FSRS Again (1): forgot it — lowers stability, caps next interval to 1–3d, triggers lapse repair',
  },
  {
    level: 'medium',
    label: 'Med',
    fullLabel: 'Med (Hard)',
    title: 'FSRS Hard (2): recalled with effort — conservative stability and interval growth',
  },
  {
    level: 'high',
    label: 'High',
    fullLabel: 'High (Good)',
    title: 'FSRS Good (3): recalled cleanly — standard FSRS stability growth (at least previous stability + 1d)',
  },
];

function previewDaysFor(row: EnrichedRevisionRow, level: ConfidenceLevel): number | undefined {
  const val = row.previewIntervals?.[level];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function gradeTooltip(row: EnrichedRevisionRow, opt: (typeof CONF_OPTIONS)[number]): string {
  const days = previewDaysFor(row, opt.level);
  return days !== undefined ? `${opt.title} · Next: ${days}d` : opt.title;
}

function formatStageBadge(stageIndex: number, stageLabel: string): string {
  const trimmed = stageLabel.trim();
  if (/^S\d+\b/i.test(trimmed)) return trimmed;
  return `S${stageIndex + 1} · ${trimmed}`;
}

function passRuleApplies(rule: GateGrindSavedList['showOnPass'], stageIndex: number): boolean {
  if (rule === 'all') return true;
  if (rule === '2plus') return stageIndex >= 1;
  return stageIndex >= 2;
}

function passRuleLabel(rule: GateGrindSavedList['showOnPass']): string {
  if (rule === 'all') return 'All passes';
  if (rule === '2plus') return '2nd+ pass';
  return '3rd+ pass';
}

function listsForRevisionRow(
  row: EnrichedRevisionRow,
  snapshot?: GateGrindProgressSnapshot
): GateGrindSavedList[] {
  if (!snapshot?.lists?.length) return [];
  const rowSubjNorm = normMatch(row.subjectName);
  return snapshot.lists.filter((list) => {
    if (!passRuleApplies(list.showOnPass, row.stageIndex)) return false;
    if (list.subjectId && list.subjectId === row.subjectId) return true;
    if (rowSubjNorm && list.subjectName && normMatch(list.subjectName) === rowSubjNorm) return true;
    return false;
  });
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
  const [historyDrafts, setHistoryDrafts] = useState<Record<string, string>>({});
  const [focusDateRowId, setFocusDateRowId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingReview, setPendingReview] = useState<{
    id: string;
    confidence: ConfidenceLevel;
  } | null>(null);
  const [lastLogged, setLastLogged] = useState<{
    id: string;
    chapterTitle: string;
    confidence: ConfidenceLevel;
    summary: string;
  } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [filterMode, setFilterMode] = useState<'all' | 'due' | 'overdue'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [customRetentionPct, setCustomRetentionPct] = useState<number>(80);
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

    setBusyId(`dates:${row.id}`);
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
      setBusyId(null);
    }
  };

  const handleSaveHistoryDate = async (row: EnrichedRevisionRow, index: number) => {
    const key = `${row.id}:${index}`;
    const nextDate = historyDrafts[key] ?? row.history[index]?.date ?? '';
    if (!isIsoDateInput(nextDate)) {
      onNotify('Please enter a valid YYYY-MM-DD history date.', 'red');
      return;
    }
    setBusyId(`hist:${key}`);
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
      setBusyId(null);
    }
  };

  const dueCount = rows.filter((r) => r.isDue).length;
  const overdueCount = rows.filter((r) => r.daysOverdue > 0).length;
  const highConfCount = rows.filter((r) => r.confidence === 'high').length;
  const nextDueRow = rows.find((r) => r.isDue) ?? null;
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
    setBusyId(row.id);
    setPendingReview({ id: row.id, confidence: nextConf });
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
      setBusyId(null);
      setPendingReview(null);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapterTitle.trim()) return;
    if (addCompletedDate && !isIsoDateInput(addCompletedDate)) {
      onNotify('Please enter a valid YYYY-MM-DD completion date.', 'red');
      return;
    }
    setBusyId('add');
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
      setBusyId(null);
    }
  };

  const handleDelete = async (row: EnrichedRevisionRow) => {
    try {
      await api.delete(`/revision/${row.id}`);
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
          <h2 className="page-title-mono" style={{ margin: 0 }}>
            Revision Queue
          </h2>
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
          <a
            href="/api/analysis/war-sheet"
            target="_blank"
            rel="noreferrer"
            className="btn-rect"
            title="Open the printable Final War Sheet summary in a new tab"
            style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
          >
            Final War Sheet
          </a>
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
              text="FSRS-6 adapts each chapter's interval from your recall history and Desired Retention setting (0.85–0.94 in Settings). Queue order uses urgency: due/overdue days, stored confidence, recent lapse boost, and days elapsed."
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
            text="due: scheduled for today or earlier. overdue: past its next due date (1+ day late). high: chapters whose last saved rating is High (Good), whether due or not."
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

      {nextDueRow && (
        <div className="stem-box flex-col gap-3" data-tour="rev-active-card">
          <div className="flex-between flex-wrap gap-2">
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <StatusDot color={nextDueRow.daysOverdue > 0 ? 'red' : 'amber'} pulse={nextDueRow.daysOverdue > 0} />
              <span className="section-label-muted" style={{ fontSize: '10px' }}>
                ACTIVE REVISION · {nextDueRow.subjectName}
              </span>
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              {nextDueRow.retrievabilityPct !== undefined && (
                <span className="badge badge-cobalt tabular-nums" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span>
                    R {nextDueRow.retrievabilityPct}% · S {nextDueRow.fsrsStabilityDays ?? nextDueRow.intervalDays}d · D {nextDueRow.fsrsDifficulty ?? 5}
                  </span>
                  <InfoTip
                    label="About R, S, and D memory metrics"
                    align="end"
                    placement="below"
                    text="R (Retrievability): estimated chance you still recall this chapter today. S (Stability): days until R drops from 100% to 90%. D (Difficulty): 1–10 hardness score (lower = easier)."
                  />
                </span>
              )}
              <span className="badge badge-neutral tabular-nums" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <span>
                  {formatStageBadge(nextDueRow.stageIndex, nextDueRow.stageLabel)} · {nextDueRow.daysSinceRevision}d elapsed
                  {nextDueRow.daysOverdue > 0 ? ` (+${nextDueRow.daysOverdue}d overdue)` : ''}
                </span>
                <InfoTip
                  label="About stage badge and elapsed days"
                  align="end"
                  placement="below"
                  text="S1–S8 snaps the FSRS interval to the nearest benchmark (3, 7, 14, 30, 60, 120, 180, 240d) only for the badge and study method. FSRS-6 sets the actual next interval adaptively."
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
              {(nextDueRow.lastStepBack || nextDueRow.confidence === 'low') &&
                ((nextDueRow as EnrichedRevisionRow & { prereqCodes?: string[] }).prereqCodes?.length ?? 0) > 0 && (
                  <div className="flex-row gap-2 flex-wrap" style={{ marginTop: '4px' }}>
                    <span className="badge badge-amber" style={{ fontSize: '10px' }}>
                      Prereq repair: revisit {(nextDueRow as EnrichedRevisionRow & { prereqCodes?: string[] }).prereqCodes!.join(', ')}
                    </span>
                  </div>
                )}
              {nextDueRow.notes && (
                <div className="font-mono-tech text-body" style={{ fontSize: '12px', marginTop: '4px' }}>
                  Notes: {nextDueRow.notes}
                </div>
              )}
              {(() => {
                const promptLists = listsForRevisionRow(nextDueRow, gateGrindSnapshot);
                if (promptLists.length === 0) return null;
                return (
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
                          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                        >
                          {label}
                          <ExternalLink size={11} />
                        </a>
                      ) : (
                        <span key={list.id} className="badge badge-cobalt">
                          {label}
                        </span>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <InfoTip
                label="About grading buttons and checkmark"
                align="end"
                placement="above"
                text="Each button shows the live next interval if you grade today. Low = Again (1–3d lapse repair), Med = Hard, High = Good. The ✓ checkmark marks your previous saved confidence — not a queued selection."
              />
              {CONF_OPTIONS.filter((opt) => opt.level !== 'high').map((opt) => {
                const isSelected = nextDueRow.confidence === opt.level;
                const isPending =
                  pendingReview?.id === nextDueRow.id &&
                  pendingReview.confidence === opt.level;
                const previewDays = previewDaysFor(nextDueRow, opt.level);
                return (
                  <button
                    key={opt.level}
                    type="button"
                    className={`conf-btn conf-btn-${opt.level} tabular-nums${isSelected ? ' is-selected' : ''}${isPending ? ' is-pending' : ''}`}
                    aria-pressed={isSelected}
                    disabled={busyId === nextDueRow.id}
                    onClick={() => void handleReview(nextDueRow, opt.level)}
                    title={gradeTooltip(nextDueRow, opt)}
                  >
                    {isSelected && <Check size={11} />}
                    {isPending
                      ? 'Saving…'
                      : previewDays !== undefined
                        ? `${opt.label} · ${previewDays}d`
                        : opt.label}
                  </button>
                );
              })}
              {(() => {
                const highOpt = CONF_OPTIONS[2];
                const highPreviewDays = previewDaysFor(nextDueRow, 'high');
                return (
                  <button
                    type="button"
                    className="btn-pop tabular-nums"
                    aria-pressed={nextDueRow.confidence === 'high'}
                    disabled={busyId === nextDueRow.id}
                    onClick={() => void handleReview(nextDueRow, 'high')}
                    title={gradeTooltip(nextDueRow, highOpt)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    {pendingReview?.id === nextDueRow.id &&
                    pendingReview.confidence === 'high' ? (
                      'Saving…'
                    ) : (
                      <>
                        {nextDueRow.confidence === 'high' && <Check size={13} />}
                        {highPreviewDays !== undefined
                          ? `Mark High (Good) · ${highPreviewDays}d`
                          : 'Mark High (Good)'}
                      </>
                    )}
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {!nextDueRow && nextUpcomingRow && (
        <div
          className="surface-card flex-between flex-wrap gap-3"
          data-tour="rev-active-card"
          style={{ padding: '12px 16px', alignItems: 'center' }}
        >
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0 }}>
            <StatusDot color="olive" />
            <span className="font-mono-tech text-bright" style={{ fontSize: '12.5px', fontWeight: 700 }}>
              All caught up
            </span>
            <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
              · Next up: {nextUpcomingRow.chapterTitle} ({nextUpcomingRow.subjectName}) in{' '}
              {Math.max(0, diffDays(effectiveToday, nextUpcomingRow.nextDueDate))}d ({nextUpcomingRow.nextDueDate})
            </span>
          </div>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            {nextUpcomingRow.retrievabilityPct !== undefined && (
              <span className="badge badge-cobalt tabular-nums" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <span>
                  R {nextUpcomingRow.retrievabilityPct}% · S {nextUpcomingRow.fsrsStabilityDays ?? nextUpcomingRow.intervalDays}d · D {nextUpcomingRow.fsrsDifficulty ?? 5}
                </span>
                <InfoTip
                  label="About R, S, and D memory metrics"
                  align="end"
                  placement="below"
                  text="R (Retrievability): estimated chance you still recall this chapter today. S (Stability): days until R drops from 100% to 90%. D (Difficulty): 1–10 hardness score (lower = easier)."
                />
              </span>
            )}
            <button
              type="button"
              className="btn-rect hit-expand"
              onClick={() =>
                setExpandedIds((prev) => {
                  const next = new Set(prev);
                  next.add(nextUpcomingRow.id);
                  return next;
                })
              }
              style={{ padding: '4px 10px', fontSize: '11px' }}
            >
              View decay
            </button>
          </div>
        </div>
      )}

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
        <form onSubmit={(e) => void handleAdd(e)} data-tour="rev-add-form" className="flex-col gap-2">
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
                disabled={busyId === 'add' || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate)}
              >
                <Plus size={13} />
                Add to Queue
              </ActionButton>
            ) : (
              <button
                type="submit"
                className="btn-pop"
                disabled={busyId === 'add' || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate)}
                style={{
                  opacity:
                    busyId === 'add' || !chapterTitle.trim() || !isIsoDateInput(addCompletedDate)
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

        <div className="flex-between flex-wrap gap-2" style={{ marginBottom: '10px' }}>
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
          <div style={{ width: 'min(260px, 100%)' }}>
            <FieldInput
              placeholder="Search chapter or subject…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search revision queue"
            />
          </div>
        </div>

        <PanelFrame padding="sm">
          {filteredRows.length === 0 ? (
            <div className="ui-empty-state">
              <StatusDot color="olive" />
              <h3 className="ui-empty-title">
                {rows.length === 0 ? 'No chapters in revision queue' : 'No matching revisions'}
              </h3>
              <p className="ui-empty-desc">
                {rows.length === 0
                  ? 'Finish the last PW lecture of any chapter to auto-enroll it here, or add a chapter manually above.'
                  : 'Try clearing the search query or switching back to All.'}
              </p>
            </div>
          ) : (
            <div className="ui-table-wrap">
              <table className="ui-table">
                <thead>
                  <tr>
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
                  {filteredRows.map((row, idx) => {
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
                        <tr className={rowCls}>
                          <td>
                            <div className="text-bright" style={{ fontWeight: 600 }}>
                              {row.chapterTitle}
                            </div>
                            <div className="font-mono-tech text-dim flex-row gap-2 flex-wrap tabular-nums" style={{ fontSize: '10px', alignItems: 'center' }}>
                              <span>{row.subjectName}</span>
                              <span>·</span>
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
                                }}
                              >
                                Completed {row.completedDate ?? row.lastRevisedDate}
                              </button>
                              {(row.totalRevisions || 0) > 0 &&
                                row.completedDate &&
                                row.completedDate !== row.lastRevisedDate && (
                                  <span>· Revised {row.lastRevisedDate}</span>
                                )}
                              <span>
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
                                R {row.retrievabilityPct}% · S {row.fsrsStabilityDays ?? row.intervalDays}d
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
                                  pendingReview?.id === row.id &&
                                  pendingReview.confidence === opt.level;
                                const previewDays = previewDaysFor(row, opt.level);
                                return (
                                  <button
                                    key={opt.level}
                                    type="button"
                                    className={`conf-btn conf-btn-${opt.level} tabular-nums${isSelected ? ' is-selected' : ''}${isPending ? ' is-pending' : ''}`}
                                    aria-pressed={isSelected}
                                    disabled={busyId === row.id}
                                    onClick={() => void handleReview(row, opt.level)}
                                    title={gradeTooltip(row, opt)}
                                    style={{ padding: '0 7px', fontSize: '10.5px', gap: '3px' }}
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
                              onClick={() => void handleDelete(row)}
                              aria-label={`Remove ${row.chapterTitle}`}
                            >
                              <Trash2 size={12} />
                            </ActionButton>
                          </td>
                        </tr>
                        {isExpanded && (() => {
                          const draft = getRowDraft(row);
                          const currentCompleted = row.completedDate ?? row.lastRevisedDate;
                          const completedChanged = draft.completedDate !== currentCompleted;
                          const lastRevisedChanged = draft.lastRevisedDate !== row.lastRevisedDate;
                          const datesValid =
                            (!completedChanged || isIsoDateInput(draft.completedDate)) &&
                            (!lastRevisedChanged || isIsoDateInput(draft.lastRevisedDate));
                          const canSaveDates =
                            (completedChanged || lastRevisedChanged) &&
                            datesValid &&
                            busyId !== `dates:${row.id}`;
                          return (
                          <tr className={row.id === lastLogged?.id ? 'rev-row-saved' : undefined}>
                            <td colSpan={7} style={{ paddingTop: '6px', paddingBottom: '12px' }}>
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

                                {(() => {
                                  const stability = Math.max(0.5, row.fsrs?.stability ?? row.fsrsStabilityDays ?? row.intervalDays);
                                  const elapsed = Math.max(0, row.daysSinceRevision);
                                  const customTarget = customRetentionPct / 100;
                                  const customTotal = daysForRetrievability(stability, customTarget);
                                  const customRemaining = remainingDaysForRetrievability(stability, elapsed, customTarget);
                                  const customDate = addDays(effectiveToday, Math.ceil(customRemaining));
                                  const horizonDays = Math.max(
                                    14,
                                    Math.ceil(
                                      Math.max(
                                        stability * 2.5,
                                        elapsed * 1.4,
                                        daysForRetrievability(stability, Math.max(0.75, customTarget)),
                                        daysForRetrievability(stability, effectiveDesiredRetention) * 1.5,
                                      ),
                                    ),
                                  );
                                  const sampleCount = 12;
                                  const curvePoints = Array.from({ length: sampleCount + 1 }, (_, i) => {
                                    const d = Math.round((horizonDays * i) / sampleCount);
                                    const pct = Math.round(computeRetrievability(d, stability) * 1000) / 10;
                                    return {
                                      label: `${d}d`,
                                      value: pct,
                                      detail: `Day ${d} (${addDays(row.lastRevisedDate, d)}): ${pct}% retention`,
                                    };
                                  });
                                  return (
                                    <div
                                      className="flex-col gap-2"
                                      style={{
                                        paddingTop: '10px',
                                        borderTop: '1px solid var(--border-subtle)',
                                      }}
                                    >
                                      <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
                                        <span className="section-label-muted" style={{ fontSize: '9px' }}>
                                          RETENTION DECAY FORECAST
                                        </span>
                                        <span className="badge badge-cobalt tabular-nums" style={{ fontSize: '10px' }}>
                                          R {row.retrievabilityPct ?? Math.round(computeRetrievability(elapsed, stability) * 100)}% today · S {formatDecayDays(stability)} (100%→90%) · D {row.fsrsDifficulty ?? 5}
                                        </span>
                                      </div>
                                      <div className="grid-4" style={{ gap: '8px' }}>
                                        {DECAY_THRESHOLDS.map((pct) => {
                                          const totalDays = daysForRetrievability(stability, pct / 100);
                                          const remaining = remainingDaysForRetrievability(stability, elapsed, pct / 100);
                                          const reached = remaining <= 0;
                                          const targetDate = addDays(effectiveToday, Math.ceil(remaining));
                                          return (
                                            <div
                                              key={pct}
                                              className="tabular-nums"
                                              style={{
                                                padding: '8px 10px',
                                                borderRadius: 'var(--radius-panel)',
                                                border: '1px solid var(--border-subtle)',
                                                background: 'var(--bg-container)',
                                              }}
                                            >
                                              <div className="text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
                                                → {pct}%
                                              </div>
                                              <div className={reached ? 'text-red' : 'text-cobalt'} style={{ fontSize: '11px', fontWeight: 600 }}>
                                                {reached ? 'Reached' : `in ${formatDecayDays(remaining)}`}
                                              </div>
                                              <div className="text-dim" style={{ fontSize: '10px' }}>
                                                {formatDecayDays(totalDays)} total{reached ? '' : ` · ${formatDateShort(targetDate)}`}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                      <div className="grid-2" style={{ gap: '12px', alignItems: 'center' }}>
                                        <div className="flex-col gap-1">
                                          <RangeSlider
                                            min={50}
                                            max={95}
                                            step={1}
                                            value={customRetentionPct}
                                            onChange={setCustomRetentionPct}
                                            label="Custom target retention"
                                            valueDisplay={`${customRetentionPct}%`}
                                            footerLeft="50%"
                                            footerRight="95%"
                                            accentColor="cobalt"
                                          />
                                          <div className="text-dim tabular-nums" style={{ fontSize: '10.5px' }}>
                                            {customRemaining <= 0
                                              ? `Already below ${customRetentionPct}% (${formatDecayDays(customTotal)} from last revision)`
                                              : `Degrades to ${customRetentionPct}% in ${formatDecayDays(customRemaining)} (${formatDateShort(customDate)}) · ${formatDecayDays(customTotal)} total`}
                                          </div>
                                        </div>
                                        <div className="flex-col gap-1">
                                          <div className="flex-between text-dim tabular-nums" style={{ fontSize: '10px' }}>
                                            <span>Forgetting curve (0–{horizonDays}d)</span>
                                            <span>Target line: {customRetentionPct}%</span>
                                          </div>
                                          <Sparkline
                                            variant="line"
                                            height={56}
                                            color="var(--sky-pop)"
                                            referenceValue={customRetentionPct}
                                            ariaLabel={`Forgetting curve for ${row.chapterTitle} over ${horizonDays} days`}
                                            data={curvePoints}
                                          />
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })()}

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
                                      onChange={(e) =>
                                        updateRowDraft(row, { completedDate: e.target.value })
                                      }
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
                                      onChange={(e) =>
                                        updateRowDraft(row, { lastRevisedDate: e.target.value })
                                      }
                                      hint={`Interval ${row.intervalDays}d · Due ${row.nextDueDate}`}
                                    />
                                    <div className="flex-row gap-2" style={{ alignItems: 'center', paddingBottom: '2px' }}>
                                      <ActionButton
                                        size="sm"
                                        variant="primary"
                                        disabled={!canSaveDates}
                                        onClick={() => void handleSaveDates(row)}
                                      >
                                        {busyId === `dates:${row.id}` ? 'Saving…' : 'Save dates'}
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
                                        onChange={(e) =>
                                          updateRowDraft(row, { reviewDate: e.target.value })
                                        }
                                      />
                                    </div>
                                    <div className="flex-row gap-1" style={{ paddingBottom: '2px' }}>
                                      {CONF_OPTIONS.map((opt) => (
                                        <button
                                          key={opt.level}
                                          type="button"
                                          className={`conf-btn conf-btn-${opt.level}`}
                                          disabled={
                                            busyId === row.id || !isIsoDateInput(draft.reviewDate)
                                          }
                                          onClick={() =>
                                            void handleReview(row, opt.level, draft.reviewDate)
                                          }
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
                                        const hValue = historyDrafts[hKey] ?? h.date;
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
                                              onChange={(e) =>
                                                setHistoryDrafts((prev) => ({
                                                  ...prev,
                                                  [hKey]: e.target.value,
                                                }))
                                              }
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
                                              disabled={
                                                !hChanged ||
                                                !hValid ||
                                                busyId === `hist:${hKey}`
                                              }
                                              onClick={() => void handleSaveHistoryDate(row, hIdx)}
                                            >
                                              {busyId === `hist:${hKey}` ? 'Saving…' : 'Save'}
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
                        })()}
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
    </div>
  );
};
