import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AppDatabase } from '../server/types.js';
import { buildDemoWorkspace } from '../server/fixtures/demoWorkspace.js';
import { loadSubjectsTemplate } from '../server/services/subjectSeed.js';
import { createEmptyDatabase, getTodayLocal } from '../server/store.js';
import { buildStudyClockResponse } from '../server/services/studyClock.js';
import { buildOnThisDay } from '../server/services/highlights.js';
import { buildActivityHeatmap } from '../server/services/activity.js';

describe('buildDemoWorkspace (rich full-year showcase)', () => {
  it('clones subjectsTemplate.json without mutating it and layers lived-in progress', () => {
    const template = loadSubjectsTemplate().subjects;
    const beforeSnapshot = JSON.stringify(template);
    let saved: AppDatabase | null = null;
    const db = buildDemoWorkspace(
      createEmptyDatabase,
      getTodayLocal,
      (next) => {
        saved = next;
      },
      template,
    );

    // Template file data must stay untouched (zero personal progress).
    assert.equal(JSON.stringify(template), beforeSnapshot);
    assert.ok(saved);
    assert.equal(db.meta.isDemo, true);
    assert.equal(db.meta.setupDismissed, true);
    assert.equal(db.subjects.length, template.length);

    // Verify realistic lived-in progress spread.
    const totalLectures = db.subjects.reduce(
      (sum, s) => sum + s.chapters.reduce((a, c) => a + c.lectures.length, 0),
      0,
    );
    const doneLectures = db.subjects.reduce(
      (sum, s) => sum + s.chapters.reduce((a, c) => a + c.lectures.filter((l) => l.completed).length, 0),
      0,
    );
    assert.ok(doneLectures > 100 && doneLectures < totalLectures, `expected partial progress, got ${doneLectures}/${totalLectures}`);
    assert.ok(db.subjects.some((s) => s.pyqSolved > 0));
    assert.ok(db.subjects.some((s) => (s.plannedTests ?? []).some((t) => t.completed)));

    // FSRS revisions, closed days, TickTick cache, and GATE Grind snapshot populated.
    assert.ok(db.revisions.length >= 8);
    assert.ok(db.revisions.some((r) => r.lastStepBack));
    assert.ok(db.revisions.some((r) => r.history.length >= 2));
    assert.ok(db.ticktickCache.sessions.some((s) => !s.subjectId));
    assert.ok(db.gateGrindSnapshot);
    assert.ok((db.gateGrindSnapshot?.lists.length ?? 0) >= 3);
    assert.ok((db.gateGrindSnapshot?.tests.length ?? 0) >= 4);

    // Full-year Study Clock, 52-week ridgeline, Heatmap, and On This Day echoes.
    const today = getTodayLocal('+0530');
    assert.ok((db.studySessions?.length ?? 0) > 500);
    const clock = buildStudyClockResponse(db, today, 'all');
    const expectedWeeksElapsed = Math.min(
      52,
      Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${today.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000 / 7) + 1,
    );
    assert.equal(clock.ridgelineWeeks.length, 52);
    assert.equal(clock.ridgelineWeeks[0].weekStart, `${today.slice(0, 4)}-01-01`);
    assert.ok(clock.ridgelineActiveWeeks >= Math.max(1, expectedWeeksElapsed - 4));
    assert.ok(clock.clockTotalMinutes > 0);
    assert.ok(clock.chronotype);

    const heatmap = buildActivityHeatmap(db, today, 365, '+0530');
    assert.ok(heatmap.filter((d) => d.level > 0).length > 250);

    const echoes = buildOnThisDay(db, today);
    assert.ok(echoes.daysTracked >= 300);
    assert.ok(echoes.echoes.length >= 3);
  });

  it('falls back cleanly when templateSubjects is omitted', () => {
    const db = buildDemoWorkspace(createEmptyDatabase, getTodayLocal, () => {});
    assert.equal(db.meta.isDemo, true);
    assert.equal(db.subjects.length, 3);
    assert.ok((db.studySessions?.length ?? 0) > 200);
    assert.ok(db.gateGrindSnapshot);
  });
});
