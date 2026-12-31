import React, { useEffect, useRef, useState } from 'react';
import type { Chapter, ChapterPyqStat, Lecture, Subject } from '@shared/types';
import { api } from '@/utils/api';
import { readBoolPref, writeBoolPref } from '@/utils/theme';
import { ActionButton, FieldInput, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import {
  CalendarDays,
  Check,
  ChevronDown,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';

interface LectureEditDraft {
  title: string;
  minutes: string;
  plannedDate: string;
  notes: string;
}

export interface ChaptersPanelProps {
  subject: Subject;
  pendingOnly: boolean;
  chapterPyqStats?: Record<string, ChapterPyqStat>;
  onPracticeChapter?: (subjectId: string, chapterId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
  onConfirmDeleteChapter: (ch: Chapter) => void;
}

export const ChaptersPanel: React.FC<ChaptersPanelProps> = ({
  subject,
  pendingOnly,
  chapterPyqStats,
  onPracticeChapter,
  onRefresh,
  onNotify,
  onConfirmDeleteChapter,
}) => {
  const [chapterOpenOverrides, setChapterOpenOverrides] = useState<Record<string, boolean>>({});
  const [chapterQuery, setChapterQuery] = useState('');
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [chapterTitleDraft, setChapterTitleDraft] = useState('');
  const [editingLectureId, setEditingLectureId] = useState<string | null>(null);
  const [lectureEditDraft, setLectureEditDraft] = useState<LectureEditDraft>({
    title: '',
    minutes: '90',
    plannedDate: '',
    notes: '',
  });
  const [lectureDrafts, setLectureDrafts] = useState<Record<string, { title: string; min: string }>>({});
  const [actualDrafts, setActualDrafts] = useState<Record<string, string>>({});
  const [savedFlashId, setSavedFlashId] = useState<string | null>(null);
  const [showBatchTags, setShowBatchTags] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-show-batch-tags', true)
  );
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const inFlightKeysRef = useRef<Set<string>>(new Set());

  const toggleShowBatchTags = () => {
    setShowBatchTags((prev) => {
      const next = !prev;
      writeBoolPref('gcc-curriculum-show-batch-tags', next);
      return next;
    });
  };

  useEffect(() => {
    setEditingChapterId(null);
    setEditingLectureId(null);
    setChapterOpenOverrides({});
    setChapterQuery('');
  }, [subject.id]);

  const startBusyKey = (key: string): boolean => {
    if (inFlightKeysRef.current.has(key)) return false;
    inFlightKeysRef.current.add(key);
    setBusyKeys(new Set(inFlightKeysRef.current));
    return true;
  };

  const endBusyKey = (key: string) => {
    inFlightKeysRef.current.delete(key);
    setBusyKeys(new Set(inFlightKeysRef.current));
  };

  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };
  }, []);

  const flashSaved = (id: string) => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    setSavedFlashId(id);
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setSavedFlashId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  const isChapterExpanded = (ch: Chapter): boolean => {
    const override = chapterOpenOverrides[ch.id];
    if (override !== undefined) return override;
    const doneCount = ch.lectures.filter((l) => l.completed).length;
    return ch.lectures.length > 0 && doneCount > 0 && doneCount < ch.lectures.length;
  };

  const toggleChapter = (chapterId: string, currentlyExpanded: boolean) => {
    setChapterOpenOverrides((prev) => ({
      ...prev,
      [chapterId]: !currentlyExpanded,
    }));
  };

  const handleToggleAllChapters = () => {
    const allOpenNow = subject.chapters.every((c) => isChapterExpanded(c));
    const next: Record<string, boolean> = {};
    for (const c of subject.chapters) next[c.id] = !allOpenNow;
    setChapterOpenOverrides(next);
  };

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChapterTitle.trim()) return;
    const key = 'ch-add';
    if (!startBusyKey(key)) return;
    try {
      await api.post(`/curriculum/subjects/${subject.id}/chapters`, {
        title: newChapterTitle.trim(),
      });
      setNewChapterTitle('');
      await onRefresh();
      onNotify('Chapter added.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add chapter.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleSaveChapterTitle = async (ch: Chapter) => {
    if (!chapterTitleDraft.trim()) return;
    const key = `ch:${ch.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.patch(`/curriculum/subjects/${subject.id}/chapters/${ch.id}`, {
        title: chapterTitleDraft.trim(),
      });
      setEditingChapterId((prev) => (prev === ch.id ? null : prev));
      await onRefresh();
      onNotify('Chapter renamed.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update chapter.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const startEditLecture = (lec: Lecture) => {
    setEditingLectureId(lec.id);
    setLectureEditDraft({
      title: lec.title,
      minutes: String(lec.durationMinutes),
      plannedDate: lec.plannedDate ?? '',
      notes: lec.notes ?? '',
    });
  };

  const handleSaveLectureEdit = async (ch: Chapter, lec: Lecture) => {
    if (!lectureEditDraft.title.trim()) return;
    const minutes = Math.round(Number(lectureEditDraft.minutes));
    if (!Number.isFinite(minutes) || minutes < 5) {
      onNotify('Planned minutes must be at least 5.', 'red');
      return;
    }
    const key = `lec:${lec.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.patch(
        `/curriculum/subjects/${subject.id}/chapters/${ch.id}/lectures/${lec.id}`,
        {
          title: lectureEditDraft.title.trim(),
          durationMinutes: minutes,
          plannedDate: lectureEditDraft.plannedDate,
          notes: lectureEditDraft.notes,
        }
      );
      setEditingLectureId((prev) => (prev === lec.id ? null : prev));
      await onRefresh();
      onNotify(`Updated "${lectureEditDraft.title.trim()}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update lecture.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleAddLecture = async (ch: Chapter) => {
    const draft = lectureDrafts[ch.id] ?? { title: '', min: '90' };
    if (!draft.title.trim()) return;
    const rawMin = draft.min.trim();
    const parsedMin = rawMin === '' ? 90 : Math.round(Number(rawMin));
    if (!Number.isFinite(parsedMin) || parsedMin < 5) {
      onNotify('Planned minutes must be at least 5.', 'red');
      return;
    }
    const key = `lec-add:${ch.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.post(
        `/curriculum/subjects/${subject.id}/chapters/${ch.id}/lectures`,
        {
          title: draft.title.trim(),
          durationMinutes: parsedMin,
        }
      );
      setLectureDrafts((prev) => ({ ...prev, [ch.id]: { title: '', min: '90' } }));
      await onRefresh();
      onNotify(`Added lecture "${draft.title.trim()}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add lecture.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleToggleLecture = async (ch: Chapter, lec: Lecture) => {
    const key = `lec:${lec.id}`;
    if (!startBusyKey(key)) return;
    try {
      const res = await api.patch<{ lecture: Lecture; autoAddedRevision?: boolean }>(
        `/curriculum/subjects/${subject.id}/chapters/${ch.id}/lectures/${lec.id}`,
        { completed: !lec.completed }
      );
      await onRefresh();
      if (res.autoAddedRevision) {
        onNotify(
          `Last lecture in "${ch.title}" done — auto-added to Spaced Repetition queue!`,
          'olive'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update lecture.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleSaveActualMinutes = async (ch: Chapter, lec: Lecture) => {
    const raw = actualDrafts[lec.id];
    if (raw === undefined) return;
    const clearDraft = () =>
      setActualDrafts((prev) => {
        if (!(lec.id in prev) || prev[lec.id] !== raw) return prev;
        const next = { ...prev };
        delete next[lec.id];
        return next;
      });
    const key = `lec:${lec.id}`;
    if (raw.trim() === '') {
      if (lec.actualMinutes === undefined) {
        clearDraft();
        return;
      }
      if (!startBusyKey(key)) return;
      try {
        await api.patch(
          `/curriculum/subjects/${subject.id}/chapters/${ch.id}/lectures/${lec.id}`,
          { actualMinutes: null }
        );
        clearDraft();
        await onRefresh();
        onNotify(`Cleared actual minutes for "${lec.title}".`, 'cobalt');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to clear actual minutes.', 'red');
      } finally {
        endBusyKey(key);
      }
      return;
    }
    const minutes = Math.round(Number(raw));
    if (!Number.isFinite(minutes) || minutes < 1) {
      onNotify('Actual minutes must be at least 1 (or leave blank to clear).', 'red');
      clearDraft();
      return;
    }
    if (!startBusyKey(key)) return;
    try {
      await api.patch(
        `/curriculum/subjects/${subject.id}/chapters/${ch.id}/lectures/${lec.id}`,
        { actualMinutes: minutes }
      );
      clearDraft();
      flashSaved(lec.id);
      await onRefresh();
      onNotify(`Saved ${minutes}m actual for "${lec.title}".`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save actual minutes.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleDeleteLecture = async (ch: Chapter, lec: Lecture) => {
    const key = `lec:${lec.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.delete(
        `/curriculum/subjects/${subject.id}/chapters/${ch.id}/lectures/${lec.id}`
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete lecture.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const allOpen = subject.chapters.every((c) => isChapterExpanded(c));
  const batchLabel = subject.sourceBinding?.programLabel?.trim() || '';

  return (
    <div data-tour="curr-chapters-card">
      <SurfaceCard
        code="CHAPTERS & LECTURES"
        title={`Chapters (${subject.chapters.length})`}
        status="cobalt"
        headerRight={
          subject.chapters.length > 0 ? (
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <button
                type="button"
                className="declutter-chip"
                aria-pressed={showBatchTags}
                onClick={toggleShowBatchTags}
              >
                {showBatchTags && <Check size={11} />}
                Batch tags
              </button>
              <button
                type="button"
                className="btn-rect"
                onClick={handleToggleAllChapters}
              >
                {allOpen ? 'Collapse All' : 'Expand All'}
              </button>
            </div>
          ) : undefined
        }
      >
        <div className="grid-2" style={{ gap: '8px', alignItems: 'end' }}>
          <FieldInput
            placeholder="Filter chapters or lectures…"
            value={chapterQuery}
            onChange={(e) => setChapterQuery(e.target.value)}
            aria-label="Filter chapters or lectures"
          />
          <form onSubmit={(e) => void handleAddChapter(e)} data-tour="curr-add-chapter" className="flex-row gap-2">
            <div className="flex-1" style={{ minWidth: '140px' }}>
              <FieldInput
                placeholder="Add chapter title (e.g. Memory Management)"
                value={newChapterTitle}
                onChange={(e) => setNewChapterTitle(e.target.value)}
              />
            </div>
            <ActionButton type="submit" size="sm" variant="primary" disabled={!newChapterTitle.trim() || busyKeys.has('ch-add')}>
              <Plus size={13} />
              Add Chapter
            </ActionButton>
          </form>
        </div>

        <div className="flex-col gap-3">
          {subject.chapters.length === 0 ? (
            <PanelFrame padding="md">
              <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                No chapters yet. Add a chapter above.
              </span>
            </PanelFrame>
          ) : (
            subject.chapters
              .filter((ch) => {
                const q = chapterQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  ch.title.toLowerCase().includes(q) ||
                  ch.lectures.some((l) => l.title.toLowerCase().includes(q))
                );
              })
              .map((ch) => {
                const draft = lectureDrafts[ch.id] ?? { title: '', min: '90' };
                const doneCount = ch.lectures.filter((l) => l.completed).length;
                const isCompleted = ch.lectures.length > 0 && doneCount === ch.lectures.length;
                const isStarted = doneCount > 0;
                const isExpanded = isChapterExpanded(ch);
                return (
                  <PanelFrame key={ch.id} padding="sm" className="flex-col gap-2 virtual-chapter-row">
                    <div className="flex-between flex-wrap gap-2">
                      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0, flex: 1 }}>
                        <button
                          type="button"
                          className="btn-expand hit-expand"
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} chapter ${ch.title}`}
                          onClick={() => toggleChapter(ch.id, isExpanded)}
                          style={{ padding: '3px 6px' }}
                        >
                          <ChevronDown size={13} className="expand-chevron" />
                        </button>
                        <StatusDot color={isCompleted ? 'olive' : isStarted ? 'cobalt' : 'off'} />
                        {editingChapterId === ch.id ? (
                          <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
                            <input
                              className="field-input"
                              aria-label="Chapter title"
                              style={{ padding: '4px 6px', fontSize: '12px', minWidth: '180px' }}
                              value={chapterTitleDraft}
                              onChange={(e) => setChapterTitleDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSaveChapterTitle(ch);
                                } else if (e.key === 'Escape') {
                                  setEditingChapterId(null);
                                }
                              }}
                              autoFocus
                            />
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              disabled={!chapterTitleDraft.trim()}
                              onClick={() => void handleSaveChapterTitle(ch)}
                              aria-label={`Save chapter ${ch.title}`}
                            >
                              <Save size={12} />
                            </ActionButton>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingChapterId(null)}
                              aria-label="Cancel chapter rename"
                            >
                              <X size={12} />
                            </ActionButton>
                          </div>
                        ) : (
                          <>
                            <strong
                              style={{ fontSize: '13px', cursor: 'pointer' }}
                              onClick={() => toggleChapter(ch.id, isExpanded)}
                            >
                              {ch.title}
                            </strong>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              className="hit-expand"
                              onClick={() => {
                                setEditingChapterId(ch.id);
                                setChapterTitleDraft(ch.title);
                              }}
                              aria-label={`Edit chapter ${ch.title}`}
                            >
                              <Pencil size={11} />
                            </ActionButton>
                          </>
                        )}
                        <span className="badge badge-neutral">
                          {doneCount}/{ch.lectures.length} Lec
                        </span>
                        {showBatchTags && batchLabel && (
                          <span
                            className="badge badge-amber"
                            title={batchLabel}
                            style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}
                          >
                            {batchLabel}
                          </span>
                        )}
                        {ch.autoAddedToRevision && (
                          <span className="badge badge-olive">In SR Queue</span>
                        )}
                        {(() => {
                          const stat = chapterPyqStats?.[ch.id];
                          if (!stat || stat.total === 0) return null;
                          return (
                            <>
                              {stat.phase === 'completed' && (
                                <span className="badge badge-olive">Completed</span>
                              )}
                              {stat.phase === 'completing_now' && (
                                <span className="badge badge-amber">Completing Now</span>
                              )}
                              <span className="badge badge-cobalt tabular-nums">
                                PYQ: {stat.solved}/{stat.total}
                                {stat.accuracyPct !== null ? ` · ${stat.accuracyPct}%` : ''}
                              </span>
                              {onPracticeChapter && (
                                <button
                                  type="button"
                                  className="declutter-chip"
                                  style={{ padding: '2px 8px', fontSize: '11px' }}
                                  onClick={() => onPracticeChapter(subject.id, ch.id)}
                                >
                                  Practice PYQs
                                </button>
                              )}
                            </>
                          );
                        })()}
                      </div>
                      <ActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => onConfirmDeleteChapter(ch)}
                        aria-label={`Delete chapter ${ch.title}`}
                      >
                        <Trash2 size={12} />
                      </ActionButton>
                    </div>

                    {isExpanded && ch.lectures.length > 0 && (() => {
                      const visibleLectures = pendingOnly
                        ? ch.lectures.filter((l) => !l.completed)
                        : ch.lectures;
                      if (visibleLectures.length === 0) {
                        return (
                          <span className="font-mono-tech text-olive" style={{ fontSize: '11px', padding: '4px 6px' }}>
                            All {ch.lectures.length} lecture(s) complete — hidden by Pending only.
                          </span>
                        );
                      }
                      return (
                        <div className="flex-col gap-1">
                          {visibleLectures.map((lec) =>
                            editingLectureId === lec.id ? (
                              <div
                                key={lec.id}
                                className="flex-col gap-2"
                                style={{
                                  padding: '8px 10px',
                                  border: '1px solid var(--border-subtle)',
                                  borderRadius: 'var(--radius-panel)',
                                }}
                              >
                                <FieldInput
                                  label="Lecture title"
                                  value={lectureEditDraft.title}
                                  onChange={(e) =>
                                    setLectureEditDraft((prev) => ({ ...prev, title: e.target.value }))
                                  }
                                />
                                <div className="grid-3" style={{ gap: '8px' }}>
                                  <FieldInput
                                    label="Planned min"
                                    type="number"
                                    min={5}
                                    max={600}
                                    value={lectureEditDraft.minutes}
                                    onChange={(e) =>
                                      setLectureEditDraft((prev) => ({ ...prev, minutes: e.target.value }))
                                    }
                                  />
                                  <FieldInput
                                    label="Planner ref date"
                                    type="date"
                                    value={lectureEditDraft.plannedDate}
                                    onChange={(e) =>
                                      setLectureEditDraft((prev) => ({ ...prev, plannedDate: e.target.value }))
                                    }
                                  />
                                  <FieldInput
                                    label="Notes"
                                    placeholder="Optional notes"
                                    value={lectureEditDraft.notes}
                                    onChange={(e) =>
                                      setLectureEditDraft((prev) => ({ ...prev, notes: e.target.value }))
                                    }
                                  />
                                </div>
                                <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                                  <ActionButton
                                    size="sm"
                                    status="olive"
                                    disabled={!lectureEditDraft.title.trim() || busyKeys.has(`lec:${lec.id}`)}
                                    onClick={() => void handleSaveLectureEdit(ch, lec)}
                                  >
                                    <Save size={12} />
                                    Save Lecture
                                  </ActionButton>
                                  <ActionButton
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setEditingLectureId(null)}
                                  >
                                    <X size={12} />
                                    Cancel
                                  </ActionButton>
                                  <span className="font-mono-tech text-muted" style={{ fontSize: '10px' }}>
                                    Manual minutes are protected from future PW sync. Planner date is reference only.
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div
                                key={lec.id}
                                className={`ui-list-item ${lec.completed ? 'ui-list-item-done' : ''}`}
                                style={{ padding: '8px 10px' }}
                              >
                                <button
                                  type="button"
                                  className={`ui-checkbox hit-expand ${lec.completed ? 'ui-checkbox-checked' : ''}`}
                                  aria-label={`Mark ${lec.title} ${lec.completed ? 'incomplete' : 'complete'}`}
                                  disabled={busyKeys.has(`lec:${lec.id}`)}
                                  onClick={() => void handleToggleLecture(ch, lec)}
                                >
                                  {lec.completed && <Check size={12} strokeWidth={3} className="check-morph" />}
                                </button>
                                <div className="flex-1" style={{ minWidth: 0 }}>
                                  <div className="ui-list-item-title">{lec.title}</div>
                                  <div className="ui-list-item-meta">
                                    {lec.durationMinutes}m planned
                                    {lec.durationOverride ? ' (manual)' : ''}
                                    {lec.actualMinutes !== undefined ? ` · ${lec.actualMinutes}m actual` : ''}
                                    {savedFlashId === lec.id && (
                                      <span className="text-olive" style={{ marginLeft: '6px', fontWeight: 700 }}>
                                        ✓ Saved
                                      </span>
                                    )}
                                    {lec.plannedDate ? (
                                      <>
                                        {' · '}
                                        <CalendarDays size={10} style={{ verticalAlign: '-1px' }} />{' '}
                                        {lec.plannedDate}
                                      </>
                                    ) : (
                                      ''
                                    )}
                                  </div>
                                </div>
                                <div className="flex-row gap-1">
                                  <input
                                    type="number"
                                    min={1}
                                    max={600}
                                    className="field-input"
                                    style={{ width: '68px', padding: '4px 6px', fontSize: '11px' }}
                                    placeholder={`${lec.durationMinutes}m`}
                                    value={actualDrafts[lec.id] ?? (lec.actualMinutes !== undefined ? String(lec.actualMinutes) : '')}
                                    onChange={(e) =>
                                      setActualDrafts((prev) => ({ ...prev, [lec.id]: e.target.value }))
                                    }
                                    onBlur={() => void handleSaveActualMinutes(ch, lec)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    title="Actual minutes watched"
                                    aria-label={`Actual minutes for ${lec.title}`}
                                  />
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    className="hit-expand"
                                    onClick={() => startEditLecture(lec)}
                                    aria-label={`Edit lecture ${lec.title}`}
                                  >
                                    <Pencil size={11} />
                                  </ActionButton>
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    className="hit-expand"
                                    disabled={busyKeys.has(`lec:${lec.id}`)}
                                    onClick={() => void handleDeleteLecture(ch, lec)}
                                    aria-label={`Delete lecture ${lec.title}`}
                                  >
                                    <Trash2 size={11} />
                                  </ActionButton>
                                </div>
                              </div>
                            )
                          )}
                        </div>
                      );
                    })()}

                    {isExpanded && (
                      <div className="flex-row gap-2 flex-wrap" style={{ paddingTop: '4px' }}>
                        <div className="flex-1" style={{ minWidth: '170px' }}>
                          <FieldInput
                            placeholder="New lecture title"
                            value={draft.title}
                            onChange={(e) =>
                              setLectureDrafts((prev) => ({
                                ...prev,
                                [ch.id]: { ...draft, title: e.target.value },
                              }))
                            }
                          />
                        </div>
                        <div style={{ width: '78px' }}>
                          <FieldInput
                            type="number"
                            min={5}
                            max={600}
                            placeholder="90"
                            value={draft.min}
                            onChange={(e) =>
                              setLectureDrafts((prev) => ({
                                ...prev,
                                [ch.id]: { ...draft, min: e.target.value },
                              }))
                            }
                          />
                        </div>
                        <ActionButton
                          size="sm"
                          disabled={!draft.title.trim() || busyKeys.has(`lec-add:${ch.id}`)}
                          onClick={() => void handleAddLecture(ch)}
                        >
                          <Plus size={12} />
                          Add Lec
                        </ActionButton>
                      </div>
                    )}
                  </PanelFrame>
                );
              })
          )}
        </div>

        {subject.archivedChapters && subject.archivedChapters.length > 0 && (
          <details style={{ marginTop: '8px' }}>
            <summary className="font-mono-tech text-muted" style={{ fontSize: '11px', cursor: 'pointer' }}>
              Archived Faculty Chapters ({subject.archivedChapters.length}) — excluded from Timetable &amp; Mastery %
            </summary>
            <PanelFrame padding="sm" className="flex-col gap-2" style={{ marginTop: '8px' }}>
              {subject.archivedChapters.map((ch) => (
                <div key={ch.id} className="ui-list-item">
                  <div className="flex-1">
                    <div className="ui-list-item-title">{ch.title}</div>
                    <div className="ui-list-item-meta">
                      {ch.originTag ?? 'Previous source'} · {ch.lectures.length} lecture(s)
                    </div>
                  </div>
                  <span className="badge badge-neutral">Archived</span>
                </div>
              ))}
            </PanelFrame>
          </details>
        )}
      </SurfaceCard>
    </div>
  );
};
