import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  allocateEvenly,
  importPwPlanners,
  rebalanceSubjectDurations,
  type PlannerFixture,
} from '../server/services/plannerImport.js';
import { applyGateGrindSync } from '../server/services/syncDiff.js';
import type { Chapter, Lecture, Subject } from '../server/types.js';

const fixturePath = path.join(process.cwd(), 'server', 'fixtures', 'pwPlanners2026.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as PlannerFixture;

function allSections() {
  return fixture.subjects.flatMap((subject) =>
    subject.sections.map((section) => ({ subject, section })),
  );
}

function collectSectionLectures(subject: Subject, sectionId: string): Lecture[] {
  const section = subject.planSections?.find((item) => item.id === sectionId);
  assert.ok(section, `section ${sectionId} exists`);
  const chapterIds = new Set(section.chapterIds);
  return subject.chapters
    .filter((chapter) => chapterIds.has(chapter.id))
    .flatMap((chapter) => chapter.lectures);
}

test('reviewed PW planner fixture has exact 917h mapping, folded DM, aptitude-only placeholder, and no NO CLASS rows', () => {
  assert.equal(fixture.totalTargetHours, 917);
  assert.equal(fixture.subjects.length, 11);
  assert.equal(allSections().length, 13);

  const sections = allSections();
  assert.equal(sections.reduce((sum, { section }) => sum + section.targetHours, 0), 917);
  assert.equal(
    sections.reduce(
      (sum, { section }) => sum + section.chapters.reduce((n, ch) => n + ch.lectures.length, 0),
      0,
    ),
    465,
  );
  assert.equal(sections.reduce((sum, { section }) => sum + section.dpps.length, 0), 90);
  assert.equal(sections.reduce((sum, { section }) => sum + section.tests.length, 0), 63);

  const em = fixture.subjects.find((subject) => subject.subjectId === 'gg-cs-em');
  assert.ok(em);
  assert.deepEqual(
    em!.sections.map((section) => [section.id, section.targetHours]),
    [
      ['engineering-mathematics', 70],
      ['discrete-mathematics', 92],
    ],
  );
  const emLectures = em!.sections[0].chapters.flatMap((chapter) => chapter.lectures);
  assert.equal(emLectures.length, 76);
  assert.equal(new Set(emLectures.map((lecture) => lecture.plannedDate)).size, 61); // two sessions/day retained
  assert.equal(em!.sections[1].chapters.flatMap((chapter) => chapter.lectures).length, 45);

  const pds = fixture.subjects.find((subject) => subject.subjectId === 'gg-cs-pds');
  assert.deepEqual(
    pds!.sections.map((section) => [section.id, section.targetHours]),
    [
      ['c-programming', 41],
      ['data-structures', 45],
    ],
  );

  const aptitude = fixture.subjects.find((subject) => subject.subjectId === 'pw-ae');
  assert.ok(aptitude);
  assert.equal(aptitude!.subjectName, 'Aptitude');
  assert.equal(aptitude!.sections.length, 1);
  assert.equal(aptitude!.sections[0].targetHours, 90);
  assert.equal(aptitude!.sections[0].chapters.length, 0);

  for (const { section } of sections) {
    for (const chapter of section.chapters) {
      assert.doesNotMatch(chapter.title, /no class/i);
      for (const lecture of chapter.lectures) {
        assert.doesNotMatch(lecture.title, /no class/i);
        assert.match(lecture.plannedDate, /^\d{4}-\d{2}-\d{2}$/);
      }
    }
    const weeklyTitles = section.tests.filter((t) => t.kind === 'weekly').map((t) => t.title);
    assert.equal(new Set(weeklyTitles).size, weeklyTitles.length, `${section.label} test names unique`);
  }

  const cn = sections.find(({ section }) => section.id === 'computer-networks')!.section;
  assert.ok(cn.tests.some((t) => t.title === 'Weekly Test 12'));
  assert.ok(cn.tests.some((t) => t.kind === 'full_syllabus'));
});

test('allocateEvenly preserves exact minutes and spreads the remainder by one minute', () => {
  assert.deepEqual(allocateEvenly(4200, 76).reduce((sum, value) => sum + value, 0), 4200);
  const emAlloc = allocateEvenly(4200, 76);
  assert.equal(Math.max(...emAlloc) - Math.min(...emAlloc), 1);
  assert.equal(emAlloc.filter((value) => value === 56).length, 20);
  assert.deepEqual(allocateEvenly(100, 0), []);
});

test('importPwPlanners imports all sections with exact target hours, Batch binding, DPP/test metadata, and is idempotent', () => {
  const db = createEmptyDatabase('+0530');
  const first = importPwPlanners(db, fixture);
  assert.equal(first.createdSubjects, 11);
  assert.equal(first.addedLectures, 465);
  assert.equal(first.addedDpps, 90);
  assert.equal(first.addedPlannedTests, 63);
  assert.equal(db.subjects.length, 11);

  for (const { subject, section } of allSections()) {
    const imported = db.subjects.find((item) => item.id === subject.subjectId);
    assert.ok(imported, `subject ${subject.subjectId}`);
    assert.equal(imported!.sourceBinding?.kind, 'batch');
    const planSection = imported!.planSections?.find((item) => item.id === section.id);
    assert.ok(planSection);
    const lectures = collectSectionLectures(imported!, section.id);
    assert.equal(lectures.length, section.chapters.reduce((sum, ch) => sum + ch.lectures.length, 0));
    assert.ok(lectures.every((lecture) => !lecture.completed));
    if (lectures.length > 0) {
      const allocated = lectures.reduce((sum, lecture) => sum + lecture.durationMinutes, 0);
      assert.equal(allocated, section.targetHours * 60, `${section.label} exact allocation`);
      assert.ok(Math.max(...lectures.map((l) => l.durationMinutes)) - Math.min(...lectures.map((l) => l.durationMinutes)) <= 1);
      assert.ok(lectures.every((lecture) => Boolean(lecture.plannedDate)));
    }
  }

  const aptitude = db.subjects.find((subject) => subject.id === 'pw-ae')!;
  assert.equal(aptitude.name, 'Aptitude');
  assert.equal(aptitude.code, 'AE');
  assert.equal(aptitude.chapters.length, 0);
  assert.equal(aptitude.dpps.length, 0);
  assert.equal(aptitude.targetLectureMinutes, 90 * 60);
  assert.equal(aptitude.planSections?.[0].targetHours, 90);
  assert.equal(aptitude.plannedTests?.length, 0);

  const em = db.subjects.find((subject) => subject.id === 'gg-cs-em')!;
  assert.equal(em.targetLectureMinutes, 162 * 60);
  const emDpps = em.dpps.filter((dpp) => dpp.externalId?.includes(':engineering-mathematics:'));
  assert.equal(emDpps.length, 21);
  assert.ok(emDpps.every((dpp) => dpp.plannedDate && dpp.syllabus && dpp.originTag));
  assert.equal(db.gateGrindSnapshot, undefined);
  assert.equal(em.plannedTests?.length, 9); // 5 EM + 4 folded DM (including same-date Weekly Test 4s)
  assert.equal(
    em.plannedTests!.filter((t) => t.externalId?.includes(':engineering-mathematics:')).length,
    5,
  );
  assert.equal(
    em.plannedTests!.filter((t) => t.externalId?.includes(':discrete-mathematics:')).length,
    4,
  );
  assert.ok(em.plannedTests!.every((t) => t.plannedDate && t.syllabus.length > 0));

  const snapshot = JSON.stringify(db);
  const second = importPwPlanners(db, fixture);
  assert.equal(second.createdSubjects, 0);
  assert.equal(second.addedChapters, 0);
  assert.equal(second.addedLectures, 0);
  assert.equal(second.addedDpps, 0);
  assert.equal(second.addedPlannedTests, 0);
  assert.equal(second.preservedLectures, 465);
  assert.equal(db.subjects.length, 11);
  assert.equal(JSON.stringify(db), snapshot);
});

test('re-import preserves progress, manual duration override, edited hours, and Khazana source toggle', () => {
  const db = createEmptyDatabase('+0530');
  importPwPlanners(db, fixture);
  const em = db.subjects.find((subject) => subject.id === 'gg-cs-em')!;
  const lecture = em.chapters[0].lectures[0];
  lecture.completed = true;
  lecture.completedAt = '2026-12-24T00:00:00.000Z';
  lecture.actualMinutes = 67;
  lecture.notes = 'my notes';
  const secondLecture = em.chapters[0].lectures[1];
  secondLecture.durationMinutes = 45;
  secondLecture.durationOverride = true;
  em.planSections![0].targetHours = 75;
  em.sourceBinding = { kind: 'khazana', facultyName: 'Rahul Sir', switchMode: 'merge_keep_progress' };

  const rerun = importPwPlanners(db, fixture);
  assert.equal(rerun.addedLectures, 0);
  assert.equal(lecture.completed, true);
  assert.equal(lecture.actualMinutes, 67);
  assert.equal(lecture.notes, 'my notes');
  assert.equal(secondLecture.durationMinutes, 45);
  assert.equal(secondLecture.durationOverride, true);
  assert.equal(em.planSections![0].targetHours, 75);
  assert.equal(em.sourceBinding.kind, 'khazana');
  assert.equal(em.sourceBinding.facultyName, 'Rahul Sir');
});

test('rebalance updates incomplete lectures evenly, keeps completed fixed, and marks manual overrides', () => {
  const completed: Lecture = {
    id: 'l1',
    title: 'Done',
    order: 1,
    durationMinutes: 50,
    completed: true,
    completedAt: '2026-12-24T00:00:00.000Z',
  };
  const makePending = (id: string, order: number): Lecture => ({
    id,
    title: id,
    order,
    durationMinutes: 90,
    completed: false,
  });
  const chapter: Chapter = {
    id: 'c1',
    subjectId: 's1',
    title: 'Ch',
    order: 1,
    lectures: [completed, makePending('l2', 2), makePending('l3', 3), makePending('l4', 4)],
  };
  const subject: Subject = {
    id: 's1',
    code: 'S1',
    name: 'Subject',
    order: 1,
    chapters: [chapter],
    dpps: [],
    pyqTarget: 0,
    pyqSolved: 0,
    pyqLogs: [],
    planSections: [
      { id: 'sec', label: 'Sec', targetHours: 4, chapterIds: ['c1'] }, // 240 min total, 50 completed => 190 / 3
    ],
  };
  const result = rebalanceSubjectDurations(subject, { markOverride: true });
  assert.equal(result.changedLectures, 3);
  assert.equal(completed.durationMinutes, 50);
  assert.deepEqual(
    chapter.lectures.map((l) => l.durationMinutes),
    [50, 64, 63, 63],
  );
  assert.equal(chapter.lectures.reduce((sum, l) => sum + l.durationMinutes, 0), 240);
  assert.ok(chapter.lectures.slice(1).every((l) => l.durationOverride === true));
  assert.equal(completed.durationOverride, undefined);
});

test('planner re-import preserves manual lecture duration overrides, and GATE Grind sync cannot erase planned tests', () => {
  const db = createEmptyDatabase('+0530');
  importPwPlanners(db, fixture);
  const em = db.subjects.find((subject) => subject.id === 'gg-cs-em')!;
  const lecture = em.chapters[0].lectures[0];
  lecture.durationMinutes = 45;
  lecture.durationOverride = true;
  const plannedTestsBefore = JSON.stringify(em.plannedTests);
  const plannedTestCount = em.plannedTests!.length;

  importPwPlanners(db, fixture);
  assert.equal(lecture.durationMinutes, 45);
  assert.equal(lecture.actualMinutes, undefined);

  applyGateGrindSync(
    db,
    {
      source: 'gategrind',
      branch: 'CS-IT',
      routesScanned: ['/tests'],
      subjects: [{ name: 'Engineering Mathematics', pyqSolved: 99, pyqTotal: 321 }],
      tests: [
        {
          title: 'GATE Grind Full Mock 1',
          kind: 'regular_mock',
          score: 44,
          maxScore: 100,
          status: 'completed',
        },
      ],
      lists: [],
    },
    '2026-12-24',
  );

  assert.equal(em.plannedTests!.length, plannedTestCount);
  assert.equal(JSON.stringify(em.plannedTests), plannedTestsBefore);
  assert.equal(db.gateGrindSnapshot?.tests.length, 1);
  assert.equal(db.gateGrindSnapshot?.tests[0].title, 'GATE Grind Full Mock 1');
  assert.equal(em.pyqSolved, 99);
});

test('rebalanceSubjectDurations deduplicates duplicate chapterIds in a plan section', () => {
  const done: Lecture = { id: 'l-done', title: 'Done', order: 1, durationMinutes: 30, completed: true };
  const inc1: Lecture = { id: 'l-1', title: 'L1', order: 2, durationMinutes: 90, completed: false };
  const inc2: Lecture = { id: 'l-2', title: 'L2', order: 3, durationMinutes: 90, completed: false };
  const subject: Subject = {
    id: 's-dup',
    code: 'DUP',
    name: 'Dup Test',
    order: 1,
    chapters: [
      { id: 'ch-1', subjectId: 's-dup', title: 'Ch 1', order: 1, lectures: [done, inc1, inc2] },
    ],
    dpps: [],
    pyqTarget: 0,
    pyqSolved: 0,
    pyqLogs: [],
    planSections: [
      { id: 'sec-1', label: 'Sec 1', targetHours: 2.5, chapterIds: ['ch-1', 'ch-1'] }, // 150m - 30m = 120m -> 60m each
    ],
  };

  const result = rebalanceSubjectDurations(subject);
  assert.equal(result.sections[0].lectureCount, 3);
  assert.equal(result.sections[0].completedLectures, 1);
  assert.equal(done.durationMinutes, 30);
  assert.equal(inc1.durationMinutes, 60);
  assert.equal(inc2.durationMinutes, 60);
});
