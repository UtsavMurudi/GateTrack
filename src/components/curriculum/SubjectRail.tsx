import React from 'react';
import type {
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  OverallMasterySummary,
  PlannedTest,
  Subject,
} from '@shared/types';
import { normalizeMatchText as normMatch } from '@/utils/format';
import { ActionButton, FieldInput, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { BookOpen, Plus, Upload } from 'lucide-react';

export function testKindLabel(kind: PlannedTest['kind']): string {
  if (kind === 'full_syllabus') return 'Full Syllabus';
  if (kind === 'weekly') return 'Weekly';
  return 'Test';
}

export function formatHours(hours: number): string {
  return Number.isInteger(hours) ? String(hours) : String(Math.round(hours * 100) / 100);
}

export function listsForSubject(
  subject: Subject,
  snapshot?: GateGrindProgressSnapshot,
): GateGrindSavedList[] {
  if (!snapshot?.lists?.length) return [];
  const subjNorm = normMatch(subject.name);
  return snapshot.lists.filter((list) => {
    if (list.subjectId && list.subjectId === subject.id) return true;
    if (subjNorm && list.subjectName && normMatch(list.subjectName) === subjNorm) return true;
    return false;
  });
}

export interface SubjectRailProps {
  sortedSubjects: Subject[];
  mastery: OverallMasterySummary;
  activeOrder: Map<string, number>;
  selectedId: string;
  showProgress: boolean;
  topSubjectMasteryPct: number;
  busy: boolean;
  newSubjectName: string;
  newSubjectCode: string;
  onNewSubjectNameChange: (value: string) => void;
  onNewSubjectCodeChange: (value: string) => void;
  onSelectSubject: (id: string) => void;
  onAddSubject: (e: React.FormEvent) => void;
  onOpenSyncModal: () => void;
}

export const SubjectRail: React.FC<SubjectRailProps> = ({
  sortedSubjects,
  mastery,
  activeOrder,
  selectedId,
  showProgress,
  topSubjectMasteryPct,
  busy,
  newSubjectName,
  newSubjectCode,
  onNewSubjectNameChange,
  onNewSubjectCodeChange,
  onSelectSubject,
  onAddSubject,
  onOpenSyncModal,
}) => (
  <SurfaceCard
    className="col-span-4"
    code="SUBJECT BANK"
    title="Subjects"
    status="cobalt"
    headerRight={
      <div className="flex-row gap-2">
        <ActionButton size="sm" status="cobalt" onClick={onOpenSyncModal}>
          <Upload size={12} />
          Import PYQs
        </ActionButton>
      </div>
    }
  >
    <PanelFrame padding="sm" className="flex-col gap-2">
      {sortedSubjects.length === 0 ? (
        <div className="ui-empty-state" style={{ padding: '20px 10px' }}>
          <BookOpen size={20} className="text-dim" />
          <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
            No subjects yet. Add one below.
          </span>
        </div>
      ) : (
        sortedSubjects.map((subj) => {
          const m = mastery.subjects.find((x) => x.subjectId === subj.id);
          const subjPct = m ? Math.round(m.masteryPct) : 0;
          const isTopSubj = subjPct > 0 && subjPct === topSubjectMasteryPct;
          const isStudying = activeOrder.has(subj.id);
          const active = subj.id === selectedId;
          return (
            <button
              key={subj.id}
              type="button"
              className={`action-btn action-btn-default action-btn-nav ${active ? 'active' : ''}`}
              onClick={() => onSelectSubject(subj.id)}
            >
              <div
                className="flex-col flex-1"
                style={{ gap: '3px', textAlign: 'left', minWidth: 0, flex: '1 1 0', paddingRight: '8px' }}
              >
                <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
                  <span className="curriculum-subject-name" style={{ fontWeight: 700 }}>
                    {subj.name}
                  </span>
                  {isStudying && (
                    <span className="badge badge-cobalt" style={{ fontSize: '9px', padding: '1px 5px' }}>
                      Studying
                    </span>
                  )}
                </div>
                <span className="font-mono-tech curriculum-subject-meta" style={{ fontSize: '10px', opacity: 0.78 }}>
                  {subj.code} · {subj.chapters.length} ch · {subj.dpps.length} DPP
                  {subj.syllabusCheckpoints
                    ? ` · CP ${subj.syllabusCheckpoints.done}/${subj.syllabusCheckpoints.total}`
                    : ''}
                  {subj.sourceBinding?.kind === 'khazana'
                    ? ` · KHAZANA${subj.sourceBinding.facultyName ? `: ${subj.sourceBinding.facultyName}` : ''}`
                    : ''}
                </span>
                {showProgress && (
                  <div className="weightage-track" style={{ height: '4px', marginTop: '2px' }}>
                    <div
                      className={`weightage-fill ${isTopSubj ? 'is-top' : ''}`}
                      style={{ transform: `scaleX(${Math.min(100, Math.max(0, subjPct)) / 100})` }}
                    />
                  </div>
                )}
              </div>
              <div className="flex-row gap-2" style={{ flexShrink: 0 }}>
                <span className="font-mono-tech tabular-nums" style={{ fontSize: '11px', fontWeight: 700 }}>
                  {subjPct}%
                </span>
                <StatusDot color={active ? 'amber' : isStudying ? 'cobalt' : 'off'} />
              </div>
            </button>
          );
        })
      )}
    </PanelFrame>

    <form onSubmit={onAddSubject} className="flex-col gap-2">
      <div className="grid-2" style={{ gap: '8px' }}>
        <FieldInput
          label="New Subject"
          placeholder="e.g. Operating Systems"
          value={newSubjectName}
          onChange={(e) => onNewSubjectNameChange(e.target.value)}
        />
        <FieldInput
          label="Code"
          placeholder="OS"
          value={newSubjectCode}
          onChange={(e) => onNewSubjectCodeChange(e.target.value)}
        />
      </div>
      <ActionButton type="submit" size="sm" variant="primary" disabled={busy || !newSubjectName.trim()}>
        <Plus size={13} />
        Add Subject
      </ActionButton>
    </form>
  </SurfaceCard>
);
