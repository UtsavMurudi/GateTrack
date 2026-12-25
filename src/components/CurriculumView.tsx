import React, { useMemo, useState } from 'react';
import type {
  Chapter,
  DppItem,
  GateGrindProgressSnapshot,
  Lecture,
  OverallMasterySummary,
  PlannedTest,
  SourceKind,
  Subject,
} from '@shared/types';
import { readBoolPref, writeBoolPref } from '@/utils/theme';
import { api } from '@/utils/api';
import {
  ConfirmModal,
  SurfaceCard,
  FieldInput,
  PanelFrame,
  StatusDot,
  ActionButton,
  ProgressRing,
} from './ui';
import { SubjectRail, formatHoursInput, listsForSubject } from './curriculum/SubjectRail';
import { DppsPanel, type DppEditDraft } from './curriculum/DppsPanel';
import { PlannedTestsPanel, type TestEditDraft } from './curriculum/PlannedTestsPanel';
import { TargetHoursPanel } from './curriculum/TargetHoursPanel';
import {
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';

interface SourceDraft {
  kind: SourceKind;
  facultyName: string;
  programLabel: string;
  sourceUrl: string;
}

interface LectureEditDraft {
  title: string;
  minutes: string;
  plannedDate: string;
  notes: string;
}

export interface CurriculumViewProps {
  subjects: Subject[];
  mastery: OverallMasterySummary;
  activeSubjectIds: string[];
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  onRefresh: () => Promise<void>;
  onOpenSyncModal: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const CurriculumView: React.FC<CurriculumViewProps> = ({
  subjects,
  mastery,
  activeSubjectIds,
  gateGrindSnapshot,
  onRefresh,
  onOpenSyncModal,
  onNotify,
}) => {
  const activeOrder = useMemo(
    () => new Map(activeSubjectIds.map((id, idx) => [id, idx])),
    [activeSubjectIds]
  );

  const sortedSubjects = useMemo(() => {
    return [...subjects].sort((a, b) => {
      const ai = activeOrder.get(a.id);
      const bi = activeOrder.get(b.id);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return a.order - b.order;
    });
  }, [subjects, activeOrder]);

  const [selectedId, setSelectedId] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('gcc-selected-subject');
      if (saved && sortedSubjects.some((s) => s.id === saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return sortedSubjects[0]?.id ?? '';
  });
  const userPickedSubjectRef = React.useRef(false);
  const [chapterOpenOverrides, setChapterOpenOverrides] = useState<Record<string, boolean>>({});
  const [chapterQuery, setChapterQuery] = useState('');
  const [savedFlashId, setSavedFlashId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: React.ReactNode;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCode, setNewSubjectCode] = useState('');
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [lectureDrafts, setLectureDrafts] = useState<Record<string, { title: string; min: string }>>({});
  const [newDppTitle, setNewDppTitle] = useState('');
  const [newDppTag, setNewDppTag] = useState('');
  const [newDppMin, setNewDppMin] = useState('40');
  const [newDppQs, setNewDppQs] = useState('12');
  const [actualDrafts, setActualDrafts] = useState<Record<string, string>>({});
  const [dppActualDrafts, setDppActualDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [showProgress, setShowProgress] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-show-progress', true)
  );
  const [pendingOnly, setPendingOnly] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-pending-only', false)
  );
  const [tipDismissed, setTipDismissed] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-tip-dismissed', false)
  );
  const [sourceDraft, setSourceDraft] = useState<SourceDraft>({
    kind: 'batch',
    facultyName: '',
    programLabel: '',
    sourceUrl: '',
  });
  const [hourDrafts, setHourDrafts] = useState<Record<string, string>>({});
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [chapterTitleDraft, setChapterTitleDraft] = useState('');
  const [editingLectureId, setEditingLectureId] = useState<string | null>(null);
  const [lectureEditDraft, setLectureEditDraft] = useState<LectureEditDraft>({
    title: '',
    minutes: '90',
    plannedDate: '',
    notes: '',
  });
  const [editingDppId, setEditingDppId] = useState<string | null>(null);
  const [dppEditDraft, setDppEditDraft] = useState<DppEditDraft>({
    title: '',
    chapterTag: '',
    plannedDate: '',
    syllabus: '',
    estimatedMinutes: '45',
    questionCount: '',
    notes: '',
  });
  const [newDppDate, setNewDppDate] = useState('');
  const [newDppSyllabus, setNewDppSyllabus] = useState('');
  const [newTestTitle, setNewTestTitle] = useState('');
  const [newTestKind, setNewTestKind] = useState<PlannedTest['kind']>('weekly');
  const [newTestDate, setNewTestDate] = useState('');
  const [newTestSyllabus, setNewTestSyllabus] = useState('');
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [testEditDraft, setTestEditDraft] = useState<TestEditDraft>({
    title: '',
    kind: 'weekly',
    plannedDate: '',
    syllabus: '',
  });

  const toggleShowProgress = () => {
    setShowProgress((prev) => {
      const next = !prev;
      writeBoolPref('gcc-curriculum-show-progress', next);
      return next;
    });
  };

  const togglePendingOnly = () => {
    setPendingOnly((prev) => {
      const next = !prev;
      writeBoolPref('gcc-curriculum-pending-only', next);
      return next;
    });
  };

  const dismissTip = () => {
    setTipDismissed(true);
    writeBoolPref('gcc-curriculum-tip-dismissed', true);
  };

  React.useEffect(() => {
    if (sortedSubjects.length === 0) {
      if (selectedId) setSelectedId('');
      return;
    }
    const exists = sortedSubjects.some((s) => s.id === selectedId);
    if (!selectedId || !exists || (!userPickedSubjectRef.current && selectedId !== sortedSubjects[0].id)) {
      setSelectedId(sortedSubjects[0].id);
    }
  }, [sortedSubjects, selectedId]);

  const activeSubject = useMemo(
    () => sortedSubjects.find((s) => s.id === selectedId) ?? null,
    [sortedSubjects, selectedId]
  );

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

  const activeMastery = useMemo(
    () => mastery.subjects.find((m) => m.subjectId === selectedId) ?? null,
    [mastery, selectedId]
  );

  const planSectionsKey = (activeSubject?.planSections ?? [])
    .map((section) => `${section.id}:${section.targetHours}`)
    .join('|');

  React.useEffect(() => {
    setEditingChapterId(null);
    setEditingLectureId(null);
    setEditingDppId(null);
    setEditingTestId(null);
    setChapterOpenOverrides({});
  }, [selectedId]);

  React.useEffect(() => {
    const binding = activeSubject?.sourceBinding;
    setSourceDraft({
      kind: binding?.kind ?? 'batch',
      facultyName: binding?.facultyName ?? '',
      programLabel: binding?.programLabel ?? '',
      sourceUrl: binding?.sourceUrl ?? '',
    });
  }, [
    selectedId,
    activeSubject?.sourceBinding?.kind,
    activeSubject?.sourceBinding?.facultyName,
    activeSubject?.sourceBinding?.programLabel,
    activeSubject?.sourceBinding?.sourceUrl,
  ]);

  React.useEffect(() => {
    const next: Record<string, string> = {};
    for (const section of activeSubject?.planSections ?? []) {
      next[section.id] = formatHoursInput(section.targetHours);
    }
    setHourDrafts(next);
  }, [selectedId, planSectionsKey]);

  const handleSaveSource = async (kindOverride?: SourceKind) => {
    if (!activeSubject) return;
    const nextKind = kindOverride ?? sourceDraft.kind;
    setBusy(true);
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/source`, {
        kind: nextKind,
        facultyName: sourceDraft.facultyName.trim(),
        programLabel: sourceDraft.programLabel.trim(),
        sourceUrl: sourceDraft.sourceUrl.trim(),
      });
      setSourceDraft((prev) => ({ ...prev, kind: nextKind }));
      await onRefresh();
      onNotify(
        nextKind === 'khazana'
          ? `Source set to Khazana for ${activeSubject.name}. Content is preserved.`
          : `Source set to Current Batch for ${activeSubject.name}.`,
        nextKind === 'khazana' ? 'amber' : 'olive'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save source settings.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveHours = async () => {
    if (!activeSubject || !activeSubject.planSections) return;
    const sections = activeSubject.planSections.map((section) => ({
      id: section.id,
      label: section.label,
      targetHours: Number(hourDrafts[section.id] ?? section.targetHours),
    }));
    if (sections.some((section) => !Number.isFinite(section.targetHours) || section.targetHours < 0)) {
      onNotify('Target hours must be a non-negative number.', 'red');
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/plan`, { sections });
      await onRefresh();
      onNotify(`Saved target hours for ${activeSubject.name}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save target hours.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const flashSaved = (id: string) => {
    setSavedFlashId(id);
    window.setTimeout(() => {
      setSavedFlashId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  const selectSubject = (id: string) => {
    userPickedSubjectRef.current = true;
    setSelectedId(id);
    setHourDrafts({});
    setChapterQuery('');
    try {
      window.localStorage.setItem('gcc-selected-subject', id);
    } catch {
      // Ignore storage errors
    }
  };

  const handleRebalance = async () => {
    if (!activeSubject) return;
    const chapterById = new Map(activeSubject.chapters.map((chapter) => [chapter.id, chapter]));
    const sectionLectures = (activeSubject.planSections ?? []).flatMap((section) =>
      section.chapterIds.flatMap((chapterId) => chapterById.get(chapterId)?.lectures ?? [])
    );
    const incomplete = sectionLectures.filter((lecture) => !lecture.completed).length;
    setConfirmState({
      title: 'Rebalance Lecture Durations',
      confirmLabel: 'Rebalance Now',
      description: (
        <>
          Overwrite planned durations for <strong>{incomplete}</strong> incomplete lecture(s) across{' '}
          <strong>{activeSubject.planSections?.length ?? 0}</strong> section(s) to match target hours.
          Completed lectures stay fixed, and rebalanced durations become manual overrides protected from future PW sync.
        </>
      ),
      onConfirm: async () => {
        setConfirmState(null);
        setBusy(true);
        try {
          const res = await api.post<{ changedLectures: number }>(
            `/curriculum/subjects/${activeSubject.id}/rebalance`,
            { confirm: true }
          );
          await onRefresh();
          onNotify(
            res.changedLectures > 0
              ? `Rebalanced ${res.changedLectures} lecture duration(s) to exact target hours.`
              : 'All lecture durations already match target hours.',
            'olive'
          );
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to rebalance durations.', 'red');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleSaveChapterTitle = async (ch: Chapter) => {
    if (!activeSubject || !chapterTitleDraft.trim()) return;
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}`, {
        title: chapterTitleDraft.trim(),
      });
      setEditingChapterId(null);
      await onRefresh();
      onNotify('Chapter renamed.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update chapter.', 'red');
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
    if (!activeSubject || !lectureEditDraft.title.trim()) return;
    const minutes = Math.round(Number(lectureEditDraft.minutes));
    if (!Number.isFinite(minutes) || minutes < 5) {
      onNotify('Planned minutes must be at least 5.', 'red');
      return;
    }
    try {
      await api.patch(
        `/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}/lectures/${lec.id}`,
        {
          title: lectureEditDraft.title.trim(),
          durationMinutes: minutes,
          plannedDate: lectureEditDraft.plannedDate,
          notes: lectureEditDraft.notes,
        }
      );
      setEditingLectureId(null);
      await onRefresh();
      onNotify(`Updated "${lectureEditDraft.title.trim()}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update lecture.', 'red');
    }
  };

  const startEditDpp = (dpp: DppItem) => {
    setEditingDppId(dpp.id);
    setDppEditDraft({
      title: dpp.title,
      chapterTag: dpp.chapterTag ?? '',
      plannedDate: dpp.plannedDate ?? '',
      syllabus: dpp.syllabus ?? '',
      estimatedMinutes: String(dpp.estimatedMinutes),
      questionCount: dpp.questionCount !== undefined ? String(dpp.questionCount) : '',
      notes: dpp.notes ?? '',
    });
  };

  const handleSaveDppEdit = async (dpp: DppItem) => {
    if (!activeSubject || !dppEditDraft.title.trim()) return;
    const minutes = Math.round(Number(dppEditDraft.estimatedMinutes));
    if (!Number.isFinite(minutes) || minutes < 10) {
      onNotify('Estimated minutes must be at least 10.', 'red');
      return;
    }
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
        title: dppEditDraft.title.trim(),
        chapterTag: dppEditDraft.chapterTag.trim(),
        plannedDate: dppEditDraft.plannedDate,
        syllabus: dppEditDraft.syllabus.trim(),
        estimatedMinutes: minutes,
        questionCount:
          dppEditDraft.questionCount.trim() === ''
            ? undefined
            : Math.max(1, Math.round(Number(dppEditDraft.questionCount))),
        notes: dppEditDraft.notes,
      });
      setEditingDppId(null);
      await onRefresh();
      onNotify(`Updated DPP "${dppEditDraft.title.trim()}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update DPP metadata.', 'red');
    }
  };

  const handleAddPlannedTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSubject || !newTestTitle.trim() || !newTestDate) return;
    try {
      await api.post(`/curriculum/subjects/${activeSubject.id}/planned-tests`, {
        title: newTestTitle.trim(),
        kind: newTestKind,
        plannedDate: newTestDate,
        syllabus: newTestSyllabus.trim(),
      });
      setNewTestTitle('');
      setNewTestDate('');
      setNewTestSyllabus('');
      await onRefresh();
      onNotify('Planned test added.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add planned test.', 'red');
    }
  };

  const handleTogglePlannedTest = async (test: PlannedTest) => {
    if (!activeSubject) return;
    try {
      await api.patch(
        `/curriculum/subjects/${activeSubject.id}/planned-tests/${test.id}`,
        { completed: !test.completed }
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update test.', 'red');
    }
  };

  const startEditPlannedTest = (test: PlannedTest) => {
    setEditingTestId(test.id);
    setTestEditDraft({
      title: test.title,
      kind: test.kind,
      plannedDate: test.plannedDate,
      syllabus: test.syllabus,
    });
  };

  const handleSavePlannedTestEdit = async (test: PlannedTest) => {
    if (!activeSubject || !testEditDraft.title.trim() || !testEditDraft.plannedDate) return;
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/planned-tests/${test.id}`, {
        title: testEditDraft.title.trim(),
        kind: testEditDraft.kind,
        plannedDate: testEditDraft.plannedDate,
        syllabus: testEditDraft.syllabus.trim(),
      });
      setEditingTestId(null);
      await onRefresh();
      onNotify('Planned test updated.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update planned test.', 'red');
    }
  };

  const handleDeletePlannedTest = async (test: PlannedTest) => {
    if (!activeSubject) return;
    try {
      await api.delete(`/curriculum/subjects/${activeSubject.id}/planned-tests/${test.id}`);
      await onRefresh();
      onNotify(`Deleted planned test "${test.title}".`, 'amber');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete planned test.', 'red');
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim()) return;
    setBusy(true);
    try {
      const res = await api.post<{ subject: Subject }>('/curriculum/subjects', {
        name: newSubjectName.trim(),
        code: newSubjectCode.trim() || undefined,
      });
      setNewSubjectName('');
      setNewSubjectCode('');
      await onRefresh();
      setSelectedId(res.subject.id);
      onNotify(`Added subject ${res.subject.name}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add subject.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSubject = (subj: Subject) => {
    const lectureCount = subj.chapters.reduce((acc, ch) => acc + ch.lectures.length, 0);
    setConfirmState({
      title: `Delete "${subj.name}"?`,
      confirmLabel: 'Delete Subject',
      danger: true,
      description: (
        <>
          This removes <strong>{subj.chapters.length}</strong> chapter(s),{' '}
          <strong>{lectureCount}</strong> lecture(s), and <strong>{subj.dpps.length}</strong> DPP(s)
          from your workspace.
        </>
      ),
      onConfirm: async () => {
        setConfirmState(null);
        setBusy(true);
        try {
          await api.delete(`/curriculum/subjects/${subj.id}`);
          await onRefresh();
          onNotify(`Deleted subject ${subj.name}.`, 'amber');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to delete subject.', 'red');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSubject || !newChapterTitle.trim()) return;
    setBusy(true);
    try {
      await api.post(`/curriculum/subjects/${activeSubject.id}/chapters`, {
        title: newChapterTitle.trim(),
      });
      setNewChapterTitle('');
      await onRefresh();
      onNotify('Chapter added.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add chapter.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteChapter = (ch: Chapter) => {
    if (!activeSubject) return;
    setConfirmState({
      title: `Delete chapter "${ch.title}"?`,
      confirmLabel: 'Delete Chapter',
      danger: true,
      description: (
        <>
          This removes the chapter and its <strong>{ch.lectures.length}</strong> lecture(s) from{' '}
          <strong>{activeSubject.name}</strong>.
        </>
      ),
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await api.delete(`/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}`);
          await onRefresh();
          onNotify(`Removed chapter "${ch.title}".`, 'amber');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to remove chapter.', 'red');
        }
      },
    });
  };

  const handleAddLecture = async (ch: Chapter) => {
    if (!activeSubject) return;
    const draft = lectureDrafts[ch.id] ?? { title: '', min: '90' };
    if (!draft.title.trim()) return;
    try {
      await api.post(
        `/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}/lectures`,
        {
          title: draft.title.trim(),
          durationMinutes: Math.max(5, Number(draft.min) || 90),
        }
      );
      setLectureDrafts((prev) => ({ ...prev, [ch.id]: { title: '', min: '90' } }));
      await onRefresh();
      onNotify(`Added lecture "${draft.title.trim()}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add lecture.', 'red');
    }
  };

  const handleToggleLecture = async (ch: Chapter, lec: Lecture) => {
    if (!activeSubject) return;
    try {
      const res = await api.patch<{ lecture: Lecture; autoAddedRevision?: boolean }>(
        `/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}/lectures/${lec.id}`,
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
    }
  };

  const handleSaveActualMinutes = async (ch: Chapter, lec: Lecture) => {
    if (!activeSubject) return;
    const raw = actualDrafts[lec.id];
    if (raw === undefined) return;
    const clearDraft = () =>
      setActualDrafts((prev) => {
        if (!(lec.id in prev)) return prev;
        const next = { ...prev };
        delete next[lec.id];
        return next;
      });
    if (raw.trim() === '') {
      if (lec.actualMinutes === undefined) {
        clearDraft();
        return;
      }
      try {
        await api.patch(
          `/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}/lectures/${lec.id}`,
          { actualMinutes: null }
        );
        clearDraft();
        await onRefresh();
        onNotify(`Cleared actual minutes for "${lec.title}".`, 'cobalt');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to clear actual minutes.', 'red');
      }
      return;
    }
    const minutes = Math.max(1, Math.round(Number(raw)));
    if (!Number.isFinite(minutes)) {
      clearDraft();
      return;
    }
    try {
      await api.patch(
        `/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}/lectures/${lec.id}`,
        { actualMinutes: minutes }
      );
      clearDraft();
      flashSaved(lec.id);
      await onRefresh();
      onNotify(`Saved ${minutes}m actual for "${lec.title}".`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save actual minutes.', 'red');
    }
  };

  const handleSaveDppActualMinutes = async (dpp: DppItem) => {
    if (!activeSubject) return;
    const raw = dppActualDrafts[dpp.id];
    if (raw === undefined) return;
    const clearDraft = () =>
      setDppActualDrafts((prev) => {
        if (!(dpp.id in prev)) return prev;
        const next = { ...prev };
        delete next[dpp.id];
        return next;
      });
    if (raw.trim() === '') {
      if (dpp.actualMinutes === undefined) {
        clearDraft();
        return;
      }
      try {
        await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
          actualMinutes: null,
        });
        clearDraft();
        await onRefresh();
        onNotify(`Cleared actual minutes for "${dpp.title}".`, 'cobalt');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to clear DPP actual minutes.', 'red');
      }
      return;
    }
    const minutes = Math.max(1, Math.round(Number(raw)));
    if (!Number.isFinite(minutes)) {
      clearDraft();
      return;
    }
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
        actualMinutes: minutes,
      });
      clearDraft();
      flashSaved(dpp.id);
      await onRefresh();
      onNotify(`Saved ${minutes}m actual for "${dpp.title}".`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save DPP actual minutes.', 'red');
    }
  };

  const handleDeleteLecture = async (ch: Chapter, lec: Lecture) => {
    if (!activeSubject) return;
    try {
      await api.delete(
        `/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}/lectures/${lec.id}`
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete lecture.', 'red');
    }
  };

  const handleAddDpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSubject || !newDppTitle.trim()) return;
    try {
      await api.post(`/curriculum/subjects/${activeSubject.id}/dpps`, {
        title: newDppTitle.trim(),
        chapterTag: newDppTag.trim() || undefined,
        estimatedMinutes: Math.max(10, Number(newDppMin) || 40),
        questionCount: Math.max(0, Number(newDppQs) || 0) || undefined,
        plannedDate: newDppDate || undefined,
        syllabus: newDppSyllabus.trim() || undefined,
      });
      setNewDppTitle('');
      setNewDppTag('');
      setNewDppDate('');
      setNewDppSyllabus('');
      await onRefresh();
      onNotify('Subject DPP added.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add DPP.', 'red');
    }
  };

  const handleToggleDpp = async (dpp: DppItem) => {
    if (!activeSubject) return;
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
        completed: !dpp.completed,
      });
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update DPP.', 'red');
    }
  };

  const handleDeleteDpp = async (dpp: DppItem) => {
    if (!activeSubject) return;
    try {
      await api.delete(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete DPP.', 'red');
    }
  };

  const topSubjectMasteryPct = mastery.subjects.reduce(
    (max, m) => (Math.round(m.masteryPct) > max ? Math.round(m.masteryPct) : max),
    0
  );

  return (
    <div className="flex-col gap-4">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">SYLLABUS &amp; LECTURES</span>
          <h2 className="page-title-mono" style={{ margin: 0 }}>
            Syllabus
          </h2>
        </div>
        <div className="flex-row gap-2 flex-wrap" data-tour="curr-header-controls" style={{ alignItems: 'center' }}>
          <button
            type="button"
            className="declutter-chip"
            aria-pressed={showProgress}
            onClick={toggleShowProgress}
          >
            {showProgress && <Check size={11} />}
            Show progress
          </button>
          <button
            type="button"
            className="declutter-chip"
            aria-pressed={pendingOnly}
            onClick={togglePendingOnly}
          >
            {pendingOnly && <Check size={11} />}
            Pending only
          </button>
          <span className="badge badge-cobalt tabular-nums">
            {subjects.length} subjects · {Math.round(mastery.overallPct)}% overall mastery
          </span>
        </div>
      </div>

      {!tipDismissed && (
        <div className="feedback-callout flex-between flex-wrap gap-2" style={{ padding: '10px 14px' }}>
          <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit' }}>
            TIP: Checking off the final lecture of a chapter automatically enrolls it in your Revision Queue. Toggle <strong>Show progress</strong> off for a calmer topic tree.
          </span>
          <button
            type="button"
            className="tip-dismiss hit-expand"
            onClick={dismissTip}
          >
            Got it
          </button>
        </div>
      )}

      <section className="blueprint-panel flex-col gap-3" data-tour="curr-blueprint" style={{ padding: '20px' }}>
        <div className="flex-between flex-wrap gap-3">
          <div className="flex-col" style={{ gap: '3px' }}>
            <span className="font-mono-tech" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.82)' }}>
              Blueprint // Syllabus Mastery Overview
            </span>
            <strong className="font-mono-tech" style={{ fontSize: '20px', color: '#ffffff' }}>
              {activeSubject ? `${activeSubject.code} · ${activeSubject.name}` : 'All GATE Subjects'}
            </strong>
          </div>
          <div className="font-mono-tech tabular-nums" style={{ fontSize: '28px', fontWeight: 700, color: '#ffffff', lineHeight: 1 }}>
            {Math.round(activeMastery?.masteryPct ?? mastery.overallPct)}%
          </div>
        </div>

        <div className="grid-4" style={{ gap: '12px' }}>
          {[
            {
              label: 'Overall Mastery',
              pct: Math.round(activeMastery?.masteryPct ?? mastery.overallPct),
              isTop: true,
              meta: `${subjects.length} tracked`,
            },
            {
              label: 'Lectures',
              pct: Math.round(activeMastery?.lecturesPct ?? (mastery.lecturesTotal > 0 ? (mastery.lecturesDone / mastery.lecturesTotal) * 100 : 0)),
              isTop: false,
              meta: `${activeMastery?.lecturesDone ?? mastery.lecturesDone}/${activeMastery?.lecturesTotal ?? mastery.lecturesTotal}`,
            },
            {
              label: 'Subject DPPs',
              pct: Math.round(activeMastery?.dppsPct ?? (mastery.dppsTotal > 0 ? (mastery.dppsDone / mastery.dppsTotal) * 100 : 0)),
              isTop: false,
              meta: `${activeMastery?.dppsDone ?? mastery.dppsDone}/${activeMastery?.dppsTotal ?? mastery.dppsTotal}`,
            },
            {
              label: 'PYQs',
              pct: Math.round(activeMastery?.pyqPct ?? (mastery.pyqTarget > 0 ? (mastery.pyqSolved / mastery.pyqTarget) * 100 : 0)),
              isTop: false,
              meta: `${activeMastery?.pyqSolved ?? mastery.pyqSolved}/${activeMastery?.pyqTarget ?? mastery.pyqTarget}`,
            },
          ].map((stat) => (
            <div key={stat.label} className="flex-col" style={{ gap: '5px' }}>
              <div className="flex-between font-mono-tech tabular-nums" style={{ fontSize: '11px', color: '#ffffff' }}>
                <span style={{ opacity: 0.88 }}>{stat.label}</span>
                <strong>{stat.pct}%</strong>
              </div>
              {showProgress && (
                <div className="weightage-track" style={{ background: 'rgba(9, 9, 9, 0.35)' }}>
                  <div
                    className={`weightage-fill ${stat.isTop ? 'is-top' : ''}`}
                    style={{ transform: `scaleX(${Math.min(100, Math.max(0, stat.pct)) / 100})` }}
                  />
                </div>
              )}
              <span className="font-mono-tech tabular-nums" style={{ fontSize: '10px', color: 'rgba(255,255,255,0.78)' }}>
                {stat.meta}
              </span>
            </div>
          ))}
        </div>
      </section>

      <div className="bento-grid">
      <SubjectRail
        sortedSubjects={sortedSubjects}
        mastery={mastery}
        activeOrder={activeOrder}
        selectedId={selectedId}
        showProgress={showProgress}
        topSubjectMasteryPct={topSubjectMasteryPct}
        busy={busy}
        newSubjectName={newSubjectName}
        newSubjectCode={newSubjectCode}
        onNewSubjectNameChange={setNewSubjectName}
        onNewSubjectCodeChange={setNewSubjectCode}
        onSelectSubject={selectSubject}
        onAddSubject={(e) => void handleAddSubject(e)}
        onOpenSyncModal={onOpenSyncModal}
      />

      {/* Right pane: Subject Mastery Breakdown + Chapters/Lectures + Subject DPPs */}
      <div className="col-span-8 flex-col gap-4">
        {!activeSubject ? (
          <SurfaceCard code="CURRICULUM" title="Select a Subject" status="off">
            <PanelFrame padding="lg">
              <div className="ui-empty-state">
                <h3 className="ui-empty-title">No subject selected</h3>
                <p className="ui-empty-desc">
                  Add a PW subject on the left or run Sync Preview to import your chapters, lecture durations, and subject-level DPPs.
                </p>
              </div>
            </PanelFrame>
          </SurfaceCard>
        ) : (
          <>
            {/* Mastery Breakdown */}
            <div data-tour="curr-subject-header">
            <SurfaceCard
              code={`${activeSubject.code} // MASTERY TELEMETRY`}
              title={activeSubject.name}
              status={activeSubject.accent ?? 'olive'}
              headerRight={
                <div className="flex-row gap-2 flex-wrap">
                  {activeSubject.syllabusCheckpoints && (
                    <span className="badge badge-cobalt tabular-nums">
                      CP {activeSubject.syllabusCheckpoints.done}/{activeSubject.syllabusCheckpoints.total}
                    </span>
                  )}
                  {activeSubject.sourceBinding?.kind === 'khazana' && (
                    <span className="badge badge-amber">
                      <StatusDot color="amber" />
                      Khazana{activeSubject.sourceBinding.facultyName ? `: ${activeSubject.sourceBinding.facultyName}` : ''}
                    </span>
                  )}
                  <ActionButton
                    variant="danger"
                    size="sm"
                    onClick={() => void handleDeleteSubject(activeSubject)}
                  >
                    <Trash2 size={12} />
                    Delete Subject
                  </ActionButton>
                </div>
              }
            >
              <PanelFrame padding="md">
                <div className="grid-4">
                  <ProgressRing
                    percent={activeMastery?.masteryPct ?? 0}
                    color={activeSubject.accent ?? 'olive'}
                    size={76}
                    label="Overall Mastery"
                  />
                  <ProgressRing
                    percent={activeMastery?.lecturesPct ?? 0}
                    color="cobalt"
                    size={72}
                    label={`Lectures (${activeMastery?.lecturesDone ?? 0}/${activeMastery?.lecturesTotal ?? 0})`}
                  />
                  <ProgressRing
                    percent={activeMastery?.dppsPct ?? 0}
                    color="amber"
                    size={72}
                    label={`DPPs (${activeMastery?.dppsDone ?? 0}/${activeMastery?.dppsTotal ?? 0})`}
                  />
                  <ProgressRing
                    percent={activeMastery?.pyqPct ?? 0}
                    color="olive"
                    size={72}
                    label={`PYQs (${activeMastery?.pyqSolved ?? 0}/${activeMastery?.pyqTarget ?? 0})`}
                  />
                </div>
              </PanelFrame>
              {(() => {
                const sectionCount = activeSubject.planSections?.length ?? 0;
                const totalHours =
                  (activeSubject.planSections ?? []).reduce(
                    (sum, section) => sum + Number(section.targetHours || 0),
                    0
                  ) || (activeSubject.targetLectureMinutes ?? 0) / 60;
                const isKhazana = sourceDraft.kind === 'khazana';
                return (
                  <PanelFrame padding="sm" className="flex-col gap-2">
                    <div data-tour="curr-source-panel" className="flex-col gap-2">
                    <div className="flex-between flex-wrap gap-2">
                      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                        <span className="section-label-muted" style={{ fontSize: '10px' }}>
                          SOURCE
                        </span>
                        <span className={`badge ${isKhazana ? 'badge-amber' : 'badge-olive'}`}>
                          <StatusDot color={isKhazana ? 'amber' : 'olive'} />
                          {isKhazana ? 'Khazana' : 'Current Batch'}
                        </span>
                        {totalHours > 0 && (
                          <span className="badge badge-neutral tabular-nums">
                            <Clock size={10} />
                            {formatHoursInput(totalHours)}h target
                          </span>
                        )}
                        {sectionCount > 0 && (
                          <span className="badge badge-neutral">
                            {sectionCount} section{sectionCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      <div className="flex-row gap-1 flex-wrap">
                        <ActionButton
                          size="sm"
                          status={sourceDraft.kind === 'batch' ? 'olive' : 'off'}
                          disabled={busy || sourceDraft.kind === 'batch'}
                          onClick={() => void handleSaveSource('batch')}
                        >
                          Batch
                        </ActionButton>
                        <ActionButton
                          size="sm"
                          status={sourceDraft.kind === 'khazana' ? 'amber' : 'off'}
                          disabled={busy || sourceDraft.kind === 'khazana'}
                          onClick={() => void handleSaveSource('khazana')}
                        >
                          Khazana
                        </ActionButton>
                      </div>
                    </div>
                    <div className="grid-3" style={{ gap: '8px' }}>
                      <FieldInput
                        label="Faculty / Teacher"
                        placeholder={isKhazana ? 'e.g. Rahul Sir' : 'Batch faculty (optional)'}
                        value={sourceDraft.facultyName}
                        onChange={(e) =>
                          setSourceDraft((prev) => ({ ...prev, facultyName: e.target.value }))
                        }
                      />
                      <FieldInput
                        label="Program / Batch Label"
                        placeholder="e.g. Parakram 3.0 2027"
                        value={sourceDraft.programLabel}
                        onChange={(e) =>
                          setSourceDraft((prev) => ({ ...prev, programLabel: e.target.value }))
                        }
                      />
                      <FieldInput
                        label="Source URL"
                        placeholder="Optional link"
                        value={sourceDraft.sourceUrl}
                        onChange={(e) =>
                          setSourceDraft((prev) => ({ ...prev, sourceUrl: e.target.value }))
                        }
                      />
                    </div>
                    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                      <ActionButton
                        size="sm"
                        status="olive"
                        disabled={busy}
                        onClick={() => void handleSaveSource()}
                      >
                        <Save size={12} />
                        Save Source
                      </ActionButton>
                      <span className="font-mono-tech text-muted" style={{ fontSize: '10px' }}>
                        Batch / Khazana labels keep your existing chapters, lectures, and progress intact.
                      </span>
                    </div>
                    </div>
                  </PanelFrame>
                );
              })()}
              {(() => {
                const pinnedLists = listsForSubject(activeSubject, gateGrindSnapshot);
                if (pinnedLists.length === 0) return null;
                return (
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    <span className="section-label-muted" style={{ fontSize: '10px' }}>
                      SAVED LISTS:
                    </span>
                    {pinnedLists.map((list) =>
                      list.url ? (
                        <a
                          key={list.id}
                          href={list.url}
                          target="_blank"
                          rel="noreferrer"
                          className="badge badge-cobalt"
                          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          {list.name} ({list.itemCount})
                          <ExternalLink size={10} />
                        </a>
                      ) : (
                        <span key={list.id} className="badge badge-cobalt">
                          {list.name} ({list.itemCount})
                        </span>
                      )
                    )}
                  </div>
                );
              })()}
            </SurfaceCard>
            </div>

            {/* Chapters & Lectures */}
            <div data-tour="curr-chapters-card">
            <SurfaceCard
              code="CHAPTERS & LECTURES"
              title={`Chapters (${activeSubject.chapters.length})`}
              status="cobalt"
              headerRight={
                activeSubject.chapters.length > 0 ? (
                  <div className="flex-row gap-2">
                    <button
                      type="button"
                      className="btn-rect"
                      onClick={() => {
                        const allOpen = activeSubject.chapters.every((c) => isChapterExpanded(c));
                        const next: Record<string, boolean> = {};
                        for (const c of activeSubject.chapters) next[c.id] = !allOpen;
                        setChapterOpenOverrides(next);
                      }}
                    >
                      {activeSubject.chapters.every((c) => isChapterExpanded(c)) ? 'Collapse All' : 'Expand All'}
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
                  <ActionButton type="submit" size="sm" variant="primary" disabled={!newChapterTitle.trim()}>
                    <Plus size={13} />
                    Add Chapter
                  </ActionButton>
                </form>
              </div>

              <div className="flex-col gap-3">
                {activeSubject.chapters.length === 0 ? (
                  <PanelFrame padding="md">
                    <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                      No chapters yet. Add a chapter above.
                    </span>
                  </PanelFrame>
                ) : (
                  activeSubject.chapters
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
                            onClick={() => void handleDeleteChapter(ch)}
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
                                        disabled={!lectureEditDraft.title.trim()}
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
                                          setActualDrafts((prev) => ({
                                            ...prev,
                                            [lec.id]: e.target.value,
                                          }))
                                        }
                                        onBlur={() => void handleSaveActualMinutes(ch, lec)}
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
                                        onClick={() => startEditLecture(lec)}
                                        aria-label={`Edit lecture ${lec.title}`}
                                      >
                                        <Pencil size={11} />
                                      </ActionButton>
                                      <ActionButton
                                        variant="ghost"
                                        size="sm"
                                        className="hit-expand"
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
                            disabled={!draft.title.trim()}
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

              {activeSubject.archivedChapters && activeSubject.archivedChapters.length > 0 && (
                <details style={{ marginTop: '8px' }}>
                  <summary className="font-mono-tech text-muted" style={{ fontSize: '11px', cursor: 'pointer' }}>
                    Archived Faculty Chapters ({activeSubject.archivedChapters.length}) — excluded from Timetable & Mastery %
                  </summary>
                  <PanelFrame padding="sm" className="flex-col gap-2" style={{ marginTop: '8px' }}>
                    {activeSubject.archivedChapters.map((ch) => (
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

            <div data-tour="curr-dpps-panel">
            <DppsPanel
              subject={activeSubject}
              pendingOnly={pendingOnly}
              editingDppId={editingDppId}
              dppEditDraft={dppEditDraft}
              dppActualDrafts={dppActualDrafts}
              savedFlashId={savedFlashId}
              newDppTitle={newDppTitle}
              newDppTag={newDppTag}
              newDppDate={newDppDate}
              newDppMin={newDppMin}
              newDppQs={newDppQs}
              newDppSyllabus={newDppSyllabus}
              onSetEditingDppId={setEditingDppId}
              onChangeDppEditDraft={setDppEditDraft}
              onChangeDppActualDraft={(id, value) =>
                setDppActualDrafts((prev) => ({ ...prev, [id]: value }))
              }
              onStartEditDpp={startEditDpp}
              onSaveDppEdit={(dpp) => void handleSaveDppEdit(dpp)}
              onToggleDpp={(dpp) => void handleToggleDpp(dpp)}
              onSaveDppActualMinutes={(dpp) => void handleSaveDppActualMinutes(dpp)}
              onDeleteDpp={(dpp) => void handleDeleteDpp(dpp)}
              onNewDppTitleChange={setNewDppTitle}
              onNewDppTagChange={setNewDppTag}
              onNewDppDateChange={setNewDppDate}
              onNewDppMinChange={setNewDppMin}
              onNewDppQsChange={setNewDppQs}
              onNewDppSyllabusChange={setNewDppSyllabus}
              onAddDpp={(e) => void handleAddDpp(e)}
            />
            </div>

            <div data-tour="curr-tests-panel">
            <PlannedTestsPanel
              subject={activeSubject}
              editingTestId={editingTestId}
              testEditDraft={testEditDraft}
              newTestTitle={newTestTitle}
              newTestKind={newTestKind}
              newTestDate={newTestDate}
              newTestSyllabus={newTestSyllabus}
              onSetEditingTestId={setEditingTestId}
              onChangeTestEditDraft={setTestEditDraft}
              onStartEditTest={startEditPlannedTest}
              onSaveTestEdit={(test) => void handleSavePlannedTestEdit(test)}
              onToggleTest={(test) => void handleTogglePlannedTest(test)}
              onDeleteTest={(test) => void handleDeletePlannedTest(test)}
              onNewTestTitleChange={setNewTestTitle}
              onNewTestKindChange={setNewTestKind}
              onNewTestDateChange={setNewTestDate}
              onNewTestSyllabusChange={setNewTestSyllabus}
              onAddTest={(e) => void handleAddPlannedTest(e)}
            />
            </div>

            <div data-tour="curr-target-hours">
            <TargetHoursPanel
              subject={activeSubject}
              hourDrafts={hourDrafts}
              busy={busy}
              onChangeHourDraft={(sectionId, value) =>
                setHourDrafts((prev) => ({ ...prev, [sectionId]: value }))
              }
              onSaveHours={() => void handleSaveHours()}
              onRebalance={() => void handleRebalance()}
            />
            </div>
          </>
        )}
      </div>
      </div>
      <ConfirmModal
        open={confirmState !== null}
        onClose={() => setConfirmState(null)}
        title={confirmState?.title ?? 'Confirm'}
        description={confirmState?.description ?? ''}
        confirmLabel={confirmState?.confirmLabel ?? 'Confirm'}
        danger={confirmState?.danger}
        onConfirm={() => {
          if (confirmState) void confirmState.onConfirm();
        }}
      />
    </div>
  );
};
