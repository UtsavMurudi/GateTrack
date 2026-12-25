import React from 'react';
import { ActionButton, Modal, PanelFrame } from './ui';
import { GATEGRIND_BOOKMARKLET_URL } from '../../extension/bookmarklets.js';
import { Bookmark, Copy, FileText } from 'lucide-react';

export interface PwAutoSyncModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSyncModal?: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PwAutoSyncModal: React.FC<PwAutoSyncModalProps> = ({
  open,
  onClose,
  onOpenSyncModal,
  onNotify,
}) => {
  const handleCopyBookmarklet = async () => {
    try {
      await navigator.clipboard.writeText(GATEGRIND_BOOKMARKLET_URL);
      onNotify('Copied GATE Grind bookmarklet URL to clipboard.', 'olive');
    } catch {
      onNotify(
        'Clipboard unavailable — drag the bookmarklet link to your bookmarks bar instead.',
        'amber',
      );
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      code="GATE GRIND SYNC"
      title="Sync The GATE Grind"
      status="cobalt"
      width="lg"
      footer={
        <div className="flex-between" style={{ width: '100%', flexWrap: 'wrap', gap: '8px' }}>
          <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
            READ-ONLY · ZERO PASSWORD/OTP/TOKEN STORAGE · TOKEN STAYS IN SITE TAB
          </span>
          <ActionButton variant="ghost" size="sm" onClick={onClose}>
            Close
          </ActionButton>
        </div>
      }
    >
      <PanelFrame padding="md" className="flex-col gap-3">
        <div
          className="feedback-callout"
          style={{ padding: '12px 14px', fontSize: '12.5px', lineHeight: 1.5 }}
        >
          <strong>Sync directly from Settings or via your logged-in GATE Grind tab.</strong> For
          one-click syncing without keeping a tab open, save your <code>pyq_…</code> access key in{' '}
          <strong>Settings → Direct Sync</strong> (stored locally in <code>server/.env</code> only).
          Or use the bookmarklet, userscript, or companion extension below — tokens never leave the
          site&apos;s localStorage.
        </div>

        <div className="flex-col gap-2">
          <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
            1. Permanent Bookmarklet
          </div>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <button
              type="button"
              className="btn-pop"
              onClick={() => void handleCopyBookmarklet()}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}
            >
              <Copy size={14} />
              Copy Bookmarklet URL
            </button>
            <a
              ref={(el) => {
                // React 19 blocks javascript: URLs in the href prop, so set it on the DOM node directly.
                if (el) el.setAttribute('href', GATEGRIND_BOOKMARKLET_URL);
              }}
              className="btn-rect hit-expand"
              onClick={(e) => {
                e.preventDefault();
                void handleCopyBookmarklet();
              }}
              draggable
              title="Drag this link to your bookmarks toolbar"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', textDecoration: 'none' }}
            >
              <Bookmark size={12} />
              GCC Sync · GATE Grind (drag to bar)
            </a>
          </div>
          <span className="text-muted" style={{ fontSize: '11.5px' }}>
            Drag the button above to your bookmarks toolbar, open{' '}
            <strong>thegategrind.online</strong> while signed in, and click it once. It reads
            syllabus totals, unique PYQs, aptitude, saved lists &amp; test history via the site
            API, then opens a preview in GATE Command Center.
          </span>
        </div>

        <div
          className="flex-col gap-2"
          style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
            2. Permanent Userscript (Violentmonkey / Tampermonkey)
          </div>
          <ol
            className="font-mono-tech text-muted"
            style={{ margin: 0, paddingLeft: '18px', fontSize: '11.5px', lineHeight: 1.7 }}
          >
            <li>
              Install Violentmonkey or Tampermonkey once, then open{' '}
              <strong>/api/sync/userscript/gategrind.user.js</strong>.
            </li>
            <li>
              Enable <strong>Auto-apply GATE Grind API snapshots</strong> in Settings for hands-off
              5-minute throttled syncing.
            </li>
          </ol>
        </div>

        <div
          className="flex-col gap-2"
          style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
            3. Zen Temporary Add-on (Companion Extension)
          </div>
          <ol
            className="font-mono-tech text-muted"
            style={{ margin: 0, paddingLeft: '18px', fontSize: '11.5px', lineHeight: 1.7 }}
          >
            <li>
              Open <strong>about:debugging</strong> in Zen Browser and click{' '}
              <strong>This Zen / This Firefox</strong>.
            </li>
            <li>
              Click <strong>Load Temporary Add-on…</strong> and select{' '}
              <strong>extension/manifest.json</strong>.
            </li>
            <li>
              Open your logged-in <strong>thegategrind.online</strong> tab and trigger Sync from the
              toolbar popup.
            </li>
          </ol>
        </div>

        <div
          className="flex-between flex-wrap gap-2"
          style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
        >
          <span className="text-muted" style={{ fontSize: '11.5px' }}>
            Prefer manual import or clipboard fallback?
          </span>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={() => {
              if (onOpenSyncModal) onOpenSyncModal();
              else onClose();
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <FileText size={12} />
            Open Paste / CSV / JSON
          </button>
        </div>
      </PanelFrame>
    </Modal>
  );
};
