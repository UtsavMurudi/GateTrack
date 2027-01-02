import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isValidTimezoneOffset } from '../server/services/dateUtils.ts';
import { SETTINGS_INT_BOUNDS } from '../server/services/validation.ts';
import { clamp, formatDateShort } from '../src/utils/format.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function getSettingBound(key: string): [number, number] {
  const entry = SETTINGS_INT_BOUNDS.find(([k]) => k === key);
  assert.ok(entry, `Expected SETTINGS_INT_BOUNDS entry for ${key}`);
  return [entry[1], entry[2]];
}

test('CMP-C1-001: CloseDayModal preview and copy match server neutral 1.00x factor on zero completed blocks', () => {
  const src = readRepoFile('src/components/CloseDayModal.tsx');

  // Verify projection uses neutral 1.0 daily factor (not currentPaceFactor) when effectiveActual is 0.
  assert.match(src, /const plannedForPace = plannedBase > 0 \? plannedBase : 1;/);
  assert.match(src, /const hasActual = effectiveActual > 0;/);
  assert.match(src, /const dailyFactor = hasActual\s*\?\s*clamp\(effectiveActual \/ plannedForPace, 0\.4, 2\.5\)\s*:\s*1\.0;/);
  assert.match(
    src,
    /const projectedEwma = clamp\(\s*ewmaAlpha \* dailyFactor \+ \(1 - ewmaAlpha\) \* currentPaceFactor,\s*0\.4,\s*2\.5,\s*\);/,
  );

  // Verify copy no longer promises unchanged pace.
  assert.ok(!src.includes('pace unchanged'));
  assert.match(src, /neutral 1\.00× factor applied/);
  assert.match(src, /pulls EWMA toward 1\.00×/);

  // Mathematical sanity check against server runCloseDay formula.
  const currentPaceFactor = 1.5;
  const alpha = 0.35;
  const dailyFactor = 1.0;
  const projectedEwma = clamp(alpha * dailyFactor + (1 - alpha) * currentPaceFactor, 0.4, 2.5);
  assert.equal(Number(projectedEwma.toFixed(3)), 1.325);
});

test('CMP-C1-002: DashboardView Daily Capacity RangeSlider matches backend weekday/weekend bounds', () => {
  const src = readRepoFile('src/components/DashboardView.tsx');
  const [wdMin, wdMax] = getSettingBound('weekdayCapacityMinutes');
  const [weMin, weMax] = getSettingBound('weekendCapacityMinutes');
  assert.equal(wdMin / 60, 1);
  assert.equal(wdMax / 60, 12);
  assert.equal(weMin / 60, 1);
  assert.equal(weMax / 60, 14);

  assert.match(src, /min=\{1\}/);
  assert.match(src, /max=\{isTodayWeekend \? 14 : 12\}/);
  assert.match(src, /footerRight=\{isTodayWeekend \? '1h — 14h' : '1h — 12h'\}/);
  assert.ok(!src.includes('min={3.5}'));
  assert.ok(!src.includes('footerRight="3.5h — 8.0h"'));
});

test('CMP-C1-003: GoalPlannerPanel Weekend Capacity RangeSlider matches backend 14h max', () => {
  const src = readRepoFile('src/components/GoalPlannerPanel.tsx');
  const [, weMax] = getSettingBound('weekendCapacityMinutes');
  assert.equal(weMax / 60, 14);

  const weekendSlider = src
    .split('<RangeSlider')
    .find((chunk) => chunk.includes('label="Weekend Capacity"'));
  assert.ok(weekendSlider, 'Expected Weekend Capacity RangeSlider');
  assert.match(weekendSlider, /max=\{14\}/);
  assert.match(weekendSlider, /footerRight="1h — 14h"/);
  assert.ok(!weekendSlider.includes('max={12}'));
});

test('CMP-C2-001: OnboardingWizard seeds CS/IT template via /sync/seed-subjects instead of skeleton-only /pyq/apply-branch', () => {
  const src = readRepoFile('src/components/OnboardingWizard.tsx');
  assert.match(
    src,
    /if \(startPath === 'template'\) \{[\s\S]*if \(primaryBranch === 'CSE'\) \{[\s\S]*await api\.post\('\/sync\/seed-subjects', \{\}\);[\s\S]*if \(secondaryBranch\) \{[\s\S]*await api\.post\('\/pyq\/apply-branch', \{\s*primaryBranch,\s*secondaryBranch,\s*mode: 'merge',/,
  );
  assert.match(
    src,
    /\} else \{\s*await api\.post\('\/pyq\/apply-branch', \{\s*primaryBranch,\s*secondaryBranch: secondaryBranch \|\| undefined,\s*mode: hasExisting \? 'merge' : 'replace',/,
  );
});

test('CMP-C2-002: OnboardingWizard omits CS/IT template subject IDs when primaryBranch is non-CSE', () => {
  const src = readRepoFile('src/components/OnboardingWizard.tsx');
  assert.match(src, /if \(startPath === 'template'\) \{\s*if \(primaryBranch !== 'CSE'\) return \[\];/);
  assert.match(
    src,
    /const isCseTemplate = startPath === 'template' && primaryBranch === 'CSE';\s*let validSelected =\s*isCseTemplate \|\| startPath === 'keep' \? selectedSubjectIds : \[\];/,
  );
  assert.match(
    src,
    /startPath === 'keep' \|\| isCseTemplate \|\| validSelected\.length > 0\s*\? \{ activeSubjectIds: validSelected \}\s*: \{\}/,
  );
  assert.match(
    src,
    /open &&\s*startPath === 'template' &&\s*primaryBranch === 'CSE' &&\s*templateSubjects\.length > 0/,
  );
  assert.match(src, /onPrimaryBranchChange=\{handlePrimaryBranchChange\}/);
});

test('CMP-C2-003: QuickStopwatchDrawer listens to storage events, reads live state, and checks StudySegmentSaveResult', () => {
  const src = readRepoFile('src/components/QuickStopwatchDrawer.tsx');
  assert.match(src, /window\.addEventListener\('storage', onStorage\);/);
  assert.match(src, /window\.removeEventListener\('storage', onStorage\);/);
  assert.match(src, /e\.key === null \|\| e\.key === `gcc-stopwatch:\$\{stopwatchId\}`/);

  // handleToggleRun and handleFinish must branch on current.running from readStopwatch(stopwatchId).
  const runningChecks = src.match(/const current = readStopwatch\(stopwatchId\);\s*if \(current\.running\)/g) ?? [];
  assert.equal(runningChecks.length, 2, 'Expected both handleToggleRun and handleFinish to read live running state');
  assert.ok(!src.includes('if (running) {'));

  // handleFinish must inspect StudySegmentSaveResult before toasting "Saved session".
  assert.match(src, /result\.status === 'saved'/);
  assert.match(src, /result\.status === 'queued'/);
  assert.match(src, /result\.status === 'failed'/);
  assert.match(src, /Session not saved:/);
});

test('CMP-C2-005: ReportsView shares busySessionIds Set across assign, edit, and delete controls', () => {
  const src = readRepoFile('src/components/ReportsView.tsx');
  assert.match(src, /const \[busySessionIds, setBusySessionIds\] = useState<Set<string>>\(\(\) => new Set\(\)\);/);
  assert.match(src, /const busySessionIdsRef = useRef<Set<string>>\(new Set\(\)\);/);
  assert.ok(!src.includes('deletingId'));
  assert.ok(!src.includes('assigningId'));
  assert.equal((src.match(/disabled=\{busySessionIds\.has\(item\.id\)\}/g) ?? []).length, 3);
  assert.equal((src.match(/if \(busySessionIdsRef\.current\.has\(session\.id\)\) return;/g) ?? []).length, 2);
});

test('CMP-C2-006: OnboardingWizard resets primaryBranch and secondaryBranch on reopen', () => {
  const src = readRepoFile('src/components/OnboardingWizard.tsx');
  assert.match(src, /setPrimaryBranch\(data\.settings\.examBranch \?\? 'CSE'\);/);
  assert.match(src, /setSecondaryBranch\(data\.settings\.secondaryBranch \?\? ''\);/);
  assert.match(src, /data\.settings\.examBranch,\s*data\.settings\.secondaryBranch,/);
});

test('CMP-C2-007: OnboardingWizard reuses shared isValidTimezoneOffset instead of looser regex', () => {
  const src = readRepoFile('src/components/OnboardingWizard.tsx');
  assert.match(src, /import \{ isValidTimezoneOffset \} from '@shared\/services\/dateUtils';/);
  assert.match(src, /const timezoneOffsetValid = isValidTimezoneOffset\(timezoneOffset\);/);
  assert.ok(!src.includes('(?:0\\d|1[0-4]):?[0-5]\\d'));

  // Confirm shared validator rejects out-of-range offsets previously accepted by client regex.
  assert.equal(isValidTimezoneOffset('+1430'), false);
  assert.equal(isValidTimezoneOffset('-1300'), false);
  assert.equal(isValidTimezoneOffset('-1201'), false);
  assert.equal(isValidTimezoneOffset('+1401'), false);
  assert.equal(isValidTimezoneOffset('+0530'), true);
  assert.equal(isValidTimezoneOffset('+1400'), true);
  assert.equal(isValidTimezoneOffset('-1200'), true);
});

test('CMP-C3-001: InfoTip recomputes viewport coordinates on capture-phase scroll and resize', () => {
  const src = readRepoFile('src/components/ui/InfoTip.tsx');
  assert.match(src, /window\.addEventListener\('scroll', scheduleUpdate, true\);/);
  assert.match(src, /window\.addEventListener\('resize', scheduleUpdate\);/);
  assert.match(src, /window\.removeEventListener\('scroll', scheduleUpdate, true\);/);
  assert.match(src, /window\.removeEventListener\('resize', scheduleUpdate\);/);
  assert.match(src, /if \(isMobile\) \{\s*setCoords\(null\);\s*return;\s*\}/);
});

test('CMP-C3-002: InfoTip clamps against actual rendered bubble width capped at 340px (not 260px)', () => {
  const src = readRepoFile('src/components/ui/InfoTip.tsx');
  assert.ok(!src.includes('const maxW = 260;'));
  assert.match(src, /const maxAllowedW = Math\.min\(340, Math\.max\(0, window\.innerWidth - 24\)\);/);
  assert.match(src, /const measuredW = bubbleRef\.current\?\.getBoundingClientRect\(\)\.width \?\? 0;/);
  assert.match(src, /const maxW = measuredW > 0 \? Math\.min\(measuredW, maxAllowedW\) : maxAllowedW;/);
  assert.match(src, /ref=\{bubbleRef\}/);
});

test('CMP-C3-003: RangeSlider handles pointercancel by invoking onCancel or flushing pending commit', () => {
  const src = readRepoFile('src/components/ui/RangeSlider.tsx');
  assert.match(src, /onCancel\?: \(\) => void;/);
  assert.match(
    src,
    /onPointerCancel=\{\(\) => \{\s*if \(onCancel\) \{[\s\S]*?dirtyRef\.current = false;\s*onCancel\(\);\s*\} else \{\s*flushCommit\(\);\s*\}\s*\}\}/,
  );
});

test('CMP-C3-004: TopBarTimerPill checks live timer existence and branches on current.running', () => {
  const src = readRepoFile('src/components/TopBarTimerPill.tsx');
  assert.match(
    src,
    /const live = listActiveStopwatches\(\)\.find\(\(sw\) => sw\.blockId === activeTimer\.blockId\);\s*if \(!live\) \{/,
  );
  assert.match(src, /if \(current\.running\) \{/);
  assert.ok(!src.includes('if (activeTimer.running) {'));
});

test('CMP-C3-005: WalkthroughSpotlight keydown guard also blocks shortcuts behind open native <dialog>', () => {
  const src = readRepoFile('src/components/WalkthroughSpotlight.tsx');
  assert.match(src, /document\.querySelector\('\[aria-modal="true"\], dialog\[open\]'\)/);
});

test('CMP-C3-006: OverflowMenu flipLeft accounts for rendered/max menu width instead of hardcoded 180px', () => {
  const src = readRepoFile('src/components/ui/OverflowMenu.tsx');
  assert.ok(!src.includes('rect.right < 180'));
  assert.match(src, /const menuWidth = measuredWidth > 0 \? measuredWidth : Math\.min\(260, window\.innerWidth - 24\);/);
  assert.match(src, /setFlipLeft\(spaceLeft < menuWidth && spaceRight >= spaceLeft\);/);
});

test('CMP-C3-007: OverflowMenu restores focus to triggerRef on Tab and Shift+Tab', () => {
  const src = readRepoFile('src/components/ui/OverflowMenu.tsx');
  assert.match(
    src,
    /if \(e\.key === 'Tab'\) \{\s*if \(e\.shiftKey\) \{\s*e\.preventDefault\(\);\s*closeAndRestore\(\);\s*\} else \{\s*triggerRef\.current\?\.focus\(\);\s*setOpen\(false\);\s*\}\s*return;\s*\}/,
  );
});

test('CMP-C6-008: WrappedDeckModal handles clicking the active period tab while on a historical key', () => {
  const src = readRepoFile('src/components/highlights/WrappedDeckModal.tsx');
  assert.match(
    src,
    /if \(opt\.id === period\) \{\s*const latestKey = data\?\.availableKeys\[0\]\?\.key \?\? '';\s*if \(periodKey !== latestKey\) \{\s*setPeriodKey\(''\);\s*setSlideIdx\(0\);\s*setDir\('next'\);\s*void loadWrapped\(opt\.id\);\s*\}\s*return;\s*\}/,
  );
});

test('CMP-C6-009: StatsPosterCard disables Print button when an error is displayed', () => {
  const src = readRepoFile('src/components/highlights/StatsPosterCard.tsx');
  assert.match(src, /disabled=\{loading \|\| Boolean\(error\) \|\| !poster\}/);
});

test('CMP-C7-001: DppsPanel disables actual-minutes input, edit, and delete while DPP save/delete is in flight', () => {
  const src = readRepoFile('src/components/curriculum/DppsPanel.tsx');
  assert.match(
    src,
    /placeholder=\{`\$\{dpp\.estimatedMinutes\}m`\}\s*disabled=\{Boolean\(busyKeys\?\.has\(`dpp-actual:\$\{dpp\.id\}`\) \|\| busyKeys\?\.has\(`dpp:\$\{dpp\.id\}`\)\)\}/,
  );
  assert.equal(
    (src.match(/disabled=\{Boolean\(busyKeys\?\.has\(`dpp:\$\{dpp\.id\}`\) \|\| busyKeys\?\.has\(`dpp-actual:\$\{dpp\.id\}`\)\)\}/g) ?? []).length,
    2,
  );
});

test('CMP-C7-002: TargetHoursPanel formats lastRebalancedAt in local timezone instead of slicing UTC date', () => {
  const src = readRepoFile('src/components/curriculum/TargetHoursPanel.tsx');
  assert.ok(!src.includes('formatDateShort(section.lastRebalancedAt.slice(0, 10))'));
  assert.match(src, /formatIsoTimestampLocalDate\(section\.lastRebalancedAt\)/);

  // Verify local-date conversion matches local Date getters.
  const iso = '2026-12-31T19:00:00.000Z';
  const dt = new Date(iso);
  const expectedLocalIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  assert.equal(typeof formatDateShort(expectedLocalIso), 'string');
  assert.ok(formatDateShort(expectedLocalIso).length > 0);
});
