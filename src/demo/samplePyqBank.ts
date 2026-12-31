import type { PyqIndex, PyqIndexTopic, PyqPaperSummary, PyqQuestion, PyqQuestionType } from '@shared/types';

function buildDemoPapers(questions: PyqQuestion[]): PyqPaperSummary[] {
  const byKey = new Map<string, PyqQuestion[]>();
  for (const q of questions) {
    if (!q.examYear) continue;
    const key = `${q.exam} ${q.examYear}${q.examSet ? ` ${q.examSet}` : ''}`;
    const arr = byKey.get(key) ?? [];
    arr.push(q);
    byKey.set(key, arr);
  }
  const out: PyqPaperSummary[] = [];
  for (const [title, qs] of byKey.entries()) {
    if (qs.length < 10) continue;
    const totalMarks = qs.reduce((s, q) => s + q.marks, 0);
    out.push({
      id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      title,
      exam: qs[0].exam,
      examYear: qs[0].examYear!,
      examSet: qs[0].examSet,
      questionIds: qs.map((q) => q.id),
      totalQuestions: qs.length,
      totalMarks,
      keyedCount: qs.filter((q) => q.hasKey).length,
      recommendedMinutes: qs.length >= 50 ? 180 : Math.round(totalMarks * 1.8),
      isPartial: qs.length < 50,
    });
  }
  return out;
}

function buildDemoTopics(questions: PyqQuestion[]): PyqIndexTopic[] {
  const map = new Map<string, PyqIndexTopic>();
  for (const q of questions) {
    const existing = map.get(q.topicSlug);
    if (existing) {
      existing.count += 1;
      if (q.hasKey) existing.keyedCount += 1;
    } else {
      map.set(q.topicSlug, {
        slug: q.topicSlug,
        subjectHint: q.subjectHint,
        topicHint: q.topicHint,
        count: 1,
        keyedCount: q.hasKey ? 1 : 0,
      });
    }
  }
  return [...map.values()];
}

const SAMPLE_PROMPTS: Array<{
  id: string;
  subjectHint: string;
  topicHint: string;
  exam: string;
  examYear: number;
  examSet?: string;
  questionType: PyqQuestionType;
  marks: 1 | 2;
  answerKey?: string;
  hasKey: boolean;
  previewText: string;
  qid: string;
}> = [
  {
    id: 'go:420101',
    qid: '420101',
    subjectHint: 'Operating System',
    topicHint: 'CPU Scheduling',
    exam: 'GATE CSE',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'MCQ',
    marks: 2,
    answerKey: 'B',
    hasKey: true,
    previewText: 'Consider three processes P1, P2, P3 arriving at t=0 with burst times 6, 8, 4 under Round Robin (quantum=2). What is the average waiting time?',
  },
  {
    id: 'go:420102',
    qid: '420102',
    subjectHint: 'Operating System',
    topicHint: 'Memory Management',
    exam: 'GATE CSE',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'NAT',
    marks: 2,
    answerKey: '1.2 : 1.3',
    hasKey: true,
    previewText: 'A paging system has TLB hit ratio 80%, TLB lookup 10ns, memory access 100ns. Compute the effective memory access time (in 100ns units).',
  },
  {
    id: 'go:420103',
    qid: '420103',
    subjectHint: 'Databases',
    topicHint: 'Transactions and Concurrency Control',
    exam: 'GATE CSE',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'MSQ',
    marks: 2,
    answerKey: 'A;C',
    hasKey: true,
    previewText: 'Which of the following statements about conflict serializability and strict 2PL schedules are always TRUE?',
  },
  {
    id: 'go:420104',
    qid: '420104',
    subjectHint: 'Algorithms',
    topicHint: 'Dynamic Programming',
    exam: 'GATE CSE',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'MCQ',
    marks: 1,
    answerKey: 'C',
    hasKey: true,
    previewText: 'What is the time complexity of finding the longest common subsequence of two strings of length m and n using bottom-up DP?',
  },
  {
    id: 'go:420105',
    qid: '420105',
    subjectHint: 'Discrete Mathematics',
    topicHint: 'GRAPH THEORY',
    exam: 'GATE CSE',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'NAT',
    marks: 1,
    answerKey: '4',
    hasKey: true,
    previewText: 'What is the chromatic number of the wheel graph W_6 on 6 vertices (a cycle C_5 connected to one central vertex)?',
  },
  {
    id: 'go:420106',
    qid: '420106',
    subjectHint: 'General Aptitude',
    topicHint: 'Verbal Aptitude',
    exam: 'GATE GA',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'MCQ',
    marks: 1,
    answerKey: 'A',
    hasKey: true,
    previewText: 'Choose the most appropriate word to complete the sentence: "The researcher presented a _____ argument backed by reproducible data."',
  },
  {
    id: 'go:420107',
    qid: '420107',
    subjectHint: 'General Aptitude',
    topicHint: 'Quantitative Aptitude',
    exam: 'GATE GA',
    examYear: 2023,
    questionType: 'MCQ',
    marks: 2,
    answerKey: 'D',
    hasKey: true,
    previewText: 'If the ratio of radii of two cylinders of equal volume is 2:3, what is the ratio of their heights?',
  },
  {
    id: 'go:420108',
    qid: '420108',
    subjectHint: 'Computer Networks',
    topicHint: 'IPv4 Address',
    exam: 'GATE CSE',
    examYear: 2022,
    questionType: 'UNKNOWN',
    marks: 2,
    hasKey: false,
    previewText: '[Self-Check Sample] A router receives a packet with destination IP 192.168.14.130. Match against the CIDR table to pick the next hop.',
  },
  {
    id: 'go:420109',
    qid: '420109',
    subjectHint: 'Compiler Design',
    topicHint: 'Parsing',
    exam: 'GATE CSE',
    examYear: 2021,
    questionType: 'UNKNOWN',
    marks: 1,
    hasKey: false,
    previewText: '[Self-Check Sample] Determine whether the given grammar is LL(1) after removing left recursion.',
  },
  {
    id: 'go:420110',
    qid: '420110',
    subjectHint: 'Machine Learning',
    topicHint: 'Supervised Learning',
    exam: 'GATE DA',
    examYear: 2025,
    questionType: 'MCQ',
    marks: 2,
    answerKey: 'B',
    hasKey: true,
    previewText: 'Increasing the L2 regularization penalty lambda in ridge regression generally has which effect on bias and variance?',
  },
];

let cachedDemoIndex: PyqIndex | null = null;

export function getDemoPyqIndex(): PyqIndex {
  if (cachedDemoIndex) return cachedDemoIndex;

  const questions: PyqQuestion[] = SAMPLE_PROMPTS.map((p, idx) => {
    const topicSlug = `${p.subjectHint}-${p.topicHint}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const isDesc = p.id === 'go:420109';
    const diff: PyqQuestion['difficulty'] =
      idx % 4 === 0 ? 'easy' : idx % 4 === 1 ? 'normal' : idx === 2 ? 'difficult' : undefined;
    const baseTags = [
      p.topicHint.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      p.marks === 2 ? 'two-marks' : 'one-mark',
      ...(diff ? [diff] : []),
      ...(isDesc ? ['descriptive'] : []),
      ...(p.questionType === 'MSQ' ? ['multiple-selects'] : []),
      ...(p.questionType === 'NAT' ? ['numerical-answers'] : []),
    ];
    return {
      id: p.id,
      qid: p.qid,
      sourcePdfId: 'demo-sample-pdf',
      sourcePriority: 'fetched',
      subjectHint: p.subjectHint,
      topicHint: p.topicHint,
      topicSlug,
      exam: p.exam,
      examYear: p.examYear,
      examSet: p.examSet,
      questionNumber: idx + 1,
      questionType: p.questionType,
      marks: p.marks,
      answerKey: p.answerKey,
      hasKey: p.hasKey,
      tags: [...new Set(baseTags)],
      ...(diff ? { difficulty: diff } : {}),
      ...(isDesc ? { isDescriptive: true } : {}),
      segments: [],
      links: [
        { label: 'GATE Overflow', url: `https://gateoverflow.in/${p.qid}`, kind: 'gateoverflow' },
        ...(p.hasKey
          ? [{ label: 'Answer', url: `https://gateoverflow.in/${p.qid}#demo-ans`, kind: 'answer' as const }]
          : []),
      ],
      previewText: p.previewText,
    };
  });

  // Pad a full 50-Q sample Regular Mock (GATE CSE 2024 Set 1) + extra GA MCQs for Daily 15
  const subjectsCycle = [
    ['Operating System', 'CPU Scheduling'],
    ['Databases', 'ER Model'],
    ['Algorithms', 'Graph Algorithms'],
    ['Computer Networks', 'Transport Layer'],
    ['Theory of Computation', 'DFA'],
    ['Digital Logic', 'Boolean Algebra'],
    ['Discrete Mathematics', 'Set Theory'],
    ['General Aptitude', 'Analytical Aptitude'],
  ];
  for (let i = 1; i <= 46; i += 1) {
    const [subj, topic] = subjectsCycle[i % subjectsCycle.length];
    const qid = String(421000 + i);
    const marks: 1 | 2 = i <= 25 ? 1 : 2;
    const diff: PyqQuestion['difficulty'] = i % 5 === 0 ? 'easy' : i % 3 === 0 ? 'normal' : undefined;
    questions.push({
      id: `go:${qid}`,
      qid,
      sourcePdfId: 'demo-sample-pdf',
      sourcePriority: 'fetched',
      subjectHint: subj,
      topicHint: topic,
      topicSlug: `${subj}-${topic}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      exam: 'GATE CSE',
      examYear: 2024,
      examSet: 'Set 1',
      questionNumber: 10 + i,
      questionType: 'MCQ',
      marks,
      answerKey: ['A', 'B', 'C', 'D'][i % 4],
      hasKey: true,
      tags: [
        topic.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        marks === 2 ? 'two-marks' : 'one-mark',
        ...(diff ? [diff] : []),
      ],
      ...(diff ? { difficulty: diff } : {}),
      segments: [],
      links: [
        { label: 'GATE Overflow', url: `https://gateoverflow.in/${qid}`, kind: 'gateoverflow' },
        { label: 'Answer', url: `https://gateoverflow.in/${qid}#ans-${i}`, kind: 'answer' },
      ],
      previewText: `[Demo ${subj} · ${topic}] Sample GATE 2024 ${marks}-mark MCQ #${i}. Clone GateTrack locally and fetch official GATE Overflow PDFs for full rendered question crops.`,
    });
  }

  cachedDemoIndex = {
    schemaVersion: 2,
    indexedAt: new Date().toISOString(),
    branchHint: 'CSE',
    pdfs: [
      {
        id: 'demo-sample-pdf',
        filename: 'demo-gate-overflow-sample.pdf',
        origin: 'fetched',
        relativePath: 'demo-gate-overflow-sample.pdf',
        sizeBytes: 1_240_000,
        pageCount: 12,
        role: 'questions',
        branchTags: ['CSE', 'DA'],
        questionCount: questions.length,
        releaseTag: 'demo-sample',
        mtimeMs: Date.now(),
      },
    ],
    questions,
    papers: buildDemoPapers(questions),
    topics: buildDemoTopics(questions),
    warnings: [],
  };
  return cachedDemoIndex;
}
