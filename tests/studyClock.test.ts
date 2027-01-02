import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildMonthComparison,
  buildStudyClockResponse,
  buildWeekComparison,
  buildWindowGaps,
  classifyChronotype,
  distributeIntoHourlyBuckets,
  mergeRanges,
  sliceIntervalByLocalDay,
} from '../server/services/studyClock.js';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-study-clock-'));
process.env.GCC_DATA_DIR = TMP_DIR;
process.on('exit', () => {
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors on exit
  }
});

test('mergeRanges coalesces overlapping and adjacent intervals', () => {
  const merged = mergeRanges([
    { start: 600, end: 690 },
    { start: 660, end: 720 },
    { start: 720, end: 750 },
    { start: 800, end: 820 },
    { start: 900, end: 900 }, // zero-length ignored
  ]);
  assert.deepEqual(merged, [
    { start: 600, end: 750 },
    { start: 800, end: 820 },
  ]);
});

test('sliceIntervalByLocalDay splits a session crossing 12:00 AM IST cleanly', () => {
  // 2026-12-25 23:30 IST -> 2026-12-26 00:45 IST
  const startMs = Date.parse('2026-12-25T23:30:00+05:30');
  const endMs = Date.parse('2026-12-26T00:45:00+05:30');
  const slices = sliceIntervalByLocalDay(startMs, endMs, '+0530');
  assert.deepEqual(slices, [
    { date: '2026-12-25', startMinute: 1410, endMinute: 1440 },
    { date: '2026-12-26', startMinute: 0, endMinute: 45 },
  ]);
});

test('distributeIntoHourlyBuckets splits cross-hour sessions accurately', () => {
  const hourly = Array.from({ length: 24 }, () => 0);
  distributeIntoHourlyBuckets(630, 705, hourly); // 10:30 - 11:45
  assert.equal(hourly[10], 30);
  assert.equal(hourly[11], 45);
  assert.equal(hourly.reduce((a, b) => a + b, 0), 75);
});

test('buildWindowGaps splits elapsed vs future cleanly at nowMinute', () => {
  const gaps = buildWindowGaps([{ start: 540, end: 600 }], 0, 1440, 720);
  assert.deepEqual(gaps, [
    { startMinute: 0, endMinute: 540, durationMinutes: 540, isFuture: false },
    { startMinute: 600, endMinute: 720, durationMinutes: 120, isFuture: false },
    { startMinute: 720, endMinute: 1440, durationMinutes: 720, isFuture: true },
  ]);
});

test('weekComparison computes elapsed-day average including 0m rest days and deltas', () => {
  const daily = new Map<string, number>([
    ['2026-12-21', 120], // Mon this week
    ['2026-12-23', 180], // Wed this week (Tue was 0m rest day!)
    ['2026-12-14', 60],  // Mon last week
    ['2026-12-16', 140], // Wed last week
  ]);
  // Anchor on Wed 2026-12-23, today is Thu 2026-12-24 (4 elapsed days: Mon..Thu)
  const wk = buildWeekComparison(daily, '2026-12-23', '2026-12-24');
  assert.equal(wk.currentTotalMinutes, 300);
  assert.equal(wk.previousTotalMinutes, 200);
  assert.equal(wk.deltaMinutes, 100);
  assert.equal(wk.deltaPct, 50);
  assert.equal(wk.daysStudied, 2);
  assert.equal(wk.elapsedDays, 4);
  assert.equal(wk.avgMinutes, 75); // 300 / 4 elapsed days (includes 0m Tue & Thu)
  assert.equal(wk.bestLabel, 'Wed');
  assert.equal(wk.bestMinutes, 180);
  assert.equal(wk.prevBestMinutes, 140);
  assert.equal(wk.prevAvgMinutes, Math.round(200 / 7));
});

test('monthComparison labels partial Week 5 cleanly with daysInBucket metadata', () => {
  const daily = new Map<string, number>([
    ['2026-12-02', 90],
    ['2026-12-30', 120],
  ]);
  const mo = buildMonthComparison(daily, '2026-12-30', '2026-12-30');
  assert.equal(mo.buckets.length, 5);
  assert.equal(mo.buckets[4].key, 'Week 5');
  assert.equal(mo.buckets[4].daysInBucket, 3);
  assert.equal(mo.buckets[4].label, 'Week 5');
  assert.equal(mo.buckets[4].detailLabel, 'Days 29–31 (3d)');
  assert.equal(mo.buckets[4].currentMinutes, 120);
  assert.equal(mo.deltaPct, null); // previous month is 0
  assert.equal(mo.avgMinutes, Math.round(210 / 5)); // all 5 weeks elapsed by Dec 30
});

test('classifyChronotype identifies dawn, morning, midday, evening, night, midnight, split-shift, and all-day', () => {
  const empty = Array.from({ length: 24 }, () => 0);
  assert.equal(classifyChronotype(empty), null);

  const dawn = Array.from({ length: 24 }, (_, h) => (h === 5 ? 120 : h === 10 ? 20 : 0));
  assert.equal(classifyChronotype(dawn), 'Dawn Chaser');

  const morning = Array.from({ length: 24 }, (_, h) => (h === 9 ? 120 : h === 14 ? 20 : 0));
  assert.equal(classifyChronotype(morning), 'Early Bird');

  const midday = Array.from({ length: 24 }, (_, h) => (h === 12 ? 120 : h === 20 ? 20 : 0));
  assert.equal(classifyChronotype(midday), 'Midday Grinder');

  const evening = Array.from({ length: 24 }, (_, h) => (h === 19 ? 120 : h === 10 ? 20 : 0));
  assert.equal(classifyChronotype(evening), 'Evening Scholar');

  const night = Array.from({ length: 24 }, (_, h) => (h === 22 ? 180 : h === 13 ? 30 : 0));
  assert.equal(classifyChronotype(night), 'Night Owl');

  const midnight = Array.from({ length: 24 }, (_, h) => (h === 2 ? 120 : h === 15 ? 20 : 0));
  assert.equal(classifyChronotype(midnight), 'Midnight Marathon');

  const split = Array.from({ length: 24 }, (_, h) => (h === 8 || h === 20 ? 90 : h === 14 ? 10 : 0));
  assert.equal(classifyChronotype(split), 'Split-Shift');

  const allDay = Array.from({ length: 24 }, (_, h) => (h === 9 || h === 14 || h === 19 ? 60 : 0));
  assert.equal(classifyChronotype(allDay), 'All-Day Engine');

  // Predominantly evening (60.2% in 17..21, peak 18) must not be masked by overlapping 17:00 in afternoon (39.8%).
  const eveningHeavy = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 49, 60, 100, 30, 33, 47, 122, 83, 94, 62, 0, 0];
  assert.equal(classifyChronotype(eveningHeavy), 'Evening Scholar');

  // Afternoon-dominant session should still classify as Afternoon Sprinter.
  const afternoon = Array.from({ length: 24 }, (_, h) => (h === 16 ? 120 : h === 19 ? 20 : 0));
  assert.equal(classifyChronotype(afternoon), 'Afternoon Sprinter');
});

test('buildStudyClockResponse tracks studySessions, computes bySubject, merges overlaps, preserves 1440m total, and skips date-only markers', async () => {
  const { createEmptyDatabase } = await import('../server/store.js');
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'sub-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 0,
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'sub-os',
          title: 'Processes',
          order: 0,
          lectures: [
            {
              id: 'lec-1',
              title: 'OS Lec 1',
              order: 0,
              durationMinutes: 60,
              completed: true,
              completedAt: '2026-12-26T10:15:00+05:30',
            },
            {
              id: 'lec-2',
              title: 'OS Lec 2',
              order: 1,
              durationMinutes: 60,
              completed: true,
              completedAt: '2026-12-26', // date-only should be skipped
            },
          ],
        },
      ],
      dpps: [],
      pyqSolved: 0,
      pyqTarget: 50,
      pyqLogs: [],
    },
  ];
  db.studySessions = [
    {
      id: 'sw-1',
      source: 'stopwatch',
      subjectId: 'sub-os',
      subjectCode: 'OS',
      kind: 'lecture',
      title: 'OS Morning',
      startTime: '2026-12-26T09:00:00+05:30',
      endTime: '2026-12-26T10:00:00+05:30',
      durationMinutes: 60,
      date: '2026-12-26',
    },
    {
      id: 'sw-2',
      source: 'stopwatch',
      subjectId: 'sub-os',
      subjectCode: 'OS',
      kind: 'dpp',
      title: 'OS Processes Block',
      // Overlaps 09:30-10:00 with sw-1; unique union should be 09:00-10:30 = 90m
      startTime: '2026-12-26T09:30:00+05:30',
      endTime: '2026-12-26T10:30:00+05:30',
      durationMinutes: 60,
      date: '2026-12-26',
    },
  ];

  // Now = 15:00 IST (900m)
  const res = buildStudyClockResponse(db, '2026-12-26', 'week', '2026-12-26T15:00:00+05:30');
  assert.equal(res.dayStudiedMinutes, 90);
  assert.equal(res.dailyTotalMinutes, 90); // merged union matches dayStudiedMinutes on overlaps
  assert.equal(res.dayUnstudiedElapsedMinutes, 810); // 900 - 90
  assert.equal(res.dayRemainingMinutes, 540); // 1440 - 900
  assert.equal(
    res.dayStudiedMinutes + res.dayUnstudiedElapsedMinutes + res.dayRemainingMinutes,
    1440,
  );
  // 24h longest elapsed gap = 00:00 -> 09:00 (540m)
  assert.equal(res.longestUnstudiedGap?.durationMinutes, 540);
  assert.equal(res.markers.length, 1); // date-only lec-2 skipped
  assert.equal(res.markers[0].title, 'OS Lec 1');
  assert.equal(res.dayLog.length, 2);
  assert.equal(res.dayLog[0].deletable, true);
  assert.equal(res.dayLog[1].deletable, true);
  // 52-week Playback ridgeline checks
  assert.equal(res.ridgelineWeeks.length, 52);
  assert.equal(res.ridgelineWeeks[51].totalMinutes, 90);
  assert.equal(res.ridgelineActiveWeeks, 1);
  assert.equal(res.ridgelineYearTotalMinutes, 90);
  assert.equal(res.ridgelinePeakHour, 9); // 09:00-10:00 has 60m vs 10:00-11:00 has 30m
  assert.equal(
    res.hourlyMinutes.reduce((acc, m) => acc + m, 0),
    res.clockTotalMinutes,
  );
});

test('buildStudyClockResponse reconciles rounded hourlyMinutes sum with clockTotalMinutes', async () => {
  const { createEmptyDatabase } = await import('../server/store.js');
  const db = createEmptyDatabase('+0530');
  db.studySessions = [
    {
      id: 'frac-1',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Frac 1',
      startTime: '2026-12-26T12:00:00+05:30',
      endTime: '2026-12-26T12:10:40+05:30', // 10.67m
      durationMinutes: 11,
      date: '2026-12-26',
    },
    {
      id: 'frac-2',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Frac 2',
      startTime: '2026-12-26T13:00:00+05:30',
      endTime: '2026-12-26T13:10:40+05:30', // 10.67m
      durationMinutes: 11,
      date: '2026-12-26',
    },
    {
      id: 'frac-3',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Frac 3',
      startTime: '2026-12-26T14:00:00+05:30',
      endTime: '2026-12-26T14:10:40+05:30', // 10.67m (total = 32.0m, independent round = 33m)
      durationMinutes: 11,
      date: '2026-12-26',
    },
  ];
  const res = buildStudyClockResponse(db, '2026-12-26', 'week', '2026-12-26T16:00:00+05:30');
  assert.equal(res.clockTotalMinutes, 32);
  assert.equal(
    res.hourlyMinutes.reduce((acc, m) => acc + m, 0),
    res.clockTotalMinutes,
  );
});

test('POST / DELETE / GET study-session routes enforce >=60s, deduplicate, and flag >6h', async () => {
  const { createApp } = await import('../server/index.js');
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Under 60s rejected
    const tooShort = await fetch(`${baseUrl}/api/study/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        blockId: 'blk-1',
        title: 'Quick Click',
        startTime: '2026-12-26T10:00:00.000Z',
        endTime: '2026-12-26T10:00:45.000Z',
      }),
    });
    assert.equal(tooShort.status, 400);

    // Over 24h rejected to prevent slicing stalls
    const tooLong = await fetch(`${baseUrl}/api/study/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        blockId: 'blk-1',
        title: 'Typo Year',
        startTime: '2026-12-26T10:00:00.000Z',
        endTime: '2027-12-26T10:00:00.000Z',
      }),
    });
    assert.equal(tooLong.status, 400);

    // DNS rebinding Host header rejected
    const { isAllowedHost } = await import('../server/index.js');
    assert.equal(isAllowedHost('127.0.0.1:3001'), true);
    assert.equal(isAllowedHost('localhost:5173'), true);
    assert.equal(isAllowedHost('[::1]:3001'), true);
    assert.equal(isAllowedHost('evil.example:3001'), false);
    assert.equal(isAllowedHost('127.0.0.1.evil.com'), false);

    // Valid 7h run saves as-is and flags exceedsSixHours
    const payload = {
      blockId: 'blk-long',
      kind: 'lecture',
      title: 'Overnight Timer',
      startTime: '2026-12-26T02:00:00.000Z',
      endTime: '2026-12-26T09:00:00.000Z',
    };
    const created1 = await fetch(`${baseUrl}/api/study/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(created1.status, 201);
    const body1 = (await created1.json()) as {
      session: { id: string; durationMinutes: number };
      exceedsSixHours: boolean;
    };
    assert.equal(body1.exceedsSixHours, true);
    assert.equal(body1.session.durationMinutes, 420);

    // Retry deduplicates
    const created2 = await fetch(`${baseUrl}/api/study/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body2 = (await created2.json()) as { session: { id: string } };
    assert.equal(body2.session.id, body1.session.id);

    // PATCH trims title and duration
    const patched = await fetch(`${baseUrl}/api/study/sessions/${body1.session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Trimmed Run',
        endTime: '2026-12-26T04:00:00.000Z',
      }),
    });
    assert.equal(patched.status, 200);
    const patchedBody = (await patched.json()) as {
      session: { title: string; durationMinutes: number };
      exceedsSixHours: boolean;
    };
    assert.equal(patchedBody.session.title, 'Trimmed Run');
    assert.equal(patchedBody.session.durationMinutes, 120);
    assert.equal(patchedBody.exceedsSixHours, false);

    // Clock endpoint returns the recorded session
    const clockRes = await fetch(`${baseUrl}/api/study/clock?date=2026-12-26&clockRange=all`);
    assert.equal(clockRes.status, 200);
    const clockBody = (await clockRes.json()) as {
      dayLog: Array<{ id: string }>;
      dailyTotalMinutes: number;
      unassignedCount: number;
    };
    assert.equal(clockBody.dayLog.length, 1);
    assert.equal(clockBody.dailyTotalMinutes, 120);
    assert.equal(clockBody.unassignedCount, 1);

    // Delete removes it cleanly
    const delRes = await fetch(`${baseUrl}/api/study/sessions/${body1.session.id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const clockAfter = await fetch(`${baseUrl}/api/study/clock?date=2026-12-26&clockRange=week`);
    const clockAfterBody = (await clockAfter.json()) as { dayLog: Array<{ id: string }> };
    assert.equal(clockAfterBody.dayLog.length, 0);

    // Distinct unlinked sessions (no blockId) starting at the same second must not collapse.
    const unlinkedA = await fetch(`${baseUrl}/api/study/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'OS Notes',
        startTime: '2026-12-26T11:00:00.000Z',
        endTime: '2026-12-26T11:05:00.000Z',
      }),
    });
    const unlinkedB = await fetch(`${baseUrl}/api/study/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'DBMS Notes',
        startTime: '2026-12-26T11:00:00.000Z',
        endTime: '2026-12-26T11:05:00.000Z',
      }),
    });
    const aBody = (await unlinkedA.json()) as { session: { id: string } };
    const bBody = (await unlinkedB.json()) as { session: { id: string } };
    assert.notEqual(aBody.session.id, bBody.session.id);

    await fetch(`${baseUrl}/api/study/sessions/${aBody.session.id}`, { method: 'DELETE' });
    await fetch(`${baseUrl}/api/study/sessions/${bBody.session.id}`, { method: 'DELETE' });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('ridgeline anchors Week 1 to Jan 1, isolates years, and excludes future days', async () => {
  const { createEmptyDatabase } = await import('../server/store.js');
  const db = createEmptyDatabase('+0530');
  db.studySessions = [
    {
      id: 'y2026-end',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Year-end 2026',
      startTime: '2026-12-31T09:00:00+05:30',
      endTime: '2026-12-31T10:00:00+05:30',
      durationMinutes: 60,
      date: '2026-12-31',
    },
    {
      id: 'y2027-day1',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'First day 2027',
      startTime: '2027-01-01T10:00:00+05:30',
      endTime: '2027-01-01T11:30:00+05:30',
      durationMinutes: 90,
      date: '2027-01-01',
    },
    {
      id: 'y2027-future',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Future 2027',
      startTime: '2027-01-10T10:00:00+05:30',
      endTime: '2027-01-10T11:00:00+05:30',
      durationMinutes: 60,
      date: '2027-01-10',
    },
  ];

  const r2027 = buildStudyClockResponse(db, '2027-01-03', 'week', '2027-01-03T12:00:00+05:30');
  assert.equal(r2027.ridgelineWeeks.length, 52);
  assert.equal(r2027.ridgelineWeeks[0].weekStart, '2027-01-01');
  assert.equal(r2027.ridgelineWeeks[0].weekEnd, '2027-01-07');
  assert.equal(r2027.ridgelineWeeks[0].totalMinutes, 90);
  assert.equal(r2027.ridgelineWeeks[51].weekEnd, '2027-12-31');
  assert.equal(r2027.ridgelineYearTotalMinutes, 90);
  assert.equal(r2027.ridgelineActiveWeeks, 1);

  const r2026 = buildStudyClockResponse(db, '2026-12-31', 'week', '2026-12-31T12:00:00+05:30');
  assert.equal(r2026.ridgelineWeeks[0].weekStart, '2026-01-01');
  assert.equal(r2026.ridgelineWeeks[51].weekStart, '2026-12-24');
  assert.equal(r2026.ridgelineWeeks[51].weekEnd, '2026-12-31');
  assert.equal(r2026.ridgelineWeeks[51].totalMinutes, 60);
  assert.equal(r2026.ridgelineYearTotalMinutes, 60);
});

test('resolveStudyDayWindow handles default, full-day, overnight, exact minutes, and shifted 24h cycle', async () => {
  const { resolveStudyDayWindow } = await import('../server/services/validation.js');

  const def = resolveStudyDayWindow(undefined, undefined);
  assert.equal(def.startMinute, 360);
  assert.equal(def.configuredEndMinute, 1440);
  assert.equal(def.configuredDurationMinutes, 1080);
  assert.equal(def.wrapsMidnightConfigured, false);
  assert.equal(def.isFullDayConfigured, false);

  const fullZero = resolveStudyDayWindow(0, 0);
  assert.equal(fullZero.startMinute, 0);
  assert.equal(fullZero.configuredEndMinute, 1440);
  assert.equal(fullZero.configuredDurationMinutes, 1440);
  assert.equal(fullZero.isFullDayConfigured, true);

  const overnight = resolveStudyDayWindow(300, 120); // 5 AM -> 2 AM
  assert.equal(overnight.startMinute, 300);
  assert.equal(overnight.configuredEndMinute, 1560);
  assert.equal(overnight.configuredDurationMinutes, 1260);
  assert.equal(overnight.wrapsMidnightConfigured, true);

  const exact = resolveStudyDayWindow(315, 105); // 5:15 AM -> 1:45 AM
  assert.equal(exact.configuredDurationMinutes, 1230);
  assert.equal(exact.configuredEndMinute, 1545);

  const shifted24 = resolveStudyDayWindow(360, 360); // 6 AM -> 6 AM
  assert.equal(shifted24.configuredEndMinute, 1800);
  assert.equal(shifted24.configuredDurationMinutes, 1440);
  assert.equal(shifted24.wrapsMidnightConfigured, true);

  const tooShort = resolveStudyDayWindow(360, 390); // 6 AM -> 6:30 AM
  assert.equal(tooShort.configuredDurationMinutes, 30);
});

test('buildStudyClockResponse studyWindow expands rightward to whole hour for post-window sessions and resolves active day', async () => {
  const { createEmptyDatabase } = await import('../server/store.js');
  const db = createEmptyDatabase('+0530');
  db.settings.studyDayStartMinute = 360; // 6:00 AM
  db.settings.studyDayEndMinute = 1440; // 12:00 AM
  db.studySessions = [
    {
      id: 'eve-1',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'Evening Session',
      startTime: '2027-01-02T22:00:00+05:30',
      endTime: '2027-01-02T23:00:00+05:30',
      durationMinutes: 60,
      date: '2027-01-02',
    },
    {
      id: 'late-ext',
      source: 'stopwatch',
      kind: 'pyq',
      title: 'Late Night Drill',
      startTime: '2027-01-03T03:15:00+05:30',
      endTime: '2027-01-03T04:00:00+05:30',
      durationMinutes: 45,
      date: '2027-01-03',
    },
  ];

  // Viewing Jan 2 at 3:30 AM on Jan 3: bar extends rightward from 12 AM to 4 AM (1680)
  const jan2 = buildStudyClockResponse(
    db,
    '2027-01-02',
    'week',
    '2027-01-03T03:30:00+05:30',
  );
  assert.equal(jan2.studyWindow.anchorDate, '2027-01-02');
  assert.equal(jan2.studyWindow.configuredEndMinute, 1440);
  assert.equal(jan2.studyWindow.displayEndMinute, 1680); // 4:00 AM (+1d)
  assert.equal(jan2.studyWindow.configuredDurationMinutes, 1080); // 18h denominator preserved
  assert.equal(jan2.studyWindow.isExtended, true);
  assert.equal(jan2.studyWindow.wrapsMidnight, true);
  assert.equal(jan2.studyWindow.nowMinute, 1650); // 3:30 AM (+1d)
  assert.equal(jan2.studyWindow.studiedMinutes, 75); // 60m + 15m elapsed of late-ext
  assert.equal(jan2.studyWindow.remainingMinutes, 30); // 3:30 AM -> 4:00 AM
  assert.equal(jan2.studyWindow.intervals.length, 2);
  assert.equal(jan2.studyWindow.intervals[1].startMinute, 1635);
  assert.equal(jan2.studyWindow.intervals[1].endMinute, 1680);

  // resolveActiveDay=true at 3:30 AM on Jan 3 switches to Jan 2 because of extended post-window session
  const dashWithExt = buildStudyClockResponse(
    db,
    '2027-01-03',
    'week',
    '2027-01-03T03:30:00+05:30',
    { resolveActiveDay: true },
  );
  assert.equal(dashWithExt.studyWindow.anchorDate, '2027-01-02');
  assert.equal(dashWithExt.studyWindow.isExtended, true);
  assert.equal(dashWithExt.studyWindow.nowMinute, 1650);

  // Without extended session, resolveActiveDay=true at 3:30 AM stays on Jan 3 with NOW hidden and all gaps future
  db.studySessions = [];
  const dashUpcoming = buildStudyClockResponse(
    db,
    '2027-01-03',
    'week',
    '2027-01-03T03:30:00+05:30',
    { resolveActiveDay: true },
  );
  assert.equal(dashUpcoming.studyWindow.anchorDate, '2027-01-03');
  assert.equal(dashUpcoming.studyWindow.isBeforeStart, true);
  assert.equal(dashUpcoming.studyWindow.nowMinute, null);
  assert.equal(dashUpcoming.studyWindow.remainingMinutes, 1080);
  assert.ok(dashUpcoming.studyWindow.gaps.every((g) => g.isFuture));

  // Overnight configured window 5:00 AM -> 2:00 AM stays live on Jan 2 at 1:15 AM on Jan 3 even with no sessions
  db.settings.studyDayStartMinute = 300;
  db.settings.studyDayEndMinute = 120;
  const dashOvernight = buildStudyClockResponse(
    db,
    '2027-01-03',
    'week',
    '2027-01-03T01:15:00+05:30',
    { resolveActiveDay: true },
  );
  assert.equal(dashOvernight.studyWindow.anchorDate, '2027-01-02');
  assert.equal(dashOvernight.studyWindow.configuredEndMinute, 1560);
  assert.equal(dashOvernight.studyWindow.displayEndMinute, 1560);
  assert.equal(dashOvernight.studyWindow.isExtended, false);
  assert.equal(dashOvernight.studyWindow.nowMinute, 1515); // 1:15 AM (+1d)
});

test('buildStudyClockResponse rounds fractional post-window end outward to next whole hour', async () => {
  const { createEmptyDatabase } = await import('../server/store.js');
  const db = createEmptyDatabase('+0530');
  db.settings.studyDayStartMinute = 360;
  db.settings.studyDayEndMinute = 1440;
  db.studySessions = [
    {
      id: 'post-midnight-1',
      source: 'stopwatch',
      kind: 'dpp',
      title: 'Quick Post Midnight',
      startTime: '2027-01-03T00:05:00+05:30',
      endTime: '2027-01-03T00:20:00+05:30',
      durationMinutes: 15,
      date: '2027-01-03',
    },
  ];
  const res = buildStudyClockResponse(db, '2027-01-02', 'week', '2027-01-03T06:00:00+05:30');
  assert.equal(res.studyWindow.displayEndMinute, 1500); // 1:00 AM (+1d)
  assert.equal(res.studyWindow.isExtended, true);
  assert.equal(res.studyWindow.studiedMinutes, 15);
  assert.equal(res.studyWindow.remainingMinutes, 0);
  assert.equal(
    res.studyWindow.studiedMinutes +
      res.studyWindow.unstudiedElapsedMinutes +
      res.studyWindow.remainingMinutes,
    res.studyWindow.displayDurationMinutes,
  );
});
