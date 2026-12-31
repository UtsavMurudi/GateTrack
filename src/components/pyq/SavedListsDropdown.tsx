import React, { useEffect, useRef, useState } from 'react';
import type { PyqListSummary } from '@shared/types';
import { Bookmark, Check, ChevronDown, List, Settings2 } from 'lucide-react';

export interface SavedListsDropdownProps {
  /** '' = All questions, 'bookmarked' = Bookmarked, otherwise a custom list id. */
  value: string;
  bookmarkCount: number;
  lists: PyqListSummary[];
  onChange: (next: string) => void;
  onOpenManage: () => void;
}

export const SavedListsDropdown: React.FC<SavedListsDropdownProps> = ({
  value,
  bookmarkCount,
  lists,
  onChange,
  onOpenManage,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeList = value && value !== 'bookmarked' ? lists.find((l) => l.id === value) : undefined;
  const triggerLabel =
    value === 'bookmarked'
      ? `Bookmarked (${bookmarkCount})`
      : activeList
        ? `${activeList.name} (${activeList.questionCount})`
        : 'All saved lists';

  const selectValue = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        className="field-select flex-between gap-2 tabular-nums"
        aria-label="Filter by saved list or bookmarks"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          minWidth: '150px',
          maxWidth: '220px',
          width: 'auto',
          cursor: 'pointer',
          paddingRight: '10px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          ...(value ? { borderColor: 'var(--control-selected-line)' } : {}),
        }}
      >
        <span
          className="flex-row gap-1"
          style={{ alignItems: 'center', overflow: 'hidden', minWidth: 0 }}
        >
          {value === 'bookmarked' ? (
            <Bookmark size={12} fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }} />
          ) : (
            <List size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
          )}
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {triggerLabel}
          </span>
        </span>
        <ChevronDown
          size={13}
          aria-hidden="true"
          style={{
            opacity: 0.75,
            flexShrink: 0,
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 140ms ease',
          }}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Saved lists and bookmarks"
          className="flex-col gap-1"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            zIndex: 60,
            width: '264px',
            maxWidth: 'calc(100vw - 32px)',
            padding: '8px',
            background: 'var(--bg-container)',
            border: '1px solid var(--control-line)',
            borderRadius: 'var(--radius-panel)',
            boxShadow: 'var(--shadow-modal)',
          }}
        >
          <button
            type="button"
            className="flex-between gap-2"
            onClick={() => selectValue('')}
            style={{
              width: '100%',
              padding: '6px 8px',
              borderRadius: '8px',
              border: `1px solid ${value === '' ? 'var(--control-selected-line)' : 'transparent'}`,
              background: value === '' ? 'var(--control-fill)' : 'transparent',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontSize: '12px',
              textAlign: 'left',
            }}
          >
            <span>All questions</span>
            {value === '' && <Check size={12} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="flex-between gap-2"
            onClick={() => selectValue('bookmarked')}
            style={{
              width: '100%',
              padding: '6px 8px',
              borderRadius: '8px',
              border: `1px solid ${value === 'bookmarked' ? 'var(--control-selected-line)' : 'transparent'}`,
              background: value === 'bookmarked' ? 'var(--control-fill)' : 'transparent',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontSize: '12px',
              textAlign: 'left',
            }}
          >
            <span className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <Bookmark size={12} fill={value === 'bookmarked' ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>Bookmarked</span>
            </span>
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                {bookmarkCount}
              </span>
              {value === 'bookmarked' && <Check size={12} aria-hidden="true" />}
            </span>
          </button>

          <div style={{ borderTop: '1px solid var(--border-subtle)', margin: '4px 0' }} />

          <div className="flex-col gap-1" style={{ maxHeight: '220px', overflowY: 'auto' }}>
            {lists.length === 0 ? (
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px', padding: '4px 8px' }}>
                No custom lists yet
              </span>
            ) : (
              lists.map((list) => {
                const selected = value === list.id;
                return (
                  <button
                    key={list.id}
                    type="button"
                    className="flex-between gap-2"
                    onClick={() => selectValue(list.id)}
                    style={{
                      width: '100%',
                      padding: '6px 8px',
                      borderRadius: '8px',
                      border: `1px solid ${selected ? 'var(--control-selected-line)' : 'transparent'}`,
                      background: selected ? 'var(--control-fill)' : 'transparent',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                      fontSize: '12px',
                      textAlign: 'left',
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        flex: 1,
                      }}
                    >
                      {list.name}
                    </span>
                    <span className="flex-row gap-1" style={{ alignItems: 'center', flexShrink: 0 }}>
                      <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                        {list.questionCount}
                      </span>
                      {selected && <Check size={12} aria-hidden="true" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', margin: '4px 0' }} />

          <button
            type="button"
            className="flex-row gap-2"
            onClick={() => {
              setOpen(false);
              onOpenManage();
            }}
            style={{
              width: '100%',
              padding: '6px 8px',
              borderRadius: '8px',
              border: 'none',
              background: 'transparent',
              color: 'var(--accent-ink)',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
              alignItems: 'center',
            }}
          >
            <Settings2 size={12} aria-hidden="true" />
            <span>Manage lists…</span>
          </button>
        </div>
      )}
    </div>
  );
};
