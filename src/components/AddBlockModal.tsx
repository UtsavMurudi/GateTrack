import React, { useEffect, useMemo, useState } from 'react';
import type { EnrichedRevisionRow, PyqTestMode, ScheduledBlock, Subject } from '@shared/types';
import { api } from '@/utils/api';
import { FieldInput, FieldSelect, PanelFrame, ActionButton, Modal } from './ui';
import { testKindLabel } from './curriculum/SubjectRail';
import { Plus } from 'lucide-react';

interface PyqTestOption {
  id: string;
  title: string;
  mode: PyqTestMode;
  status: 'in_progress' | 'completed';
  durationMinutes: number;
  totalMarks: number;
  questionCount: number;
}

export interface AddBlockModalProps {
  open: boolean;
  date: string;
  subjects: Subject[];
  revisions: EnrichedRevisionRow[];
  existingBlocks?: ScheduledBlock[];
  onClose: () => void;
  onAdded: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

type PickerTab = 'lecture' | 'dpp' | 'test' | 'revision';

export const AddBlockModal: React.FC<AddBlockModalProps> = ({
  open,
  date,
  subjects,
  revisions,
  existingBlocks = [],
  onClose,
  onAdded,
  onNotify,
}) => {
  const [tab, setTab] = useState<PickerTab>('lecture');
  const [subjectId, setSubjectId] = useState<string>('');
  const [query, setQuery] = useState('');
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [pyqTests, setPyqTests] = useState<PyqTestOption[]>([]);

  useEffect(() => {
    if (!open || tab !== 'test') return;
    let cancelled = false;
    void api
      .get<{ tests: PyqTestOption[] }>('/pyq/tests')
      .then((res) => {
        if (!cancelled) {
          setPyqTests((res.tests ?? []).filter((t) => t.status === 'in_progress' && t.mode !== 'daily_15'));
        }
      })
      .catch(() => {
        if (!cancelled) setPyqTests([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  const pinnedKeys = useMemo(() => {
    const lectures = new Set<string>();
    const dpps = new Set<string>();
    const tests = new Set<string>();
    const pyqTestIds = new Set<string>();
    const pyqDailyDates = new Set<string>();
    const revs = new Set<string>();
    for (const b of existingBlocks) {
      if (b.lectureId) lectures.add(b.lectureId);
      if (b.dppId) dpps.add(b.dppId);
      if (b.testId) tests.add(b.testId);
      if (b.pyqTestId) pyqTestIds.add(b.pyqTestId);
      if (b.pyqDailyDate) pyqDailyDates.add(b.pyqDailyDate);
      if (b.revisionId) revs.add(b.revisionId);
    }
    return { lectures, dpps, tests, pyqTestIds, pyqDailyDates, revs };
  }, [existingBlocks]);

  const normQ = query.trim().toLowerCase();

  const lectureItems = useMemo(() => {
    const out: Array<{
      key: string;
      subjectId: string;
      subjectCode: string;
      chapterId: string;
      chapterTitle: string;
      lectureId: string;
      title: string;
      minutes: number;
    }> = [];
    for (const s of subjects) {
      if (subjectId && s.id !== subjectId) continue;
      for (const ch of s.chapters) {
        for (const lec of ch.lectures) {
          if (lec.completed) continue;
          if (
            normQ &&
            !lec.title.toLowerCase().includes(normQ) &&
            !ch.title.toLowerCase().includes(normQ) &&
            !s.name.toLowerCase().includes(normQ)
          ) {
            continue;
          }
          out.push({
            key: lec.id,
            subjectId: s.id,
            subjectCode: s.code,
            chapterId: ch.id,
            chapterTitle: ch.title,
            lectureId: lec.id,
            title: lec.title,
            minutes: lec.durationMinutes,
          });
        }
      }
    }
    return out.slice(0, 60);
  }, [subjects, subjectId, normQ]);

  const dppItems = useMemo(() => {
    const out: Array<{
      key: string;
      subjectId: string;
      subjectCode: string;
      chapterId?: string;
      dppId: string;
      title: string;
      chapterTag?: string;
      minutes: number;
    }> = [];
    for (const s of subjects) {
      if (subjectId && s.id !== subjectId) continue;
      for (const d of s.dpps) {
        if (d.completed) continue;
        if (
          normQ &&
          !d.title.toLowerCase().includes(normQ) &&
          !(d.chapterTag || '').toLowerCase().includes(normQ) &&
          !s.name.toLowerCase().includes(normQ)
        ) {
          continue;
        }
        out.push({
          key: d.id,
          subjectId: s.id,
          subjectCode: s.code,
          chapterId: d.chapterId,
          dppId: d.id,
          title: d.title,
          chapterTag: d.chapterTag,
          minutes: d.estimatedMinutes,
        });
      }
    }
    return out.slice(0, 60);
  }, [subjects, subjectId, normQ]);

  const testItems = useMemo(() => {
    const out: Array<{
      key: string;
      subjectId: string;
      subjectCode: string;
      testId: string;
      title: string;
      kind: 'weekly' | 'full_syllabus' | 'other';
      plannedDate: string;
      syllabus: string;
      minutes: number;
    }> = [];
    for (const s of subjects) {
      if (subjectId && s.id !== subjectId) continue;
      for (const t of s.plannedTests ?? []) {
        if (t.completed) continue;
        if (
          normQ &&
          !t.title.toLowerCase().includes(normQ) &&
          !(t.syllabus || '').toLowerCase().includes(normQ) &&
          !s.name.toLowerCase().includes(normQ)
        ) {
          continue;
        }
        out.push({
          key: t.id,
          subjectId: s.id,
          subjectCode: s.code,
          testId: t.id,
          title: t.title,
          kind: t.kind,
          plannedDate: t.plannedDate,
          syllabus: t.syllabus,
          minutes: t.estimatedMinutes || (t.kind === 'full_syllabus' ? 180 : t.kind === 'weekly' ? 90 : 60),
        });
      }
    }
    return out
      .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || a.title.localeCompare(b.title))
      .slice(0, 60);
  }, [subjects, subjectId, normQ]);

  const revisionItems = useMemo(() => {
    return revisions
      .filter((r) => {
        if (subjectId && r.subjectId !== subjectId) return false;
        if (
          normQ &&
          !r.chapterTitle.toLowerCase().includes(normQ) &&
          !r.subjectName.toLowerCase().includes(normQ)
        ) {
          return false;
        }
        return true;
      })
      .slice(0, 40);
  }, [revisions, subjectId, normQ]);

  const handleAdd = async (
    key: string,
    body: {
      type: PickerTab;
      subjectId: string;
      chapterId?: string;
      lectureId?: string;
      dppId?: string;
      revisionId?: string;
      testId?: string;
      pyqTestId?: string;
      pyqDailyDate?: string;
    },
    label: string,
  ) => {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      await api.post(`/timetable/days/${date}/blocks`, body);
      await onAdded();
      onNotify(`Pinned "${label}" to ${date}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add item.', 'red');
    } finally {
      setBusyKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      code={`ADD BLOCK · ${date}`}
      title={`Add Study Item to ${date}`}
      status="cobalt"
      width="lg"
    >
      <div className="flex-col gap-3">
        <div className="flex-between flex-wrap gap-2">
          <div className="seg" role="tablist" aria-label="Study item type">
            {(['lecture', 'dpp', 'test', 'revision'] as PickerTab[]).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
              >
                {t === 'lecture' ? 'Lectures' : t === 'dpp' ? 'DPPs' : t === 'test' ? 'Tests' : 'Revisions'}
              </button>
            ))}
          </div>
          <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
            Added items are pinned (locked) to {date}
          </span>
        </div>

        <div className="grid-2" style={{ gap: '10px' }}>
          <FieldSelect
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            aria-label="Filter by subject"
          >
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </FieldSelect>
          <FieldInput
            placeholder="Search title or chapter…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <PanelFrame padding="sm" className="flex-col gap-2" style={{ maxHeight: '360px', overflowY: 'auto' }}>
          {tab === 'lecture' &&
            (lectureItems.length === 0 ? (
              <div className="ui-empty-state" style={{ padding: '18px' }}>
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  No matching pending lectures.
                </span>
              </div>
            ) : (
              lectureItems.map((item) => {
                const isPinned = pinnedKeys.lectures.has(item.lectureId);
                return (
                <div key={item.key} className="ui-list-item flex-between gap-2">
                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <div className="ui-list-item-title">
                      {item.subjectCode} · {item.title}{' '}
                      {isPinned && <span className="badge badge-neutral" style={{ marginLeft: '4px' }}>Pinned</span>}
                    </div>
                    <div className="ui-list-item-meta tabular-nums">
                      {item.chapterTitle} · {item.minutes}m
                    </div>
                  </div>
                  <ActionButton
                    size="sm"
                    variant={isPinned ? 'default' : 'primary'}
                    status={isPinned ? undefined : 'olive'}
                    disabled={isPinned || busyKeys.has(item.key)}
                    onClick={() =>
                      void handleAdd(
                        item.key,
                        {
                          type: 'lecture',
                          subjectId: item.subjectId,
                          chapterId: item.chapterId,
                          lectureId: item.lectureId,
                        },
                        item.title,
                      )
                    }
                  >
                    {isPinned ? 'Added' : (
                      <>
                        <Plus size={12} />
                        Add
                      </>
                    )}
                  </ActionButton>
                </div>
                );
              })
            ))}

          {tab === 'dpp' &&
            (dppItems.length === 0 ? (
              <div className="ui-empty-state" style={{ padding: '18px' }}>
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  No matching pending DPPs.
                </span>
              </div>
            ) : (
              dppItems.map((item) => {
                const isPinned = pinnedKeys.dpps.has(item.dppId);
                return (
                <div key={item.key} className="ui-list-item flex-between gap-2">
                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <div className="ui-list-item-title">
                      {item.subjectCode} · {item.title}{' '}
                      {isPinned && <span className="badge badge-neutral" style={{ marginLeft: '4px' }}>Pinned</span>}
                    </div>
                    <div className="ui-list-item-meta tabular-nums">
                      {item.chapterTag || 'Subject DPP'} · {item.minutes}m
                    </div>
                  </div>
                  <ActionButton
                    size="sm"
                    variant={isPinned ? 'default' : 'primary'}
                    status={isPinned ? undefined : 'amber'}
                    disabled={isPinned || busyKeys.has(item.key)}
                    onClick={() =>
                      void handleAdd(
                        item.key,
                        {
                          type: 'dpp',
                          subjectId: item.subjectId,
                          chapterId: item.chapterId,
                          dppId: item.dppId,
                        },
                        item.title,
                      )
                    }
                  >
                    {isPinned ? 'Added' : (
                      <>
                        <Plus size={12} />
                        Add
                      </>
                    )}
                  </ActionButton>
                </div>
                );
              })
            ))}

          {tab === 'test' && (
            <>
              {(!normQ || 'daily 15 mcq challenge'.includes(normQ)) && (
                <div className="ui-list-item flex-between gap-2">
                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <div className="ui-list-item-title">
                      D15 · Daily 15 MCQ Challenge{' '}
                      {pinnedKeys.pyqDailyDates.has(date) && (
                        <span className="badge badge-neutral" style={{ marginLeft: '4px' }}>Pinned</span>
                      )}
                    </div>
                    <div className="ui-list-item-meta tabular-nums">
                      GATE Overflow · 5 GA + 6 Now + 4 Done keyed MCQs
                    </div>
                  </div>
                  <ActionButton
                    size="sm"
                    variant={pinnedKeys.pyqDailyDates.has(date) ? 'default' : 'primary'}
                    status={pinnedKeys.pyqDailyDates.has(date) ? undefined : 'olive'}
                    disabled={pinnedKeys.pyqDailyDates.has(date) || busyKeys.has(`daily:${date}`)}
                    onClick={() =>
                      void handleAdd(
                        `daily:${date}`,
                        {
                          type: 'test',
                          subjectId: subjects[0]?.id ?? 'pw-ae',
                          pyqDailyDate: date,
                        },
                        'Daily 15 MCQ Challenge',
                      )
                    }
                  >
                    {pinnedKeys.pyqDailyDates.has(date) ? 'Added' : (
                      <>
                        <Plus size={12} />
                        Add
                      </>
                    )}
                  </ActionButton>
                </div>
              )}

              {pyqTests
                .filter((pt) => !normQ || pt.title.toLowerCase().includes(normQ))
                .map((pt) => {
                  const isPinned = pinnedKeys.pyqTestIds.has(pt.id);
                  return (
                    <div key={pt.id} className="ui-list-item flex-between gap-2">
                      <div className="flex-1" style={{ minWidth: 0 }}>
                        <div className="ui-list-item-title">
                          PYQ · {pt.title}{' '}
                          {isPinned && <span className="badge badge-neutral" style={{ marginLeft: '4px' }}>Pinned</span>}
                        </div>
                        <div className="ui-list-item-meta tabular-nums">
                          {pt.mode.replace('_', ' ')} · {pt.questionCount} Qs · {pt.totalMarks} marks · {pt.durationMinutes}m
                        </div>
                      </div>
                      <ActionButton
                        size="sm"
                        variant={isPinned ? 'default' : 'primary'}
                        status={isPinned ? undefined : 'cobalt'}
                        disabled={isPinned || busyKeys.has(pt.id)}
                        onClick={() =>
                          void handleAdd(
                            pt.id,
                            {
                              type: 'test',
                              subjectId: subjects[0]?.id ?? 'pw-ae',
                              pyqTestId: pt.id,
                            },
                            pt.title,
                          )
                        }
                      >
                        {isPinned ? 'Added' : (
                          <>
                            <Plus size={12} />
                            Add
                          </>
                        )}
                      </ActionButton>
                    </div>
                  );
                })}

              {testItems.length === 0 && pyqTests.length === 0 && normQ && !'daily 15 mcq challenge'.includes(normQ) ? (
                <div className="ui-empty-state" style={{ padding: '18px' }}>
                  <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                    No matching pending tests. Add one in Curriculum → Planned Tests or start a draft in PYQ Grind.
                  </span>
                </div>
              ) : (
                testItems.map((item) => {
                  const isPinned = pinnedKeys.tests.has(item.testId);
                  return (
                    <div key={item.key} className="ui-list-item flex-between gap-2">
                      <div className="flex-1" style={{ minWidth: 0 }}>
                        <div className="ui-list-item-title">
                          {item.subjectCode} · {item.title}{' '}
                          {isPinned && <span className="badge badge-neutral" style={{ marginLeft: '4px' }}>Pinned</span>}
                        </div>
                        <div className="ui-list-item-meta tabular-nums">
                          {testKindLabel(item.kind)} · {item.plannedDate} · {item.minutes}m
                          {item.syllabus ? ` · ${item.syllabus}` : ''}
                        </div>
                      </div>
                      <ActionButton
                        size="sm"
                        variant={isPinned ? 'default' : 'primary'}
                        status={isPinned ? undefined : 'cobalt'}
                        disabled={isPinned || busyKeys.has(item.key)}
                        onClick={() =>
                          void handleAdd(
                            item.key,
                            {
                              type: 'test',
                              subjectId: item.subjectId,
                              testId: item.testId,
                            },
                            item.title,
                          )
                        }
                      >
                        {isPinned ? 'Added' : (
                          <>
                            <Plus size={12} />
                            Add
                          </>
                        )}
                      </ActionButton>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'revision' &&
            (revisionItems.length === 0 ? (
              <div className="ui-empty-state" style={{ padding: '18px' }}>
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  No matching revision items.
                </span>
              </div>
            ) : (
              revisionItems.map((rev) => {
                const isPinned = pinnedKeys.revs.has(rev.id);
                return (
                <div key={rev.id} className="ui-list-item flex-between gap-2">
                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <div className="ui-list-item-title">
                      {rev.subjectName} · {rev.chapterTitle}{' '}
                      {isPinned && <span className="badge badge-neutral" style={{ marginLeft: '4px' }}>Pinned</span>}
                    </div>
                    <div className="ui-list-item-meta tabular-nums">
                      {rev.stageLabel} · {rev.isDue ? 'DUE' : `Next: ${rev.nextDueDate}`}
                    </div>
                  </div>
                  <ActionButton
                    size="sm"
                    variant={isPinned ? 'default' : 'primary'}
                    status={isPinned ? undefined : 'cobalt'}
                    disabled={isPinned || busyKeys.has(rev.id)}
                    onClick={() =>
                      void handleAdd(
                        rev.id,
                        {
                          type: 'revision',
                          subjectId: rev.subjectId,
                          revisionId: rev.id,
                        },
                        `Revise: ${rev.chapterTitle}`,
                      )
                    }
                  >
                    {isPinned ? 'Added' : (
                      <>
                        <Plus size={12} />
                        Add
                      </>
                    )}
                  </ActionButton>
                </div>
                );
              })
            ))}
        </PanelFrame>

        {((tab === 'lecture' && lectureItems.length >= 60) ||
          (tab === 'dpp' && dppItems.length >= 60) ||
          (tab === 'test' && testItems.length >= 60) ||
          (tab === 'revision' && revisionItems.length >= 40)) && (
          <div className="font-mono-tech text-dim" style={{ fontSize: '11px', textAlign: 'right' }}>
            Showing first {tab === 'revision' ? 40 : 60} matches — filter by subject or refine search to narrow further.
          </div>
        )}
      </div>
    </Modal>
  );
};
