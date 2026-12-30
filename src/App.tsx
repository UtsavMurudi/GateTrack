import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppBootstrapResponse,
  AppSettings,
  ConfidenceLevel,
  PendingPreviewSummary,
  ScheduledBlock,
  SyncPreviewResult,
} from '@shared/types';
import { formatDateShort } from '@/utils/format';
import { api, type ConnectionStatus } from '@/utils/api';
import {
  elapsedToActualMinutes,
  flushPendingStudySessions,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  STUDY_SESSION_EVENT,
} from '@/utils/stopwatch';
import {
  readSidebarCollapsed,
  readStringPref,
  useTheme,
  writeSidebarCollapsed,
  writeStringPref,
  type ThemeMode,
} from '@/utils/theme';
import { useToasts, type NotifyOptions, type ToastAction } from '@/hooks/useToasts';
import { useUpdateLifecycle } from '@/hooks/useUpdateLifecycle';
import {
  SurfaceCard,
  PanelFrame,
  StatusDot,
  ActionButton,
  ThemeSwitch,
} from '@/components/ui';
import { IS_DEMO_MODE } from '@/demo/isDemoMode';
import { TopBarTimerPill } from '@/components/TopBarTimerPill';
import { DemoBanner } from '@/components/DemoBanner';
import { UpdateStatusBanner } from '@/components/UpdateStatusBanner';
import { ToastStack } from '@/components/ToastStack';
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
import { ShortcutsModal } from '@/components/ShortcutsModal';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import {
  readCompletedWalkthroughs,
  WALKTHROUGHS,
  writeCompletedWalkthroughs,
  type WalkthroughItem,
} from '@/data/walkthroughs';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  Keyboard,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Repeat,
  Settings as SettingsIcon,
  Target,
  Timer,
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

export type { ToastAction, NotifyOptions };

const ACTIVE_TAB_KEY = 'gcc-active-tab';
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
  { key: 'reports', label: 'Reports & Effort', shortLabel: 'Reports', channel: 'Reports · Stopwatch', icon: <BarChart3 size={15} aria-hidden="true" /> },
  { key: 'ticktick', label: 'TickTick Effort', shortLabel: 'Effort', channel: 'Reports · TickTick Effort', icon: <Timer size={15} aria-hidden="true" /> },
  { key: 'settings', label: 'Settings', shortLabel: 'Settings', channel: 'Settings', icon: <SettingsIcon size={15} aria-hidden="true" /> },
];

const STUDY_NAV_KEYS: NavKey[] = ['dashboard', 'curriculum', 'timetable', 'pyq', 'revision'];
const INSIGHTS_NAV_KEYS: NavKey[] = ['reports'];

export const App: React.FC = () => {
  const { mode, setMode } = useTheme();
  const [activeTab, setActiveTabState] = useState<NavKey>(() => readInitialTab());
  const [railOpen, setRailOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => readSidebarCollapsed());
  const [focusRequestBlockId, setFocusRequestBlockId] = useState<string | null>(null);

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

  const [data, setData] = useState<AppBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncModalTab, setSyncModalTab] = useState<'preview' | 'paste' | 'json'>('paste');
  const [syncPreview, setSyncPreview] = useState<SyncPreviewResult | null>(null);
  const [pendingPreviews, setPendingPreviews] = useState<PendingPreviewSummary[]>([]);
  const [closeDayOpen, setCloseDayOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const onboardingAutoShownRef = useRef(false);
  const [walkthroughHubOpen, setWalkthroughHubOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeWalkthrough, setActiveWalkthrough] = useState<WalkthroughItem | null>(null);
  const [walkthroughStepIndex, setWalkthroughStepIndex] = useState(0);
  const [tourSequence, setTourSequence] = useState<string[] | null>(null);
  const [completedWalkthroughs, setCompletedWalkthroughs] = useState<Set<string>>(() =>
    readCompletedWalkthroughs(),
  );
  const [tourExpandGoalSeq, setTourExpandGoalSeq] = useState(0);

  const { toasts, notify, dismissToast, pauseToast, resumeToast } = useToasts();
  const handleShortcutNav = useCallback(
    (tab: string) => {
      if (isNavKey(tab)) setActiveTab(tab);
    },
    [setActiveTab],
  );
  const handleToggleShortcuts = useCallback(() => {
    setShortcutsOpen((v) => !v);
  }, []);
  useGlobalShortcuts({
    activeTab,
    onNavigate: handleShortcutNav,
    onToggleHelp: handleToggleShortcuts,
  });
  const {
    updateStatus,
    updateJob,
    checkingUpdates,
    startingUpdate,
    updatePollStuck,
    updatingTarget,
    dismissedUpdateVersion,
    checkForUpdates,
    handleApplyUpdate,
    handleDismissUpdateError,
    dismissUpdateBanner,
  } = useUpdateLifecycle(notify);
  const lastGateGrindSyncRef = useRef<string | null>(null);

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

  useEffect(() => {
    const unsub = api.subscribeConnectionStatus((status) => {
      setConnection(status);
    });
    void loadBootstrap();
    void checkForUpdates(false);
    return unsub;
  }, [loadBootstrap, checkForUpdates]);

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

  const handleUpdateSettings = async (patch: Partial<AppSettings>): Promise<boolean> => {
    try {
      await api.patch('/settings', patch);
      await loadBootstrap();
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'red');
      return false;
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
      if (nextStatus === 'completed') {
        if (body.actualMinutes !== undefined) {
          pausedSegment = pauseStopwatch(block.id, body.actualMinutes * 60, body.actualMinutes);
        } else {
          pausedSegment = pauseStopwatch(block.id, 0, undefined);
        }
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
    if (IS_DEMO_MODE || loading || !data || onboardingAutoShownRef.current) return;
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
    if (busyAction !== null) return;
    setBusyAction('demo');
    try {
      await api.post('/sync/demo/load');
      await loadBootstrap();
      notify(
        IS_DEMO_MODE
          ? 'Demo workspace reset to fresh full-year sample data.'
          : 'Loaded clearly-badged Demo Workspace. Wipe anytime from Settings.',
        'amber',
      );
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
    if (busyAction !== null) return;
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
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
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
              <span
                className="rail-brand-title"
                style={{
                  fontFamily: 'var(--font-mono)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.02em',
                }}
              >
                GATE Command
              </span>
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

          {/* Navigation: grouped into Study (5), Insights (1), and footer Settings */}
          <div className="flex-col gap-3" data-tour="rail-nav">
            <div>
              {!railCollapsed && <div className="section-label rail-nav-label">Study</div>}
              <nav className="rail-nav" aria-label="Study views">
                {STUDY_NAV_KEYS.map((navKey) => {
                  const item = NAV_ITEMS.find((n) => n.key === navKey)!;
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

            <div>
              {!railCollapsed && <div className="section-label rail-nav-label">Insights</div>}
              <nav className="rail-nav" aria-label="Insights views">
                {INSIGHTS_NAV_KEYS.map((navKey) => {
                  const item = NAV_ITEMS.find((n) => n.key === navKey)!;
                  const isActive = activeTab === 'reports' || activeTab === 'ticktick';
                  return (
                    <ActionButton
                      key={item.key}
                      data-nav-key={item.key}
                      nav
                      active={isActive}
                      status={isActive ? 'cobalt' : undefined}
                      title="Reports & Effort (Stopwatch + TickTick)"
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
        </div>

        {/* Footer Settings + Lower Progress Summary */}
        <div className="flex-col gap-3">
          <nav className="rail-nav" aria-label="Workspace settings">
            {(() => {
              const item = NAV_ITEMS.find((n) => n.key === 'settings')!;
              const isActive = activeTab === 'settings';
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
            })()}
          </nav>

        {!railCollapsed && (
          <div className="rail-meta">
            <div className="flex-between section-label" style={{ fontSize: '11px' }}>
              <span>Overall</span>
              <span>{`${Math.round(data?.mastery.overallPct ?? 0)}%`}</span>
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
        </div>
      </aside>

      {/* MAIN INSTRUMENT BAY */}
      <main id="main-content" tabIndex={-1} className="workspace-main">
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
            <TopBarTimerPill
              data={data}
              onOpenFocusBlock={(blockId) => {
                setFocusRequestBlockId(blockId);
                setActiveTab('timetable');
              }}
            />
            <ActionButton
              size="sm"
              variant="ghost"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={() => setShortcutsOpen(true)}
            >
              <Keyboard size={14} aria-hidden="true" />
            </ActionButton>
            <div data-tour="topbar-theme" style={{ display: 'inline-flex' }}>
              <ThemeSwitch mode={mode} onChange={handleModeChange} variant="dropdown" />
            </div>
          </div>
        </header>

        <UpdateStatusBanner
          updateStatus={updateStatus}
          updateJob={updateJob}
          updatingTarget={updatingTarget}
          startingUpdate={startingUpdate}
          updatePollStuck={updatePollStuck}
          dismissedUpdateVersion={dismissedUpdateVersion}
          onApplyUpdate={() => void handleApplyUpdate()}
          onDismissUpdateError={handleDismissUpdateError}
          onDismissUpdateBanner={dismissUpdateBanner}
        />

        {IS_DEMO_MODE && (
          <DemoBanner
            resetting={busyAction === 'demo'}
            onReset={() => void handleLoadDemo()}
          />
        )}

        {/* Active View Content */}
        {loading || !data ? (
          <SurfaceCard code="LOADING" title="Booting Command Center" status="cobalt">
            <PanelFrame padding="lg">
              <div className="ui-empty-state">
                <StatusDot color="cobalt" pulse />
                <p className="ui-empty-desc">
                  {IS_DEMO_MODE
                    ? 'Preparing interactive demo workspace in your browser…'
                    : 'Connecting to local atomic store on 127.0.0.1:3001…'}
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
                onCapacityChange={async (minutes) => {
                  const dow = new Date(`${data.today}T00:00:00Z`).getUTCDay();
                  const isWeekend = dow === 0 || dow === 6;
                  return handleUpdateSettings(
                    isWeekend
                      ? { weekendCapacityMinutes: minutes }
                      : { weekdayCapacityMinutes: minutes },
                  );
                }}
                onOpenCloseDay={() => setCloseDayOpen(true)}
                onOpenSyncModal={() => openSyncModal('paste')}
                onLoadDemo={handleLoadDemo}
                onSeedTemplate={handleSeedTemplate}
                onOpenOnboarding={() => setOnboardingOpen(true)}
                onOpenWalkthroughs={() => setWalkthroughHubOpen(true)}
                onDismissChecklist={handleDismissChecklist}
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
                ticktickStatus={data.ticktickStatus}
                onToggleBlock={handleToggleBlock}
                onUpdateBlockConfidence={handleUpdateBlockConfidence}
                onToggleLock={handleToggleLock}
                onUpdateSettings={async (patch) => {
                  return handleUpdateSettings(patch);
                }}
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
                onOpenSyncPreview={(preview) => {
                  setSyncPreview(preview);
                  setSyncModalTab('preview');
                  setSyncModalOpen(true);
                }}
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

            {(activeTab === 'reports' || activeTab === 'ticktick') && (
              <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center', marginBottom: '10px' }}>
                <div className="seg" role="tablist" aria-label="Reports data source">
                  <button
                    type="button"
                    role="tab"
                    className="seg-btn"
                    aria-selected={activeTab === 'reports'}
                    onClick={() => setActiveTab('reports')}
                  >
                    Built-in Stopwatch
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="seg-btn"
                    aria-selected={activeTab === 'ticktick'}
                    onClick={() => setActiveTab('ticktick')}
                  >
                    TickTick Effort
                  </button>
                </div>
                <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                  {activeTab === 'reports'
                    ? 'Source: Built-in GateTrack stopwatch sessions only'
                    : 'Source: Synced TickTick Stopwatch (type=1) sessions'}
                </span>
              </div>
            )}

            {activeTab === 'ticktick' && (
              <TickTickView
                today={data.today}
                subjects={data.subjects}
                settings={data.settings}
                ticktickStatus={data.ticktickStatus}
                onUpdateSettings={async (patch) => {
                  return handleUpdateSettings(patch);
                }}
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

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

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

      <ToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />
    </div>
  );
};

export default App;
