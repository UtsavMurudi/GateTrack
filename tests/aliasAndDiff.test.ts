import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import { resolveSubjectAlias, resolveSubjectFromTagsOrTitle } from '../server/services/aliasMapper.js';
import { applyPwSync, previewPwSync } from '../server/services/syncDiff.js';
import { parseDurationMinutes, parsePastedText } from '../server/services/textParser.js';

test('aliasMapper matches exact, contains, regex, tags, and canonical codes case-insensitively', () => {
  const subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      chapters: [],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'Database Management Systems',
      order: 2,
      chapters: [],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    },
  ];
  const aliases = [
    {
      id: 'a1',
      pattern: 'OS Morning',
      matchType: 'contains' as const,
      source: 'ticktick' as const,
      subjectId: 'subj-os',
      createdAt: '2026-12-23T00:00:00Z',
    },
    {
      id: 'a2',
      pattern: '^dbms\\s*lab',
      matchType: 'regex' as const,
      source: 'any' as const,
      subjectId: 'subj-dbms',
      createdAt: '2026-12-23T00:00:00Z',
    },
  ];

  assert.equal(resolveSubjectAlias('os morning sprint', subjects, aliases, 'ticktick')?.subject.id, 'subj-os');
  assert.equal(resolveSubjectAlias('DBMS Lab 02', subjects, aliases, 'pw')?.subject.id, 'subj-dbms');
  assert.equal(resolveSubjectFromTagsOrTitle(['#DBMS'], 'random focus', subjects, aliases, 'ticktick')?.subject.id, 'subj-dbms');
  assert.equal(resolveSubjectAlias('[OS] Deadlocks', subjects, aliases, 'pw')?.subject.id, 'subj-os');
});

test('textParser extracts durations (1h 35m / 95m / 01:35:00), DPPs, and PYQs', () => {
  assert.equal(parseDurationMinutes('1h 35m'), 95);
  assert.equal(parseDurationMinutes('95m'), 95);
  assert.equal(parseDurationMinutes('01:35:00'), 95);
  assert.equal(parseDurationMinutes('01:35:40'), 96);

  const parsed = parsePastedText(
    [
      'Subject: Operating Systems',
      'Lecture 01: Scheduling Basics - 1h 35m',
      'Lecture 02: Deadlocks | 01:20:00 | pending',
      'DPP 01: Scheduling (15 Qs) - 45m',
      'OS: 42/120 PYQs',
    ].join('\n'),
  );

  assert.equal(parsed.detectedKind, 'mixed');
  assert.equal(parsed.subjectName, 'Operating Systems');
  assert.equal(parsed.lectures.length, 2);
  assert.equal(parsed.lectures[0].durationMinutes, 95);
  assert.equal(parsed.lectures[1].durationMinutes, 80);
  assert.equal(parsed.dpps.length, 1);
  assert.equal(parsed.dpps[0].questionCount, 15);
  assert.equal(parsed.pyqEntries.length, 1);
  assert.equal(parsed.pyqEntries[0].pyqSolved, 42);
  assert.equal(parsed.pyqEntries[0].pyqTarget, 120);

  // 3-column pipe-separated row: Subject | Lecture Title | Duration
  const pipe3 = parsePastedText(
    [
      'Operating Systems | Virtual Memory & Thrashing | 1h 25m',
      'Process States | 50m',
    ].join('\n'),
  );
  assert.equal(pipe3.subjectName, 'Operating Systems');
  assert.equal(pipe3.lectures.length, 2);
  assert.equal(pipe3.lectures[0].title, 'Virtual Memory & Thrashing');
  assert.equal(pipe3.lectures[0].durationMinutes, 85);
  assert.equal(pipe3.lectures[1].title, 'Process States');
  assert.equal(pipe3.lectures[1].durationMinutes, 50);
});

test('syncDiff non-destructive merge never overwrites completed ticks, actualMinutes, or notes', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 100,
      pyqSolved: 20,
      pyqLogs: [],
      dpps: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Scheduling',
          order: 1,
          lectures: [
            {
              id: 'l-1',
              title: 'FCFS & SJF',
              order: 1,
              durationMinutes: 90,
              actualMinutes: 104,
              completed: true,
              completedAt: '2026-12-20T10:00:00Z',
              notes: 'Revisit starvation example',
            },
          ],
        },
      ],
    },
  ];

  const payload = {
    subjects: [
      {
        name: 'Operating Systems',
        chapters: [
          {
            title: 'Scheduling',
            lectures: [
              { title: 'FCFS & SJF', durationMinutes: 95, completed: false, notes: 'Overwriting text' },
              { title: 'Round Robin', durationText: '1h 15m' },
            ],
          },
        ],
        dpps: [{ title: 'OS DPP 01', questionCount: 15, estimatedMinutes: 45 }],
      },
      {
        name: 'Unknown Mystery Subject',
        chapters: [{ title: 'Intro', lectures: [{ title: 'L1', durationMinutes: 60 }] }],
      },
    ],
  };

  const preview = previewPwSync(db, payload);
  assert.equal(preview.unmatchedAliases.length, 1);
  assert.equal(preview.unmatchedAliases[0].rawName, 'Unknown Mystery Subject');
  assert.ok(preview.counts.added >= 2);
  assert.equal(preview.counts.updated, 1);

  const result = applyPwSync(db, payload, '2026-12-23');
  assert.equal(result.applied, true);

  const existingLec = db.subjects[0].chapters[0].lectures[0];
  assert.equal(existingLec.completed, true);
  assert.equal(existingLec.completedAt, '2026-12-20T10:00:00Z');
  assert.equal(existingLec.actualMinutes, 104);
  assert.equal(existingLec.notes, 'Revisit starvation example');
  assert.equal(existingLec.durationMinutes, 95); // non-destructive metadata update allowed
});
