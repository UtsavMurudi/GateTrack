import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  ComparisonBucket,
  DaySessionLogItem,
  RidgelineWeekRow,
  StudyClockRange,
  StudyClockResponse,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  listActiveStopwatches,
  STOPWATCH_EVENT,
  STUDY_SESSION_EVENT,
  type ActiveStopwatch,
} from '@/utils/stopwatch';
import { formatDateShort, formatMinutes, formatTimeInOffset } from '@/utils/format';
import {
  ActionButton,
  FieldInput,
  FieldSelect,
  InfoTip,
  PanelFrame,
  ProgressRing,
  RangeSlider,
  StatusDot,
} from './ui';
import { FullDayTimeline } from './FullDayTimeline';
import { Pencil, Plus, RefreshCw, Sparkles, Timer, Trash2 } from 'lucide-react';
import { StatsPosterCard } from './highlights/StatsPosterCard';
import { WrappedDeckModal } from './highlights/WrappedDeckModal';
import { StudyClockWheel, formatHourRange } from './reports/StudyClockWheel';
import { StudyRidgelineChart, formatHourStart } from './reports/StudyRidgelineChart';
import { PeriodComparisonCard, type ComparisonMode } from './reports/PeriodComparisonCard';
import { StudySessionModal } from './reports/StudySessionModal';

const BLOCK_KIND_LABELS: Record<string, string> = {
  lecture: 'Lecture',
  dpp: 'DPP',
  pyq: 'PYQ',
  revision: 'Revision',
  test: 'Mock / Test',
};

function inlineDeltaText(current: number, previous: number, deltaPct: number | null): string {
  if (current === 0 && previous === 0) return '0';
  if (deltaPct === null) return 'NEW';
  if (deltaPct > 0) return `↑ ${deltaPct}%`;
  if (deltaPct < 0) return `↓ ${Math.abs(deltaPct)}%`;
  return '0%';
}

function inlineDeltaClass(current: number, previous: number, deltaPct: number | null): string {
  if (current === 0 && previous === 0) return 'rpt-fact-delta rpt-fact-delta-flat';
  if (deltaPct === null) return 'rpt-fact-delta rpt-fact-delta-flat';
  if (deltaPct > 0) return 'rpt-fact-delta rpt-fact-delta-up';
  if (deltaPct < 0) return 'rpt-fact-delta rpt-fact-delta-down';
  return 'rpt-fact-delta rpt-fact-delta-flat';
}

function inlineMinuteDeltaText(diff: number): string {
  if (diff === 0) return '±0m';
  return diff > 0 ? `↑ ${formatMinutes(diff)}` : `↓ ${formatMinutes(Math.abs(diff))}`;
}

function inlineMinuteDeltaClass(diff: number): string {
  if (diff > 0) return 'rpt-fact-delta rpt-fact-delta-up';
  if (diff < 0) return 'rpt-fact-delta rpt-fact-delta-down';
  return 'rpt-fact-delta rpt-fact-delta-flat';
}

export interface ReportsViewProps {
  today: string;
  timezoneOffset: string;
  subjects: Subject[];
  settings: AppSettings;
  openWrappedSignal?: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefreshBootstrap: () => Promise<void>;
  onOpenStopwatch: (active: ActiveStopwatch | null) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  today,
  timezoneOffset,
  subjects,
  settings,
  openWrappedSignal = 0,
  onUpdateSettings,
  onRefreshBootstrap,
  onOpenStopwatch,
  onNotify,
}) => {
  const [date, setDate] = useState(today);
  const [clockRange, setClockRange] = useState<StudyClockRange>('week');
  const [compMode, setCompMode] = useState<ComparisonMode>('week');
  const [report, setReport] = useState<StudyClockResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [clockRangeLoading, setClockRangeLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [hoveredBucket, setHoveredBucket] = useState<ComparisonBucket | null>(null);
  const [hoveredRidge, setHoveredRidge] = useState<{ week: RidgelineWeekRow; hour: number } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<DaySessionLogItem | null>(null);
  const [draftTargetMin, setDraftTargetMin] = useState(settings.dailyEffortTargetMinutes || 240);
  const [activeTimer, setActiveTimer] = useState<ActiveStopwatch | null>(
    () => listActiveStopwatches()[0] ?? null,
  );
  const lastWrappedSignalRef = useRef(0);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    const syncTimer = () => {
      setActiveTimer(listActiveStopwatches()[0] ?? null);
    };
    syncTimer();
    window.addEventListener(STOPWATCH_EVENT, syncTimer);
    window.addEventListener('storage', syncTimer);
    return () => {
      window.removeEventListener(STOPWATCH_EVENT, syncTimer);
      window.removeEventListener('storage', syncTimer);
    };
  }, []);

  useEffect(() => {
    setDraftTargetMin(settings.dailyEffortTargetMinutes || 240);
  }, [settings.dailyEffortTargetMinutes]);

  useEffect(() => {
    if (openWrappedSignal > lastWrappedSignalRef.current) {
      lastWrappedSignalRef.current = openWrappedSignal;
      setWrappedOpen(true);
    }
  }, [openWrappedSignal]);

  const activeDateRef = useRef(date);
  const activeRangeRef = useRef(clockRange);
  const reportRef = useRef(report);
  activeDateRef.current = date;
  activeRangeRef.current = clockRange;
  reportRef.current = report;

  const loadReport = useCallback(async (targetDate: string, targetRange: StudyClockRange): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const prev = reportRef.current;
    const isRangeOnlySwitch = Boolean(prev && prev.date === targetDate && prev.clockRange !== targetRange);
    setError(null);
    if (isRangeOnlySwitch) {
      setClockRangeLoading(true);
    } else {
      setLoading(true);
      if (!prev || prev.date !== targetDate) {
        setReport(null);
      }
    }
    try {
      const res = await api.get<StudyClockResponse>(
        `/study/clock?date=${encodeURIComponent(targetDate)}&clockRange=${encodeURIComponent(targetRange)}`,
        { snapshotKey: `reports:${targetDate}:${targetRange}`, useSnapshotOnOffline: true },
      );
      if (seq !== loadSeqRef.current) return false;
      setReport(res);
      return true;
    } catch (err) {
      if (seq !== loadSeqRef.current) return false;
      setReport(null);
      setError(err instanceof Error ? err.message : 'Failed to load Study Reports.');
      return false;
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setClockRangeLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadReport(date, clockRange);
  }, [date, clockRange, loadReport]);

  useEffect(() => {
    const onRecorded = () => {
      void loadReport(activeDateRef.current, activeRangeRef.current);
      void onRefreshBootstrap();
    };
    window.addEventListener(STUDY_SESSION_EVENT, onRecorded);
    return () => window.removeEventListener(STUDY_SESSION_EVENT, onRecorded);
  }, [loadReport, onRefreshBootstrap]);

  const handleReload = async () => {
    const ok = await loadReport(date, clockRange);
    if (ok) {
      onNotify('Reloaded GateTrack study report.', 'cobalt');
    }
  };

  const handleAssignSubject = async (session: DaySessionLogItem, subjectId: string) => {
    setAssigningId(session.id);
    try {
      await api.patch(`/study/sessions/${encodeURIComponent(session.id)}`, {
        subjectId: subjectId || null,
      });
      await Promise.all([
        loadReport(activeDateRef.current, activeRangeRef.current),
        onRefreshBootstrap(),
      ]);
      onNotify(subjectId ? 'Session assigned to subject.' : 'Session unassigned.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update session subject.', 'red');
    } finally {
      setAssigningId(null);
    }
  };

  const handleDeleteSession = async (session: DaySessionLogItem) => {
    setDeletingId(session.id);
    try {
      await api.delete(`/study/sessions/${encodeURIComponent(session.id)}`);
      const [reloaded] = await Promise.all([
        loadReport(activeDateRef.current, activeRangeRef.current),
        onRefreshBootstrap(),
      ]);
      if (reloaded) {
        onNotify(`Deleted study session (${session.durationMinutes}m).`, 'olive');
      } else {
        onNotify(`Deleted study session (${session.durationMinutes}m); refresh to update view.`, 'amber');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete session.', 'red');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDailyQuotaCommit = (hours: number) => {
    const minutes = Math.max(30, Math.min(720, Math.round(hours * 60)));
    void onUpdateSettings({
      dailyEffortTargetMinutes: minutes,
      weeklyEffortTargetMinutes: minutes * 7,
    }).then((ok) => {
      if (ok === false) setDraftTargetMin(settings.dailyEffortTargetMinutes || 240);
    });
  };

  const activeComparison = report
    ? compMode === 'week'
      ? report.weekComparison
      : report.monthComparison
    : null;

  const clockMax = useMemo(() => {
    if (!report) return 60;
    return Math.max(...report.hourlyMinutes, 30);
  }, [report]);

  const focusedHour = hoveredHour ?? report?.peakHour ?? null;
  const focusedHourMinutes =
    focusedHour !== null && report ? report.hourlyMinutes[focusedHour] ?? 0 : 0;
  const focusedHourShare =
    report && report.clockTotalMinutes > 0
      ? Math.round((focusedHourMinutes / report.clockTotalMinutes) * 100)
      : 0;

  const selectedDayBucket = report?.weekComparison.buckets.find((b) => b.date === report.date) ?? null;
  const selectedDayCur = selectedDayBucket?.currentMinutes ?? report?.dayStudiedMinutes ?? 0;
  const selectedDayPrev = selectedDayBucket?.previousMinutes ?? 0;
  const selectedDayDeltaPct =
    selectedDayPrev > 0 ? Math.round(((selectedDayCur - selectedDayPrev) / selectedDayPrev) * 100) : null;
  const selectedDayLabel = report
    ? report.date === report.today
      ? 'Today'
      : selectedDayBucket
        ? selectedDayBucket.label
        : formatDateShort(report.date)
    : 'Today';

  const dailyEffortMinutes = report?.dailyTotalMinutes ?? 0;
  const effortPct = draftTargetMin > 0 ? Math.min(100, Math.round((dailyEffortMinutes / draftTargetMin) * 100)) : 0;
  const unassignedCount = report?.unassignedCount ?? 0;

  return (
    <div className="flex-col" style={{ gap: '26px' }}>
      {/* Clean Quick Facts header + date/refresh controls */}
      <section className="flex-col" style={{ gap: '16px' }} aria-label="Quick facts">
        <div className="rpt-page-head">
          <h1 className="rpt-title-underline">Reports &amp; Effort</h1>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <div style={{ width: '144px' }}>
              <FieldInput
                type="date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) setDate(e.target.value);
                }}
                aria-label="Select report date"
              />
            </div>
            <ActionButton
              size="sm"
              onClick={() => onOpenStopwatch(activeTimer)}
            >
              {activeTimer ? (
                <StatusDot
                  color={activeTimer.running ? 'olive' : 'cobalt'}
                  pulse={activeTimer.running}
                />
              ) : (
                <Timer size={12} aria-hidden="true" />
              )}
              {activeTimer
                ? activeTimer.running
                  ? 'Open Stopwatch'
                  : 'Resume Stopwatch'
                : 'Start Stopwatch'}
            </ActionButton>
            <ActionButton
              size="sm"
              disabled={loading}
              onClick={() => void handleReload()}
            >
              <RefreshCw size={12} aria-hidden="true" />
              Reload
            </ActionButton>
            <button
              type="button"
              className="wrap-btn-pop poster-print-hide"
              onClick={() => setWrappedOpen(true)}
            >
              <Sparkles size={12} aria-hidden="true" />
              GATE Wrapped
            </button>
          </div>
        </div>

        <div className="rpt-facts-grid">
          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">{selectedDayLabel}</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(selectedDayCur) : '—'}
              </span>
              {report && (
                <span className={inlineDeltaClass(selectedDayCur, selectedDayPrev, selectedDayDeltaPct)}>
                  {inlineDeltaText(selectedDayCur, selectedDayPrev, selectedDayDeltaPct)}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report
                ? `vs. ${formatMinutes(selectedDayPrev)} (last ${selectedDayBucket?.key ?? 'wk'})`
                : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">This week</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.weekComparison.currentTotalMinutes) : '—'}
              </span>
              {report && (
                <span
                  className={inlineDeltaClass(
                    report.weekComparison.currentTotalMinutes,
                    report.weekComparison.previousTotalMinutes,
                    report.weekComparison.deltaPct,
                  )}
                >
                  {inlineDeltaText(
                    report.weekComparison.currentTotalMinutes,
                    report.weekComparison.previousTotalMinutes,
                    report.weekComparison.deltaPct,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report ? `vs. ${formatMinutes(report.weekComparison.previousTotalMinutes)} (last week)` : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">This month</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.monthComparison.currentTotalMinutes) : '—'}
              </span>
              {report && (
                <span
                  className={inlineDeltaClass(
                    report.monthComparison.currentTotalMinutes,
                    report.monthComparison.previousTotalMinutes,
                    report.monthComparison.deltaPct,
                  )}
                >
                  {inlineDeltaText(
                    report.monthComparison.currentTotalMinutes,
                    report.monthComparison.previousTotalMinutes,
                    report.monthComparison.deltaPct,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report ? `vs. ${formatMinutes(report.monthComparison.previousTotalMinutes)} (${report.monthComparison.prevLabel})` : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">Daily average</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.weekComparison.avgMinutes) : '—'}
              </span>
              <span className="rpt-fact-unit">/day</span>
              {report && (
                <span
                  className={inlineMinuteDeltaClass(
                    report.weekComparison.avgMinutes - report.weekComparison.prevAvgMinutes,
                  )}
                >
                  {inlineMinuteDeltaText(
                    report.weekComparison.avgMinutes - report.weekComparison.prevAvgMinutes,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report
                ? `vs. ${formatMinutes(report.weekComparison.prevAvgMinutes)}/day · ${report.weekComparison.daysStudied}/7 active`
                : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">Most active day</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.weekComparison.bestMinutes) : '—'}
              </span>
              {report?.weekComparison.bestLabel && (
                <span className="rpt-fact-unit">{report.weekComparison.bestLabel.toUpperCase()}</span>
              )}
              {report && (
                <span
                  className={inlineMinuteDeltaClass(
                    report.weekComparison.bestMinutes - report.weekComparison.prevBestMinutes,
                  )}
                >
                  {inlineMinuteDeltaText(
                    report.weekComparison.bestMinutes - report.weekComparison.prevBestMinutes,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report ? `vs. ${formatMinutes(report.weekComparison.prevBestMinutes)} (last week)` : 'Loading...'}
            </span>
          </div>
        </div>
      </section>

      {error && (
        <div className="feedback-callout flex-between flex-wrap gap-2" style={{ padding: '12px 14px' }}>
          <span className="font-mono-tech" style={{ fontSize: '12px' }}>
            {error}
          </span>
          <ActionButton size="sm" onClick={() => void loadReport(date, clockRange)}>
            Retry
          </ActionButton>
        </div>
      )}

      {/* Daily Effort Quota & Per-Subject Breakdown */}
      <section className="rpt-divider-section" aria-label="Effort quota and subject breakdown">
        <div className="rpt-section-head">
          <h2 className="rpt-section-title">Effort by Subject · {formatDateShort(date)}</h2>
          {unassignedCount > 0 ? (
            <span className="badge badge-amber tabular-nums">
              <StatusDot color="amber" />
              {unassignedCount} Unassigned ({formatMinutes(report?.unassignedMinutes ?? 0)})
            </span>
          ) : (
            <span className="badge badge-olive">
              <StatusDot color="olive" />
              All Assigned
            </span>
          )}
        </div>

        <div className="bento-grid">
          <PanelFrame padding="md" className="col-span-5 flex-col gap-3">
            <div className="flex-row gap-4" style={{ alignItems: 'center' }}>
              <ProgressRing
                percent={effortPct}
                color="cobalt"
                size={96}
                valueText={formatMinutes(dailyEffortMinutes)}
                subText={`/ ${(draftTargetMin / 60).toFixed(1)}h`}
                ariaLabel="Daily study effort quota"
              />
              <div className="flex-col gap-1 flex-1" style={{ minWidth: 0 }}>
                <span className="font-mono-tech text-cobalt tabular-nums" style={{ fontSize: '12px', fontWeight: 700 }}>
                  {effortPct}% DAILY QUOTA
                </span>
                <span className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '11.5px' }}>
                  7-day total: <strong className="text-bright">{formatMinutes(report?.weeklyTotalMinutes ?? 0)}</strong>
                </span>
              </div>
            </div>
            <RangeSlider
              min={1}
              max={12}
              step={0.5}
              value={+(draftTargetMin / 60).toFixed(1)}
              onChange={(hours) => setDraftTargetMin(Math.max(30, Math.min(720, Math.round(hours * 60))))}
              onCommit={handleDailyQuotaCommit}
              label="Daily Effort Quota"
              valueDisplay={`${(draftTargetMin / 60).toFixed(1)}h (${draftTargetMin}m)`}
              footerLeft="Syncs with Dashboard Focus Effort ring"
              footerRight="1h – 12h"
              accentColor="cobalt"
            />
          </PanelFrame>

          <PanelFrame padding="md" className="col-span-7 flex-col gap-2">
            {!report || report.bySubject.length === 0 ? (
              <div className="ui-empty-state" style={{ padding: '24px 12px' }}>
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  No subject-assigned sessions on {formatDateShort(date)}.
                </span>
              </div>
            ) : (
              <div className="grid-2" style={{ gap: '8px' }}>
                {report.bySubject.map((item) => (
                  <div key={item.subjectId} className="ui-list-item">
                    <div style={{ minWidth: 0 }}>
                      <div className="ui-list-item-title">
                        {item.subjectCode} · {item.subjectName}
                      </div>
                      <div className="ui-list-item-meta tabular-nums">
                        {item.sessionCount} session{item.sessionCount === 1 ? '' : 's'}
                      </div>
                    </div>
                    <span
                      className="font-mono-tech text-cobalt tabular-nums"
                      style={{ fontSize: '14px', fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                      {formatMinutes(item.minutes)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </PanelFrame>
        </div>
      </section>

      <h2 className="rpt-title-underline" style={{ alignSelf: 'flex-start', marginBottom: '-10px' }}>
        Charts
      </h2>

      {/* Side-by-side Charts Row */}
      <div className="rpt-charts-grid">
        <PeriodComparisonCard
          compMode={compMode}
          activeComparison={activeComparison}
          loading={loading && !report}
          date={date}
          hoveredBucket={hoveredBucket}
          onCompModeChange={setCompMode}
          onHoverBucket={setHoveredBucket}
          onSelectDate={setDate}
        />

        {/* Right: 24-slice Study Clock */}
        <section className="rpt-chart-section" aria-label="Study clock" aria-busy={clockRangeLoading}>
          <div className="rpt-section-head">
            <h3 className="rpt-section-title">Study Clock</h3>
            <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
              <div className="rpt-seg" role="group" aria-label="Study clock history window">
                {(
                  [
                    ['week', 'Week'],
                    ['30d', '30D'],
                    ['all', 'All'],
                  ] as Array<[StudyClockRange, string]>
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className="rpt-seg-btn"
                    aria-pressed={clockRange === val}
                    onClick={() => {
                      setHoveredHour(null);
                      setClockRange(val);
                    }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <InfoTip
                className="rpt-clock-tip"
                align="end"
                placement="below"
                label="About clock range"
                text={'WEEK: Selected Mon–Sun week\n30D: Last 30 days\nALL: All logged sessions'}
              />
            </div>
          </div>

          <div className="rpt-legend">
            <span className="rpt-legend-item">
              <span>12 PM</span>
              <span
                style={{
                  display: 'inline-block',
                  width: '56px',
                  height: '7px',
                  background: 'linear-gradient(90deg, #c6e2ff, #63acff, #0066ff)',
                }}
              />
              <span>12 AM</span>
            </span>
          </div>

          {loading && !report ? (
            <div className="rpt-skel" style={{ height: '240px' }} />
          ) : (
            <>
              <div
                className="rpt-clock-body"
                style={{ opacity: clockRangeLoading ? 0.65 : 1, transition: 'opacity 140ms ease' }}
              >
                <div className="rpt-clock-wrap">
                  <StudyClockWheel
                    hourlyMinutes={report?.hourlyMinutes ?? Array.from({ length: 24 }, () => 0)}
                    clockMax={clockMax}
                    hoveredHour={hoveredHour}
                    onHoverHour={setHoveredHour}
                  />
                </div>
                <div className="rpt-clock-stats-row">
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {hoveredHour !== null ? 'Selected hour' : 'Busiest hour'}
                    </span>
                    <span className="rpt-side-value" style={{ fontSize: '24px' }}>
                      {focusedHour !== null ? formatHourStart(focusedHour) : '—'}
                    </span>
                    {focusedHour !== null && (
                      <span className="rpt-side-sub">{formatHourRange(focusedHour)}</span>
                    )}
                  </div>
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {hoveredHour !== null ? 'Time in hour' : 'Time in busiest hour'}
                    </span>
                    <span className="rpt-side-value" style={{ fontSize: '24px' }}>
                      {focusedHour !== null ? formatMinutes(focusedHourMinutes) : '—'}
                    </span>
                    {focusedHour !== null && (
                      <span className="rpt-side-sub">
                        {focusedHourShare}% of {formatMinutes(report?.clockTotalMinutes ?? 0)}
                      </span>
                    )}
                  </div>
                  {report?.chronotype && (
                    <div className="rpt-side-stat">
                      <span className="rpt-side-label">Pattern</span>
                      <span
                        className="rpt-side-value"
                        style={{ fontSize: '18px', whiteSpace: 'normal', lineHeight: 1.2 }}
                      >
                        {report.chronotype.toUpperCase()}
                      </span>
                      {report.chronotypeNote && (
                        <span className="rpt-side-sub">{report.chronotypeNote}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="rpt-inline-readout">
                {clockRange === 'week' &&
                report &&
                report.clockTotalMinutes === 0 &&
                report.ridgelineYearTotalMinutes > 0 ? (
                  <span className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    <span>No stopwatch sessions logged this week yet.</span>
                    <ActionButton
                      size="sm"
                      onClick={() => {
                        setHoveredHour(null);
                        setClockRange('30d');
                      }}
                    >
                      View 30D
                    </ActionButton>
                  </span>
                ) : (
                  'Hover or tab through any slice to inspect its exact hour total.'
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Yearly Study Ridgeline */}
      <section className="rpt-divider-section" aria-label="Yearly study ridgeline">
        <div className="rpt-section-head">
          <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
            <h3 className="rpt-section-title">Ridgeline</h3>
            <InfoTip
              className="rpt-clock-tip"
              align="start"
              placement="below"
              label="How to read the ridgeline"
              text={'Each line = 1 week starting Jan 1 (Week 1 top → Week 52 Dec 31 bottom)\nDefault window: 6 AM → 12 AM (18 waking hours)\nAuto-expands to 12 AM–12 AM if you study overnight'}
            />
          </div>
          {report && (
            <span className="font-mono-tech text-secondary tabular-nums" style={{ fontSize: '11px' }}>
              {formatMinutes(report.ridgelineYearTotalMinutes)} studied ·{' '}
              <strong className="text-bright">{report.ridgelineActiveWeeks} / 52</strong> weeks active
            </span>
          )}
        </div>

        {loading && !report ? (
          <div className="rpt-skel" style={{ height: '320px' }} />
        ) : report ? (
          <div className="rpt-playback-wrap">
            <p className="rpt-ridge-headline">
              {report.ridgelinePeakHour !== null ? (
                <>
                  Your favourite time to study was{' '}
                  <strong>{formatHourStart(report.ridgelinePeakHour)}</strong>
                </>
              ) : (
                'Start a stopwatch run to shape your year'
              )}
            </p>
            <StudyRidgelineChart
              weeks={report.ridgelineWeeks ?? []}
              hoveredRidge={hoveredRidge}
              onHoverRidge={setHoveredRidge}
            />
            <div className="rpt-inline-readout" style={{ textAlign: 'center' }}>
              {hoveredRidge ? (
                <>
                  <strong>{hoveredRidge.week.label}</strong> ({hoveredRidge.week.rangeLabel}) · Week total{' '}
                  <strong>{formatMinutes(hoveredRidge.week.totalMinutes)}</strong>
                </>
              ) : (
                'Hover along any week line to inspect each hour.'
              )}
            </div>
          </div>
        ) : null}
      </section>

      {/* Full 12:00 AM -> 12:00 AM Timing Tape */}
      <FullDayTimeline date={date} report={report} loading={loading && !report} />

      {/* Stats Poster */}
      <StatsPosterCard refreshStamp={`${date}:${report?.dayStudiedMinutes ?? 0}:${report?.ridgelineYearTotalMinutes ?? 0}`} />

      {/* Streamlined Unified Day Session Log with Manual Add, Reassign & Edit */}
      <section className="rpt-divider-section" aria-label="Day session log">
        <div className="rpt-section-head">
          <h3 className="rpt-section-title">
            Session Log · {formatDateShort(date)} ({report?.dayLog.length ?? 0})
          </h3>
          <ActionButton
            size="sm"
            variant="primary"
            onClick={() => {
              setEditingSession(null);
              setSessionModalOpen(true);
            }}
          >
            <Plus size={12} aria-hidden="true" />
            Log Session
          </ActionButton>
        </div>

        {!report || report.dayLog.length === 0 ? (
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', padding: '8px 0' }}>
            <StatusDot color="off" />
            <span className="font-mono-tech text-secondary" style={{ fontSize: '12px' }}>
              No sessions on {formatDateShort(date)}. Start the stopwatch from the top bar or log a session manually.
            </span>
          </div>
        ) : (
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Title</th>
                  <th>Subject</th>
                  <th>Type</th>
                  <th>Duration</th>
                  <th style={{ width: '160px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {report.dayLog.map((item) => (
                  <tr key={`${item.id}:${item.startMinute}`}>
                    <td className="font-mono-tech tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      {formatTimeInOffset(item.startTime, timezoneOffset)} –{' '}
                      {formatTimeInOffset(item.endTime, timezoneOffset)}
                    </td>
                    <td className="text-bright" style={{ fontWeight: 600 }}>
                      {item.title}
                    </td>
                    <td style={{ minWidth: '170px' }}>
                      <FieldSelect
                        aria-label={`Assign subject for ${item.title}`}
                        value={item.subjectId ?? ''}
                        disabled={assigningId === item.id}
                        onChange={(e) => void handleAssignSubject(item, e.target.value)}
                        options={[
                          { value: '', label: 'Unassigned' },
                          ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
                        ]}
                      />
                    </td>
                    <td>
                      <span className="badge badge-olive">
                        {BLOCK_KIND_LABELS[item.kind ?? 'lecture'] ?? 'Lecture'}
                      </span>
                    </td>
                    <td className="font-mono-tech tabular-nums" style={{ fontWeight: 700 }}>
                      {formatMinutes(item.durationMinutes)}
                    </td>
                    <td>
                      <div className="flex-row gap-1">
                        <ActionButton
                          size="sm"
                          aria-label={`Edit ${item.title} session`}
                          onClick={() => {
                            setEditingSession(item);
                            setSessionModalOpen(true);
                          }}
                        >
                          <Pencil size={12} aria-hidden="true" />
                          Edit
                        </ActionButton>
                        <ActionButton
                          size="sm"
                          status="red"
                          disabled={deletingId === item.id}
                          aria-label={`Delete ${item.title} study session`}
                          onClick={() => void handleDeleteSession(item)}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          Delete
                        </ActionButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <StudySessionModal
        open={sessionModalOpen}
        defaultDate={date}
        timezoneOffset={timezoneOffset}
        subjects={subjects}
        session={editingSession}
        onClose={() => {
          setSessionModalOpen(false);
          setEditingSession(null);
        }}
        onSaved={async () => {
          await Promise.all([
            loadReport(activeDateRef.current, activeRangeRef.current),
            onRefreshBootstrap(),
          ]);
        }}
        onNotify={onNotify}
      />

      <WrappedDeckModal
        open={wrappedOpen}
        onClose={() => setWrappedOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
};
