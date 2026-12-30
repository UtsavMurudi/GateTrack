/**
 * GATE Command Center — GATE Grind authenticated API extractor core.
 *
 * This function is intentionally self-contained (no imports / outer references) so it can:
 *   1. Run in the extension content-script context (generated wrapper).
 *   2. Be embedded directly inside the one-click bookmarklet via Function#toString().
 *
 * It reads the existing same-origin GATE Grind session token ONLY to call the site's own
 * authenticated /api/* endpoints from the logged-in tab. The normalized payload never
 * includes the token, cookies, emails, or other credentials.
 */
export async function gateGrindApiCore(env) {
  const g = env || globalThis;
  const loc = g.location || {};
  const host = String(loc.hostname || '').toLowerCase();
  if (!host || !(host === 'thegategrind.online' || host === 'www.thegategrind.online')) {
    throw new Error('Open a signed-in thegategrind.online tab before syncing.');
  }

  const store = g.localStorage;
  let token = '';
  try {
    token = (store && store.getItem('pyq-gate-token')) || '';
  } catch (_) {
    token = '';
  }
  if (!token) {
    throw new Error('Not signed in on GATE Grind. Sign in in this tab, then run sync again.');
  }

  const fetchFn = g.fetch ? g.fetch.bind(g) : null;
  if (!fetchFn) throw new Error('Fetch API is unavailable in this tab.');

  const origin = loc.origin || 'https://thegategrind.online';
  const apiBase = origin + '/api';

  function safeLabel(url) {
    return String(url || '').replace(origin, '').replace(/^\/api/, '') || '/';
  }

  async function request(url, options) {
    let res;
    try {
      res = await fetchFn(url, options || {});
    } catch (_) {
      throw new Error('Network request failed for ' + safeLabel(url) + '. Check your connection and retry.');
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('GATE Grind session expired or unauthorized. Sign in again in this tab and retry.');
    }
    if (!res.ok) {
      throw new Error('GATE Grind API ' + safeLabel(url) + ' failed (HTTP ' + res.status + ').');
    }
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new Error('GATE Grind returned invalid JSON for ' + safeLabel(url) + '.');
    }
  }

  function api(path, options) {
    const opt = options || {};
    const headers = Object.assign(
      { Accept: 'application/json', Authorization: 'Bearer ' + token },
      opt.headers || {},
    );
    if (opt.body !== undefined) headers['Content-Type'] = 'application/json';
    return request(apiBase + path, Object.assign({}, opt, { headers }));
  }

  function optional(promise, fallback) {
    return promise.catch(function () {
      return fallback;
    });
  }

  function arr(value) {
    return Array.isArray(value) ? value : [];
  }

  function norm(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  function toFiniteNumberOrUndefined(value) {
    if (value === null || value === undefined || typeof value === 'boolean') return undefined;
    if (typeof value === 'string' && !value.trim()) return undefined;
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }

  const warnings = [];

  const coreResults = await Promise.all([
    api('/auth/me'),
    api('/users/me/stats'),
    api('/users/me/activity'),
    api('/subjects'),
    api('/aptitude/attempts'),
    optional(api('/aptitude/daily'), null),
    api('/lists'),
    api('/checkpoints/me'),
    optional(api('/exams'), []),
  ]);
  const me = coreResults[0];
  const stats = coreResults[1];
  const activity = coreResults[2];
  const allSubjectsRaw = coreResults[3];
  const aptAttempts = coreResults[4];
  const dailyRaw = coreResults[5];
  const listsRaw = coreResults[6];
  const checkpointsRaw = coreResults[7];
  const examsRaw = coreResults[8];

  // Page through all question attempts (server paginates Spring-style responses).
  const attemptRows = [];
  for (let page = 0; page < 40; page += 1) {
    const pageData = await api('/users/me/attempts?size=500&page=' + page);
    const rows = arr(pageData && pageData.content ? pageData.content : pageData);
    attemptRows.push.apply(attemptRows, rows);
    if (rows.length < 500 || (pageData && pageData.last === true)) break;
    if (page === 39) {
      warnings.push('Reached the 20,000 attempt pagination cap; older attempts may be omitted.');
    }
  }

  const targetCodes = arr(me && me.targetPapers)
    .map(function (code) {
      return String(code || '').trim();
    })
    .filter(Boolean);
  if (targetCodes.length === 0) {
    throw new Error('Select your target paper(s) on the GATE Grind profile first, then retry sync.');
  }

  const branchNamesFromExams = new Map();
  arr(examsRaw).forEach(function (exam) {
    if (!exam || !exam.branchCode || !exam.branch) return;
    const code = String(exam.branchCode);
    if (!branchNamesFromExams.has(code)) branchNamesFromExams.set(code, String(exam.branch));
  });
  const fallbackBranchNames = {
    CS: 'Computer Science',
    DA: 'Data Science and Artificial Intelligence',
    EC: 'Electronics and Communication Engineering',
    EE: 'Electrical Engineering',
    ME: 'Mechanical Engineering',
    CE: 'Civil Engineering',
    IN: 'Instrumentation Engineering',
    CH: 'Chemical Engineering',
    AE: 'Aerospace Engineering',
    BT: 'Biotechnology',
    PH: 'Physics',
    MA: 'Mathematics',
    ST: 'Statistics',
    XE: 'Engineering Sciences',
    CY: 'Chemistry',
    AG: 'Agricultural Engineering',
    AR: 'Architecture and Planning',
    BM: 'Biomedical Engineering',
    ES: 'Environmental Science and Engineering',
    MN: 'Mining Engineering',
    MT: 'Metallurgical Engineering',
    PI: 'Production and Industrial Engineering',
  };
  const branches = targetCodes.map(function (code) {
    return {
      code: code,
      name:
        branchNamesFromExams.get(code) ||
        fallbackBranchNames[code] ||
        code,
    };
  });

  // Fetch all previous test attempts (paginated, 50 per page) with per-question stats.
  const testRows = [];
  for (let page = 0; page < 20; page += 1) {
    const rows = arr(
      await api('/users/me/statistics/tests?page=' + page + '&includeStatistics=true'),
    );
    testRows.push.apply(testRows, rows);
    if (rows.length < 50) break;
    if (page === 19) {
      warnings.push('Reached the 1,000 test history pagination cap; older tests may be omitted.');
    }
  }

  const userId = me && typeof me.id === 'number' ? me.id : null;
  const stLocalKey = userId !== null ? 'pyq-gate-subject-done:' + userId : 'pyq-gate-subject-done';
  let stLocalMap = {};
  try {
    const parsedLocal = JSON.parse((store && store.getItem(stLocalKey)) || '{}');
    if (parsedLocal && typeof parsedLocal === 'object' && !Array.isArray(parsedLocal)) {
      stLocalMap = parsedLocal;
    }
  } catch (_) {
    stLocalMap = {};
  }
  const stLocalResults = Object.keys(stLocalMap).map(function (id) {
    const item = stLocalMap[id] || {};
    return { id: id, score: Number(item.score) || 0, max: Number(item.max) || 0 };
  });

  const [stCatalogRaw, stResultsRaw] = await Promise.all([
    optional(
      request(origin + '/subject-tests/catalog.json', { headers: { Accept: 'application/json' } }),
      null,
    ),
    optional(
      api('/subject-tests/results', {
        method: 'POST',
        body: JSON.stringify({ results: stLocalResults }),
      }),
      null,
    ),
  ]);
  if (!stCatalogRaw || !stResultsRaw) {
    warnings.push('Some subject-test data could not be loaded; PYQ and test history were still synced.');
  }

  const subjectTestsById = new Map();
  arr(stCatalogRaw && stCatalogRaw.subjects).forEach(function (group) {
    if (!group) return;
    arr(group.tests).forEach(function (test) {
      if (!test || test.id === undefined) return;
      subjectTestsById.set(String(test.id), {
        id: String(test.id),
        title: String(test.title || test.id),
        subject: String(group.subject || ''),
        branch: String(group.branch || ''),
        marks: Number(test.marks) || undefined,
      });
    });
  });

  // Syllabus + non-retired subject definitions (full branch names are required by the API).
  const subjectsMeta = arr(allSubjectsRaw);
  const subjectMetaById = new Map();
  subjectsMeta.forEach(function (subject) {
    if (subject && subject.id !== undefined) subjectMetaById.set(subject.id, subject);
  });

  const [syllabusByBranch, aptitudeSyllabusRaw] = await Promise.all([
    Promise.all(
      branches.map(function (branch) {
        return optional(api('/syllabus?branch=' + encodeURIComponent(branch.name)), null);
      }),
    ),
    optional(api('/syllabus?branch=Aptitude'), null),
  ]);

  const subjectDefs = [];
  const seenSubjectIds = new Set();
  const topicMeta = new Map();
  const branchLabels = [];

  function registerSyllabusSubjects(syllabus, branchLabel, branchCode, requireBranchMatch) {
    const syllabusSubjects = arr(syllabus && syllabus.subjects);
    if (syllabusSubjects.length === 0) return false;
    if (
      requireBranchMatch &&
      String((syllabus && syllabus.branch) || '').trim().toLowerCase() !==
        branchLabel.toLowerCase()
    ) {
      return false;
    }
    let addedAny = false;
    syllabusSubjects.forEach(function (subj) {
      if (!subj || !subj.name) return;
      const subjIdKey = subj.id !== undefined && subj.id !== null ? String(subj.id) : '';
      if (subjIdKey && seenSubjectIds.has(subjIdKey)) return;
      const meta = subjectMetaById.get(subj.id);
      if (meta && meta.retired === true) return;
      if (!meta && Number(subj.weight) === 0) return;

      const topics = arr(subj.topics);
      const questionTotal = topics.reduce(function (sum, topic) {
        const count = Number(topic && topic.questionCount);
        return sum + (Number.isFinite(count) && count > 0 ? count : 0);
      }, 0);
      if (questionTotal <= 0) return;

      if (subjIdKey) seenSubjectIds.add(subjIdKey);
      const checkpointList = arr(subj.checkpoints);
      const def = {
        id: subj.id,
        name: String(subj.name).trim(),
        branch: branchLabel,
        branchCode: branchCode,
        questionTotal: questionTotal,
        checkpointsTotal: checkpointList.length,
        checkpointTopicIds: new Set(
          checkpointList
            .map(function (cp) {
              return cp && cp.topicId !== undefined ? String(cp.topicId) : '';
            })
            .filter(Boolean),
        ),
      };
      subjectDefs.push(def);
      addedAny = true;
      topics.forEach(function (topic) {
        if (!topic || topic.id === undefined) return;
        topicMeta.set(String(topic.id), {
          topicName: String(topic.name || 'Topic'),
          subjectName: def.name,
          subjectId: def.id,
          branch: def.branch,
          branchCode: def.branchCode,
        });
      });
    });
    return addedAny;
  }

  syllabusByBranch.forEach(function (syllabus, index) {
    const branch = branches[index];
    const syllabusSubjects = arr(syllabus && syllabus.subjects);
    if (syllabusSubjects.length === 0) {
      warnings.push('No syllabus subjects were returned for ' + branch.name + '.');
      return;
    }
    branchLabels.push(branch.name);
    registerSyllabusSubjects(syllabus, branch.name, branch.code, false);
  });

  // Include General Aptitude (shared across GATE papers under branch="Aptitude")
  // only when the server actually returns the Aptitude branch syllabus.
  if (aptitudeSyllabusRaw) {
    registerSyllabusSubjects(aptitudeSyllabusRaw, 'Aptitude', 'GA', true);
  }

  if (subjectDefs.length === 0) {
    throw new Error('GATE Grind returned no syllabus subjects for your target papers.');
  }

  // Latest attempt per question -> unique practised questions and latest correctness
  // (includes Daily Aptitude attempts to match thegategrind.online totals).
  const latestByQuestion = new Map();
  attemptRows.forEach(function (attempt) {
    if (!attempt || attempt.questionId === undefined || attempt.questionId === null) return;
    const qid = String(attempt.questionId).trim();
    if (!qid) return;
    const timestamp = Date.parse(String(attempt.attemptedAt || '')) || 0;
    const prev = latestByQuestion.get(qid);
    if (!prev || timestamp >= prev.timestamp) {
      latestByQuestion.set(qid, { timestamp: timestamp, attempt: attempt });
    }
  });

  const bySubjectId = new Map();
  const subjectIdByName = new Map();
  subjectDefs.forEach(function (def) {
    subjectIdByName.set(norm(def.name), String(def.id));
  });

  latestByQuestion.forEach(function (entry) {
    const attempt = entry.attempt;
    let key =
      attempt.subjectId !== undefined && attempt.subjectId !== null
        ? String(attempt.subjectId)
        : '';
    if (!key) key = subjectIdByName.get(norm(attempt.subjectName)) || '';
    if (!key) return;
    const existing = bySubjectId.get(key) || { seen: 0, correct: 0 };
    existing.seen += 1;
    if (attempt.isCorrect === true) existing.correct += 1;
    bySubjectId.set(key, existing);
  });

  const checkpointByTopic = new Map();
  arr(checkpointsRaw).forEach(function (cp) {
    if (cp && cp.topicId !== undefined) checkpointByTopic.set(String(cp.topicId), cp);
  });

  let overallPyqSolved = 0;
  let overallPyqTotal = 0;
  let syllabusDone = 0;
  let syllabusTotal = 0;

  const subjects = subjectDefs.map(function (def) {
    const progress = bySubjectId.get(String(def.id)) || { seen: 0, correct: 0 };
    let checkpointsDone = 0;
    def.checkpointTopicIds.forEach(function (topicId) {
      const cp = checkpointByTopic.get(topicId);
      if (cp && cp.passed === true) checkpointsDone += 1;
    });
    const pyqSolved = Math.min(progress.seen, def.questionTotal);
    if (progress.seen > def.questionTotal) {
      warnings.push(
        def.name + ': ' + progress.seen + ' unique attempts exceeded syllabus total (' +
          def.questionTotal + '); clamped to ' + def.questionTotal + '.'
      );
    }
    overallPyqSolved += pyqSolved;
    overallPyqTotal += def.questionTotal;
    syllabusDone += checkpointsDone;
    syllabusTotal += def.checkpointsTotal;

    const item = {
      name: def.name,
      pyqSolved: pyqSolved,
      pyqTarget: def.questionTotal,
      pyqTotal: def.questionTotal,
      checkpointsDone: checkpointsDone,
      checkpointsTotal: def.checkpointsTotal,
      note: def.branch,
    };
    if (progress.seen > 0) {
      item.accuracyPercent = round1((progress.correct / progress.seen) * 100);
    }
    return item;
  });

  // Aptitude topic breakdown (dailyCompleted is computed after testRows is fetched).
  const aptAttemptsList = arr(aptAttempts && aptAttempts.attempts);
  const aptTopics = arr(aptAttempts && aptAttempts.topics).map(function (topic) {
    const answered = Number(topic && topic.answered) || 0;
    const correct = Number(topic && topic.correct) || 0;
    const questions = Number(topic && topic.questions) || 0;
    const item = {
      title: String((topic && topic.topic) || 'Aptitude topic'),
      weightage: answered + '/' + questions + ' answered',
      completed: questions > 0 && answered >= questions,
      attempts: answered,
    };
    if (answered > 0) item.accuracyPercent = round1((correct / answered) * 100);
    return item;
  });

  const aptitudeTotal = toFiniteNumberOrUndefined(aptAttempts && aptAttempts.total);
  const timedTestsTaken = aptitudeTotal !== undefined ? aptitudeTotal : aptAttemptsList.length;

  // Saved lists.
  const lists = arr(listsRaw)
    .filter(function (list) {
      return list && list.name;
    })
    .map(function (list) {
      const item = {
        name: String(list.name).trim(),
        itemCount: arr(list.questionIds).length,
      };
      if (list.id !== undefined && list.id !== null) {
        item.id = String(list.id);
        item.url = origin + '/lists/' + encodeURIComponent(String(list.id));
      }
      if (list.updatedAt || list.updated_at || list.createdAt || list.created_at) {
        item.updatedAt = String(list.updatedAt || list.updated_at || list.createdAt || list.created_at);
      }
      return item;
    });

  // Mock paper metadata for mapping test history rows.
  const mockByExamId = new Map();
  const mockFallbackTests = [];
  const statsHasMockRows = testRows.some(function (row) {
    return row && /MOCK/i.test(String(row.kind || ''));
  });
  const mockResults = await Promise.all(
    branches.map(function (branch) {
      return optional(api('/mocks?branch=' + encodeURIComponent(branch.code)), []);
    }),
  );
  mockResults.forEach(function (mocks, index) {
    const branch = branches[index];
    arr(mocks).forEach(function (mock) {
      if (!mock || mock.examId === undefined) return;
      mockByExamId.set(String(mock.examId), {
        title: String(mock.title || 'Mock paper'),
        marks: toFiniteNumberOrUndefined(mock.marks) || undefined,
        branch: branch.name,
      });
      if (!statsHasMockRows && Number(mock.attempts) > 0) {
        const last = mock.last && typeof mock.last === 'object' ? mock.last : null;
        mockFallbackTests.push({
          attemptId: 'mock:' + branch.code + ':' + String(mock.examId),
          title: 'Mock · ' + String(mock.title || 'Mock paper'),
          kind: 'regular_mock',
          score: toFiniteNumberOrUndefined(mock.bestScore),
          maxScore: toFiniteNumberOrUndefined(mock.marks) || undefined,
          status: 'completed',
          dateHint: last && (last.date || last.createdAt)
            ? String(last.date || last.createdAt).slice(0, 10)
            : undefined,
        });
      }
    });
  });

  // Completed tests feed (previous tests) + non-empty subject-test results.
  const tests = [];
  const seenTestKeys = new Set();
  function addTest(test) {
    if (!test || !test.title) return;
    const key =
      test.attemptId ||
      [test.kind, test.title, test.dateHint || '', test.score ?? '', test.maxScore ?? ''].join('|');
    if (seenTestKeys.has(key)) return;
    seenTestKeys.add(key);
    tests.push(test);
  }

  const kindMap = {
    MOCK: 'regular_mock',
    GENERATED_MOCK: 'custom_mock',
    SUBJECT_TEST: 'subject_test',
    APTITUDE_DAILY: 'aptitude_daily',
    APTITUDE_RANDOM: 'aptitude_timed',
    APTITUDE_PRACTICE: 'aptitude_timed',
    CHECKPOINT: 'checkpoint',
  };

  testRows.forEach(function (row) {
    if (!row || !row.kind) return;
    const rawKind = String(row.kind);
    const kind = kindMap[rawKind] || 'subject_test';
    const testId = row.test_id !== undefined && row.test_id !== null ? String(row.test_id) : '';
    const createdDateHint = row.created_at ? String(row.created_at).slice(0, 10) : undefined;
    const dateHint =
      rawKind === 'APTITUDE_DAILY' && /^\d{4}-\d{2}-\d{2}$/.test(testId)
        ? testId
        : createdDateHint;
    const score = toFiniteNumberOrUndefined(row.score);
    const maxScore = toFiniteNumberOrUndefined(row.max_score);
    const test = {
      attemptId: row.attempt_id !== undefined && row.attempt_id !== null
        ? String(row.attempt_id)
        : rawKind + ':' + testId + ':' + (dateHint || ''),
      title: '',
      kind: kind,
      status: 'completed',
      dateHint: dateHint,
    };
    if (score !== undefined) test.score = score;
    if (maxScore !== undefined) test.maxScore = maxScore;

    // Normalize optional per-question attempt details from direct fields or serialized `statistics` JSON.
    let statsObj = null;
    if (row.statistics && typeof row.statistics === 'object' && !Array.isArray(row.statistics)) {
      statsObj = row.statistics;
    } else if (typeof row.statistics === 'string' && row.statistics.trim()) {
      try {
        const parsedStats = JSON.parse(row.statistics);
        if (parsedStats && typeof parsedStats === 'object' && !Array.isArray(parsedStats)) {
          statsObj = parsedStats;
        }
      } catch (_) {
        statsObj = null;
      }
    }
    const rawQs = arr(
      row.questions ||
        row.questionDetails ||
        row.question_results ||
        row.attempts ||
        (statsObj && statsObj.questions),
    );
    if (rawQs.length > 0) {
      const normalizedQs = rawQs
        .map(function (q, qIdx) {
          if (!q || typeof q !== 'object') return null;
          let st = '';
          const rawSt = String(
            q.status ||
              q.result ||
              (q.answered === false
                ? 'unattempted'
                : q.correct === true || q.is_correct === true
                  ? 'correct'
                  : q.correct === false || q.is_correct === false
                    ? 'wrong'
                    : q.attempted === false
                      ? 'unattempted'
                      : ''),
          ).toLowerCase();
          if (rawSt === 'correct' || rawSt === 'right') st = 'correct';
          else if (rawSt === 'wrong' || rawSt === 'incorrect') st = 'wrong';
          else if (rawSt === 'unattempted' || rawSt === 'skipped') st = 'unattempted';
          if (!st) return null;
          const item = {
            questionRef: String(
              q.questionRef || q.ref || q.question_id || q.questionId || q.id || ('Q' + (qIdx + 1)),
            ).slice(0, 80),
            status: st,
          };
          if (q.topic || q.topicName || q.topic_name) {
            item.topic = String(q.topic || q.topicName || q.topic_name).slice(0, 160);
          }
          const marksRaw = q.marks !== undefined ? q.marks : q.marks_awarded !== undefined ? q.marks_awarded : q.score;
          const marksNum = toFiniteNumberOrUndefined(marksRaw);
          if (marksNum !== undefined && marksNum >= -10 && marksNum <= 50) item.marks = marksNum;
          const secsRaw =
            q.timeSeconds !== undefined
              ? q.timeSeconds
              : q.time_seconds !== undefined
                ? q.time_seconds
                : q.seconds;
          const secsNum = toFiniteNumberOrUndefined(secsRaw);
          if (secsNum !== undefined && secsNum >= 0 && secsNum <= 36000) item.timeSeconds = Math.round(secsNum);
          return item;
        })
        .filter(Boolean);
      if (normalizedQs.length > 0) test.questionDetails = normalizedQs.slice(0, 200);
    }

    if (rawKind === 'CHECKPOINT') {
      const topic = topicMeta.get(testId);
      const cp = checkpointByTopic.get(testId);
      if (topic) {
        test.title = 'Checkpoint · ' + topic.topicName;
        test.subjectName = topic.subjectName;
      } else {
        test.title = 'Topic checkpoint' + (testId ? ' ' + testId : '');
      }
      const cpMax = toFiniteNumberOrUndefined(cp && cp.maxScore);
      if (cpMax !== undefined && cpMax > 0 && !Number.isFinite(maxScore)) test.maxScore = cpMax;
    } else if (rawKind.indexOf('APTITUDE') === 0) {
      test.title =
        rawKind === 'APTITUDE_DAILY'
          ? 'Daily Aptitude' + (dateHint ? ' · ' + dateHint : '')
          : 'Aptitude practice' + (dateHint ? ' · ' + dateHint : '');
    } else if (rawKind === 'SUBJECT_TEST') {
      const meta = subjectTestsById.get(testId);
      test.title = meta ? meta.title : 'Subject test' + (testId ? ' ' + testId : '');
      if (meta && meta.subject) test.subjectName = meta.subject;
      if (!test.maxScore && meta && meta.marks) test.maxScore = meta.marks;
    } else if (rawKind.indexOf('MOCK') !== -1) {
      const mock = mockByExamId.get(testId);
      test.title = mock ? 'Mock · ' + mock.title : 'Mock test' + (testId ? ' ' + testId : '');
      if (mock && !test.maxScore && mock.marks) test.maxScore = mock.marks;
    } else {
      test.title = rawKind.replace(/_/g, ' ') + (testId ? ' ' + testId : '');
    }
    addTest(test);
  });

  const stResultsMap =
    stResultsRaw && stResultsRaw.results && typeof stResultsRaw.results === 'object'
      ? stResultsRaw.results
      : {};
  Object.keys(stResultsMap).forEach(
    function (testId) {
      const result = stResultsMap[testId];
      if (!result || typeof result !== 'object') return;
      const meta = subjectTestsById.get(String(testId));
      const title = meta ? meta.title : 'Subject test ' + String(testId);
      const alreadyInFeed = tests.some(function (test) {
        return test.kind === 'subject_test' && norm(test.title) === norm(title);
      });
      if (alreadyInFeed) return;
      const test = {
        attemptId: 'subject-test:' + String(testId),
        title: title,
        kind: 'subject_test',
        status: 'completed',
      };
      const scoreValue = toFiniteNumberOrUndefined(result.score);
      const maxValue = toFiniteNumberOrUndefined(result.max !== undefined ? result.max : result.maxScore);
      if (scoreValue !== undefined) test.score = scoreValue;
      if (maxValue !== undefined) {
        test.maxScore = maxValue;
      } else if (meta && meta.marks) {
        test.maxScore = meta.marks;
      }
      if (meta && meta.subject) test.subjectName = meta.subject;
      const at = toFiniteNumberOrUndefined(result.at);
      if (at !== undefined && at > 0) {
        test.dateHint = new Date(at).toISOString().slice(0, 10);
      }
      addTest(test);
    },
  );

  mockFallbackTests.forEach(addTest);

  // Detect today's Daily Aptitude completion even if /api/aptitude/daily fails or omits fields.
  const nowDate = new Date();
  const localToday =
    nowDate.getFullYear() +
    '-' +
    String(nowDate.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(nowDate.getDate()).padStart(2, '0');
  const todayDate =
    dailyRaw && dailyRaw.date ? String(dailyRaw.date).slice(0, 10) : localToday;
  function matchesDate(rawValue, targetYmd) {
    if (!rawValue || !targetYmd) return false;
    const str = String(rawValue).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str === targetYmd;
    const ms = Date.parse(str);
    if (!Number.isFinite(ms)) return false;
    const dt = new Date(ms);
    const localYmd =
      dt.getFullYear() +
      '-' +
      String(dt.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(dt.getDate()).padStart(2, '0');
    return localYmd === targetYmd || str.slice(0, 10) === targetYmd;
  }
  const todayObj = dailyRaw && dailyRaw.today;
  const dailyCompleted = Boolean(
    (todayObj &&
      typeof todayObj === 'object' &&
      (todayObj.done === true ||
        todayObj.completed === true ||
        todayObj.attempted === true ||
        typeof todayObj.score === 'number' ||
        todayObj.id !== undefined ||
        todayObj.attemptId !== undefined)) ||
      arr(dailyRaw && dailyRaw.week).some(function (day) {
        return (
          day &&
          (day.done === true || day.completed === true) &&
          matchesDate(day.date, todayDate)
        );
      }) ||
      aptAttemptsList.some(function (attempt) {
        if (!attempt || !/daily/i.test(String(attempt.kind || ''))) return false;
        return matchesDate(
          attempt.date || attempt.attemptedAt || attempt.createdAt || attempt.created_at,
          todayDate,
        );
      }) ||
      testRows.some(function (row) {
        if (!row || String(row.kind || '').toUpperCase() !== 'APTITUDE_DAILY') return false;
        return (
          matchesDate(row.test_id, todayDate) ||
          matchesDate(row.created_at || row.createdAt || row.date, todayDate)
        );
      }),
  );

  const accuracyValue = toFiniteNumberOrUndefined(stats && stats.accuracyPercent);
  const totalAttemptsValue = toFiniteNumberOrUndefined(stats && stats.totalAttempts);
  const correctAttemptsValue = toFiniteNumberOrUndefined(stats && stats.correctAttempts);
  const nowIso = new Date().toISOString();
  const branchLabel = branchLabels.length > 0 ? branchLabels.join(' + ') : branches.map(function (b) { return b.name; }).join(' + ');

  const progress = {
    branch: branchLabel,
    overallPyqSolved: overallPyqSolved,
    overallPyqTotal: overallPyqTotal,
    syllabusDone: syllabusDone,
    syllabusTotal: syllabusTotal,
    streakDays: Number(activity && activity.currentStreak) || 0,
    bestStreakDays: Number(activity && activity.longestStreak) || 0,
  };
  if (accuracyValue !== undefined) progress.accuracyPercent = round1(accuracyValue);
  if (totalAttemptsValue !== undefined) progress.totalAttempts = totalAttemptsValue;
  if (correctAttemptsValue !== undefined) progress.correctAttempts = correctAttemptsValue;

  const overallPercent =
    overallPyqTotal > 0 ? round1((overallPyqSolved / overallPyqTotal) * 100) : undefined;

  if (overallPyqSolved === 0 && tests.length === 0 && lists.length === 0 && aptTopics.length === 0) {
    warnings.push('No GATE Grind progress has been recorded on this account yet.');
  }

  return {
    source: 'thegategrind.online',
    capturedAt: nowIso,
    extractedAt: nowIso,
    url: loc.href || origin,
    pageTitle: g.document && g.document.title ? String(g.document.title) : 'The GATE Grind',
    strategy: 'api-v1',
    apiVersion: 1,
    branches: branchLabels.length > 0 ? branchLabels : branches.map(function (b) { return b.name; }),
    branch: branchLabel,
    routesScanned: [
      '/api/auth/me',
      '/api/users/me/stats',
      '/api/users/me/attempts',
      '/api/users/me/activity',
      '/api/subjects',
      '/api/syllabus',
      '/api/checkpoints/me',
      '/api/aptitude/attempts',
      '/api/aptitude/daily',
      '/api/lists',
      '/api/users/me/statistics/tests',
      '/api/mocks',
      '/subject-tests/catalog.json',
    ],
    subjects: subjects,
    aptitude: {
      dailyCompleted: dailyCompleted,
      timedTestsTaken: timedTestsTaken,
      topics: aptTopics,
    },
    lists: lists,
    tests: tests,
    progress: progress,
    totals: {
      pyqSolved: overallPyqSolved,
      pyqTotal: overallPyqTotal,
      overallPercent: overallPercent,
      mockCount: tests.filter(function (test) { return test.kind === 'regular_mock' || test.kind === 'custom_mock'; }).length,
      checkpointCount: checkpointsRaw ? arr(checkpointsRaw).length : 0,
      listCount: lists.length,
      aptitudeTopicCount: aptTopics.length,
      testCount: tests.length,
      subjectCount: subjects.length,
    },
    warnings: warnings,
  };
}
