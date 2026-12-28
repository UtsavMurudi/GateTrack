import React from 'react';
import type { Chapter, Lecture, Subject } from '@shared/types';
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

export interface LectureEditDraft {
  title: string;
  minutes: string;
  plannedDate: string;
  notes: string;
}

export interface ChaptersPanelProps {
  subject: Subject;
  chapterQuery: string;
  newChapterTitle: string;
  pendingOnly: boolean;
  editingChapterId: string | null;
  chapterTitleDraft: string;
  editingLectureId: string | null;
  lectureEditDraft: LectureEditDraft;
  lectureDrafts: Record<string, { title: string; min: string }>;
  actualDrafts: Record<string, string>;
  savedFlashId: string | null;
  busyKeys?: Set<string>;
  isChapterExpanded: (ch: Chapter) => boolean;
  onChapterQueryChange: (value: string) => void;
  onNewChapterTitleChange: (value: string) => void;
  onAddChapter: (e: React.FormEvent) => void;
  onToggleAllChapters: () => void;
  onToggleChapter: (chapterId: string, currentExpanded: boolean) => void;
  onStartEditChapter: (ch: Chapter) => void;
  onCancelEditChapter: () => void;
  onChapterTitleDraftChange: (value: string) => void;
  onSaveChapterTitle: (ch: Chapter) => void;
  onDeleteChapter: (ch: Chapter) => void;
  onStartEditLecture: (lec: Lecture) => void;
  onCancelEditLecture: () => void;
  onChangeLectureEditDraft: React.Dispatch<React.SetStateAction<LectureEditDraft>>;
  onSaveLectureEdit: (ch: Chapter, lec: Lecture) => void;
  onToggleLecture: (ch: Chapter, lec: Lecture) => void;
  onChangeActualDraft: (lectureId: string, value: string) => void;
  onSaveActualMinutes: (ch: Chapter, lec: Lecture) => void;
  onDeleteLecture: (ch: Chapter, lec: Lecture) => void;
  onChangeLectureDraft: (chapterId: string, draft: { title: string; min: string }) => void;
  onAddLecture: (ch: Chapter) => void;
}

export const ChaptersPanel: React.FC<ChaptersPanelProps> = ({
  subject,
  chapterQuery,
  newChapterTitle,
  pendingOnly,
  editingChapterId,
  chapterTitleDraft,
  editingLectureId,
  lectureEditDraft,
  lectureDrafts,
  actualDrafts,
  savedFlashId,
  busyKeys,
  isChapterExpanded,
  onChapterQueryChange,
  onNewChapterTitleChange,
  onAddChapter,
  onToggleAllChapters,
  onToggleChapter,
  onStartEditChapter,
  onCancelEditChapter,
  onChapterTitleDraftChange,
  onSaveChapterTitle,
  onDeleteChapter,
  onStartEditLecture,
  onCancelEditLecture,
  onChangeLectureEditDraft,
  onSaveLectureEdit,
  onToggleLecture,
  onChangeActualDraft,
  onSaveActualMinutes,
  onDeleteLecture,
  onChangeLectureDraft,
  onAddLecture,
}) => {
  const allOpen = subject.chapters.every((c) => isChapterExpanded(c));

  return (
    <div data-tour="curr-chapters-card">
      <SurfaceCard
        code="CHAPTERS & LECTURES"
        title={`Chapters (${subject.chapters.length})`}
        status="cobalt"
        headerRight={
          subject.chapters.length > 0 ? (
            <div className="flex-row gap-2">
              <button
                type="button"
                className="btn-rect"
                onClick={onToggleAllChapters}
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
            onChange={(e) => onChapterQueryChange(e.target.value)}
            aria-label="Filter chapters or lectures"
          />
          <form onSubmit={onAddChapter} data-tour="curr-add-chapter" className="flex-row gap-2">
            <div className="flex-1" style={{ minWidth: '140px' }}>
              <FieldInput
                placeholder="Add chapter title (e.g. Memory Management)"
                value={newChapterTitle}
                onChange={(e) => onNewChapterTitleChange(e.target.value)}
              />
            </div>
            <ActionButton type="submit" size="sm" variant="primary" disabled={!newChapterTitle.trim()}>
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
                          onClick={() => onToggleChapter(ch.id, isExpanded)}
                          style={{ padding: '3px 6px' }}
                        >
                          <ChevronDown size={13} className="expand-chevron" />
                        </button>
                        <StatusDot color={isCompleted ? 'olive' : isStarted ? 'cobalt' : 'off'} />
                        {editingChapterId === ch.id ? (
                          <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
                            <input
                              className="field-input"
                              style={{ padding: '4px 6px', fontSize: '12px', minWidth: '180px' }}
                              value={chapterTitleDraft}
                              onChange={(e) => onChapterTitleDraftChange(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  onSaveChapterTitle(ch);
                                } else if (e.key === 'Escape') {
                                  onCancelEditChapter();
                                }
                              }}
                              autoFocus
                            />
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              disabled={!chapterTitleDraft.trim()}
                              onClick={() => onSaveChapterTitle(ch)}
                              aria-label={`Save chapter ${ch.title}`}
                            >
                              <Save size={12} />
                            </ActionButton>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              onClick={onCancelEditChapter}
                              aria-label="Cancel chapter rename"
                            >
                              <X size={12} />
                            </ActionButton>
                          </div>
                        ) : (
                          <>
                            <strong
                              style={{ fontSize: '13px', cursor: 'pointer' }}
                              onClick={() => onToggleChapter(ch.id, isExpanded)}
                            >
                              {ch.title}
                            </strong>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              className="hit-expand"
                              onClick={() => onStartEditChapter(ch)}
                              aria-label={`Edit chapter ${ch.title}`}
                            >
                              <Pencil size={11} />
                            </ActionButton>
                          </>
                        )}
                        <span className="badge badge-neutral">
                          {doneCount}/{ch.lectures.length} Lec
                        </span>
                        {ch.originTag && (
                          <span className="badge badge-amber">{ch.originTag}</span>
                        )}
                        {ch.autoAddedToRevision && (
                          <span className="badge badge-olive">In SR Queue</span>
                        )}
                      </div>
                      <ActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => onDeleteChapter(ch)}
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
                                    onChangeLectureEditDraft((prev) => ({ ...prev, title: e.target.value }))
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
                                      onChangeLectureEditDraft((prev) => ({ ...prev, minutes: e.target.value }))
                                    }
                                  />
                                  <FieldInput
                                    label="Planner ref date"
                                    type="date"
                                    value={lectureEditDraft.plannedDate}
                                    onChange={(e) =>
                                      onChangeLectureEditDraft((prev) => ({ ...prev, plannedDate: e.target.value }))
                                    }
                                  />
                                  <FieldInput
                                    label="Notes"
                                    placeholder="Optional notes"
                                    value={lectureEditDraft.notes}
                                    onChange={(e) =>
                                      onChangeLectureEditDraft((prev) => ({ ...prev, notes: e.target.value }))
                                    }
                                  />
                                </div>
                                <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                                  <ActionButton
                                    size="sm"
                                    status="olive"
                                    disabled={!lectureEditDraft.title.trim() || Boolean(busyKeys?.has(`lec:${lec.id}`))}
                                    onClick={() => onSaveLectureEdit(ch, lec)}
                                  >
                                    <Save size={12} />
                                    Save Lecture
                                  </ActionButton>
                                  <ActionButton
                                    size="sm"
                                    variant="ghost"
                                    onClick={onCancelEditLecture}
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
                                  disabled={Boolean(busyKeys?.has(`lec:${lec.id}`))}
                                  onClick={() => onToggleLecture(ch, lec)}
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
                                    onChange={(e) => onChangeActualDraft(lec.id, e.target.value)}
                                    onBlur={() => onSaveActualMinutes(ch, lec)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    title="Actual minutes watched"
                                  />
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    className="hit-expand"
                                    onClick={() => onStartEditLecture(lec)}
                                    aria-label={`Edit lecture ${lec.title}`}
                                  >
                                    <Pencil size={11} />
                                  </ActionButton>
                                  <ActionButton
                                    variant="ghost"
                                    size="sm"
                                    className="hit-expand"
                                    disabled={Boolean(busyKeys?.has(`lec:${lec.id}`))}
                                    onClick={() => onDeleteLecture(ch, lec)}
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
                              onChangeLectureDraft(ch.id, { ...draft, title: e.target.value })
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
                              onChangeLectureDraft(ch.id, { ...draft, min: e.target.value })
                            }
                          />
                        </div>
                        <ActionButton
                          size="sm"
                          disabled={!draft.title.trim() || Boolean(busyKeys?.has(`lec-add:${ch.id}`))}
                          onClick={() => onAddLecture(ch)}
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
