import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppBootstrapResponse,
  AppSettings,
  ConfidenceLevel,
  PendingPreviewSummary,
  PyqDeepLink,
  PyqSubTab,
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
import { useWalkthroughController } from '@/hooks/useWalkthroughController';
import {
  SurfaceCard,
  PanelFrame,
  StatusDot,
  ActionButton,
  ThemeSwitch,
} from '@/components/ui';
import { AppMobileBottomNav, AppSidebar, type NavItemConfig } from '@/components/AppSidebar';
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
  BarChart3,
  BookOpen,
  CalendarDays,
  Keyboard,
  LayoutDashboard,
  Menu,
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

const NAV_ITEMS: Array<NavItemConfig<NavKey>> = [
  { key: 'dashboard', label: 'Dashboard', shortLabel: 'Home', channel: 'Dashboard', icon: <LayoutDashboard size={15} aria-hidden="true" /> },
  { key: 'curriculum', label: 'Curriculum & DPPs', shortLabel: 'Syllabus', channel: 'Curriculum & DPPs', icon: <BookOpen size={15} aria-hidden="true" /> },
  { key: 'timetable', label: 'Timetable', shortLabel: 'Plan', channel: 'Timetable', icon: <CalendarDays size={15} aria-hidden="true" /> },
  { key: 'pyq', label: 'PYQ Grind', shortLabel: 'PYQ', channel: 'PYQ Grind', icon: <Target size={15} aria-hidden="true" /> },
  {
    key: 'reports',
    label: 'Reports & Effort',
    shortLabel: 'Reports',
    channel: 'Reports · Stopwatch',
    title: 'Reports & Effort (Stopwatch + TickTick)',
    activeForKeys: ['ticktick'],
    icon: <BarChart3 size={15} aria-hidden="true" />,
  },
  { key: 'revision', label: 'Revision Queue', shortLabel: 'Revise', channel: 'Revision Queue', icon: <Repeat size={15} aria-hidden="true" /> },
  { key: 'ticktick', label: 'TickTick Effort', shortLabel: 'Effort', channel: 'Reports · TickTick Effort', icon: <Timer size={15} aria-hidden="true" /> },
  { key: 'settings', label: 'Settings', shortLabel: 'Settings', channel: 'Settings', icon: <SettingsIcon size={15} aria-hidden="true" /> },
];

const STUDY_NAV_KEYS: NavKey[] = ['dashboard', 'curriculum', 'timetable', 'pyq', 'reports', 'revision'];
const MOBILE_NAV_KEYS: NavKey[] = ['dashboard', 'timetable', 'revision', 'pyq'];

const VALID_PYQ_SUBTABS = new Set<PyqSubTab>(['bank', 'tests', 'tracker']);

function parsePyqDeepLinkFromHash(): PyqDeepLink {
  try {
    const raw = window.location.hash.replace(/^#/, '');
    const [tabPart, qs = ''] = raw.split('?');
    if (tabPart !== 'pyq' || !qs) return {};
    const params = new URLSearchParams(qs);
    const subRaw = params.get('subTab');
    const link: PyqDeepLink = {};
    if (subRaw === 'daily') link.subTab = 'tests';
    else if (subRaw && VALID_PYQ_SUBTABS.has(subRaw as PyqSubTab)) link.subTab = subRaw as PyqSubTab;
    const subjectId = params.get('subjectId');
    if (subjectId) link.subjectId = subjectId;
    const chapterId = params.get('chapterId');
    if (chapterId) link.chapterId = chapterId;
    const testId = params.get('testId');
    if (testId) link.testId = testId;
    const search = params.get('search');
    if (search) link.search = search;
    return link;
  } catch {
    return {};
  }
}

function buildPyqHash(link: PyqDeepLink): string {
  const params = new URLSearchParams();
  if (link.subTab) params.set('subTab', link.subTab);
  if (link.subjectId) params.set('subjectId', link.subjectId);
  if (link.chapterId) params.set('chapterId', link.chapterId);
  if (link.testId) params.set('testId', link.testId);
  if (link.search) params.set('search', link.search);
  const qs = params.toString();
  return qs ? `#pyq?${qs}` : '#pyq';
}

export const App: React.FC = () => {
  const { mode, setMode } = useTheme();
  const [activeTab, setActiveTabState] = useState<NavKey>(() => readInitialTab());
  const [pyqDeepLink, setPyqDeepLink] = useState<PyqDeepLink>(() => parsePyqDeepLinkFromHash());
  const [railOpen, setRailOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => readSidebarCollapsed());
  const [focusRequestBlockId, setFocusRequestBlockId] = useState<string | null>(null);
  const [openWrappedSignal, setOpenWrappedSignal] = useState(0);

  const navigateToPyq = useCallback((link: PyqDeepLink) => {
    setPyqDeepLink(link);
    setActiveTabState('pyq');
    writeStringPref(ACTIVE_TAB_KEY, 'pyq');
    try {
      const nextHash = buildPyqHash(link);
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
    } catch {
      // Ignore history errors
    }
  }, []);

  const setActiveTab = useCallback((next: NavKey) => {
    setActiveTabState(next);
    writeStringPref(ACTIVE_TAB_KEY, next);
    try {
      if (next === 'pyq') {
        const cur = window.location.hash.replace(/^#/, '');
        if (!cur.startsWith('pyq')) {
          window.history.replaceState(null, '', '#pyq');
        }
      } else if (window.location.hash.replace(/^#/, '').split('?')[0] !== next) {
        window.history.replaceState(null, '', `#${next}`);
      }
    } catch {
      // Ignore history errors
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const hash = window.location.hash.replace(/^#/, '').split('?')[0];
      if (isNavKey(hash)) {
        setActiveTabState(hash);
        if (hash === 'pyq') {
          setPyqDeepLink(parsePyqDeepLinkFromHash());
        }
      }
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
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const { toasts, notify, dismissToast, pauseToast, resumeToast } = useToasts();
  const {
    walkthroughHubOpen,
    setWalkthroughHubOpen,
    activeWalkthrough,
    walkthroughStepIndex,
    setWalkthroughStepIndex,
    completedWalkthroughs,
    tourExpandGoalSeq,
    sequenceInfo,
    startFullGuidedTour,
    handleTourExpandGoal,
    handleCloseWalkthrough,
    handleBackToWalkthroughHub,
    handleStartWalkthrough,
    handleCompleteWalkthrough,
    handleResetWalkthroughs,
  } = useWalkthroughController<NavKey>(setActiveTab, notify);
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
    if ((IS_DEMO_MODE && data?.meta.isDemo) || loading || !data || onboardingAutoShownRef.current) return;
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
      onboardingAutoShownRef.current = false;
      await loadBootstrap();
      notify(
        IS_DEMO_MODE
          ? 'Personal workspace ready — pick your subjects and exam date.'
          : 'Workspace wiped to clean empty state.',
        'olive',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to wipe workspace.', 'red');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportJson = async () => {
    if (busyAction !== null) return;
    setBusyAction('export');
    try {
      const json = await api.downloadText('/sync/export-json');
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `gatetrack-backup-${data?.today ?? 'export'}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('Exported GateTrack JSON backup.', 'olive');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to export JSON backup.', 'red');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportJson = async (file: File) => {
    if (busyAction !== null) return;
    setBusyAction('import');
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      await api.post('/sync/restore', { data: parsed });
      await loadBootstrap();
      notify(`Restored workspace from ${file.name}.`, 'olive');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid backup JSON file.', 'red');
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

  const handleShareApp = useCallback(async () => {
    const url = 'https://gatetrack.pages.dev/';
    const text = 'GateTrack — free, no-login GATE study planner (adaptive timetable, FSRS-6 revision, Study Clock & GATE Wrapped).';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'GateTrack', text, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      notify('Copied gatetrack.pages.dev — share it with a study buddy.', 'olive');
    } catch {
      notify('Share link: https://gatetrack.pages.dev/', 'cobalt');
    }
  }, [notify]);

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
      <AppSidebar
        navItems={NAV_ITEMS}
        studyNavKeys={STUDY_NAV_KEYS}
        activeTab={activeTab}
        railOpen={railOpen}
        railCollapsed={railCollapsed}
        daysLeft={daysLeft}
        examDateText={examDateText}
        phaseText={phaseText}
        overallPct={data?.mastery.overallPct ?? 0}
        calibrationSegments={calibrationSegments}
        connection={connection}
        isDemo={Boolean(data?.meta.isDemo)}
        onSelectTab={setActiveTab}
        onSetRailOpen={setRailOpen}
        onToggleRailCollapsed={() => {
          setRailCollapsed((prev) => {
            const next = !prev;
            writeSidebarCollapsed(next);
            return next;
          });
        }}
        onShareApp={() => void handleShareApp()}
      />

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
            isDemo={data?.meta.isDemo ?? true}
            busy={busyAction !== null}
            resetting={busyAction === 'demo'}
            onStartWorkspace={() => void handleWipeDemo()}
            onReset={() => void handleLoadDemo()}
            onExportJson={() => void handleExportJson()}
            onImportJson={(file) => void handleImportJson(file)}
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
                onOpenWrapped={() => {
                  setOpenWrappedSignal((n) => n + 1);
                  setActiveTab('reports');
                }}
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
                onPracticeChapter={(subjectId, chapterId) => {
                  navigateToPyq({ subTab: 'bank', subjectId, chapterId });
                }}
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
                onLaunchPyqBlock={(block) => {
                  if (block.pyqTestId) {
                    navigateToPyq({ subTab: 'tests', testId: block.pyqTestId });
                  } else {
                    navigateToPyq({ subTab: 'tests' });
                  }
                }}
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
                settings={data.settings}
                gateGrindSnapshot={data.gateGrindSnapshot}
                deepLink={pyqDeepLink}
                onDeepLinkChange={navigateToPyq}
                onUpdateSettings={handleUpdateSettings}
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
                openWrappedSignal={openWrappedSignal}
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
                onInspectQuestion={(questionId) => navigateToPyq({ subTab: 'bank', search: questionId })}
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
        sequenceInfo={sequenceInfo}
        onStepChange={setWalkthroughStepIndex}
        onNavigateTab={setActiveTab}
        onExpandGoalPlanner={handleTourExpandGoal}
        onComplete={handleCompleteWalkthrough}
        onBackToHub={handleBackToWalkthroughHub}
        onClose={handleCloseWalkthrough}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <AppMobileBottomNav
        navItems={NAV_ITEMS}
        mobileNavKeys={MOBILE_NAV_KEYS}
        activeTab={activeTab}
        railOpen={railOpen}
        onSelectTab={setActiveTab}
        onToggleRailOpen={() => setRailOpen((v) => !v)}
      />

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
