import React from 'react';
import type { DppItem, Subject } from '@shared/types';
import { ActionButton, FieldInput, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { Check, Pencil, Plus, Save, Trash2, X } from 'lucide-react';

export interface DppEditDraft {
  title: string;
  chapterTag: string;
  plannedDate: string;
  syllabus: string;
  estimatedMinutes: string;
  questionCount: string;
  notes: string;
}

export interface DppsPanelProps {
  subject: Subject;
  pendingOnly: boolean;
  editingDppId: string | null;
  dppEditDraft: DppEditDraft;
  dppActualDrafts: Record<string, string>;
  savedFlashId: string | null;
  busyKeys?: Set<string>;
  newDppTitle: string;
  newDppTag: string;
  newDppDate: string;
  newDppMin: string;
  newDppQs: string;
  newDppSyllabus: string;
  onSetEditingDppId: (id: string | null) => void;
  onChangeDppEditDraft: React.Dispatch<React.SetStateAction<DppEditDraft>>;
  onChangeDppActualDraft: (id: string, value: string) => void;
  onStartEditDpp: (dpp: DppItem) => void;
  onSaveDppEdit: (dpp: DppItem) => void;
  onToggleDpp: (dpp: DppItem) => void;
  onSaveDppActualMinutes: (dpp: DppItem) => void;
  onDeleteDpp: (dpp: DppItem) => void;
  onNewDppTitleChange: (value: string) => void;
  onNewDppTagChange: (value: string) => void;
  onNewDppDateChange: (value: string) => void;
  onNewDppMinChange: (value: string) => void;
  onNewDppQsChange: (value: string) => void;
  onNewDppSyllabusChange: (value: string) => void;
  onAddDpp: (e: React.FormEvent) => void;
}

export const DppsPanel: React.FC<DppsPanelProps> = ({
  subject,
  pendingOnly,
  editingDppId,
  dppEditDraft,
  dppActualDrafts,
  savedFlashId,
  busyKeys,
  newDppTitle,
  newDppTag,
  newDppDate,
  newDppMin,
  newDppQs,
  newDppSyllabus,
  onSetEditingDppId,
  onChangeDppEditDraft,
  onChangeDppActualDraft,
  onStartEditDpp,
  onSaveDppEdit,
  onToggleDpp,
  onSaveDppActualMinutes,
  onDeleteDpp,
  onNewDppTitleChange,
  onNewDppTagChange,
  onNewDppDateChange,
  onNewDppMinChange,
  onNewDppQsChange,
  onNewDppSyllabusChange,
  onAddDpp,
}) => (
  <SurfaceCard
    code="SUBJECT DPPs"
    title={`Subject DPPs (${subject.dpps.filter((d) => d.completed).length} / ${subject.dpps.length})`}
    status="amber"
  >
    <PanelFrame padding="sm" className="flex-col gap-2">
      {subject.dpps.length === 0 ? (
        <span className="font-mono-tech text-muted" style={{ fontSize: '12px', padding: '6px' }}>
          No subject-level DPPs yet. Add one below.
        </span>
      ) : (() => {
        const visibleDpps = pendingOnly
          ? subject.dpps.filter((d) => !d.completed)
          : subject.dpps;
        if (visibleDpps.length === 0) {
          return (
            <span className="font-mono-tech text-olive" style={{ fontSize: '12px', padding: '6px' }}>
              All {subject.dpps.length} DPP(s) complete — hidden by Pending only.
            </span>
          );
        }
        return visibleDpps.map((dpp) =>
          editingDppId === dpp.id ? (
            <div
              key={dpp.id}
              className="flex-col gap-2"
              style={{
                padding: '8px 10px',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-panel)',
              }}
            >
              <div className="grid-2" style={{ gap: '8px' }}>
                <FieldInput
                  label="DPP title"
                  value={dppEditDraft.title}
                  onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, title: e.target.value }))}
                />
                <FieldInput
                  label="Chapter tag"
                  value={dppEditDraft.chapterTag}
                  onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, chapterTag: e.target.value }))}
                />
              </div>
              <div className="grid-4" style={{ gap: '8px' }}>
                <FieldInput
                  label="Planner ref date"
                  type="date"
                  value={dppEditDraft.plannedDate}
                  onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, plannedDate: e.target.value }))}
                />
                <FieldInput
                  label="Est min"
                  type="number"
                  min={10}
                  max={240}
                  value={dppEditDraft.estimatedMinutes}
                  onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, estimatedMinutes: e.target.value }))}
                />
                <FieldInput
                  label="Questions"
                  type="number"
                  min={0}
                  max={200}
                  value={dppEditDraft.questionCount}
                  onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, questionCount: e.target.value }))}
                />
                <FieldInput
                  label="Notes"
                  value={dppEditDraft.notes}
                  onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, notes: e.target.value }))}
                />
              </div>
              <FieldInput
                label="Syllabus / topics covered"
                placeholder="e.g. Limits, Continuity, Differentiability"
                value={dppEditDraft.syllabus}
                onChange={(e) => onChangeDppEditDraft((prev) => ({ ...prev, syllabus: e.target.value }))}
              />
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  status="olive"
                  disabled={!dppEditDraft.title.trim() || Boolean(busyKeys?.has(`dpp:${dpp.id}`))}
                  onClick={() => onSaveDppEdit(dpp)}
                >
                  <Save size={12} />
                  Save DPP
                </ActionButton>
                <ActionButton size="sm" variant="ghost" onClick={() => onSetEditingDppId(null)}>
                  <X size={12} />
                  Cancel
                </ActionButton>
              </div>
            </div>
          ) : (
            <div key={dpp.id} className={`ui-list-item ${dpp.completed ? 'ui-list-item-done' : ''}`}>
              <button
                type="button"
                className={`ui-checkbox hit-expand ${dpp.completed ? 'ui-checkbox-checked' : ''}`}
                aria-label={`Toggle ${dpp.title}`}
                disabled={Boolean(busyKeys?.has(`dpp:${dpp.id}`))}
                onClick={() => onToggleDpp(dpp)}
              >
                {dpp.completed && <Check size={12} strokeWidth={3} className="check-morph" />}
              </button>
              <div className="flex-1" style={{ minWidth: 0 }}>
                <div className="ui-list-item-title">{dpp.title}</div>
                <div className="ui-list-item-meta">
                  {dpp.estimatedMinutes}m est
                  {dpp.actualMinutes !== undefined ? ` · ${dpp.actualMinutes}m actual` : ''}
                  {dpp.questionCount ? ` · ${dpp.questionCount} questions` : ''}
                  {dpp.chapterTag ? ` · Tag: ${dpp.chapterTag}` : ''}
                  {dpp.plannedDate ? ` · ${dpp.plannedDate}` : ''}
                </div>
                {dpp.syllabus && (
                  <div className="ui-list-item-meta" style={{ opacity: 0.82 }}>
                    Syllabus: {dpp.syllabus}
                  </div>
                )}
              </div>
              <input
                type="number"
                min={1}
                max={600}
                className="field-input"
                style={{ width: '68px', padding: '4px 6px', fontSize: '11px' }}
                placeholder={`${dpp.estimatedMinutes}m`}
                disabled={Boolean(busyKeys?.has(`dpp-actual:${dpp.id}`) || busyKeys?.has(`dpp:${dpp.id}`))}
                value={
                  dppActualDrafts[dpp.id] ??
                  (dpp.actualMinutes !== undefined ? String(dpp.actualMinutes) : '')
                }
                onChange={(e) => onChangeDppActualDraft(dpp.id, e.target.value)}
                onBlur={() => onSaveDppActualMinutes(dpp)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                title="Actual minutes spent"
                aria-label={`Actual minutes for ${dpp.title}`}
              />
              {savedFlashId === dpp.id && (
                <span className="font-mono-tech text-olive" style={{ fontSize: '11px', fontWeight: 700 }}>
                  ✓ Saved
                </span>
              )}
              <StatusDot color={dpp.completed ? 'olive' : 'amber'} />
              <ActionButton
                variant="ghost"
                size="sm"
                className="hit-expand"
                disabled={Boolean(busyKeys?.has(`dpp:${dpp.id}`) || busyKeys?.has(`dpp-actual:${dpp.id}`))}
                onClick={() => onStartEditDpp(dpp)}
                aria-label={`Edit DPP ${dpp.title}`}
              >
                <Pencil size={12} />
              </ActionButton>
              <ActionButton
                variant="ghost"
                size="sm"
                className="hit-expand"
                disabled={Boolean(busyKeys?.has(`dpp:${dpp.id}`) || busyKeys?.has(`dpp-actual:${dpp.id}`))}
                onClick={() => onDeleteDpp(dpp)}
                aria-label={`Delete DPP ${dpp.title}`}
              >
                <Trash2 size={12} />
              </ActionButton>
            </div>
          ),
        );
      })()}
    </PanelFrame>

    <form onSubmit={onAddDpp} className="flex-col gap-2">
      <div className="grid-4" style={{ gap: '8px', alignItems: 'end' }}>
        <FieldInput
          label="DPP Title"
          placeholder="Subject DPP #4"
          value={newDppTitle}
          onChange={(e) => onNewDppTitleChange(e.target.value)}
        />
        <FieldInput
          label="Chapter Tag"
          placeholder="Optional"
          value={newDppTag}
          onChange={(e) => onNewDppTagChange(e.target.value)}
        />
        <FieldInput
          label="Ref date"
          type="date"
          value={newDppDate}
          onChange={(e) => onNewDppDateChange(e.target.value)}
        />
        <div className="grid-2" style={{ gap: '6px' }}>
          <FieldInput
            label="Min"
            type="number"
            min={10}
            max={240}
            value={newDppMin}
            onChange={(e) => onNewDppMinChange(e.target.value)}
          />
          <FieldInput
            label="Qs"
            type="number"
            min={0}
            max={200}
            value={newDppQs}
            onChange={(e) => onNewDppQsChange(e.target.value)}
          />
        </div>
      </div>
      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'end' }}>
        <div className="flex-1" style={{ minWidth: '220px' }}>
          <FieldInput
            label="Syllabus / topics"
            placeholder="Optional syllabus covered by this DPP"
            value={newDppSyllabus}
            onChange={(e) => onNewDppSyllabusChange(e.target.value)}
          />
        </div>
        <ActionButton type="submit" size="sm" variant="primary" disabled={!newDppTitle.trim() || Boolean(busyKeys?.has(`dpp-add:${subject.id}`))}>
          <Plus size={13} />
          Add DPP
        </ActionButton>
      </div>
    </form>
  </SurfaceCard>
);
