import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPapersFromQuestions,
  deriveMetadataFromTags,
  extractAnswersFromPageData,
  isLikelyGateOverflowPdf,
  normalizeTagFromUrl,
  parseAnswerKeyAndType,
  parseExamHeaderMeta,
  parsePdfDocumentPages,
} from '../server/services/pyqIndexer.js';
import type { PyqIndexWarning } from '../server/types.js';

test('parseAnswerKeyAndType recognizes MCQ, MSQ, NAT, and N/A', () => {
  assert.deepEqual(parseAnswerKeyAndType('B'), { answerKey: 'B', hasKey: true, questionType: 'MCQ' });
  assert.deepEqual(parseAnswerKeyAndType('C;A'), { answerKey: 'A;C', hasKey: true, questionType: 'MSQ' });
  assert.deepEqual(parseAnswerKeyAndType('50 : 50'), { answerKey: '50 : 50', hasKey: true, questionType: 'NAT' });
  assert.deepEqual(parseAnswerKeyAndType('42'), { answerKey: '42', hasKey: true, questionType: 'NAT' });
  assert.deepEqual(parseAnswerKeyAndType('N/A'), { hasKey: false, questionType: 'UNKNOWN' });
});

test('parseExamHeaderMeta parses year, branch, set, question number, and marks', () => {
  const m1 = parseExamHeaderMeta('Balls In Bins: GATE CSE 2022 Set 1 | Question: 22 | 2 Marks');
  assert.equal(m1.topicPrefix, 'Balls In Bins');
  assert.equal(m1.exam, 'GATE CSE');
  assert.equal(m1.examYear, 2022);
  assert.equal(m1.examSet, 'Set 1');
  assert.equal(m1.questionNumber, 22);
  assert.equal(m1.marks, 2);

  const m2 = parseExamHeaderMeta('Machine Learning: GATE DA 2025 | Question: 10');
  assert.equal(m2.exam, 'GATE DA');
  assert.equal(m2.examYear, 2025);
  assert.equal(m2.marks, 1);
});

test('parsePdfDocumentPages extracts multi-branch questions, answer keys by qid, links, and GA quarantine', () => {
  const warnings: PyqIndexWarning[] = [];
  const questions = parsePdfDocumentPages({
    pdfId: 'fetched-test',
    origin: 'fetched',
    outline: [
      { title: 'Table of Contents' },
      { title: '1 Machine Learning: Regression (10)' },
      { title: '2 General Aptitude: Verbal (5)' },
    ],
    pages: [
      {
        page: 1,
        width: 595,
        height: 842,
        items: [
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 750] },
          { str: 'Linear Regression: GATE DA 2024 | Question: 12 | 2 Marks', transform: [1, 0, 0, 1, 75, 750] },
          { str: 'Find the slope of OLS estimator.', transform: [1, 0, 0, 1, 75, 710] },
          { str: '1.1.2', transform: [1, 0, 0, 1, 50, 500] },
          { str: 'Regularization: GATE DA 2024 | Question: 13', transform: [1, 0, 0, 1, 75, 500] },
          { str: '2.1.1', transform: [1, 0, 0, 1, 50, 300] },
          { str: 'Digital Image Processing: GATE GA 2020 | Question: 1', transform: [1, 0, 0, 1, 75, 300] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/1001/gate-da-2024-q12', rect: [75, 745, 220, 760] },
          { subtype: 'Link', url: 'https://example.org/notes', rect: [75, 705, 180, 720] },
          { subtype: 'Link', url: 'javascript:alert(1)', rect: [75, 705, 100, 720] },
          { subtype: 'Link', url: 'https://gateoverflow.in/1002/gate-da-2024-q13', rect: [75, 495, 220, 510] },
          { subtype: 'Link', url: 'https://gateoverflow.in/1003/gate-ga-2020-q1', rect: [75, 295, 220, 310] },
        ],
      },
      {
        page: 2,
        width: 595,
        height: 842,
        items: [
          { str: 'B', transform: [1, 0, 0, 1, 113, 774] },
          { str: 'N/A', transform: [1, 0, 0, 1, 217, 774] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/1001#5551', rect: [112, 770, 122, 782] },
          { subtype: 'Link', url: 'https://gateoverflow.in/1002#5552', rect: [215, 770, 238, 782] },
        ],
      },
    ],
    warnings,
  });

  assert.equal(questions.length, 3);
  const q1 = questions.find((q) => q.id === 'go:1001')!;
  assert.equal(q1.answerKey, 'B');
  assert.equal(q1.hasKey, true);
  assert.equal(q1.questionType, 'MCQ');
  assert.equal(q1.marks, 2);
  assert.equal(q1.exam, 'GATE DA');
  assert.ok(q1.links.some((l) => l.kind === 'gateoverflow'));
  assert.ok(q1.links.some((l) => l.kind === 'answer' && l.url.endsWith('#5551')));
  assert.ok(q1.links.some((l) => l.kind === 'external' && l.url === 'https://example.org/notes'));
  assert.ok(!q1.links.some((l) => l.url.startsWith('javascript:')));

  const q2 = questions.find((q) => q.id === 'go:1002')!;
  assert.equal(q2.hasKey, false);

  const q3 = questions.find((q) => q.id === 'go:1003')!;
  assert.equal(q3.isQuarantinedGa, true);
  assert.equal(q3.gaCategory, 'quarantined');
});

test('extractAnswersFromPageData maps annotation rects to exact overlapping tokens', () => {
  const answers = extractAnswersFromPageData(
    [
      { str: 'A;C', transform: [1, 0, 0, 1, 113, 774] },
      { str: '50', transform: [1, 0, 0, 1, 217, 774] },
      { str: ':', transform: [1, 0, 0, 1, 230, 774] },
      { str: '50', transform: [1, 0, 0, 1, 238, 774] },
    ],
    [
      { subtype: 'Link', url: 'https://gateoverflow.in/9991#111', rect: [112, 770, 132, 782] },
      { subtype: 'Link', url: 'https://gateoverflow.in/9992#222', rect: [216, 770, 250, 782] },
    ],
  );
  assert.equal(answers.length, 2);
  assert.equal(answers[0].questionType, 'MSQ');
  assert.equal(answers[0].answerKey, 'A;C');
  assert.equal(answers[1].questionType, 'NAT');
  assert.equal(answers[1].answerKey, '50 : 50');
});

test('buildPapersFromQuestions groups full and partial papers accurately', () => {
  const makeQ = (i: number, year: number, marks: 1 | 2) => ({
    id: `go:${year * 100 + i}`,
    sourcePdfId: 'p1',
    sourcePriority: 'fetched' as const,
    subjectHint: 'OS',
    topicHint: 'Paging',
    topicSlug: 'os-paging',
    exam: 'GATE CSE',
    examYear: year,
    questionNumber: i,
    questionType: 'MCQ' as const,
    marks,
    hasKey: true,
    answerKey: 'A',
    segments: [],
    links: [],
  });
  const full65 = Array.from({ length: 65 }, (_, i) => makeQ(i + 1, 2024, i < 30 ? 1 : 2));
  const partial20 = Array.from({ length: 20 }, (_, i) => makeQ(i + 1, 1995, 2));
  const papers = buildPapersFromQuestions([...full65, ...partial20]);
  assert.equal(papers.length, 2);
  assert.equal(papers[0].examYear, 2024);
  assert.equal(papers[0].isPartial, false);
  assert.equal(papers[0].recommendedMinutes, 180);
  assert.equal(papers[1].examYear, 1995);
  assert.equal(papers[1].isPartial, true);
  assert.equal(papers[1].recommendedMinutes, Math.round(40 * 1.8));
});

test('isLikelyGateOverflowPdf skips syllabi, annotated notes, quizzes, and PW handouts', () => {
  assert.equal(isLikelyGateOverflowPdf('PYQs/Volume 1 Discrete Math, Engineering Math & Aptitude;.pdf'), true);
  assert.equal(isLikelyGateOverflowPdf('PYQs/(Same gate overflow pdf...) General Aptitude Question Bank .pdf'), true);
  assert.equal(isLikelyGateOverflowPdf('Books/GATE Overflow for GATE CSE pyqs.pdf'), true);
  assert.equal(isLikelyGateOverflowPdf('Syllabus/GATE _CS_2025_Syllabus.pdf'), false);
  assert.equal(isLikelyGateOverflowPdf('PW resources/DBMS/Annotated Notes - Lecture 8D - GATE PYQs.pdf'), false);
  assert.equal(isLikelyGateOverflowPdf('PW resources/DL/Combinational Ckts - PYQs.pdf'), false);
  assert.equal(isLikelyGateOverflowPdf('PW resources/DBMS/SQL - Complete Summary & GATE PYQs.pdf'), false);
});

test('parsePdfDocumentPages keeps questions on mixed question+answer-table pages and crops above answers', () => {
  const warnings: PyqIndexWarning[] = [];
  const answerAnnots = Array.from({ length: 10 }, (_, i) => ({
    subtype: 'Link',
    url: `https://gateoverflow.in/${5000 + i}#${9000 + i}`,
    rect: [110 + (i % 4) * 100, 300 - Math.floor(i / 4) * 20, 125 + (i % 4) * 100, 312 - Math.floor(i / 4) * 20],
  }));
  const answerItems = Array.from({ length: 10 }, (_, i) => ({
    str: i === 0 ? 'A' : 'B',
    transform: [1, 0, 0, 1, 112 + (i % 4) * 100, 302 - Math.floor(i / 4) * 20],
  }));
  const questions = parsePdfDocumentPages({
    pdfId: 'mixed',
    origin: 'local',
    outline: [{ title: '1 Operating System (10)' }],
    pages: [
      {
        page: 1,
        width: 595,
        height: 842,
        items: [
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 720] },
          { str: 'Paging: GATE CSE 2024 | Question: 1', transform: [1, 0, 0, 1, 80, 720] },
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 302] }, // answer row label on same Y as answerAnnots
          ...answerItems,
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/5000/gate-cse-2024-q1', rect: [80, 718, 280, 728] },
          ...answerAnnots,
        ],
      },
    ],
    warnings,
  });

  assert.equal(questions.length, 1);
  assert.equal(questions[0].id, 'go:5000');
  assert.equal(questions[0].answerKey, 'A');
  // Crop must end ABOVE the answer table (y=312+18=330 -> normalized ~0.608)
  assert.ok(questions[0].segments[0].yEnd < 0.65);
});

test('normalizeTagFromUrl decodes double-encoded tags and deduplicates casing', () => {
  assert.equal(normalizeTagFromUrl('https://gateoverflow.in/tag/set-theory%26algebra'), 'set-theory&algebra');
  assert.equal(normalizeTagFromUrl('https://gateoverflow.in/tag/Counting'), 'counting');
  assert.equal(normalizeTagFromUrl('https://gateoverflow.in/tag/Number+Relations'), 'number-relations');
  assert.equal(normalizeTagFromUrl('https://gateoverflow.in/tag/gatecse-2016-set2'), 'gatecse-2016-set2');
  assert.equal(normalizeTagFromUrl('https://example.org/tag/foo'), null);
});

test('deriveMetadataFromTags fixes marks, unkeyed type, descriptive, difficulty, set, and GA category', () => {
  const m = deriveMetadataFromTags([
    'two-marks',
    'numerical-answers',
    'difficult',
    'gatecse2025-set1',
    'quantitative-aptitude',
  ]);
  assert.equal(m.marks, 2);
  assert.equal(m.questionType, 'NAT');
  assert.equal(m.difficulty, 'difficult');
  assert.equal(m.exam, 'GATE CSE');
  assert.equal(m.examYear, 2025);
  assert.equal(m.examSet, 'Set 1');
  assert.equal(m.gaCategory, 'quantitative');
  assert.equal(m.isDescriptive, false);

  const desc = deriveMetadataFromTags(['descriptive', 'gate1988', 'multiple-selects']);
  assert.equal(desc.isDescriptive, true);
  assert.equal(desc.questionType, 'MSQ');
  assert.equal(desc.examYear, 1988);
  assert.equal(desc.difficulty, undefined); // never guessed!
});

test('parsePdfDocumentPages enriches questions from gateoverflow.in/tag/ annotations', () => {
  const warnings: PyqIndexWarning[] = [];
  const questions = parsePdfDocumentPages({
    pdfId: 'fetched-tags',
    origin: 'fetched',
    outline: [{ title: '1 Operating System: General (1)' }],
    pages: [
      {
        page: 1,
        width: 595,
        height: 842,
        items: [
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 750] },
          { str: 'CPU: GATE CSE 2016 | Question: 7', transform: [1, 0, 0, 1, 75, 750] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/2001/gate-cse-2016-q7', rect: [75, 745, 200, 760] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/two-marks', rect: [75, 720, 120, 735] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/numerical-answers', rect: [130, 720, 210, 735] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/gatecse-2016-set2', rect: [220, 720, 290, 735] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/Easy', rect: [300, 720, 340, 735] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/easy', rect: [345, 720, 385, 735] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/cpu-scheduling', rect: [390, 720, 470, 735] },
        ],
      },
    ],
    warnings,
  });

  assert.equal(questions.length, 1);
  const q = questions[0];
  assert.equal(q.marks, 2); // rescued from two-marks tag!
  assert.equal(q.questionType, 'NAT'); // rescued from numerical-answers tag!
  assert.equal(q.examSet, 'Set 2'); // rescued from gatecse-2016-set2 tag!
  assert.equal(q.difficulty, 'easy');
  assert.ok(q.tags?.includes('cpu-scheduling'));
  assert.equal(q.tags?.filter((t) => t === 'easy').length, 1); // deduped!
});

test('parsePdfDocumentPages handles compact 3-row answer tables and clamps multi-page trailing crop above answers', () => {
  const warnings: PyqIndexWarning[] = [];
  const questions = parsePdfDocumentPages({
    pdfId: 'compact-multipage',
    origin: 'local',
    outline: [{ title: '1 Algorithms (2)' }],
    pages: [
      {
        page: 1,
        width: 595,
        height: 842,
        items: [
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 740] },
          { str: 'DP: GATE CSE 2023 | Question: 5', transform: [1, 0, 0, 1, 80, 740] },
          { str: 'Question continues on page 2', transform: [1, 0, 0, 1, 80, 120] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/7001/gate-cse-2023-q5', rect: [80, 735, 260, 748] },
        ],
      },
      {
        page: 2,
        width: 595,
        height: 842,
        items: [
          { str: 'Options A B C D on top of page 2', transform: [1, 0, 0, 1, 80, 750] },
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 300] },
          { str: 'C', transform: [1, 0, 0, 1, 112, 300] },
          { str: '1.1.2', transform: [1, 0, 0, 1, 50, 280] },
          { str: 'A', transform: [1, 0, 0, 1, 112, 280] },
          { str: '1.1.3', transform: [1, 0, 0, 1, 50, 260] },
          { str: 'D', transform: [1, 0, 0, 1, 112, 260] },
          { str: '1.1.2', transform: [1, 0, 0, 1, 50, 120] },
          { str: 'Greedy: GATE CSE 2023 | Question: 6', transform: [1, 0, 0, 1, 80, 120] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/7001#9101', rect: [110, 298, 125, 310] },
          { subtype: 'Link', url: 'https://gateoverflow.in/7002#9102', rect: [110, 278, 125, 290] },
          { subtype: 'Link', url: 'https://gateoverflow.in/7003#9103', rect: [110, 258, 125, 270] },
          { subtype: 'Link', url: 'https://gateoverflow.in/7002/gate-cse-2023-q6', rect: [80, 115, 260, 128] },
        ],
      },
    ],
    warnings,
  });

  assert.equal(questions.length, 2);
  assert.equal(questions[0].answerKey, 'C');
  assert.equal(questions[0].segments.length, 2);
  // Second page trailing segment must be clamped strictly above the compact 3-row answer block (y=310+18=328 -> ~0.61)
  assert.ok(questions[0].segments[1].yEnd < 0.65);
});
