import React from 'react';
import type { PlannedTest, Subject } from '@shared/types';
import { ActionButton, FieldInput, FieldSelect, PanelFrame, SurfaceCard } from '../ui';
import { testKindLabel } from './SubjectRail';
import { CalendarDays, Check, Pencil, Plus, Save, Trash2, X } from 'lucide-react';

export interface TestEditDraft {
  title: string;
  kind: PlannedTest['kind'];
  plannedDate: string;
  syllabus: string;
}

export interface PlannedTestsPanelProps {
  subject: Subject;
  editingTestId: string | null;
  testEditDraft: TestEditDraft;
  busyKeys?: Set<string>;
  newTestTitle: string;
  newTestKind: PlannedTest['kind'];
  newTestDate: string;
  newTestSyllabus: string;
  onSetEditingTestId: (id: string | null) => void;
  onChangeTestEditDraft: React.Dispatch<React.SetStateAction<TestEditDraft>>;
  onStartEditTest: (test: PlannedTest) => void;
  onSaveTestEdit: (test: PlannedTest) => void;
  onToggleTest: (test: PlannedTest) => void;
  onDeleteTest: (test: PlannedTest) => void;
  onNewTestTitleChange: (value: string) => void;
  onNewTestKindChange: (value: PlannedTest['kind']) => void;
  onNewTestDateChange: (value: string) => void;
  onNewTestSyllabusChange: (value: string) => void;
  onAddTest: (e: React.FormEvent) => void;
}

export const PlannedTestsPanel: React.FC<PlannedTestsPanelProps> = ({
  subject,
  editingTestId,
  testEditDraft,
  busyKeys,
  newTestTitle,
  newTestKind,
  newTestDate,
  newTestSyllabus,
  onSetEditingTestId,
  onChangeTestEditDraft,
  onStartEditTest,
  onSaveTestEdit,
  onToggleTest,
  onDeleteTest,
  onNewTestTitleChange,
  onNewTestKindChange,
  onNewTestDateChange,
  onNewTestSyllabusChange,
  onAddTest,
}) => (
  <SurfaceCard
    code="PLANNED TESTS"
    title={`Planned Tests (${(subject.plannedTests ?? []).filter((t) => t.completed).length} / ${(subject.plannedTests ?? []).length})`}
    status="cobalt"
  >
    <PanelFrame padding="sm" className="flex-col gap-2">
      {(subject.plannedTests ?? []).length === 0 ? (
        <span className="font-mono-tech text-muted" style={{ fontSize: '12px', padding: '6px' }}>
          No planner tests yet. Weekly and full-syllabus tests from the planner appear here, kept separate from GATE Grind test snapshots.
        </span>
      ) : (
        [...(subject.plannedTests ?? [])]
          .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || a.title.localeCompare(b.title))
          .map((test) =>
            editingTestId === test.id ? (
              <div
                key={test.id}
                className="flex-col gap-2"
                style={{
                  padding: '8px 10px',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-panel)',
                }}
              >
                <div className="grid-3" style={{ gap: '8px' }}>
                  <FieldInput
                    label="Test title"
                    value={testEditDraft.title}
                    onChange={(e) => onChangeTestEditDraft((prev) => ({ ...prev, title: e.target.value }))}
                  />
                  <FieldSelect
                    label="Kind"
                    value={testEditDraft.kind}
                    onChange={(e) =>
                      onChangeTestEditDraft((prev) => ({
                        ...prev,
                        kind: e.target.value as PlannedTest['kind'],
                      }))
                    }
                  >
                    <option value="weekly">Weekly</option>
                    <option value="full_syllabus">Full Syllabus</option>
                    <option value="other">Other</option>
                  </FieldSelect>
                  <FieldInput
                    label="Ref date"
                    type="date"
                    value={testEditDraft.plannedDate}
                    onChange={(e) => onChangeTestEditDraft((prev) => ({ ...prev, plannedDate: e.target.value }))}
                  />
                </div>
                <FieldInput
                  label="Syllabus"
                  value={testEditDraft.syllabus}
                  onChange={(e) => onChangeTestEditDraft((prev) => ({ ...prev, syllabus: e.target.value }))}
                />
                <div className="flex-row gap-2">
                  <ActionButton
                    size="sm"
                    status="olive"
                    disabled={!testEditDraft.title.trim() || !testEditDraft.plannedDate || Boolean(busyKeys?.has(`test:${test.id}`))}
                    onClick={() => onSaveTestEdit(test)}
                  >
                    <Save size={12} />
                    Save Test
                  </ActionButton>
                  <ActionButton size="sm" variant="ghost" onClick={() => onSetEditingTestId(null)}>
                    <X size={12} />
                    Cancel
                  </ActionButton>
                </div>
              </div>
            ) : (
              <div key={test.id} className={`ui-list-item ${test.completed ? 'ui-list-item-done' : ''}`}>
                <button
                  type="button"
                  className={`ui-checkbox hit-expand ${test.completed ? 'ui-checkbox-checked' : ''}`}
                  aria-label={`Toggle planned test ${test.title}`}
                  disabled={Boolean(busyKeys?.has(`test:${test.id}`))}
                  onClick={() => onToggleTest(test)}
                >
                  {test.completed && <Check size={12} strokeWidth={3} className="check-morph" />}
                </button>
                <div className="flex-1" style={{ minWidth: 0 }}>
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    <div className="ui-list-item-title">{test.title}</div>
                    <span className={`badge ${test.kind === 'full_syllabus' ? 'badge-amber' : 'badge-cobalt'}`}>
                      {testKindLabel(test.kind)}
                    </span>
                  </div>
                  <div className="ui-list-item-meta">
                    <CalendarDays size={10} style={{ verticalAlign: '-1px' }} /> {test.plannedDate}
                    {test.syllabus ? ` · ${test.syllabus}` : ''}
                  </div>
                </div>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  className="hit-expand"
                  onClick={() => onStartEditTest(test)}
                  aria-label={`Edit planned test ${test.title}`}
                >
                  <Pencil size={12} />
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  className="hit-expand"
                  disabled={Boolean(busyKeys?.has(`test:${test.id}`))}
                  onClick={() => onDeleteTest(test)}
                  aria-label={`Delete planned test ${test.title}`}
                >
                  <Trash2 size={12} />
                </ActionButton>
              </div>
            ),
          )
      )}
    </PanelFrame>

    <form onSubmit={onAddTest} className="flex-col gap-2">
      <div className="grid-4" style={{ gap: '8px', alignItems: 'end' }}>
        <FieldInput
          label="Test title"
          placeholder="e.g. Weekly Test 13"
          value={newTestTitle}
          onChange={(e) => onNewTestTitleChange(e.target.value)}
        />
        <FieldSelect
          label="Kind"
          value={newTestKind}
          onChange={(e) => onNewTestKindChange(e.target.value as PlannedTest['kind'])}
        >
          <option value="weekly">Weekly</option>
          <option value="full_syllabus">Full Syllabus</option>
          <option value="other">Other</option>
        </FieldSelect>
        <FieldInput
          label="Ref date"
          type="date"
          value={newTestDate}
          onChange={(e) => onNewTestDateChange(e.target.value)}
        />
        <ActionButton type="submit" size="sm" variant="primary" disabled={!newTestTitle.trim() || !newTestDate || Boolean(busyKeys?.has(`test-add:${subject.id}`))}>
          <Plus size={13} />
          Add Test
        </ActionButton>
      </div>
      <FieldInput
        label="Syllabus"
        placeholder="Chapters / topics covered"
        value={newTestSyllabus}
        onChange={(e) => onNewTestSyllabusChange(e.target.value)}
      />
    </form>
  </SurfaceCard>
);
