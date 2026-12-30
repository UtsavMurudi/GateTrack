import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { GateGrindDirectStatus } from '@shared/types';
import { ApiError, api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import { formatGateGrindSyncMessage, pullGateGrind } from '@/utils/gategrind';
import { ActionButton, FieldInput, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { KeyRound, RefreshCw } from 'lucide-react';

interface CanaryHealth {
  healthy: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  driftWarnings: string[];
}

interface SyncAuditEntry {
  id: string;
  at: string;
  source: string;
  ingress?: string;
  added: number;
  updated: number;
  kept: number;
  snapshotBackupFilename?: string;
}

export interface GateGrindSyncCardProps {
  refreshToken: number;
  restoreBusy?: boolean;
  onRefresh: () => Promise<void>;
  onDataChanged: () => Promise<void>;
  onRestoreBackup: (filename: string) => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const GateGrindSyncCard: React.FC<GateGrindSyncCardProps> = ({
  refreshToken,
  restoreBusy = false,
  onRefresh,
  onDataChanged,
  onRestoreBackup,
  onNotify,
}) => {
  const [gateGrindKey, setGateGrindKey] = useState('');
  const [ggStatus, setGgStatus] = useState<GateGrindDirectStatus | null>(null);
  const [canary, setCanary] = useState<CanaryHealth | null>(null);
  const [syncAudit, setSyncAudit] = useState<SyncAuditEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusWarning, setStatusWarning] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadSyncState = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const [cRes, aRes, ggRes] = await Promise.allSettled([
      api.get<CanaryHealth>('/sync/gategrind/canary'),
      api.get<{ entries: SyncAuditEntry[] }>('/sync/audit'),
      api.get<GateGrindDirectStatus>('/sync/gategrind/status'),
    ]);
    if (seq !== loadSeqRef.current) return;
    const failed: string[] = [];
    if (cRes.status === 'fulfilled') setCanary(cRes.value);
    else failed.push('canary');
    if (aRes.status === 'fulfilled') setSyncAudit(aRes.value.entries ?? []);
    else failed.push('audit log');
    if (ggRes.status === 'fulfilled') setGgStatus(ggRes.value);
    else failed.push('sync status');
    setStatusWarning(
      failed.length > 0 ? `Could not refresh GATE Grind ${failed.join(', ')}.` : null,
    );
  }, []);

  useEffect(() => {
    void loadSyncState();
  }, [loadSyncState, refreshToken]);

  const handleSaveGateGrindKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (gateGrindKey.trim().length < 8) {
      onNotify('Paste a valid GATE Grind access key (pyq_...).', 'amber');
      return;
    }
    setBusy('gg-key');
    try {
      const res = await api.post<{ ok: boolean; status: GateGrindDirectStatus }>(
        '/sync/gategrind/key',
        { key: gateGrindKey.trim() },
      );
      setGateGrindKey('');
      setGgStatus(res.status);
      onNotify('GATE Grind access key saved to server/.env (never returned to UI).', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save access key.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveGateGrindKey = async () => {
    setBusy('gg-remove');
    try {
      const res = await api.delete<{ ok: boolean; status: GateGrindDirectStatus }>(
        '/sync/gategrind/key',
      );
      setGgStatus(res.status);
      onNotify('Removed GATE Grind access key from server/.env.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove access key.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handlePullGateGrind = async () => {
    setBusy('gg-pull');
    try {
      const res = await pullGateGrind();
      setGgStatus(res.status);
      await Promise.all([onRefresh(), onDataChanged(), loadSyncState()]);
      onNotify(formatGateGrindSyncMessage(res.counts, res.warnings), 'olive');
    } catch (err) {
      if (err instanceof ApiError && err.status === 408) {
        await Promise.all([onRefresh(), onDataChanged(), loadSyncState()]);
      }
      onNotify(err instanceof Error ? err.message : 'GATE Grind sync failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-tour="set-gg-sync-card">
      <SurfaceCard
        code="THE GATE GRIND // SYNC"
        title="Direct Sync"
        status={ggStatus?.configured ? 'olive' : 'cobalt'}
      >
        <PanelFrame padding="sm" className="flex-col gap-2">
          <div className="flex-between flex-wrap gap-2">
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <KeyRound size={13} className="text-cobalt" />
              <strong style={{ fontSize: '12px' }}>GATE Grind Access Key (Direct Sync)</strong>
            </div>
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <span className={`badge ${ggStatus?.configured ? 'badge-olive' : 'badge-amber'}`}>
                <StatusDot color={ggStatus?.configured ? 'olive' : 'amber'} />
                {ggStatus?.configured ? 'Configured in .env' : 'Not Configured'}
              </span>
              {ggStatus?.configured && (
                <ActionButton
                  size="sm"
                  variant="primary"
                  status="olive"
                  disabled={busy !== null}
                  onClick={() => void handlePullGateGrind()}
                >
                  <RefreshCw size={12} />
                  {busy === 'gg-pull' ? 'Syncing...' : 'Sync Now'}
                </ActionButton>
              )}
            </div>
          </div>
          <form onSubmit={(e) => void handleSaveGateGrindKey(e)} className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <div className="flex-1" style={{ minWidth: '220px' }}>
              <FieldInput
                type="password"
                placeholder="Paste your GATE Grind access key (pyq_...)..."
                value={gateGrindKey}
                onChange={(e) => setGateGrindKey(e.target.value)}
              />
            </div>
            <ActionButton
              type="submit"
              size="sm"
              variant="primary"
              disabled={busy !== null || !gateGrindKey.trim()}
            >
              Save to .env
            </ActionButton>
            {ggStatus?.configured && (
              <ActionButton
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void handleRemoveGateGrindKey()}
              >
                Remove
              </ActionButton>
            )}
          </form>
          <div className="flex-col" style={{ gap: '3px' }}>
            <span className="font-mono-tech text-dim" style={{ fontSize: '10px', lineHeight: 1.4 }}>
              Stored exclusively in {ggStatus?.envPath ?? 'server/.env'}. Exchanged in memory only; never saved to db.json or echoed to the browser.
            </span>
            {ggStatus?.lastSyncedAt && (
              <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px', lineHeight: 1.4 }}>
                Last synced: {formatLocalDateTime(ggStatus.lastSyncedAt)}
              </span>
            )}
            {statusWarning && (
              <span className="font-mono-tech text-amber" style={{ fontSize: '10px', lineHeight: 1.4 }}>
                {statusWarning}
              </span>
            )}
          </div>
        </PanelFrame>

        {canary && (
          <PanelFrame padding="sm" className="flex-col gap-2">
            <div className="flex-between flex-wrap gap-2">
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <StatusDot color={canary.healthy ? 'olive' : 'amber'} />
                <strong style={{ fontSize: '12px' }}>GATE Grind Canary Health</strong>
              </div>
              <span className={`badge ${canary.healthy ? 'badge-olive' : 'badge-amber'}`}>
                {canary.healthy ? 'Schema Healthy' : `${canary.driftWarnings.length} Check(s) Attention`}
              </span>
            </div>
            <div className="flex-row gap-2 flex-wrap">
              {canary.checks.map((c) => (
                <span key={c.name} className={`badge ${c.ok ? 'badge-neutral' : 'badge-amber'}`} style={{ fontSize: '9.5px' }}>
                  {c.ok ? '✓' : '!'} {c.name}: {c.detail}
                </span>
              ))}
            </div>
          </PanelFrame>
        )}

        {syncAudit.length > 0 && (
          <PanelFrame padding="sm" className="flex-col gap-1">
            <span className="section-label-muted" style={{ fontSize: '9.5px' }}>SYNC AUDIT LOG &amp; ROLLBACK</span>
            {syncAudit.slice(0, 5).map((entry) => (
              <div key={entry.id} className="ui-list-item" style={{ padding: '7px 10px' }}>
                <div className="font-mono-tech tabular-nums" style={{ fontSize: '11px' }}>
                  <strong className="text-bright">{entry.source.toUpperCase()}</strong>
                  {entry.ingress ? ` · ${entry.ingress.toUpperCase()}` : ''} · {formatLocalDateTime(entry.at)} · +{entry.added} / ~{entry.updated} / ={entry.kept}
                </div>
                {entry.snapshotBackupFilename && (
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    disabled={restoreBusy}
                    onClick={() => void onRestoreBackup(entry.snapshotBackupFilename!)}
                  >
                    Rollback
                  </ActionButton>
                )}
              </div>
            ))}
          </PanelFrame>
        )}
      </SurfaceCard>
    </div>
  );
};
