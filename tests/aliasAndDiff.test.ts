import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSubjectAlias, resolveSubjectFromTagsOrTitle } from '../server/services/aliasMapper.js';
import { parsePastedText } from '../server/services/textParser.js';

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
  assert.equal(resolveSubjectAlias('DBMS Lab 02', subjects, aliases, 'gategrind')?.subject.id, 'subj-dbms');
  assert.equal(resolveSubjectFromTagsOrTitle(['#DBMS'], 'random focus', subjects, aliases, 'ticktick')?.subject.id, 'subj-dbms');
  assert.equal(resolveSubjectAlias('[OS] Deadlocks', subjects, aliases, 'gategrind')?.subject.id, 'subj-os');
});

test('textParser extracts GATE Grind PYQ rows and warns on unrecognized lines', () => {
  const parsed = parsePastedText(
    [
      'Subject: Operating Systems',
      'OS: 42/120 PYQs',
      'DBMS, 45, 150',
      'Algorithms | 30 / 140',
      'unrecognized free text line',
    ].join('\n'),
  );

  assert.equal(parsed.detectedKind, 'gategrind');
  assert.equal(parsed.subjectName, 'Operating Systems');
  assert.equal(parsed.pyqEntries.length, 3);
  assert.deepEqual(parsed.pyqEntries[0], { name: 'OS', pyqSolved: 42, pyqTarget: 120 });
  assert.deepEqual(parsed.pyqEntries[1], { name: 'DBMS', pyqSolved: 45, pyqTarget: 150 });
  assert.deepEqual(parsed.pyqEntries[2], { name: 'Algorithms', pyqSolved: 30, pyqTarget: 140 });
  assert.equal(parsed.warnings.length, 1);
  assert.match(parsed.warnings[0], /unrecognized/i);
});
