import { useCallback, useEffect, useRef, useState } from 'react';
import type { UpdateCheckStatus, UpdateJobState, UpdateJobStatus } from '@shared/types';
import { IS_DEMO_MODE } from '@/demo/isDemoMode';
import { api } from '@/utils/api';
import { readStringPref, writeStringPref } from '@/utils/theme';

const DISMISSED_UPDATE_KEY = 'gcc-dismissed-update-version';
const UPDATING_TARGET_KEY = 'gcc-updating-target-version';
const UPDATING_STARTED_AT_KEY = 'gcc-updating-started-at';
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

type NotifyFn = (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;

export function useUpdateLifecycle(notify: NotifyFn) {
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus | null>(null);
  const [updateJob, setUpdateJob] = useState<UpdateJobStatus>({ state: 'idle' });
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [startingUpdate, setStartingUpdate] = useState(false);
  const [updatePollStuck, setUpdatePollStuck] = useState(false);
  const [updatingTarget, setUpdatingTarget] = useState<string | null>(() => {
    const saved = readStringPref(UPDATING_TARGET_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  });
  const updatingTargetRef = useRef<string | null>(updatingTarget);
  updatingTargetRef.current = updatingTarget;
  const initialUpdatingTargetRef = useRef<string | null>(updatingTarget);
  const startingUpdateRef = useRef(false);
  const updateAttemptSeqRef = useRef(0);
  const updatingStartedAtRef = useRef<string | null>(readStringPref(UPDATING_STARTED_AT_KEY));
  const hasCheckedUpdateResumeRef = useRef(false);
  const reloadTimerRef = useRef<number | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(() =>
    readStringPref(DISMISSED_UPDATE_KEY),
  );

  // Clean up any pending post-update reload timer only on unmount.
  useEffect(() => {
    return () => {
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
    };
  }, []);

  const checkForUpdates = useCallback(
    async (force = false) => {
      if (IS_DEMO_MODE) {
        if (force) notify('Updates are disabled in the browser demo.', 'cobalt');
        return;
      }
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
    startingUpdateRef.current = false;
    updatingTargetRef.current = null;
    setStartingUpdate(false);
    setUpdatePollStuck(false);
    setUpdatingTarget(null);
    writeStringPref(UPDATING_TARGET_KEY, '');
    writeStringPref(UPDATING_STARTED_AT_KEY, '');
  }, []);

  const handleDismissUpdateError = useCallback(async () => {
    const hadActivePoll = Boolean(updatingTargetRef.current || startingUpdateRef.current);
    clearUpdatingTracking();
    setUpdateJob({ state: 'idle' });
    try {
      await api.post('/settings/update/dismiss', {});
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      if (status === 409 && hadActivePoll) {
        notify(
          'Updater is still active on the server — stopped watching here. Refresh to resume.',
          'amber',
        );
      }
      // Ignore other dismiss failures when offline or if status was already cleared
    }
  }, [clearUpdatingTracking, notify]);

  const dismissUpdateBanner = useCallback((version: string) => {
    writeStringPref(DISMISSED_UPDATE_KEY, version);
    setDismissedUpdateVersion(version);
  }, []);

  const handleApplyUpdate = useCallback(async () => {
    if (!updateStatus?.latestVersion || updatingTarget || startingUpdate || startingUpdateRef.current) return;
    const target = updateStatus.latestVersion;
    updateAttemptSeqRef.current += 1;
    startingUpdateRef.current = true;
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
      startingUpdateRef.current = false;
      updatingTargetRef.current = target;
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
    if (IS_DEMO_MODE || !updatingTarget) return;
    let cancelled = false;
    let sawRestartGap = false;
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
        if (cancelled || !updatingTargetRef.current) return;

        // Guard against a stale terminal status left over from a prior update run.
        const expectedStartedAt = updatingStartedAtRef.current;
        const isTerminal = job.state === 'done' || job.state === 'error';
        if (isTerminal && expectedStartedAt && job.startedAt && job.startedAt !== expectedStartedAt) {
          return;
        }

        setUpdateJob(job);

        if (job.state === 'done') {
          const version = job.targetVersion ?? updatingTarget;
          clearUpdatingTracking();
          notify(`Updated to v${version}! Reloading…`, 'olive');
          if (reloadTimerRef.current !== null) window.clearTimeout(reloadTimerRef.current);
          reloadTimerRef.current = window.setTimeout(() => {
            reloadTimerRef.current = null;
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
        if (!cancelled && updatingTargetRef.current) {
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
    };
  }, [updatingTarget, clearUpdatingTracking, notify]);

  // Resume tracking once on mount if the server is already mid-update or has a persisted error.
  useEffect(() => {
    if (IS_DEMO_MODE) return;
    if (initialUpdatingTargetRef.current) return;
    if (hasCheckedUpdateResumeRef.current) return;
    hasCheckedUpdateResumeRef.current = true;
    let active = true;
    void api
      .get<UpdateJobStatus>('/settings/update/status')
      .then((job) => {
        if (!active || startingUpdateRef.current || updatingTargetRef.current) return;
        if (ACTIVE_UPDATE_STATES.has(job.state) && job.targetVersion) {
          updatingStartedAtRef.current = job.startedAt ?? null;
          updatingTargetRef.current = job.targetVersion;
          writeStringPref(UPDATING_STARTED_AT_KEY, job.startedAt ?? '');
          setUpdateJob(job);
          setUpdatingTarget(job.targetVersion);
          writeStringPref(UPDATING_TARGET_KEY, job.targetVersion);
        } else if (job.state === 'error' && updateAttemptSeqRef.current === 0) {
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
  }, [clearUpdatingTracking]);

  return {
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
  };
}
