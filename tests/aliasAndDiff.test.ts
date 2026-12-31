import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSubject, resolveSubjectFromTagsOrTitle } from '../server/services/subjectMatch.js';

test('subjectMatch matches tags and canonical subject names/codes case-insensitively', () => {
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

  assert.equal(resolveSubject('os morning sprint', subjects)?.subject.id, 'subj-os');
  assert.equal(resolveSubject('DBMS Lab 02', subjects)?.subject.id, 'subj-dbms');
  assert.equal(resolveSubjectFromTagsOrTitle(['#DBMS'], 'random focus', subjects)?.subject.id, 'subj-dbms');
  assert.equal(resolveSubject('[OS] Deadlocks', subjects)?.subject.id, 'subj-os');
});
