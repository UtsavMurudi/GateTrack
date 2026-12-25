import React, { useEffect, useState } from 'react';
import type {
  ConfidenceLevel,
  EnrichedRevisionRow,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import { confidenceBadgeClass, normalizeMatchText as normMatch } from '@/utils/format';
import type { NotifyOptions } from '@/App';
import {
  SurfaceCard,
  FieldInput,
  FieldSelect,
  PanelFrame,
  StatusDot,
  ActionButton,
} from './ui';
import { Check, ChevronDown, Download, ExternalLink, Plus, Trash2, X } from 'lucide-react';

export interface RevisionViewProps {
  rows: EnrichedRevisionRow[];
  subjects: Subject[];
  today?: string;
  recallRevealEnabled?: boolean;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  onToggleRecallReveal?: (enabled: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function getFallbackLocalToday(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isIsoDateInput(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const dt = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

function confidenceBadge(conf: ConfidenceLevel) {
  const cls = `badge ${confidenceBadgeClass(conf)}`;
  if (conf === 'low') return { cls, led: 'red' as const, label: 'Low' };
  if (conf === 'medium') return { cls, led: 'amber' as const, label: 'Medium' };
  return { cls, led: 'olive' as const, label: 'High' };
}

function triggerDownload(text: string, filename: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const CONF_OPTIONS: ReadonlyArray<{
  level: ConfidenceLevel;
  label: string;
  fullLabel: string;
  title: string;
}> = [
  { level: 'low', label: 'Low', fullLabel: 'Low', title: 'Step back 1 stage' },
  { level: 'medium', label: 'Med', fullLabel: 'Medium', title: 'Repeat current stage' },
  { level: 'high', label: 'High', fullLabel: 'High', title: 'Advance 1 stage' },
];

function confidenceLabel(conf: ConfidenceLevel): string {
  if (conf === 'low') return 'Low';
  if (conf === 'medium') return 'Medium';
  return 'High';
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
  recallRevealEnabled = true,
  gateGrindSnapshot,
  onToggleRecallReveal,
  onRefresh,
  onNotify,
}) => {
  const effectiveToday = today && isIsoDateInput(today) ? today : getFallbackLocalToday();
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
  const [recallMode, setRecallMode] = useState(recallRevealEnabled);
  useEffect(() => {
    setRecallMode(recallRevealEnabled);
  }, [recallRevealEnabled]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [interleaved, setInterleaved] = useState<Array<{ subjectCode: string; chapterTitle: string; questionQuota: number; reason: string }> | null>(null);
  const revealRow = (id: string) =>
    setRevealedIds((prev) => new Set([...prev, id]));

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
              await api.post('/revision', {
                subjectId: row.subjectId,
                subjectName: row.subjectName,
                chapterTitle: row.chapterTitle,
                confidence: row.confidence,
                date: row.lastRevisedDate,
                completedDate: row.completedDate ?? row.lastRevisedDate,
                stageIndex: row.stageIndex,
              });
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
      const today = new Date().toISOString().slice(0, 10);
      triggerDownload(
        text,
        `gcc-revisions-${today}.${format}`,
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
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
          <span className={`badge ${dueCount > 0 ? 'badge-red' : 'badge-olive'}`}>
            {dueCount} DUE / {rows.length} TOTAL
          </span>
          <button
            type="button"
            className="btn-rect"
            onClick={() => void handleExport('csv')}
          >
            <Download size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
            Export CSV
          </button>
          <button
            type="button"
            className="btn-rect"
            onClick={() => void handleExport('tsv')}
          >
            Export TSV (Sheets)
          </button>
          <a
            href="/api/analysis/war-sheet"
            target="_blank"
            rel="noreferrer"
            className="btn-rect"
            style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
          >
            Final War Sheet
          </a>
          <button
            type="button"
            className="btn-rect"
            onClick={() => void loadInterleaved()}
          >
            Interleaved Drill
          </button>
        </div>
      </div>

      <div className="feedback-callout flex-between flex-wrap gap-3" style={{ padding: '14px 18px' }}>
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="font-mono-tech" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'inherit' }}>
            Retention Insights
          </span>
          <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit', opacity: 0.92 }}>
            FSRS-5/6 adaptive DSR scheduler · Low = Lapse Repair, Med = Hard, High = Good · Blank-sheet recall active.
          </span>
        </div>
        <div className="flex-row gap-3 font-mono-tech tabular-nums" style={{ fontSize: '12px', fontWeight: 700, color: 'inherit', alignItems: 'center' }}>
          <label className="flex-row gap-1" style={{ cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={recallMode}
              onChange={(e) => {
                const next = e.target.checked;
                setRecallMode(next);
                if (onToggleRecallReveal) void onToggleRecallReveal(next);
              }}
            />
            Recall reveal
          </label>
          <span>·</span>
          <span>{dueCount} due</span>
          <span>·</span>
          <span>{overdueCount} overdue</span>
          <span>·</span>
          <span>{highConfCount} high</span>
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

      {nextDueRow && (() => {
        const isRevealed = !recallMode || revealedIds.has(nextDueRow.id);
        return (
        <div className="stem-box flex-col gap-3">
          <div className="flex-between flex-wrap gap-2">
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <StatusDot color={nextDueRow.daysOverdue > 0 ? 'red' : 'amber'} pulse={nextDueRow.daysOverdue > 0} />
              <span className="section-label-muted" style={{ fontSize: '10px' }}>
                ACTIVE REVISION · {nextDueRow.subjectName}
              </span>
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              {nextDueRow.retrievabilityPct !== undefined && (
                <span className="badge badge-cobalt tabular-nums">
                  R {nextDueRow.retrievabilityPct}% · S {nextDueRow.fsrsStabilityDays ?? nextDueRow.intervalDays}d · D {nextDueRow.fsrsDifficulty ?? 5}
                </span>
              )}
              <span className="badge badge-neutral tabular-nums">
                {formatStageBadge(nextDueRow.stageIndex, nextDueRow.stageLabel)} · {nextDueRow.daysSinceRevision}d elapsed
                {nextDueRow.daysOverdue > 0 ? ` (+${nextDueRow.daysOverdue}d overdue)` : ''}
              </span>
            </div>
          </div>
          <div className="flex-between flex-wrap gap-3" style={{ alignItems: 'center' }}>
            <div className="flex-col gap-1" style={{ minWidth: 0, flex: 1 }}>
              <div className="font-mono-tech text-bright" style={{ fontSize: '18px', fontWeight: 700 }}>
                {nextDueRow.chapterTitle}
              </div>
              {!isRevealed ? (
                <div className="feedback-callout flex-between flex-wrap gap-2" style={{ marginTop: '6px', padding: '10px 14px' }}>
                  <span className="font-mono-tech" style={{ fontSize: '12px' }}>
                    Blank-sheet active recall: write key formulas &amp; concepts from memory before revealing hints.
                  </span>
                  <ActionButton size="sm" variant="primary" onClick={() => revealRow(nextDueRow.id)}>
                    Reveal Notes &amp; Grade
                  </ActionButton>
                </div>
              ) : (
                <>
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
                </>
              )}
              {isRevealed && (() => {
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
              {CONF_OPTIONS.filter((opt) => opt.level !== 'high').map((opt) => {
                const isSelected = nextDueRow.confidence === opt.level;
                const isPending =
                  pendingReview?.id === nextDueRow.id &&
                  pendingReview.confidence === opt.level;
                return (
                  <button
                    key={opt.level}
                    type="button"
                    className={`conf-btn conf-btn-${opt.level}${isSelected ? ' is-selected' : ''}${isPending ? ' is-pending' : ''}`}
                    aria-pressed={isSelected}
                    disabled={busyId === nextDueRow.id || !isRevealed}
                    onClick={() => void handleReview(nextDueRow, opt.level)}
                    title={opt.title}
                  >
                    {isSelected && <Check size={11} />}
                    {isPending ? 'Saving…' : opt.label}
                  </button>
                );
              })}
              <button
                type="button"
                className="btn-pop"
                aria-pressed={nextDueRow.confidence === 'high'}
                disabled={busyId === nextDueRow.id || !isRevealed}
                onClick={() => void handleReview(nextDueRow, 'high')}
                title="Grade Good (FSRS adaptive interval)"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                {pendingReview?.id === nextDueRow.id &&
                pendingReview.confidence === 'high' ? (
                  'Saving…'
                ) : (
                  <>
                    {nextDueRow.confidence === 'high' && <Check size={13} />}
                    Mark Good (FSRS)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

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
            <span className="section-label-muted">INTERVALS: 3 → 7 → 14 → 30 → 60 → 120 → 180 → 240 DAYS</span>
            <span className="section-label-muted">LOW: -1 STAGE · MED: REPEAT · HIGH: +1 STAGE</span>
          </div>
        }
      >
        <form onSubmit={(e) => void handleAdd(e)} className="flex-col gap-2">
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
                    <th>Days</th>
                    <th>Stage</th>
                    <th>Confidence</th>
                    <th>Method</th>
                    <th>Mark Revised</th>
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
                                return (
                                  <button
                                    key={opt.level}
                                    type="button"
                                    className={`conf-btn conf-btn-${opt.level}${isSelected ? ' is-selected' : ''}${isPending ? ' is-pending' : ''}`}
                                    aria-pressed={isSelected}
                                    disabled={busyId === row.id}
                                    onClick={() => void handleReview(row, opt.level)}
                                    title={opt.title}
                                  >
                                    {isSelected && <Check size={11} />}
                                    {opt.label}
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
  );
};
