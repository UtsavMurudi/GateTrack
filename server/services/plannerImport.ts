import type {
  AppDatabase,
  Chapter,
  DppItem,
  Lecture,
  PlannedTest,
  Subject,
  SubjectPlanSection,
} from '../types.js';
import { deriveSubjectCode, normalizeText } from './subjectMatch.js';

export interface PlannerFixtureLecture {
  title: string;
  plannedDate: string;
}

export interface PlannerFixtureChapter {
  title: string;
  lectures: PlannerFixtureLecture[];
}

export interface PlannerFixtureDpp {
  title: string;
  chapterTitle?: string;
  plannedDate: string;
  syllabus?: string;
  rawLabel?: string;
}

export interface PlannerFixtureTest {
  title: string;
  kind: 'weekly' | 'full_syllabus' | 'other';
  plannedDate: string;
  syllabus: string;
  chapterTitles?: string[];
  rawLabel?: string;
}

export interface PlannerFixtureSection {
  id: string;
  label: string;
  originTag?: string;
  targetHours: number;
  sourceFile?: string | null;
  chapters: PlannerFixtureChapter[];
  dpps: PlannerFixtureDpp[];
  tests: PlannerFixtureTest[];
}

export interface PlannerFixtureSubject {
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
  placeholder?: boolean;
  sections: PlannerFixtureSection[];
}

export interface PlannerFixture {
  version: number;
  source: string;
  notes?: string;
  totalTargetHours: number;
  subjects: PlannerFixtureSubject[];
}

export interface PlannerSectionSummary {
  id: string;
  label: string;
  targetHours: number;
  targetMinutes: number;
  allocatedMinutes: number;
  lectureCount: number;
  completedLectures: number;
  changedLectures: number;
}

export interface RebalanceResult {
  changedLectures: number;
  sections: PlannerSectionSummary[];
}

export interface PlannerImportSubjectSummary {
  subjectId: string;
  subjectName: string;
  createdSubject: boolean;
  addedChapters: number;
  addedLectures: number;
  addedDpps: number;
  addedPlannedTests: number;
  preservedLectures: number;
  targetHours: number;
  lectureCount: number;
}

export interface PlannerImportSummary {
  totalTargetHours: number;
  createdSubjects: number;
  addedChapters: number;
  addedLectures: number;
  addedDpps: number;
  addedPlannedTests: number;
  preservedLectures: number;
  subjects: PlannerImportSubjectSummary[];
}

export const MIN_LECTURE_MINUTES = 5;
export const PLANNER_PROGRAM_LABEL =
  'Parakram 2.0 GATE 2027 Batch C (English) - Computer Science';
const ACCENT_CYCLE = ['amber', 'olive', 'cobalt', 'red'] as const;

export function allocateEvenly(totalMinutes: number, count: number): number[] {
  if (!Number.isFinite(totalMinutes) || count <= 0) return [];
  const total = Math.max(0, Math.round(totalMinutes));
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function plannerId(sectionId: string, kind: string, ...parts: Array<string | number>): string {
  return `pwpl-${sectionId}-${kind}-${parts.join('-')}`;
}

export function plannerExternalId(
  sectionId: string,
  kind: string,
  ...parts: Array<string | number>
): string {
  return `pw-planner-2026:${sectionId}:${kind}:${parts.join(':')}`;
}

function findSectionHandler(
  subject: Subject,
  sectionId: string,
): { section: SubjectPlanSection | undefined; chapters: Chapter[] } {
  const sections = subject.planSections ?? [];
  const section = sections.find((item) => item.id === sectionId);
  const chapterMap = new Map(subject.chapters.map((chapter) => [chapter.id, chapter]));
  if (!section) return { section: undefined, chapters: [] };

  let chapters = [...new Set(section.chapterIds)]
    .map((chapterId) => chapterMap.get(chapterId))
    .filter((chapter): chapter is Chapter => Boolean(chapter));

  // A single-section subject (or a newly created section) falls back to all unassigned chapters.
  if (sections.length === 1 && chapters.length === 0 && subject.chapters.length > 0) {
    chapters = [...subject.chapters];
  }
  return { section, chapters };
}

export function getSectionChapters(subject: Subject, sectionId: string): Chapter[] {
  return findSectionHandler(subject, sectionId).chapters;
}

/**
 * Allocates each plan section's target hours evenly across its class sessions.
 * Completed lectures stay fixed; remaining minutes are spread across incomplete sessions.
 */
export function rebalanceSubjectDurations(
  subject: Subject,
  options?: { markOverride?: boolean; updateTimestamp?: boolean; preserveOverrides?: boolean },
): RebalanceResult {
  const sections = subject.planSections ?? [];
  const preserveOverrides = options?.preserveOverrides ?? !options?.markOverride;
  let changedLectures = 0;
  const summaries: PlannerSectionSummary[] = [];
  const nowIso = new Date().toISOString();

  for (const section of sections) {
    const { chapters } = findSectionHandler(subject, section.id);
    const lectures = chapters
      .slice()
      .sort((a, b) => a.order - b.order)
      .flatMap((chapter) => [...chapter.lectures].sort((a, b) => a.order - b.order));
    const completed = lectures.filter((lecture) => lecture.completed);
    const fixed = lectures.filter(
      (lecture) => lecture.completed || (preserveOverrides && lecture.durationOverride),
    );
    const adjustable = lectures.filter(
      (lecture) => !lecture.completed && !(preserveOverrides && lecture.durationOverride),
    );
    const rawTargetHours = Number(section.targetHours);
    if (!Number.isFinite(rawTargetHours) || rawTargetHours < 0) continue;
    const targetMinutes = Math.max(0, Math.round(rawTargetHours * 60));
    const fixedMinutes = fixed.reduce((sum, lecture) => sum + lecture.durationMinutes, 0);

    let sectionChanged = 0;
    if (adjustable.length > 0) {
      const remainingMinutes = Math.max(0, targetMinutes - fixedMinutes);
      const minimumNeeded = adjustable.length * MIN_LECTURE_MINUTES;
      const distributable = remainingMinutes >= minimumNeeded ? remainingMinutes : minimumNeeded;
      const allocation = allocateEvenly(distributable, adjustable.length);
      adjustable.forEach((lecture, index) => {
        const nextDuration = Math.max(MIN_LECTURE_MINUTES, allocation[index]);
        if (lecture.durationMinutes !== nextDuration) {
          lecture.durationMinutes = nextDuration;
          sectionChanged += 1;
          changedLectures += 1;
        }
        if (options?.markOverride) {
          lecture.durationOverride = true;
        }
      });
    }

    if (options?.updateTimestamp !== false) {
      section.lastRebalancedAt = nowIso;
    }

    const allocatedMinutes = lectures.reduce((sum, lecture) => sum + lecture.durationMinutes, 0);
    summaries.push({
      id: section.id,
      label: section.label,
      targetHours: Number(section.targetHours),
      targetMinutes,
      allocatedMinutes,
      lectureCount: lectures.length,
      completedLectures: completed.length,
      changedLectures: sectionChanged,
    });
  }

  return { changedLectures, sections: summaries };
}

export function getSubjectTargetMinutes(subject: Subject): number {
  return (subject.planSections ?? []).reduce((sum, section) => {
    const rawHours = Number(section.targetHours);
    return Number.isFinite(rawHours) && rawHours > 0 ? sum + Math.round(rawHours * 60) : sum;
  }, 0);
}

function ensureBatchBinding(subject: Subject): void {
  if (!subject.sourceBinding) {
    subject.sourceBinding = {
      kind: 'batch',
      programLabel: PLANNER_PROGRAM_LABEL,
      switchMode: 'merge_keep_progress',
    };
    return;
  }
  // Never overwrite a user's Khazana choice or custom metadata on re-import.
  if (subject.sourceBinding.kind === 'batch' && !subject.sourceBinding.programLabel) {
    subject.sourceBinding.programLabel = PLANNER_PROGRAM_LABEL;
  }
}

/**
 * Idempotent importer for the reviewed PW 2026 planner fixture.
 * Deterministic external IDs make repeated runs safe; existing progress, actual minutes,
 * notes, manual edits, and Khazana source metadata are preserved.
 */
export function importPwPlanners(
  db: AppDatabase,
  fixture: PlannerFixture,
): PlannerImportSummary {
  const summary: PlannerImportSummary = {
    totalTargetHours: fixture.totalTargetHours,
    createdSubjects: 0,
    addedChapters: 0,
    addedLectures: 0,
    addedDpps: 0,
    addedPlannedTests: 0,
    preservedLectures: 0,
    subjects: [],
  };

  for (const fSubject of fixture.subjects) {
    let subject =
      db.subjects.find((item) => item.id === fSubject.subjectId) ??
      db.subjects.find((item) => normalizeText(item.name) === normalizeText(fSubject.subjectName));
    const createdSubject = !subject;
    if (!subject) {
      subject = {
        id: fSubject.subjectId,
        code: (fSubject.subjectCode || deriveSubjectCode(fSubject.subjectName)).toUpperCase(),
        name: fSubject.subjectName,
        accent: ACCENT_CYCLE[db.subjects.length % ACCENT_CYCLE.length],
        order: db.subjects.length + 1,
        chapters: [],
        dpps: [],
        pyqTarget: 0,
        pyqSolved: 0,
        pyqLogs: [],
        source: 'import',
      };
      db.subjects.push(subject);
      summary.createdSubjects += 1;
    }

    ensureBatchBinding(subject);
    if (!Array.isArray(subject.plannedTests)) subject.plannedTests = [];
    const wasImported = Array.isArray(subject.planSections) && subject.planSections.length > 0;
    const sections: SubjectPlanSection[] = Array.isArray(subject.planSections)
      ? [...subject.planSections]
      : [];

    const subjectSummary: PlannerImportSubjectSummary = {
      subjectId: subject.id,
      subjectName: subject.name,
      createdSubject,
      addedChapters: 0,
      addedLectures: 0,
      addedDpps: 0,
      addedPlannedTests: 0,
      preservedLectures: 0,
      targetHours: 0,
      lectureCount: 0,
    };

    for (const fSection of fSubject.sections) {
      let section = sections.find((item) => item.id === fSection.id);
      if (!section) {
        section = {
          id: fSection.id,
          label: fSection.label,
          targetHours: fSection.targetHours,
          sourceFile: fSection.sourceFile ?? undefined,
          originTag: fSection.originTag,
          chapterIds: [],
        };
        sections.push(section);
      } else {
        if (!section.sourceFile && fSection.sourceFile) section.sourceFile = fSection.sourceFile;
        if (!section.originTag && fSection.originTag) section.originTag = fSection.originTag;
        if (!Array.isArray(section.chapterIds)) section.chapterIds = [];
      }

      for (let chapterIndex = 0; chapterIndex < fSection.chapters.length; chapterIndex += 1) {
        const fChapter = fSection.chapters[chapterIndex];
        const chapterExternalId = plannerExternalId(fSection.id, 'ch', chapterIndex + 1);
        let chapter =
          subject.chapters.find((item) => item.externalId === chapterExternalId) ??
          subject.chapters.find(
            (item) =>
              !item.externalId && normalizeText(item.title) === normalizeText(fChapter.title),
          );
        if (!chapter) {
          chapter = {
            id: plannerId(fSection.id, 'ch', chapterIndex + 1),
            subjectId: subject.id,
            title: fChapter.title,
            order: subject.chapters.length + 1,
            lectures: [],
            originTag: fSection.originTag,
            externalId: chapterExternalId,
          };
          subject.chapters.push(chapter);
          summary.addedChapters += 1;
          subjectSummary.addedChapters += 1;
        } else {
          if (!chapter.externalId) chapter.externalId = chapterExternalId;
          if (!chapter.originTag) chapter.originTag = fSection.originTag;
        }
        if (!section.chapterIds.includes(chapter.id)) section.chapterIds.push(chapter.id);

        for (let lectureIndex = 0; lectureIndex < fChapter.lectures.length; lectureIndex += 1) {
          const fLecture = fChapter.lectures[lectureIndex];
          const lectureExternalId = plannerExternalId(
            fSection.id,
            'lec',
            chapterIndex + 1,
            lectureIndex + 1,
          );
          let lecture = chapter.lectures.find((item) => item.externalId === lectureExternalId);
          if (!lecture) {
            lecture = chapter.lectures.find(
              (item) => !item.externalId && normalizeText(item.title) === normalizeText(fLecture.title),
            );
          }
          if (!lecture) {
            const created: Lecture = {
              id: plannerId(fSection.id, 'lec', chapterIndex + 1, lectureIndex + 1),
              title: fLecture.title,
              order: chapter.lectures.length + 1,
              durationMinutes: 90,
              completed: false,
              plannedDate: fLecture.plannedDate,
              originTag: fSection.originTag,
              source: 'import',
              externalId: lectureExternalId,
            };
            chapter.lectures.push(created);
            summary.addedLectures += 1;
            subjectSummary.addedLectures += 1;
          } else {
            if (!lecture.externalId) lecture.externalId = lectureExternalId;
            if (!lecture.plannedDate) lecture.plannedDate = fLecture.plannedDate;
            if (!lecture.originTag) lecture.originTag = fSection.originTag;
            summary.preservedLectures += 1;
            subjectSummary.preservedLectures += 1;
          }
        }
      }

      for (let dppIndex = 0; dppIndex < fSection.dpps.length; dppIndex += 1) {
        const fDpp = fSection.dpps[dppIndex];
        const dppExternalId = plannerExternalId(fSection.id, 'dpp', dppIndex + 1);
        let dpp = subject.dpps.find((item) => item.externalId === dppExternalId);
        if (!dpp) {
          dpp = subject.dpps.find(
            (item) =>
              !item.externalId &&
              normalizeText(item.title) === normalizeText(fDpp.title) &&
              item.plannedDate === fDpp.plannedDate,
          );
        }
        if (!dpp) {
          const created: DppItem = {
            id: plannerId(fSection.id, 'dpp', dppIndex + 1),
            subjectId: subject.id,
            chapterTag: fDpp.chapterTitle,
            title: fDpp.title,
            estimatedMinutes: db.settings.dppDefaultMinutes || 45,
            completed: false,
            source: 'import',
            externalId: dppExternalId,
            plannedDate: fDpp.plannedDate,
            syllabus: fDpp.syllabus,
            originTag: fSection.originTag,
          };
          subject.dpps.push(created);
          summary.addedDpps += 1;
          subjectSummary.addedDpps += 1;
        } else {
          if (!dpp.externalId) dpp.externalId = dppExternalId;
          if (!dpp.plannedDate) dpp.plannedDate = fDpp.plannedDate;
          if (!dpp.syllabus && fDpp.syllabus) dpp.syllabus = fDpp.syllabus;
          if (!dpp.chapterTag && fDpp.chapterTitle) dpp.chapterTag = fDpp.chapterTitle;
          if (!dpp.originTag) dpp.originTag = fSection.originTag;
        }
      }

      for (let testIndex = 0; testIndex < fSection.tests.length; testIndex += 1) {
        const fTest = fSection.tests[testIndex];
        const testExternalId = plannerExternalId(fSection.id, 'test', testIndex + 1);
        let test = subject.plannedTests!.find((item) => item.externalId === testExternalId);
        if (!test) {
          test = subject.plannedTests!.find(
            (item) =>
              !item.externalId &&
              normalizeText(item.title) === normalizeText(fTest.title) &&
              item.plannedDate === fTest.plannedDate,
          );
        }
        if (!test) {
          const created: PlannedTest = {
            id: plannerId(fSection.id, 'test', testIndex + 1),
            subjectId: subject.id,
            title: fTest.title,
            kind: fTest.kind,
            plannedDate: fTest.plannedDate,
            syllabus: fTest.syllabus,
            chapterTitles: fTest.chapterTitles,
            source: 'import',
            externalId: testExternalId,
          };
          subject.plannedTests!.push(created);
          summary.addedPlannedTests += 1;
          subjectSummary.addedPlannedTests += 1;
        } else if (!test.externalId) {
          test.externalId = testExternalId;
        }
      }
    }

    subject.planSections = sections;
    subject.targetLectureMinutes = getSubjectTargetMinutes(subject);

    if (!wasImported) {
      rebalanceSubjectDurations(subject, {
        markOverride: false,
        updateTimestamp: true,
        preserveOverrides: true,
      });
    }

    subjectSummary.targetHours =
      Math.round((sections.reduce((sum, section) => sum + Number(section.targetHours || 0), 0)) * 100) /
      100;
    subjectSummary.lectureCount = subject.chapters.reduce(
      (sum, chapter) => sum + chapter.lectures.length,
      0,
    );
    summary.subjects.push(subjectSummary);
  }

  return summary;
}
