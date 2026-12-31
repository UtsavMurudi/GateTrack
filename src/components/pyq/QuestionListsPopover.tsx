import React, { useEffect, useRef, useState } from 'react';
import type { PyqListSummary } from '@shared/types';
import { ActionButton } from '../ui';
import { Bookmark, Check, ListPlus, Plus } from 'lucide-react';

export interface QuestionListsPopoverProps {
  questionId: string;
  bookmarked: boolean;
  listIds: string[];
  lists: PyqListSummary[];
  onToggleBookmark: () => void | Promise<void>;
  onToggleList: (listId: string) => void | Promise<void>;
  onCreateListWithQuestion: (name: string) => Promise<boolean>;
  align?: 'start' | 'end';
}

export const QuestionListsPopover: React.FC<QuestionListsPopoverProps> = ({
  questionId,
  bookmarked,
  listIds,
  lists,
  onToggleBookmark,
  onToggleList,
  onCreateListWithQuestion,
  align = 'end',
}) => {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a list name.');
      return;
    }
    setCreating(true);
    setError('');
    try {
      const ok = await onCreateListWithQuestion(trimmed);
      if (ok) {
        setNewName('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed creating list.');
    } finally {
      setCreating(false);
    }
  };

  const count = listIds.length;

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <ActionButton
        size="sm"
        variant="ghost"
        aria-label={count > 0 ? `Save to list (${count} lists)` : 'Save to list'}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Save to Bookmarks or custom lists"
        onClick={() => {
          setError('');
          setOpen((v) => !v);
        }}
        style={
          count > 0
            ? {
                color: 'var(--accent-ink)',
                gap: '3px',
              }
            : undefined
        }
      >
        <ListPlus size={13} aria-hidden="true" />
        {count > 0 && (
          <span className="font-mono-tech tabular-nums" style={{ fontSize: '11px' }}>
            {count}
          </span>
        )}
      </ActionButton>

      {open && (
        <div
          role="dialog"
          aria-label={`Save question ${questionId} to lists`}
          className="flex-col gap-2"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            ...(align === 'end' ? { right: 0 } : { left: 0 }),
            zIndex: 70,
            width: '256px',
            maxWidth: 'calc(100vw - 32px)',
            padding: '10px',
            background: 'var(--bg-container)',
            border: '1px solid var(--control-line)',
            borderRadius: 'var(--radius-panel)',
            boxShadow: 'var(--shadow-modal)',
          }}
        >
          <span className="section-label-muted" style={{ fontSize: '11px' }}>
            SAVE TO
          </span>

          <div
            className="flex-col gap-1"
            style={{ maxHeight: '210px', overflowY: 'auto' }}
          >
            <button
              type="button"
              className="flex-between gap-2"
              aria-pressed={bookmarked}
              onClick={() => void onToggleBookmark()}
              style={{
                width: '100%',
                padding: '6px 8px',
                borderRadius: '8px',
                border: `1px solid ${bookmarked ? 'var(--control-selected-line)' : 'transparent'}`,
                background: bookmarked ? 'var(--control-fill)' : 'transparent',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                fontSize: '12px',
                textAlign: 'left',
              }}
            >
              <span className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <Bookmark size={12} fill={bookmarked ? 'currentColor' : 'none'} aria-hidden="true" />
                <span>Bookmarks</span>
              </span>
              {bookmarked && <Check size={12} aria-hidden="true" />}
            </button>

            {lists.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border-subtle)', margin: '2px 0' }} />
            )}

            {lists.map((list) => {
              const checked = listIds.includes(list.id);
              return (
                <button
                  key={list.id}
                  type="button"
                  className="flex-between gap-2"
                  aria-pressed={checked}
                  onClick={() => void onToggleList(list.id)}
                  style={{
                    width: '100%',
                    padding: '6px 8px',
                    borderRadius: '8px',
                    border: `1px solid ${checked ? 'var(--control-selected-line)' : 'transparent'}`,
                    background: checked ? 'var(--control-fill)' : 'transparent',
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
                    {checked && <Check size={12} aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => void handleCreate(e)}
            className="flex-col gap-1"
            style={{ paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}
          >
            <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <input
                className="field-input flex-1"
                style={{ minWidth: 0, padding: '5px 8px', fontSize: '11.5px' }}
                placeholder="New list name…"
                aria-label="New list name"
                maxLength={60}
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (error) setError('');
                }}
              />
              <ActionButton
                type="submit"
                size="sm"
                variant="primary"
                disabled={creating || !newName.trim()}
                aria-label="Create list and add question"
              >
                <Plus size={12} aria-hidden="true" />
              </ActionButton>
            </div>
            {error && (
              <span className="text-red" style={{ fontSize: '11px' }}>
                {error}
              </span>
            )}
          </form>
        </div>
      )}
    </div>
  );
};
