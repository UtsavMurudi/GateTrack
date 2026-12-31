import React, { useState } from 'react';
import type { PyqListSummary } from '@shared/types';
import { ActionButton, ConfirmModal, FieldInput, Modal, PanelFrame } from '../ui';
import { Check, Eye, Pencil, Play, Plus, Trash2, X } from 'lucide-react';

export interface ManageListsModalProps {
  open: boolean;
  lists: PyqListSummary[];
  onClose: () => void;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (listId: string, name: string) => Promise<boolean>;
  onDelete: (listId: string) => Promise<boolean>;
  onViewList: (listId: string) => void;
  onPracticeList?: (list: PyqListSummary) => void;
}

export const ManageListsModal: React.FC<ManageListsModalProps> = ({
  open,
  lists,
  onClose,
  onCreate,
  onRename,
  onDelete,
  onViewList,
  onPracticeList,
}) => {
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PyqListSummary | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a list name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const ok = await onCreate(trimmed);
      if (ok) setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed creating list.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRename = async (listId: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed) {
      setError('List name cannot be empty.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const ok = await onRename(listId, trimmed);
      if (ok) {
        setEditingId(null);
        setEditDraft('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed renaming list.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const ok = await onDelete(deleteTarget.id);
      if (ok) setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        code="PYQ BANK // SAVED LISTS"
        title="Manage Custom Lists"
        width="md"
        footer={
          <div className="flex-row" style={{ justifyContent: 'flex-end', width: '100%' }}>
            <ActionButton size="sm" variant="ghost" onClick={onClose}>
              Done
            </ActionButton>
          </div>
        }
      >
        <div className="flex-col gap-3">
          <form onSubmit={(e) => void handleCreate(e)} className="flex-row gap-2" style={{ alignItems: 'center' }}>
            <div className="flex-1">
              <FieldInput
                placeholder="New list name (e.g. Must Revise OS)"
                aria-label="New custom list name"
                maxLength={60}
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (error) setError('');
                }}
              />
            </div>
            <ActionButton type="submit" size="sm" variant="primary" disabled={busy || !newName.trim()}>
              <Plus size={12} aria-hidden="true" /> Create
            </ActionButton>
          </form>

          {error && (
            <span className="text-red" style={{ fontSize: '12px' }}>
              {error}
            </span>
          )}

          {lists.length === 0 ? (
            <PanelFrame padding="md">
              <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>
                No custom lists yet. Create one above or use the Save-to-List icon on any question.
              </span>
            </PanelFrame>
          ) : (
            <div className="flex-col gap-2" style={{ maxHeight: '340px', overflowY: 'auto' }}>
              {lists.map((list) => {
                const isEditing = editingId === list.id;
                return (
                  <PanelFrame key={list.id} padding="sm">
                    <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
                      {isEditing ? (
                        <div className="flex-row gap-1 flex-1" style={{ alignItems: 'center', minWidth: '180px' }}>
                          <input
                            className="field-input flex-1"
                            style={{ padding: '4px 8px', fontSize: '12px' }}
                            maxLength={60}
                            aria-label="Rename list"
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveRename(list.id);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                              }
                            }}
                          />
                          <ActionButton
                            size="sm"
                            variant="primary"
                            aria-label="Save list name"
                            disabled={busy}
                            onClick={() => void handleSaveRename(list.id)}
                          >
                            <Check size={12} aria-hidden="true" />
                          </ActionButton>
                          <ActionButton
                            size="sm"
                            variant="ghost"
                            aria-label="Cancel rename"
                            onClick={() => setEditingId(null)}
                          >
                            <X size={12} aria-hidden="true" />
                          </ActionButton>
                        </div>
                      ) : (
                        <div className="flex-col" style={{ gap: '2px', minWidth: 0, flex: 1 }}>
                          <span
                            style={{
                              fontSize: '13px',
                              fontWeight: 600,
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {list.name}
                          </span>
                          <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                            {list.solvedCount} / {list.questionCount} solved
                          </span>
                        </div>
                      )}

                      {!isEditing && (
                        <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
                          <ActionButton
                            size="sm"
                            variant="ghost"
                            title="Filter bank to this list"
                            onClick={() => {
                              onViewList(list.id);
                              onClose();
                            }}
                          >
                            <Eye size={12} aria-hidden="true" /> View
                          </ActionButton>
                          {onPracticeList && list.questionCount > 0 && (
                            <ActionButton
                              size="sm"
                              variant="ghost"
                              title="Practice questions in this list"
                              onClick={() => {
                                onClose();
                                onPracticeList(list);
                              }}
                            >
                              <Play size={12} aria-hidden="true" /> Practice
                            </ActionButton>
                          )}
                          <ActionButton
                            size="sm"
                            variant="ghost"
                            aria-label={`Rename ${list.name}`}
                            onClick={() => {
                              setError('');
                              setEditingId(list.id);
                              setEditDraft(list.name);
                            }}
                          >
                            <Pencil size={12} aria-hidden="true" />
                          </ActionButton>
                          <ActionButton
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete ${list.name}`}
                            onClick={() => setDeleteTarget(list)}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </ActionButton>
                        </div>
                      )}
                    </div>
                  </PanelFrame>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete custom list?"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.name}" (${deleteTarget.questionCount} question${deleteTarget.questionCount === 1 ? '' : 's'})? The questions themselves and your attempt history remain intact.`
            : ''
        }
        confirmLabel="Delete List"
        danger
        busy={busy}
      />
    </>
  );
};
