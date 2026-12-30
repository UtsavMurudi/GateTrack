import React, { useRef } from 'react';
import { Download, ExternalLink, RotateCcw, Sparkles, Upload } from 'lucide-react';
import { ActionButton, StatusDot } from './ui';

export interface DemoBannerProps {
  isDemo: boolean;
  busy?: boolean;
  resetting?: boolean;
  onStartWorkspace: () => void;
  onReset: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
}

const linkStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '5px',
  padding: '5px 12px',
  borderRadius: '999px',
  border: '1px solid var(--feedback-line, #507185)',
  color: 'var(--feedback-accent, #c3dfef)',
  textDecoration: 'none',
  fontSize: '12px',
  fontWeight: 500,
};

export const DemoBanner: React.FC<DemoBannerProps> = ({
  isDemo,
  busy = false,
  resetting = false,
  onStartWorkspace,
  onReset,
  onExportJson,
  onImportJson,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div
      role="status"
      aria-label={isDemo ? 'Interactive demo notice' : 'Browser workspace notice'}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '8px 14px',
        borderRadius: '12px',
        border: '1px solid var(--feedback-line, #507185)',
        background: 'var(--feedback-ice, #193442)',
        color: 'var(--feedback-accent, #c3dfef)',
        fontSize: '12px',
        lineHeight: 1.4,
      }}
    >
      <div className="flex-row gap-2" style={{ alignItems: 'center', minWidth: 0 }}>
        <StatusDot color={isDemo ? 'amber' : 'olive'} />
        {isDemo ? (
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>Interactive Demo</strong>
            {' — '}
            exploring sample data. Ready to track your own GATE prep?
          </span>
        ) : (
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>Browser Workspace</strong>
            {' — '}
            saved privately on this device. Export a JSON backup regularly.
          </span>
        )}
      </div>

      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
        {isDemo ? (
          <>
            <ActionButton
              size="sm"
              variant="primary"
              status="olive"
              disabled={busy}
              onClick={onStartWorkspace}
              aria-label="Start my personal workspace"
            >
              <Sparkles size={12} aria-hidden="true" />
              Start My Workspace
            </ActionButton>
            <ActionButton
              size="sm"
              disabled={busy || resetting}
              onClick={onReset}
              aria-label="Reset demo data"
            >
              <RotateCcw size={12} aria-hidden="true" />
              {resetting ? 'Resetting…' : 'Reset Demo'}
            </ActionButton>
          </>
        ) : (
          <>
            <ActionButton
              size="sm"
              disabled={busy}
              onClick={onExportJson}
              aria-label="Export JSON backup"
            >
              <Download size={12} aria-hidden="true" />
              Export JSON
            </ActionButton>
            <ActionButton
              size="sm"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Import JSON backup"
            >
              <Upload size={12} aria-hidden="true" />
              Import JSON
            </ActionButton>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportJson(file);
                e.target.value = '';
              }}
            />
            <ActionButton
              size="sm"
              disabled={busy || resetting}
              onClick={onReset}
              aria-label="Switch back to sample demo data"
            >
              <RotateCcw size={12} aria-hidden="true" />
              Demo
            </ActionButton>
          </>
        )}

        <a
          href="https://github.com/UtsavMurudi/GateTrack#quick-start"
          target="_blank"
          rel="noopener noreferrer"
          style={linkStyle}
        >
          Desktop App
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
};
