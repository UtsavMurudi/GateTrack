import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppBootstrapResponse,
  AppSettings,
  ConfidenceLevel,
  PendingPreviewSummary,
  RecallStatusResponse,
  ScheduledBlock,
  SyncPreviewResult,
  UpdateCheckStatus,
  UpdateJobState,
  UpdateJobStatus,
} from '@shared/types';
import { formatDateShort, formatTimerShort } from '@/utils/format';
import { api, type ConnectionStatus } from '@/utils/api';
import {
  dismissStopwatchFromBar,
  elapsedToActualMinutes,
  flushPendingStudySessions,
  listActiveStopwatches,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  startStopwatch,
  STOPWATCH_EVENT,
  STUDY_SESSION_EVENT,
  type ActiveStopwatch,
} from '@/utils/stopwatch';
import {
  readSidebarCollapsed,
  readStringPref,
  useTheme,
  writeSidebarCollapsed,
  writeStringPref,
  type ThemeMode,
} from '@/utils/theme';
import {
  SurfaceCard,
  PanelFrame,
  StatusDot,
  ActionButton,
  ThemeSwitch,
} from '@/components/ui';
import { DashboardView } from '@/components/DashboardView';
import { CurriculumView } from '@/components/CurriculumView';
import { TimetableView } from '@/components/TimetableView';
import { PyqTrackerView } from '@/components/PyqTrackerView';
import { RevisionView } from '@/components/RevisionView';
import { TickTickView } from '@/components/TickTickView';
import { ReportsView } from '@/components/ReportsView';
import { SettingsView } from '@/components/SettingsView';
import { SyncDiffModal } from '@/components/SyncDiffModal';
import { CloseDayModal } from '@/components/CloseDayModal';
import { OnboardingWizard } from '@/components/OnboardingWizard';
import { WalkthroughHubModal } from '@/components/WalkthroughHubModal';
import { WalkthroughSpotlight } from '@/components/WalkthroughSpotlight';
import {
  readCompletedWalkthroughs,
  WALKTHROUGHS,
  writeCompletedWalkthroughs,
  type WalkthroughItem,
} from '@/data/walkthroughs';
import {
  ArrowUpCircle,
  BarChart3,
  BookOpen,
  CalendarDays,
  Download,
  ExternalLink,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Settings as SettingsIcon,
  Target,
  Timer,
  X,
} from 'lucide-react';

type NavKey =
  | 'dashboard'
  | 'curriculum'
  | 'timetable'
  | 'pyq'
  | 'revision'
  | 'ticktick'
  | 'reports'
  | 'settings';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface NotifyOptions {
  durationMs?: number;
  action?: ToastAction;
}

interface ToastItem {
  id: number;
  message: string;
  tone: 'olive' | 'amber' | 'cobalt' | 'red';
  exiting?: boolean;
  action?: ToastAction;
  durationMs: number;
}

const ACTIVE_TAB_KEY = 'gcc-active-tab';
const DISMISSED_UPDATE_KEY = 'gcc-dismissed-update-version';
const UPDATING_TARGET_KEY = 'gcc-updating-target-version';
const UPDATING_STARTED_AT_KEY = 'gcc-updating-started-at';
const LAST_AUTOINDEX_TOAST_RUN_KEY = 'gcc-last-autoindex-toast-run';
const UPDATE_POLL_STUCK_MS = 90_000;
const ACTIVE_UPDATE_STATES = new Set<UpdateJobState>([
  'starting',
  'waiting_exit',
  'downloading',
  'verifying',
  'extracting',
  'pulling',
  'installing',
  'building',
  'restarting',
]);
const NAV_KEYS: NavKey[] = [
  'dashboard',
  'curriculum',
  'timetable',
  'pyq',
  'revision',
  'ticktick',
  'reports',
  'settings',
];

function isNavKey(v: string | null | undefined): v is NavKey {
  return Boolean(v && NAV_KEYS.includes(v as NavKey));
}

function readInitialTab(): NavKey {
  try {
    const hash = window.location.hash.replace(/^#/, '').split('?')[0];
    if (isNavKey(hash)) return hash;
  } catch {
    // Ignore history errors
  }
  const saved = readStringPref(ACTIVE_TAB_KEY);
  if (isNavKey(saved)) return saved;
  return 'dashboard';
}

const NAV_ITEMS: Array<{ key: NavKey; label: string; shortLabel: string; channel: string; icon: React.ReactNode }> = [
  { key: 'dashboard', label: 'Dashboard', shortLabel: 'Home', channel: 'Dashboard', icon: <LayoutDashboard size={15} aria-hidden="true" /> },
  { key: 'curriculum', label: 'Curriculum & DPPs', shortLabel: 'Syllabus', channel: 'Curriculum & DPPs', icon: <BookOpen size={15} aria-hidden="true" /> },
  { key: 'timetable', label: 'Timetable', shortLabel: 'Plan', channel: 'Timetable', icon: <CalendarDays size={15} aria-hidden="true" /> },
  { key: 'pyq', label: 'PYQ Grind', shortLabel: 'PYQ', channel: 'PYQ Grind', icon: <Target size={15} aria-hidden="true" /> },
  { key: 'revision', label: 'Revision Queue', shortLabel: 'Revise', channel: 'Revision Queue', icon: <Repeat size={15} aria-hidden="true" /> },
  { key: 'reports', label: 'Study Reports', shortLabel: 'Reports', channel: 'Study Reports', icon: <BarChart3 size={15} aria-hidden="true" /> },
  { key: 'ticktick', label: 'TickTick Effort', shortLabel: 'Effort', channel: 'TickTick Effort', icon: <Timer size={15} aria-hidden="true" /> },
  { key: 'settings', label: 'Settings', shortLabel: 'Settings', channel: 'Settings', icon: <SettingsIcon size={15} aria-hidden="true" /> },
];

export const App: React.FC = () => {
  const { mode, setMode } = useTheme();
  const [activeTab, setActiveTabState] = useState<NavKey>(() => readInitialTab());
  const [railOpen, setRailOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => readSidebarCollapsed());
  const [focusRequestBlockId, setFocusRequestBlockId] = useState<string | null>(null);
  const [activeTimer, setActiveTimer] = useState<ActiveStopwatch | null>(null);

  const setActiveTab = useCallback((next: NavKey) => {
    setActiveTabState(next);
    writeStringPref(ACTIVE_TAB_KEY, next);
    try {
      if (window.location.hash.replace(/^#/, '').split('?')[0] !== next) {
        window.history.replaceState(null, '', `#${next}`);
      }
    } catch {
      // Ignore history errors
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const hash = window.location.hash.replace(/^#/, '').split('?')[0];
      if (isNavKey(hash)) setActiveTabState(hash);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const syncTimer = () => {
      const active = listActiveStopwatches();
      setActiveTimer(active[0] ?? null);
    };
    syncTimer();
    const interval = window.setInterval(syncTimer, 1000);
    window.addEventListener(STOPWATCH_EVENT, syncTimer);
    window.addEventListener('storage', syncTimer);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener(STOPWATCH_EVENT, syncTimer);
      window.removeEventListener('storage', syncTimer);
    };
  }, []);

  const [data, setData] = useState<AppBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus | null>(null);
  const [updateJob, setUpdateJob] = useState<UpdateJobStatus>({ state: 'idle' });
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [startingUpdate, setStartingUpdate] = useState(false);
  const [updatePollStuck, setUpdatePollStuck] = useState(false);
  const [updatingTarget, setUpdatingTarget] = useState<string | null>(() => {
    const saved = readStringPref(UPDATING_TARGET_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  });
  const updatingStartedAtRef = useRef<string | null>(readStringPref(UPDATING_STARTED_AT_KEY));
  const hasCheckedUpdateResumeRef = useRef(false);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(() =>
    readStringPref(DISMISSED_UPDATE_KEY),
  );

  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncModalTab, setSyncModalTab] = useState<'preview' | 'paste' | 'json'>('paste');
  const [syncPreview, setSyncPreview] = useState<SyncPreviewResult | null>(null);
  const [pendingPreviews, setPendingPreviews] = useState<PendingPreviewSummary[]>([]);
  const [closeDayOpen, setCloseDayOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const onboardingAutoShownRef = useRef(false);
  const [walkthroughHubOpen, setWalkthroughHubOpen] = useState(false);
  const [activeWalkthrough, setActiveWalkthrough] = useState<WalkthroughItem | null>(null);
  const [walkthroughStepIndex, setWalkthroughStepIndex] = useState(0);
  const [tourSequence, setTourSequence] = useState<string[] | null>(null);
  const [completedWalkthroughs, setCompletedWalkthroughs] = useState<Set<string>>(() =>
    readCompletedWalkthroughs(),
  );
  const [tourExpandGoalSeq, setTourExpandGoalSeq] = useState(0);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(1);
  const toastTimers = useRef<Map<number, number>>(new Map());
  const pausedToasts = useRef<Set<number>>(new Set());
  const lastGateGrindSyncRef = useRef<string | null>(null);

  const dismissToast = useCallback((id: number) => {
    const existing = toastTimers.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      toastTimers.current.delete(id);
    }
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 150);
  }, []);

  const scheduleToastDismiss = useCallback((id: number, delayMs: number) => {
    const prev = toastTimers.current.get(id);
    if (prev !== undefined) window.clearTimeout(prev);
    const timer = window.setTimeout(() => dismissToast(id), delayMs);
    toastTimers.current.set(id, timer);
  }, [dismissToast]);

  const notify = useCallback(
    (
      message: string,
      tone: 'olive' | 'amber' | 'cobalt' | 'red' = 'cobalt',
      options?: NotifyOptions,
    ) => {
      const id = toastCounter.current++;
      const durationMs = options?.durationMs ?? (options?.action ? 6000 : 4600);
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, message, tone, action: options?.action, durationMs },
      ]);
      scheduleToastDismiss(id, durationMs);
    },
    [scheduleToastDismiss]
  );

  const loadBootstrap = useCallback(async () => {
    try {
      const res = await api.get<AppBootstrapResponse>('/bootstrap', {
        snapshotKey: 'bootstrap',
        useSnapshotOnOffline: true,
      });
      lastGateGrindSyncRef.current = res.meta.lastGateGrindSyncAt ?? '';
      setData(res);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Unable to reach local GCC server.',
        'amber'
      );
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const checkForUpdates = useCallback(
    async (force = false) => {
      setCheckingUpdates(true);
      try {
        const res = await api.get<UpdateCheckStatus>(
          force ? '/settings/update-check?force=1' : '/settings/update-check',
        );
        setUpdateStatus(res);
        if (force) {
          if (res.source === 'error') {
            notify(res.error ?? 'Could not check for updates.', 'amber');
          } else if (res.updateAvailable && res.latestVersion) {
            setDismissedUpdateVersion(null);
            notify(`Update available: v${res.latestVersion} (running v${res.currentVersion}).`, 'cobalt');
          } else {
            notify(`You're up to date on v${res.currentVersion}.`, 'olive');
          }
        }
      } catch (err) {
        if (force) {
          notify(
            err instanceof Error ? err.message : 'Unable to check for updates.',
            'amber',
          );
        }
      } finally {
        setCheckingUpdates(false);
      }
    },
    [notify],
  );

  const clearUpdatingTracking = useCallback(() => {
    updatingStartedAtRef.current = null;
    setStartingUpdate(false);
    setUpdatePollStuck(false);
    setUpdatingTarget(null);
    writeStringPref(UPDATING_TARGET_KEY, '');
    writeStringPref(UPDATING_STARTED_AT_KEY, '');
  }, []);

  const handleDismissUpdateError = useCallback(() => {
    clearUpdatingTracking();
    setUpdateJob({ state: 'idle' });
    void api.post('/settings/update/dismiss', {}).catch(() => {
      // Ignore dismiss failures when offline or if status was already cleared
    });
  }, [clearUpdatingTracking]);

  const handleApplyUpdate = useCallback(async () => {
    if (!updateStatus?.latestVersion || updatingTarget || startingUpdate) return;
    const target = updateStatus.latestVersion;
    setDismissedUpdateVersion(null);
    setUpdatePollStuck(false);
    // Do NOT start polling yet: wait until POST /update/apply returns 202 and
    // persists the new 'starting' status so an earlier 'done'/'error' cannot
    // prematurely abort or reload the page.
    setStartingUpdate(true);
    setUpdateJob({
      state: 'starting',
      mode: updateStatus.installMode,
      currentVersion: updateStatus.currentVersion,
      targetVersion: target,
      message: `Preparing update to v${target}…`,
      startedAt: new Date().toISOString(),
    });
    try {
      const res = await api.post<{
        started?: boolean;
        status?: UpdateJobStatus;
        error?: string;
      }>('/settings/update/apply', {});
      const nextStartedAt = res.status?.startedAt ?? new Date().toISOString();
      updatingStartedAtRef.current = nextStartedAt;
      writeStringPref(UPDATING_STARTED_AT_KEY, nextStartedAt);
      writeStringPref(UPDATING_TARGET_KEY, target);
      if (res.status) setUpdateJob(res.status);
      setStartingUpdate(false);
      setUpdatingTarget(target);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start update.';
      clearUpdatingTracking();
      setUpdateJob({
        state: 'error',
        targetVersion: target,
        error: msg,
        message: `Update failed: ${msg}`,
      });
      notify(msg, 'red');
    }
  }, [updateStatus, updatingTarget, startingUpdate, clearUpdatingTracking, notify]);

  // Poll updater status whenever an update is actively running (including after page refresh).
  useEffect(() => {
    if (!updatingTarget) return;
    let cancelled = false;
    let sawRestartGap = false;
    let reloadTimer: number | null = null;
    const pollBeganAt = Date.now();
    const stuckTimer = window.setTimeout(() => {
      if (!cancelled) setUpdatePollStuck(true);
    }, UPDATE_POLL_STUCK_MS);

    const poll = async () => {
      try {
        const res = await fetch('/api/settings/update/status', {
          cache: 'no-store',
          signal: AbortSignal.timeout(2500),
        });
        if (!res.ok) return;
        const job = (await res.json()) as UpdateJobStatus;
        if (cancelled) return;

        // Guard against a stale terminal status left over from a prior update run.
        const expectedStartedAt = updatingStartedAtRef.current;
        const isTerminal = job.state === 'done' || job.state === 'error';
        if (isTerminal && expectedStartedAt && job.startedAt && job.startedAt !== expectedStartedAt) {
          return;
        }

        setUpdateJob(job);

        if (job.state === 'done') {
          clearUpdatingTracking();
          notify(`Updated to v${job.targetVersion ?? updatingTarget}! Reloading…`, 'olive');
          reloadTimer = window.setTimeout(() => {
            window.location.reload();
          }, 900);
          return;
        }
        if (job.state === 'error') {
          clearUpdatingTracking();
          notify(job.error ?? job.message ?? 'Update failed.', 'red');
          return;
        }
        if (job.state === 'idle' && (sawRestartGap || Date.now() - pollBeganAt > 3000)) {
          clearUpdatingTracking();
          window.location.reload();
        }
      } catch {
        sawRestartGap = true;
        if (!cancelled) {
          setUpdateJob((prev) => ({
            ...prev,
            state: 'restarting',
            message: `Installing v${updatingTarget} and restarting server…`,
          }));
        }
      }
    };

    void poll();
    const interval = window.setInterval(() => {
      void poll();
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.clearTimeout(stuckTimer);
      if (reloadTimer !== null) window.clearTimeout(reloadTimer);
    };
  }, [updatingTarget, clearUpdatingTracking, notify]);

  // Resume tracking once on mount if the server is already mid-update or has a persisted error.
  useEffect(() => {
    if (hasCheckedUpdateResumeRef.current) return;
    hasCheckedUpdateResumeRef.current = true;
    if (updatingTarget) return;
    let active = true;
    void api
      .get<UpdateJobStatus>('/settings/update/status')
      .then((job) => {
        if (!active) return;
        if (ACTIVE_UPDATE_STATES.has(job.state) && job.targetVersion) {
          updatingStartedAtRef.current = job.startedAt ?? null;
          writeStringPref(UPDATING_STARTED_AT_KEY, job.startedAt ?? '');
          setUpdateJob(job);
          setUpdatingTarget(job.targetVersion);
          writeStringPref(UPDATING_TARGET_KEY, job.targetVersion);
        } else if (job.state === 'error') {
          clearUpdatingTracking();
          setUpdateJob(job);
        }
      })
      .catch(() => {
        // Ignore status check failures on initial boot
      });
    return () => {
      active = false;
    };
  }, [updatingTarget, clearUpdatingTracking]);

  useEffect(() => {
    const unsub = api.subscribeConnectionStatus((status) => {
      setConnection(status);
    });
    void loadBootstrap();
    void checkForUpdates(false);
    return unsub;
  }, [loadBootstrap, checkForUpdates]);

  // Surface startup PW resources auto-index outcome once per session runId via existing toast system
  const hasCheckedAutoIndexToastRef = useRef(false);
  useEffect(() => {
    if (hasCheckedAutoIndexToastRef.current) return;
    hasCheckedAutoIndexToastRef.current = true;
    let active = true;
    void api
      .get<RecallStatusResponse>('/highlights/recall/status')
      .then((status) => {
        if (!active) return;
        const run = status.lastAutoIndexRun;
        if (!run || run.status === 'noop') return;
        const lastSeen = readStringPref(LAST_AUTOINDEX_TOAST_RUN_KEY);
        if (lastSeen === run.runId) return;
        writeStringPref(LAST_AUTOINDEX_TOAST_RUN_KEY, run.runId);
        if (run.status === 'ok' && run.uploadedCount > 0) {
          notify(
            `Indexed ${run.uploadedCount} new file(s) from PW resources (${run.estimatedStoreMB} / ${status.budgetCapMB} MB est.).`,
            'olive',
          );
        } else if (run.status === 'partial') {
          notify(
            `Indexed ${run.uploadedCount} file(s), ${run.errorCount} failed — check Settings → Recall AI.`,
            'amber',
          );
        } else if (run.status === 'budget_exceeded') {
          notify(
            `Auto-index paused: File Search budget cap reached (${run.estimatedStoreMB} / ${status.budgetCapMB} MB).`,
            'amber',
          );
        } else if (run.status === 'error' || run.status === 'offline') {
          notify(
            `PW resources auto-index skipped: ${run.message}`,
            run.status === 'offline' ? 'cobalt' : 'amber',
          );
        }
      })
      .catch(() => {
        // Ignore silent status lookup errors on boot
      });
    return () => {
      active = false;
    };
  }, [notify]);

  // Re-sync when transitioning back online
  const prevConn = useRef<ConnectionStatus>('connecting');
  useEffect(() => {
    if (prevConn.current === 'offline' && connection === 'online') {
      void flushPendingStudySessions();
      void loadBootstrap();
      const hostLabel =
        typeof window !== 'undefined' && window.location.host
          ? window.location.host
          : '127.0.0.1:3001';
      notify(`Reconnected to local server (${hostLabel}).`, 'olive');
    } else if (prevConn.current === 'connecting' && connection === 'online') {
      void flushPendingStudySessions();
    }
    prevConn.current = connection;
  }, [connection, loadBootstrap, notify]);

  const handleModeChange = (nextMode: ThemeMode) => {
    setMode(nextMode);
    if (data && connection === 'online') {
      void api.patch('/settings', { themeMode: nextMode }).catch(() => {
        // Keep local preference even if server write fails
      });
    }
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    try {
      await api.patch('/settings', patch);
      await loadBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'red');
    }
  };

  useEffect(() => {
    const onRecorded = (event: Event) => {
      const detail = (event as CustomEvent<{ exceedsSixHours?: boolean }>).detail;
      if (detail?.exceedsSixHours) {
        notify(
          'Stopwatch run exceeded 6 hours — saved as-is. Delete it in Study Reports if accidental.',
          'amber',
        );
      }
    };
    window.addEventListener(STUDY_SESSION_EVENT, onRecorded);
    return () => window.removeEventListener(STUDY_SESSION_EVENT, onRecorded);
  }, [notify]);

  const handleToggleBlock = async (
    date: string,
    block: ScheduledBlock,
    actualMinutes?: number,
    confidence?: ConfidenceLevel,
  ) => {
    const nextStatus = block.status === 'completed' ? 'pending' : 'completed';
    const body: {
      status: 'pending' | 'completed';
      actualMinutes?: number;
      confidence?: ConfidenceLevel;
    } = {
      status: nextStatus,
    };
    let pausedSegment: ReturnType<typeof pauseStopwatch> = null;
    if (nextStatus === 'completed') {
      if (confidence !== undefined) {
        body.confidence = confidence;
      }
      const effectiveMinutes =
        actualMinutes ??
        (() => {
          const sw = readStopwatch(block.id);
          return sw.elapsedSeconds > 0 ? elapsedToActualMinutes(sw.elapsedSeconds) : undefined;
        })();
      if (effectiveMinutes !== undefined) {
        body.actualMinutes = effectiveMinutes;
      }
    }
    try {
      const res = await api.patch<{ autoAddedRevision?: boolean }>(
        `/timetable/days/${date}/blocks/${block.id}`,
        body
      );
      if (nextStatus === 'completed' && body.actualMinutes !== undefined) {
        pausedSegment = pauseStopwatch(block.id, body.actualMinutes * 60, body.actualMinutes);
        if (pausedSegment) void recordStudySegment(block, pausedSegment);
      }
      await loadBootstrap();
      if (res.autoAddedRevision) {
        notify(`Chapter completed — auto-added to Spaced Repetition queue!`, 'olive');
      }
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update block.', 'red');
      return false;
    }
  };

  const handleUpdateBlockConfidence = async (
    date: string,
    block: ScheduledBlock,
    confidence: ConfidenceLevel,
  ): Promise<boolean> => {
    try {
      await api.patch(`/timetable/days/${date}/blocks/${block.id}`, { confidence });
      await loadBootstrap();
      notify(`Updated recall confidence for "${block.title}".`, 'olive');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update recall confidence.', 'red');
      return false;
    }
  };

  const handleToggleLock = async (date: string, block: ScheduledBlock) => {
    try {
      await api.patch(`/timetable/days/${date}/blocks/${block.id}`, {
        locked: !block.locked,
      });
      await loadBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to toggle lock.', 'red');
    }
  };

  useEffect(() => {
    if (loading || !data || onboardingAutoShownRef.current) return;
    const isFreshEmpty =
      data.subjects.length === 0 &&
      data.revisions.length === 0 &&
      !data.meta.setupDismissed &&
      !data.meta.onboardingCompletedAt;
    if (isFreshEmpty) {
      onboardingAutoShownRef.current = true;
      setOnboardingOpen(true);
    }
  }, [loading, data]);

  const handleLoadDemo = async () => {
    setBusyAction('demo');
    try {
      await api.post('/sync/demo/load');
      await loadBootstrap();
      notify('Loaded clearly-badged Demo Workspace. Wipe anytime from Settings.', 'amber');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load demo workspace.', 'red');
    } finally {
      setBusyAction(null);
    }
  };

  const handleWipeDemo = async () => {
    setBusyAction('wipe');
    try {
      await api.post('/sync/demo/wipe');
      await loadBootstrap();
      notify('Workspace wiped to clean empty state targeting Feb 5, 2028.', 'olive');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to wipe workspace.', 'red');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedTemplate = async () => {
    setBusyAction('seed');
    try {
      const res = await api.post<{ addedSubjects: number; skippedSubjects: number }>(
        '/sync/seed-subjects',
      );
      await loadBootstrap();
      notify(
        res.addedSubjects > 0
          ? `Loaded ${res.addedSubjects} GATE CS/IT template subject${res.addedSubjects === 1 ? '' : 's'}.`
          : 'All GATE CS/IT template subjects are already present.',
        'olive',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load syllabus template.', 'red');
    } finally {
      setBusyAction(null);
    }
  };

  const buildTourSequence = useCallback((startTab?: string): string[] => {
    const allIds = WALKTHROUGHS.map((w) => w.id);
    if (startTab === 'timetable') {
      const idx = allIds.indexOf('timetable-setup');
      if (idx > 0) return [...allIds.slice(idx), ...allIds.slice(0, idx)];
    }
    return allIds;
  }, []);

  const startFullGuidedTour = useCallback((startTab?: string) => {
    const seq = buildTourSequence(startTab);
    const first = WALKTHROUGHS.find((w) => w.id === seq[0]);
    if (!first) return;
    setWalkthroughHubOpen(false);
    setTourSequence(seq);
    setActiveWalkthrough(first);
    setWalkthroughStepIndex(0);
    setActiveTab(first.tab);
  }, [buildTourSequence, setActiveTab]);

  const handleOnboardingComplete = async (navigateTab?: string, startFullTour = false) => {
    setOnboardingOpen(false);
    await loadBootstrap();
    if (isNavKey(navigateTab)) {
      setActiveTab(navigateTab);
    }
    if (startFullTour) {
      window.setTimeout(() => {
        startFullGuidedTour(navigateTab);
      }, 220);
    }
  };

  const handleOnboardingSkip = async () => {
    setOnboardingOpen(false);
    try {
      await api.patch('/settings/onboarding', { setupDismissed: true });
      await loadBootstrap();
      notify('Setup skipped — replay anytime from Dashboard or Settings.', 'cobalt');
    } catch {
      // Closing the wizard should never trap the user even if offline
    }
  };

  const handleDismissChecklist = async () => {
    try {
      await api.patch('/settings/onboarding', { setupDismissed: true });
      await loadBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to dismiss checklist.', 'red');
    }
  };

  const handleTourExpandGoal = useCallback(() => {
    setTourExpandGoalSeq((n) => n + 1);
  }, []);

  const handleCloseWalkthrough = useCallback(() => {
    setActiveWalkthrough(null);
    setTourSequence(null);
  }, []);

  const handleBackToWalkthroughHub = useCallback(() => {
    setActiveWalkthrough(null);
    setTourSequence(null);
    setWalkthroughHubOpen(true);
  }, []);

  const handleStartWalkthrough = useCallback((item: WalkthroughItem) => {
    setWalkthroughHubOpen(false);
    setTourSequence(null);
    setActiveWalkthrough(item);
    setWalkthroughStepIndex(0);
    setActiveTab(item.tab);
  }, [setActiveTab]);

  const handleCompleteWalkthrough = useCallback((walkthroughId: string) => {
    setCompletedWalkthroughs((prev) => {
      const next = new Set(prev);
      next.add(walkthroughId);
      writeCompletedWalkthroughs(next);
      return next;
    });

    if (tourSequence) {
      const idx = tourSequence.indexOf(walkthroughId);
      const nextId = idx >= 0 && idx < tourSequence.length - 1 ? tourSequence[idx + 1] : null;
      const nextTour = nextId ? WALKTHROUGHS.find((w) => w.id === nextId) : null;
      if (nextTour) {
        setActiveWalkthrough(nextTour);
        setWalkthroughStepIndex(0);
        setActiveTab(nextTour.tab);
        return;
      }
      setActiveWalkthrough(null);
      setTourSequence(null);
      notify(`All ${tourSequence.length} feature walkthroughs completed! Replay anytime from Guide.`, 'olive');
      return;
    }

    setActiveWalkthrough(null);
    notify('Walkthrough completed! Open Guide anytime to replay or explore more.', 'olive');
  }, [notify, tourSequence, setActiveTab]);

  const handleResetWalkthroughs = useCallback(() => {
    const empty = new Set<string>();
    setCompletedWalkthroughs(empty);
    writeCompletedWalkthroughs(empty);
    notify('Walkthrough progress reset.', 'cobalt');
  }, [notify]);

  const fetchPendingPreviews = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    try {
      const res = await api.get<{
        previews: PendingPreviewSummary[];
        lastGateGrindSyncAt?: string;
      }>('/sync/pending-previews');
      setPendingPreviews(res.previews ?? []);
      if (
        res.lastGateGrindSyncAt &&
        lastGateGrindSyncRef.current !== null &&
        res.lastGateGrindSyncAt !== lastGateGrindSyncRef.current
      ) {
        lastGateGrindSyncRef.current = res.lastGateGrindSyncAt;
        void loadBootstrap();
      }
    } catch {
      // Non-blocking poll when offline
    }
  }, [loadBootstrap]);

  useEffect(() => {
    void fetchPendingPreviews();
    const timer = window.setInterval(() => {
      void fetchPendingPreviews();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [fetchPendingPreviews]);

  const openPendingPreview = useCallback(
    async (previewId?: string) => {
      const targetId = previewId ?? pendingPreviews[0]?.previewId;
      if (!targetId) {
        setSyncModalTab('paste');
        setSyncModalOpen(true);
        return;
      }
      try {
        const full = await api.get<SyncPreviewResult>(`/sync/pending-previews/${targetId}`);
        setSyncPreview(full);
        setSyncModalTab('preview');
        setSyncModalOpen(true);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Preview expired.', 'amber');
        void fetchPendingPreviews();
      }
    },
    [pendingPreviews, notify, fetchPendingPreviews],
  );

  const openGateGrindSync = useCallback(() => {
    setActiveTab('settings');
    notify('Configure your GATE Grind access key (pyq_...) under Direct Sync.', 'cobalt');
  }, [notify]);

  const openSyncModal = (tab: 'preview' | 'paste' | 'json' = 'paste') => {
    if (tab === 'preview' && pendingPreviews.length > 0 && !syncPreview) {
      void openPendingPreview(pendingPreviews[0].previewId);
      return;
    }
    setSyncModalTab(tab);
    setSyncModalOpen(true);
  };

  const handleViewClosedLog = useCallback(() => {
    setActiveTab('timetable');
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(() => {
      document
        .getElementById('closed-days-log')
        ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }, 80);
  }, [setActiveTab]);

  const activeNav = NAV_ITEMS.find((n) => n.key === activeTab) ?? NAV_ITEMS[0];
  const connTone = connection === 'online' ? 'olive' : connection === 'offline' ? 'amber' : 'cobalt';
  const connLabel = connection === 'online' ? 'Online' : connection === 'offline' ? 'Offline' : 'Link…';

  const daysLeft = data?.countdown.daysRemaining ?? 409;
  const examDateText = data ? formatDateShort(data.countdown.examDate) : 'Feb 5, 2028';
  const phaseText = data?.countdown.phase ?? 'Foundation';

  const calibrationSegments = Math.max(
    1,
    Math.min(5, Math.round((data?.mastery.overallPct ?? 0) / 20))
  );

  return (
    <div className="app-shell">
      {/* Mobile rail backdrop */}
      <div
        className={`side-rail-backdrop ${railOpen ? 'open' : ''}`}
        role="button"
        tabIndex={railOpen ? 0 : -1}
        aria-label="Close navigation menu"
        onClick={() => setRailOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setRailOpen(false);
          }
        }}
      />

      {/* LEFT SIDEBAR RAIL */}
      <aside
        className={`side-rail ${railOpen ? 'open' : ''} ${railCollapsed ? 'collapsed' : ''}`}
        aria-label="Primary Navigation"
      >
        <div className="side-rail-top">
          {/* Brand Header + Live Countdown */}
          <div className="rail-brand-row">
            {!railCollapsed && (
              <h1
                className="rail-brand-title"
                style={{
                  fontFamily: 'var(--font-mono)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.02em',
                }}
              >
                GATE Command
              </h1>
            )}
            <ActionButton
              size="sm"
              variant="ghost"
              aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => {
                setRailCollapsed((prev) => {
                  const next = !prev;
                  writeSidebarCollapsed(next);
                  return next;
                });
              }}
            >
              {railCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </ActionButton>
          </div>

          {!railCollapsed && (
            <div data-tour="rail-countdown">
            <PanelFrame padding="sm" className="flex-between">
              <div>
                <span
                  className="countdown-pill"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '4px 12px',
                    fontSize: '16px',
                    fontWeight: 700,
                    lineHeight: 1.1,
                  }}
                >
                  {daysLeft}
                </span>
                <div
                  className="text-dim"
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '10px',
                    fontWeight: 600,
                    letterSpacing: '0.08em',
                    marginTop: '6px',
                  }}
                >
                  DAYS LEFT
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="tabular-nums text-body" style={{ fontSize: '11.5px', fontWeight: 600 }}>
                  {examDateText}
                </div>
                <div className="text-olive" style={{ fontSize: '10px', fontWeight: 500, marginTop: '3px' }}>
                  {phaseText}
                </div>
              </div>
            </PanelFrame>
            </div>
          )}

          {/* Navigation */}
          <div>
            {!railCollapsed && <div className="section-label rail-nav-label">Study</div>}
            <nav className="rail-nav" data-tour="rail-nav">
              {NAV_ITEMS.map((item) => {
                const isActive = item.key === activeTab;
                return (
                  <ActionButton
                    key={item.key}
                    data-nav-key={item.key}
                    nav
                    active={isActive}
                    status={isActive ? 'cobalt' : undefined}
                    title={item.label}
                    aria-label={item.label}
                    onClick={() => {
                      setActiveTab(item.key);
                      setRailOpen(false);
                    }}
                    style={railCollapsed ? { justifyContent: 'center', padding: '0 8px' } : undefined}
                  >
                    <span className="flex-row gap-2" style={railCollapsed ? { justifyContent: 'center' } : undefined}>
                      {item.icon}
                      {!railCollapsed && <span>{item.label}</span>}
                    </span>
                  </ActionButton>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Lower Progress Summary */}
        {!railCollapsed && (
          <div className="rail-meta">
            <div className="flex-between section-label" style={{ fontSize: '10px' }}>
              <span>Overall</span>
              <span>{data?.meta.isDemo ? 'Demo' : `${Math.round(data?.mastery.overallPct ?? 0)}%`}</span>
            </div>
            <div className="ui-seg-bar" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className={`ui-seg ${idx < calibrationSegments ? 'ui-seg-on' : ''}`}
                />
              ))}
            </div>
            <div className="text-dim" style={{ fontSize: '11px' }}>
              Whole-block adaptive scheduler
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ marginTop: '4px' }}>
              <span className="badge badge-neutral">
                <StatusDot color={connTone} pulse={connection === 'offline'} />
                {connLabel}
              </span>
              {data?.meta.isDemo && (
                <span className="badge badge-amber">
                  <StatusDot color="amber" />
                  Demo Workspace
                </span>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* MAIN INSTRUMENT BAY */}
      <main className="workspace-main">
        {/* TOP COMMAND DECK HEADER */}
        <header className="top-bar">
          <div className="top-bar-left">
            <ActionButton
              className="mobile-menu-btn"
              size="sm"
              onClick={() => setRailOpen((v) => !v)}
              aria-label="Toggle navigation rail"
            >
              <Menu size={14} />
            </ActionButton>
            <span className="top-bar-channel section-label">{activeNav.channel}</span>
          </div>

          <div className="top-bar-right">
            {activeTimer && (
              <div
                className={`global-timer-pill${activeTimer.running ? '' : ' is-paused'}`}
                role="status"
                aria-live="off"
              >
                <button
                  type="button"
                  onClick={() => {
                    setFocusRequestBlockId(activeTimer.blockId);
                    setActiveTab('timetable');
                  }}
                  style={{
                    appearance: 'none',
                    border: 0,
                    background: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  title={
                    activeTimer.running
                      ? 'Open active Focus block'
                      : 'Paused — click to open Focus block'
                  }
                >
                  <StatusDot
                    color={activeTimer.running ? 'olive' : 'cobalt'}
                    pulse={activeTimer.running}
                  />
                  <span>{formatTimerShort(activeTimer.elapsedSeconds)}</span>
                </button>
                <button
                  type="button"
                  className="global-timer-pause"
                  aria-label={
                    activeTimer.running ? 'Pause running stopwatch' : 'Resume paused stopwatch'
                  }
                  title={activeTimer.running ? 'Pause' : 'Resume'}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (activeTimer.running) {
                      const segment = pauseStopwatch(activeTimer.blockId, activeTimer.elapsedSeconds);
                      if (segment) {
                        const allPlans = data ? [data.todayPlan, ...data.futurePlans] : [];
                        const match = allPlans
                          .flatMap((p) => p?.blocks ?? [])
                          .find((b) => b.id === activeTimer.blockId);
                        void recordStudySegment(
                          match ?? { id: activeTimer.blockId, title: 'Study Session', type: 'lecture' },
                          segment,
                        );
                      }
                    } else {
                      startStopwatch(activeTimer.blockId, activeTimer.elapsedSeconds);
                    }
                  }}
                >
                  {activeTimer.running ? (
                    <Pause size={11} aria-hidden="true" />
                  ) : (
                    <Play size={11} aria-hidden="true" />
                  )}
                </button>
                {!activeTimer.running && (
                  <button
                    type="button"
                    className="global-timer-pause"
                    aria-label="Hide paused timer from top bar"
                    title="Hide from top bar (time stays saved)"
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissStopwatchFromBar(activeTimer.blockId);
                    }}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            <div data-tour="topbar-theme" style={{ display: 'inline-flex' }}>
              <ThemeSwitch mode={mode} onChange={handleModeChange} variant="dropdown" />
            </div>
          </div>
        </header>

        {updatingTarget || startingUpdate ? (
          <div
            className="ui-alert ui-alert-info flex-between flex-wrap gap-3"
            role="status"
            aria-live="polite"
            data-testid="update-progress-banner"
            style={{ marginBottom: '12px', alignItems: 'center' }}
          >
            <div className="flex-row gap-2" style={{ alignItems: 'center', flex: '1 1 280px' }}>
              <RefreshCw size={15} className="spin" aria-hidden="true" style={{ flexShrink: 0 }} />
              <div style={{ fontSize: '12px', lineHeight: 1.45 }}>
                <strong>Updating to v{updatingTarget ?? updateJob.targetVersion ?? updateStatus?.latestVersion}…</strong>{' '}
                <span style={{ opacity: 0.9 }}>
                  {updateJob.message ?? 'Downloading and installing latest version.'}
                </span>
              </div>
            </div>
            <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
              <span className="badge badge-neutral" style={{ fontSize: '10px', textTransform: 'uppercase' }}>
                {updateJob.state.replace('_', ' ')}
              </span>
              {updatePollStuck && (
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={handleDismissUpdateError}
                >
                  Stop waiting
                </ActionButton>
              )}
            </div>
          </div>
        ) : updateJob.state === 'error' ? (
          <div
            className="ui-alert ui-alert-danger flex-between flex-wrap gap-3"
            role="alert"
            data-testid="update-error-banner"
            style={{ marginBottom: '12px', alignItems: 'center' }}
          >
            <div style={{ fontSize: '12px', lineHeight: 1.45, flex: '1 1 280px' }}>
              <strong>Update failed</strong>
              <div style={{ marginTop: '2px' }}>
                {updateJob.error ?? updateJob.message ?? 'Something went wrong during the update.'}
              </div>
            </div>
            <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
              {updateStatus?.releaseUrl && (
                <a
                  className="action-btn action-btn-sm action-btn-ghost"
                  href={updateStatus.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>Release page</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              )}
              <ActionButton
                size="sm"
                variant="ghost"
                onClick={handleDismissUpdateError}
              >
                Dismiss
              </ActionButton>
            </div>
          </div>
        ) : (
          updateStatus?.updateAvailable &&
          updateStatus.latestVersion &&
          dismissedUpdateVersion !== updateStatus.latestVersion && (
            <div
              className="ui-alert ui-alert-info flex-between flex-wrap gap-3"
              role="status"
              aria-live="polite"
              data-testid="update-available-banner"
              style={{ marginBottom: '12px', alignItems: 'center' }}
            >
              <div className="flex-row gap-2" style={{ alignItems: 'flex-start', flex: '1 1 280px' }}>
                <ArrowUpCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '12px', lineHeight: 1.45 }}>
                  <strong>Update available: v{updateStatus.latestVersion}</strong>{' '}
                  <span style={{ opacity: 0.85 }}>(running v{updateStatus.currentVersion})</span>
                  <div style={{ opacity: 0.9, marginTop: '2px' }}>
                    {updateStatus.autoUpdateSupported
                      ? 'Click Update Now to install and restart automatically — your server/data and .env stay intact.'
                      : 'Re-run install.ps1, download the new portable zip, or run git pull — your server/data and .env stay intact.'}
                  </div>
                </div>
              </div>
              <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
                {updateStatus.autoUpdateSupported && (
                  <ActionButton
                    size="sm"
                    variant="primary"
                    onClick={() => void handleApplyUpdate()}
                  >
                    <Download size={12} aria-hidden="true" />
                    <span>Update Now</span>
                  </ActionButton>
                )}
                <a
                  className={
                    updateStatus.autoUpdateSupported
                      ? 'action-btn action-btn-ghost action-btn-sm'
                      : 'action-btn action-btn-primary action-btn-sm'
                  }
                  href={updateStatus.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>Release notes</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  aria-label="Dismiss update banner"
                  onClick={() => {
                    const ver = updateStatus.latestVersion!;
                    writeStringPref(DISMISSED_UPDATE_KEY, ver);
                    setDismissedUpdateVersion(ver);
                  }}
                >
                  Dismiss
                </ActionButton>
              </div>
            </div>
          )
        )}

        {/* Active View Content */}
        {loading || !data ? (
          <SurfaceCard code="LOADING" title="Booting Command Center" status="cobalt">
            <PanelFrame padding="lg">
              <div className="ui-empty-state">
                <StatusDot color="cobalt" pulse />
                <p className="ui-empty-desc">
                  Connecting to local atomic store on 127.0.0.1:3001…
                </p>
              </div>
            </PanelFrame>
          </SurfaceCard>
        ) : (
          <div key={activeTab} className="view-transition-in">
            {activeTab === 'dashboard' && (
              <DashboardView
                data={data}
                onNavigate={(tab) => setActiveTab(tab as NavKey)}
                onToggleBlock={handleToggleBlock}
                onCapacityChange={(minutes) =>
                  handleUpdateSettings({ weekdayCapacityMinutes: minutes })
                }
                onOpenCloseDay={() => setCloseDayOpen(true)}
                onOpenSyncModal={() => openSyncModal('paste')}
                onLoadDemo={handleLoadDemo}
                onSeedTemplate={handleSeedTemplate}
                onOpenOnboarding={() => setOnboardingOpen(true)}
                onOpenWalkthroughs={() => setWalkthroughHubOpen(true)}
                onDismissChecklist={handleDismissChecklist}
                onNotify={notify}
                busyAction={busyAction}
              />
            )}

            {activeTab === 'curriculum' && (
              <CurriculumView
                subjects={data.subjects}
                mastery={data.mastery}
                activeSubjectIds={data.settings.activeSubjectIds ?? []}
                gateGrindSnapshot={data.gateGrindSnapshot}
                onRefresh={loadBootstrap}
                onNotify={notify}
              />
            )}

            {activeTab === 'timetable' && (
              <TimetableView
                today={data.today}
                todayPlan={data.todayPlan}
                futurePlans={data.futurePlans}
                subjects={data.subjects}
                revisions={data.revisions}
                meta={data.meta}
                settings={data.settings}
                goalSummary={data.goalSummary}
                onToggleBlock={handleToggleBlock}
                onUpdateBlockConfidence={handleUpdateBlockConfidence}
                onToggleLock={handleToggleLock}
                onUpdateSettings={handleUpdateSettings}
                onOpenCloseDay={() => setCloseDayOpen(true)}
                onRefresh={loadBootstrap}
                onNotify={notify}
                openFocusBlockId={focusRequestBlockId}
                onFocusRequestHandled={() => setFocusRequestBlockId(null)}
                tourExpandGoalSeq={tourExpandGoalSeq}
              />
            )}

            {activeTab === 'pyq' && (
              <PyqTrackerView
                subjects={data.subjects}
                mastery={data.mastery}
                gateGrindSnapshot={data.gateGrindSnapshot}
                onRefresh={loadBootstrap}
                onOpenSyncModal={openSyncModal}
                onOpenAutoSync={openGateGrindSync}
                onNotify={notify}
              />
            )}

            {activeTab === 'revision' && (
              <RevisionView
                rows={data.revisions}
                subjects={data.subjects}
                today={data.today}
                desiredRetention={data.settings.srDesiredRetention}
                gateGrindSnapshot={data.gateGrindSnapshot}
                onRefresh={loadBootstrap}
                onNotify={notify}
              />
            )}

            {activeTab === 'ticktick' && (
              <TickTickView
                today={data.today}
                subjects={data.subjects}
                settings={data.settings}
                onUpdateSettings={handleUpdateSettings}
                onRefreshBootstrap={loadBootstrap}
                onOpenSettings={() => setActiveTab('settings')}
                onNotify={notify}
              />
            )}

            {activeTab === 'reports' && (
              <ReportsView
                today={data.today}
                timezoneOffset={data.settings.timezoneOffset}
                onNotify={notify}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                settings={data.settings}
                meta={data.meta}
                ticktickStatus={data.ticktickStatus}
                updateStatus={updateStatus}
                updateJob={updateJob}
                updatingTarget={updatingTarget ?? (startingUpdate ? updateJob.targetVersion ?? updateStatus?.latestVersion ?? null : null)}
                checkingUpdates={checkingUpdates}
                onCheckForUpdates={() => checkForUpdates(true)}
                onApplyUpdate={handleApplyUpdate}
                onUpdateSettings={handleUpdateSettings}
                onRefresh={loadBootstrap}
                onLoadDemo={handleLoadDemo}
                onWipeDemo={handleWipeDemo}
                onOpenOnboarding={() => setOnboardingOpen(true)}
                onOpenWalkthroughs={() => setWalkthroughHubOpen(true)}
                onNotify={notify}
              />
            )}
          </div>
        )}
      </main>

      {/* GLOBAL MODALS */}
      <SyncDiffModal
        open={syncModalOpen}
        onClose={() => {
          setSyncModalOpen(false);
          setSyncPreview(null);
        }}
        initialPreview={syncPreview}
        initialTab={syncModalTab}
        onApplied={() => {
          void loadBootstrap();
          void fetchPendingPreviews();
        }}
        onNotify={notify}
      />

      <CloseDayModal
        open={closeDayOpen}
        onClose={() => setCloseDayOpen(false)}
        todayPlan={data?.todayPlan ?? null}
        currentPaceFactor={data?.meta.currentPaceFactor ?? 1}
        ewmaAlpha={data?.settings.paceEwmaAlpha ?? 0.35}
        onClosed={async () => {
          await loadBootstrap();
        }}
        onViewLog={handleViewClosedLog}
        onNotify={notify}
      />

      {data && (
        <OnboardingWizard
          open={onboardingOpen}
          data={data}
          themeMode={mode}
          onThemeChange={handleModeChange}
          onComplete={handleOnboardingComplete}
          onSkip={handleOnboardingSkip}
          onNotify={notify}
        />
      )}

      <WalkthroughHubModal
        open={walkthroughHubOpen}
        completedIds={completedWalkthroughs}
        onClose={() => setWalkthroughHubOpen(false)}
        onStartWalkthrough={handleStartWalkthrough}
        onStartFullTour={() => startFullGuidedTour(activeTab)}
        onResetProgress={handleResetWalkthroughs}
        onOpenSetupWizard={() => setOnboardingOpen(true)}
      />

      <WalkthroughSpotlight
        walkthrough={activeWalkthrough}
        stepIndex={walkthroughStepIndex}
        sequenceInfo={(() => {
          if (!tourSequence || !activeWalkthrough) return undefined;
          const idx = tourSequence.indexOf(activeWalkthrough.id);
          if (idx < 0) return undefined;
          const nextId = idx < tourSequence.length - 1 ? tourSequence[idx + 1] : null;
          const nextItem = nextId ? WALKTHROUGHS.find((w) => w.id === nextId) : null;
          return {
            current: idx + 1,
            total: tourSequence.length,
            nextTitle: nextItem?.title,
          };
        })()}
        onStepChange={setWalkthroughStepIndex}
        onNavigateTab={setActiveTab}
        onExpandGoalPlanner={handleTourExpandGoal}
        onComplete={handleCompleteWalkthrough}
        onBackToHub={handleBackToWalkthroughHub}
        onClose={handleCloseWalkthrough}
      />

      {/* STICKY MOBILE BOTTOM NAV (<= 640px) */}
      <nav className="mobile-bottom-nav" aria-label="Quick navigation">
        {(['dashboard', 'timetable', 'revision', 'pyq'] as NavKey[]).map((key) => {
          const item = NAV_ITEMS.find((n) => n.key === key)!;
          return (
            <button
              key={key}
              type="button"
              className={`mobile-bottom-btn ${activeTab === key ? 'active' : ''}`}
              aria-current={activeTab === key ? 'page' : undefined}
              onClick={() => setActiveTab(key)}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`mobile-bottom-btn ${railOpen ? 'active' : ''}`}
          aria-expanded={railOpen}
          onClick={() => setRailOpen((v) => !v)}
        >
          <Menu size={15} aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      {/* TOAST STACK */}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-item toast-${t.tone} ${t.exiting ? 'is-exiting' : ''}`}
            onMouseEnter={() => {
              pausedToasts.current.add(t.id);
              const timer = toastTimers.current.get(t.id);
              if (timer !== undefined) {
                window.clearTimeout(timer);
                toastTimers.current.delete(t.id);
              }
            }}
            onMouseLeave={() => {
              if (pausedToasts.current.delete(t.id) && !t.exiting) {
                scheduleToastDismiss(t.id, 2200);
              }
            }}
          >
            <StatusDot color={t.tone} />
            <span style={{ flex: 1, minWidth: 0 }}>{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="toast-action-btn"
                onClick={() => {
                  void t.action!.onClick();
                  dismissToast(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              className="toast-dismiss-btn"
              aria-label="Dismiss notification"
              onClick={() => dismissToast(t.id)}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
