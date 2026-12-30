import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  Subject,
  TickTickFocusResponse,
  TickTickStatus,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatMinutes as formatMin, formatTimeInOffset } from '@/utils/format';
import { readBoolPref, writeBoolPref } from '@/utils/theme';
import {
  SurfaceCard,
  RangeSlider,
  FieldInput,
  FieldSelect,
  PanelFrame,
  Sparkline,
  StatusDot,
  ActionButton,
  ProgressRing,
} from './ui';
import { RefreshCw, Tag, X } from 'lucide-react';

export interface TickTickViewProps {
  today: string;
  subjects: Subject[];
  settings: AppSettings;
  ticktickStatus?: TickTickStatus;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefreshBootstrap: () => Promise<void>;
  onOpenSettings?: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const TickTickView: React.FC<TickTickViewProps> = ({
  today,
  subjects,
  settings,
  ticktickStatus,
  onUpdateSettings,
  onRefreshBootstrap,
  onOpenSettings,
  onNotify,
}) => {
  const [date, setDate] = useState(today);
  const [focus, setFocus] = useState<TickTickFocusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [tipDismissed, setTipDismissed] = useState<boolean>(() =>
    readBoolPref('gcc-ticktick-tip-dismissed', false)
  );
  const [draftTargetMin, setDraftTargetMin] = useState(settings.dailyEffortTargetMinutes || 240);
  const loadSeqRef = useRef(0);
  const activeDateRef = useRef(date);
  activeDateRef.current = date;

  const dismissTip = () => {
    setTipDismissed(true);
    writeBoolPref('gcc-ticktick-tip-dismissed', true);
  };

  useEffect(() => {
    setDraftTargetMin(settings.dailyEffortTargetMinutes || 240);
  }, [settings.dailyEffortTargetMinutes]);

  const loadFocus = useCallback(
    async (targetDate: string, refresh = false) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      try {
        const res = await api.get<TickTickFocusResponse>(
          `/ticktick/focus?date=${encodeURIComponent(targetDate)}${refresh ? '&refresh=1' : ''}`,
          { snapshotKey: `ticktick:${targetDate}`, useSnapshotOnOffline: true }
        );
        if (seq !== loadSeqRef.current) return;
        setFocus(res);
        if (refresh) {
          await onRefreshBootstrap();
          if (seq !== loadSeqRef.current) return;
          const stopwatchCount = res.sessions.filter((s) => s.type === 1).length;
          onNotify(
            res.source === 'live'
              ? `Synced TickTick stopwatch sessions (${stopwatchCount} on ${targetDate}).`
              : res.warning ?? 'Loaded cached TickTick sessions.',
            res.source === 'live' ? 'olive' : 'amber'
          );
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        onNotify(err instanceof Error ? err.message : 'Failed to load TickTick focus.', 'red');
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [onNotify, onRefreshBootstrap]
  );

  useEffect(() => {
    void loadFocus(date, false);
  }, [date, loadFocus]);

  const handleAssign = async (sessionId: string, subjectId: string) => {
    const reqDate = date;
    const reqSeq = ++loadSeqRef.current;
    try {
      const res = await api.post<TickTickFocusResponse>('/ticktick/assign', {
        sessionId,
        subjectId: subjectId || null,
        date: reqDate,
      });
      if (activeDateRef.current === reqDate && loadSeqRef.current === reqSeq) {
        setFocus(res);
      }
      await onRefreshBootstrap();
      onNotify(subjectId ? 'Session assigned to subject.' : 'Session unassigned.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to assign session.', 'red');
    }
  };

  const dailyTotal = focus?.dailyTotalMinutes ?? 0;
  const targetMin = draftTargetMin;
  const effortPct = Math.min(100, Math.round((dailyTotal / targetMin) * 100));
  const handleDailyQuotaChange = (hours: number) => {
    const minutes = Math.max(30, Math.min(720, Math.round(hours * 60)));
    setDraftTargetMin(minutes);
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
  const sessions = (focus?.sessions ?? []).filter((s) => s.type === 1);
  const unassignedCount = focus?.unassignedCount ?? 0;

  return (
    <div className="flex-col gap-4">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">SEPARATE EFFORT RING</span>
          <h1 className="page-title-mono" style={{ margin: 0 }}>
            Reports &amp; Effort
          </h1>
        </div>
        <span className="badge badge-neutral tabular-nums">
          {(focus?.source ?? 'cache').toUpperCase()} · {focus?.timezoneOffset ?? settings.timezoneOffset}
        </span>
      </div>

      <div className="bento-grid">
        <section className="metal-card col-span-5 flex-col gap-3" data-tour="tt-effort-hero" style={{ padding: '20px' }}>
          <div className="flex-between flex-wrap gap-2">
            <div className="flex-col" style={{ gap: '2px' }}>
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <StatusDot color="cobalt" />
                <span className="font-mono-tech" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.85 }}>
                  TickTick · Connection Summary
                </span>
              </div>
              <h3 className="surface-card-title" style={{ margin: 0, color: 'inherit' }}>
                TickTick Focus Telemetry
              </h3>
            </div>
            <div className="flex-row gap-2">
              <div style={{ width: '140px' }}>
                <FieldInput
                  type="date"
                  value={date}
                  onChange={(e) => {
                    if (e.target.value) setDate(e.target.value);
                  }}
                  aria-label="Select focus date"
                />
              </div>
              <ActionButton
                size="sm"
                className="hit-expand"
                disabled={loading}
                onClick={() => void loadFocus(date, true)}
              >
                <RefreshCw size={12} />
                {loading ? 'Syncing...' : 'Refresh'}
              </ActionButton>
            </div>
          </div>

          <div className="flex-row gap-4" style={{ alignItems: 'center' }}>
            <PanelFrame padding="md" className="flex-col" style={{ alignItems: 'center', width: '158px', flexShrink: 0 }}>
              <ProgressRing
                percent={effortPct}
                color="cobalt"
                size={116}
                valueText={formatMin(dailyTotal)}
                subText={`/ ${(targetMin / 60).toFixed(1)}h`}
                ariaLabel="Daily focus effort quota"
              />
              <span className="font-mono-tech text-cobalt tabular-nums" style={{ fontSize: '11px', fontWeight: 700 }}>
                {effortPct}% DAILY QUOTA
              </span>
            </PanelFrame>

            <PanelFrame padding="md" className="flex-col gap-2 flex-1">
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <StatusDot color="olive" />
                <span
                  className="font-mono-tech text-muted"
                  style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}
                >
                  Stopwatch
                </span>
              </div>
              <div className="tabular-nums text-bright" style={{ fontSize: '18px', fontWeight: 700, lineHeight: 1.2 }}>
                {focus?.stopwatchMinutes ?? 0}m
                <span className="text-muted" style={{ fontSize: '12px', fontWeight: 500, marginLeft: '6px' }}>
                  logged today
                </span>
              </div>
              <div
                className="font-mono-tech tabular-nums text-muted"
                style={{
                  fontSize: '11.5px',
                  paddingTop: '8px',
                  borderTop: '1px solid var(--border-subtle)',
                }}
              >
                7-day total: <strong className="text-bright">{formatMin(focus?.weeklyTotalMinutes ?? 0)}</strong>
              </div>
              {(focus?.bySubject?.length ?? 0) > 0 && (
                <Sparkline
                  variant="bar"
                  height={40}
                  color="var(--sky-pop)"
                  ariaLabel="Effort distribution by subject"
                  data={focus!.bySubject.slice(0, 7).map((item) => ({
                    label: item.subjectCode,
                    value: item.minutes,
                    detail: `${item.subjectCode}: ${formatMin(item.minutes)}`,
                  }))}
                />
              )}
            </PanelFrame>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
            <RangeSlider
              min={1}
              max={12}
              step={0.5}
              value={+(targetMin / 60).toFixed(1)}
              onChange={handleDailyQuotaChange}
              onCommit={handleDailyQuotaCommit}
              label="Daily Effort Quota"
              valueDisplay={`${(targetMin / 60).toFixed(1)}h (${targetMin}m)`}
              footerLeft="Changes the daily quota ring and dashboard effort quota"
              footerRight="1h – 12h"
              accentColor="cobalt"
            />
          </div>

          <div className="flex-between font-mono-tech tabular-nums flex-wrap gap-2" style={{ fontSize: '11px', borderTop: '1px solid var(--border-subtle)', paddingTop: '10px', color: 'inherit', opacity: 0.88 }}>
            <span>OFFSET: {focus?.timezoneOffset ?? settings.timezoneOffset}</span>
            <span>
              TASKS:{' '}
              {ticktickStatus?.taskSyncEnabled
                ? `${ticktickStatus.linkedTaskCount ?? 0} LINKED → ${(ticktickStatus.taskSyncProjectName || 'Inbox').toUpperCase()}`
                : 'OFF'}
            </span>
            <span>SOURCE: {(focus?.source ?? 'cache').toUpperCase()}</span>
          </div>
        </section>

        <div className="col-span-7" data-tour="tt-effort-subjects" style={{ display: 'flex', flexDirection: 'column' }}>
        <SurfaceCard
          className="flex-1"
          code="SUBJECT & AUTO-TAG RULES"
          title="Effort By Subject"
          status={unassignedCount > 0 ? 'amber' : 'olive'}
          headerRight={
            unassignedCount > 0 ? (
              <span className="badge badge-amber tabular-nums">
                <StatusDot color="amber" pulse />
                {unassignedCount} Unassigned ({focus?.unassignedMinutes ?? 0}m)
              </span>
            ) : (
              <span className="badge badge-olive">
                <StatusDot color="olive" />
                All Assigned
              </span>
            )
          }
        >
          <div className="flex-col gap-3">
            {focus?.warning && !/demo mode/i.test(focus.warning) && (
              <div className="feedback-callout flex-row gap-2" style={{ padding: '12px 14px', alignItems: 'center' }}>
                <StatusDot color="amber" />
                <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit' }}>
                  {focus.warning}
                </span>
              </div>
            )}

            {!tipDismissed && (
              <div className="feedback-callout flex-between gap-2" style={{ padding: '12px 14px', alignItems: 'flex-start' }}>
                <div className="flex-row gap-2" style={{ alignItems: 'flex-start' }}>
                  <Tag size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit' }}>
                    Effort Ring stays separate from lecture speed so raw focus time never silently corrupts your timetable pace. Tag TickTick tasks like <strong>[OS]</strong>, <strong>#DBMS</strong>, or <strong>OS Morning</strong> for automatic matching.
                  </span>
                </div>
                <button
                  type="button"
                  className="tip-dismiss hit-expand"
                  aria-label="Dismiss tip"
                  onClick={dismissTip}
                  style={{ flexShrink: 0 }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            )}

            {focus && focus.bySubject.length > 0 ? (
              <div className="grid-2">
                {focus.bySubject.map((item) => (
                  <div key={item.subjectId} className="ui-list-item">
                    <div>
                      <div className="ui-list-item-title">
                        {item.subjectCode} · {item.subjectName}
                      </div>
                      <div className="ui-list-item-meta tabular-nums">
                        Stopwatch {item.stopwatchMinutes}m
                      </div>
                    </div>
                    <span className="font-mono-tech text-cobalt tabular-nums" style={{ fontSize: '14px', fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {formatMin(item.minutes)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                No subject-assigned focus minutes for {date} yet.
              </span>
            )}
          </div>
        </SurfaceCard>
        </div>
      </div>

      {/* Cached Sessions List with One-Click Subject Dropdown */}
      <div data-tour="tt-effort-sessions">
      <SurfaceCard
        code="LOCAL FOCUS SESSIONS"
        title={`Sessions on ${date} (${sessions.length})`}
        status={unassignedCount > 0 ? 'amber' : 'cobalt'}
        titleBadge={
          unassignedCount > 0 ? (
            <span className="badge badge-amber">
              {unassignedCount} unmapped
            </span>
          ) : undefined
        }
      >
        {sessions.length === 0 ? (
          <div className="feedback-callout flex-col gap-2" style={{ alignItems: 'center', textAlign: 'center', padding: '26px 20px' }}>
            <StatusDot color="off" />
            <h3 className="ui-empty-title" style={{ color: 'inherit' }}>
              No focus sessions cached for {date}
            </h3>
            <p className="ui-empty-desc" style={{ color: 'inherit', opacity: 0.9 }}>
              Configure your TickTick Personal API Token in Settings and hit Refresh, or switch the date picker above.
            </p>
            {onOpenSettings && (
              <ActionButton size="sm" variant="primary" onClick={onOpenSettings}>
                Open Settings
              </ActionButton>
            )}
          </div>
        ) : (
          <PanelFrame padding="sm">
            <div className="ui-table-wrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Task / Title</th>
                    <th>Duration</th>
                    <th>Tags</th>
                    <th>Assign Subject</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((session) => (
                    <tr key={session.id}>
                      <td>
                        <span className="badge badge-olive">
                          Stopwatch
                        </span>
                      </td>
                      <td>
                        <div className="text-bright" style={{ fontWeight: 600 }}>
                          {session.taskTitle ?? session.title}
                        </div>
                        <div className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px' }}>
                          {formatTimeInOffset(session.startTime, focus?.timezoneOffset ?? settings.timezoneOffset)} – {formatTimeInOffset(session.endTime, focus?.timezoneOffset ?? settings.timezoneOffset)}
                          {session.autoMatchedBy ? ` · matched: ${session.autoMatchedBy}` : ''}
                        </div>
                      </td>
                      <td className="font-mono-tech text-cobalt tabular-nums" style={{ fontWeight: 700 }}>
                        {session.durationMinutes}m
                      </td>
                      <td className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                        {session.tags.length > 0 ? session.tags.join(', ') : '—'}
                      </td>
                      <td style={{ minWidth: '190px' }}>
                        <div className="flex-row gap-2">
                          <StatusDot color={session.subjectId ? 'olive' : 'amber'} />
                          <FieldSelect
                            value={session.subjectId ?? ''}
                            onChange={(e) => void handleAssign(session.id, e.target.value)}
                            options={[
                              { value: '', label: 'Unassigned (counts in Total)' },
                              ...subjects.map((s) => ({
                                value: s.id,
                                label: `${s.code} · ${s.name}`,
                              })),
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelFrame>
        )}
      </SurfaceCard>
      </div>
    </div>
  );
};
