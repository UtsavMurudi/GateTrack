import React, { useState } from 'react';
import type {
  AppSettings,
  TickTickProject,
  TickTickStatus,
  TickTickTaskSyncResult,
} from '@shared/types';
import { ApiError, api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import {
  ActionButton,
  ConfirmModal,
  FieldSelect,
  StatusDot,
} from '../ui';
import { ListPlus, RefreshCw, Trash2 } from 'lucide-react';

export interface TickTickTaskSyncPanelProps {
  settings: AppSettings;
  ticktickStatus: TickTickStatus;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const TickTickTaskSyncPanel: React.FC<TickTickTaskSyncPanelProps> = ({
  settings,
  ticktickStatus,
  onUpdateSettings,
  onRefresh,
  onNotify,
}) => {
  const [projects, setProjects] = useState<TickTickProject[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const taskSync = settings.ticktickTaskSync ?? {
    enabled: false,
    autoSync: true,
    horizonDays: 7 as const,
    includeSkipped: false,
  };

  const patchTaskSync = async (
    patch: Partial<{
      enabled: boolean;
      autoSync: boolean;
      projectId: string | null;
      projectName: string | null;
      horizonDays: 1 | 7 | 14;
      includeSkipped: boolean;
    }>,
  ) => {
    setBusy('save');
    try {
      await onUpdateSettings({
        ticktickTaskSync: {
          ...taskSync,
          ...patch,
        } as AppSettings['ticktickTaskSync'],
      });
    } finally {
      setBusy(null);
    }
  };

  const handleLoadProjects = async () => {
    setBusy('projects');
    try {
      const res = await api.get<{ projects: TickTickProject[] }>('/ticktick/projects');
      setProjects(res.projects);
      setProjectsLoaded(true);
      onNotify(`Loaded ${res.projects.length} TickTick list(s).`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load TickTick lists.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateGateTrackList = async () => {
    setBusy('create');
    try {
      const res = await api.post<{ project: TickTickProject; status: TickTickStatus }>(
        '/ticktick/projects',
        { name: 'GateTrack' },
      );
      setProjects((prev) => {
        if (prev.some((p) => p.id === res.project.id)) return prev;
        return [...prev, res.project];
      });
      setProjectsLoaded(true);
      await onRefresh();
      onNotify(`Created and selected TickTick list "${res.project.name}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create TickTick list.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setBusy('sync');
    try {
      const res = await api.post<{ result: TickTickTaskSyncResult; status: TickTickStatus }>(
        '/ticktick/sync-tasks',
        undefined,
        { timeoutMs: 60_000 },
      );
      await onRefresh();
      const r = res.result;
      if (r.skipped) {
        onNotify(r.reason ?? 'TickTick task sync skipped.', 'amber');
        return;
      }
      const summary = `+${r.created} created · ${r.updated} updated · ${r.completed} done · ${r.deleted} removed`;
      if (r.failed > 0 || r.errors.length > 0) {
        onNotify(`${summary} (${r.errors[0] ?? `${r.failed} failed`})`, 'amber');
      } else {
        onNotify(`TickTick tasks synced (${summary}).`, 'olive');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 408) {
        await onRefresh();
      }
      onNotify(err instanceof Error ? err.message : 'Failed to sync tasks to TickTick.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleClearTasks = async () => {
    if (busy === 'clear') return;
    setBusy('clear');
    try {
      const res = await api.post<{
        result: { deleted: number; keptCompleted: number; failed: number; errors: string[] };
      }>('/ticktick/sync-tasks/clear', undefined, { timeoutMs: 60_000 });
      await onRefresh();
      const r = res.result;
      const errSuffix =
        r.failed > 0 || r.errors.length > 0
          ? ` (${r.failed} failed${r.errors[0] ? `: ${r.errors[0]}` : ''})`
          : '';
      onNotify(
        `Removed ${r.deleted} uncompleted task(s) from TickTick${r.keptCompleted > 0 ? ` (${r.keptCompleted} completed kept)` : ''}${errSuffix}.`,
        r.failed > 0 ? 'amber' : 'olive',
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 408) {
        await onRefresh();
      }
      onNotify(err instanceof Error ? err.message : 'Failed to clear synced tasks.', 'red');
    } finally {
      setBusy(null);
      setConfirmClear(false);
    }
  };

  const projectOptions = [
    { value: '', label: 'TickTick Inbox (default)' },
    ...(taskSync.projectId && !projects.some((p) => p.id === taskSync.projectId)
      ? [{ value: taskSync.projectId, label: taskSync.projectName || 'Selected List' }]
      : []),
    ...projects.map((p) => ({ value: p.id, label: p.name })),
  ];

  const linkedCount = ticktickStatus.linkedTaskCount ?? 0;

  return (
    <div className="flex-col gap-2" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '10px', marginTop: '4px' }}>
      <div className="flex-between flex-wrap gap-2">
        <span className="font-mono-tech" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          Timetable → TickTick Tasks
        </span>
        <span className={`badge ${taskSync.enabled ? 'badge-olive' : 'badge-neutral'} tabular-nums`}>
          <StatusDot color={taskSync.enabled ? 'olive' : 'off'} />
          {taskSync.enabled ? `${linkedCount} linked` : 'Off'}
        </span>
      </div>

      <div className="flex-row gap-4 flex-wrap" style={{ fontSize: '12px' }}>
        <div className="flex-row gap-2" style={{ alignItems: 'center', opacity: ticktickStatus.configured ? 1 : 0.6 }}>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(taskSync.enabled)}
            aria-label="Push timetable blocks as tasks"
            className={`pill-switch ${taskSync.enabled ? 'is-on' : ''}`}
            disabled={!ticktickStatus.configured || busy !== null}
            onClick={() => void patchTaskSync({ enabled: !taskSync.enabled })}
          >
            <span className="pill-switch-thumb" />
          </button>
          <span>Push timetable blocks as tasks</span>
        </div>
        <div className="flex-row gap-2" style={{ alignItems: 'center', opacity: taskSync.enabled ? 1 : 0.6 }}>
          <button
            type="button"
            role="switch"
            aria-checked={taskSync.autoSync !== false}
            aria-label="Auto-sync on changes"
            className={`pill-switch ${taskSync.autoSync !== false ? 'is-on' : ''}`}
            disabled={!ticktickStatus.configured || !taskSync.enabled || busy !== null}
            onClick={() => void patchTaskSync({ autoSync: !(taskSync.autoSync !== false) })}
          >
            <span className="pill-switch-thumb" />
          </button>
          <span>Auto-sync on changes</span>
        </div>
      </div>

      <div className="grid-2" style={{ gap: '8px' }}>
        <div className="flex-col gap-1">
          <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
            Target TickTick List
          </span>
          <FieldSelect
            value={taskSync.projectId ?? ''}
            disabled={!ticktickStatus.configured || busy !== null}
            onChange={(e) => {
              const id = e.target.value;
              const match = projects.find((p) => p.id === id);
              void patchTaskSync({
                projectId: id || null,
                projectName: id ? match?.name ?? taskSync.projectName ?? null : null,
              });
            }}
            options={projectOptions}
          />
        </div>
        <div className="flex-col gap-1">
          <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
            Sync Window
          </span>
          <FieldSelect
            value={String(taskSync.horizonDays ?? 7)}
            disabled={!ticktickStatus.configured || busy !== null}
            onChange={(e) => {
              const n = Number(e.target.value);
              const horizonDays: 1 | 7 | 14 = n === 1 || n === 14 ? n : 7;
              void patchTaskSync({ horizonDays });
            }}
            options={[
              { value: '1', label: 'Today only (1 day)' },
              { value: '7', label: 'Next 7 days (default)' },
              { value: '14', label: 'Full horizon (14 days)' },
            ]}
          />
        </div>
      </div>

      <div className="flex-row gap-2 flex-wrap">
        <ActionButton
          type="button"
          size="sm"
          disabled={!ticktickStatus.configured || busy !== null}
          onClick={() => void handleLoadProjects()}
        >
          <RefreshCw size={11} />
          {projectsLoaded ? 'Refresh Lists' : 'Load Lists'}
        </ActionButton>
        <ActionButton
          type="button"
          size="sm"
          disabled={!ticktickStatus.configured || busy !== null}
          onClick={() => void handleCreateGateTrackList()}
        >
          <ListPlus size={12} />
          Create GateTrack List
        </ActionButton>
        <ActionButton
          type="button"
          size="sm"
          variant="primary"
          status={busy === 'sync' ? 'amber' : 'cobalt'}
          disabled={!ticktickStatus.configured || busy !== null}
          onClick={() => void handleSyncNow()}
        >
          <RefreshCw size={11} />
          {busy === 'sync' ? 'Syncing...' : 'Sync Tasks Now'}
        </ActionButton>
        {linkedCount > 0 && (
          <ActionButton
            type="button"
            size="sm"
            disabled={busy !== null}
            onClick={() => setConfirmClear(true)}
          >
            <Trash2 size={11} />
            Remove Synced
          </ActionButton>
        )}
      </div>

      <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
        One-way push (priority None, all-day tasks). Stopwatch logs started on these tasks auto-match subjects.
        {ticktickStatus.lastTaskSyncAt
          ? ` Last pushed: ${formatLocalDateTime(ticktickStatus.lastTaskSyncAt)}.`
          : ''}
      </span>
      {ticktickStatus.lastTaskSyncError && (
        <span className="font-mono-tech text-amber" style={{ fontSize: '10px' }}>
          Last sync warning: {ticktickStatus.lastTaskSyncError}
        </span>
      )}

      <ConfirmModal
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        danger
        busy={busy === 'clear'}
        title="Remove Synced TickTick Tasks?"
        confirmLabel={busy === 'clear' ? 'Removing…' : 'Remove Uncompleted Tasks'}
        description={
          <>
            Deletes all uncompleted GateTrack-managed tasks from TickTick and clears local task links.
            Completed tasks remain in your TickTick history.
          </>
        }
        onConfirm={() => void handleClearTasks()}
      />
    </div>
  );
};
