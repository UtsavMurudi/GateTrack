import React from 'react';
import type { Subject } from '@shared/types';
import { formatDateShort } from '@/utils/format';
import { ActionButton, FieldInput, PanelFrame, SurfaceCard } from '../ui';
import { formatHoursInput } from './SubjectRail';
import { RefreshCw, Save } from 'lucide-react';

export interface TargetHoursPanelProps {
  subject: Subject;
  hourDrafts: Record<string, string>;
  busy: boolean;
  onChangeHourDraft: (sectionId: string, value: string) => void;
  onSaveHours: () => void;
  onRebalance: () => void;
}

function formatIsoTimestampLocalDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return formatDateShort(iso.slice(0, 10));
  const localIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  return formatDateShort(localIso);
}

export const TargetHoursPanel: React.FC<TargetHoursPanelProps> = ({
  subject,
  hourDrafts,
  busy,
  onChangeHourDraft,
  onSaveHours,
  onRebalance,
}) => {
  const sections = subject.planSections ?? [];
  if (sections.length === 0) return null;

  const chapterById = new Map(subject.chapters.map((chapter) => [chapter.id, chapter]));
  const totalTarget = sections.reduce((sum, section) => sum + Number(section.targetHours || 0), 0);

  return (
    <SurfaceCard
      code="TARGET HOURS"
      title={`Plan Sections (${formatHoursInput(totalTarget)}h total)`}
      status="olive"
      headerRight={
        <div className="flex-row gap-2 flex-wrap">
          <ActionButton size="sm" status="olive" disabled={busy} onClick={onSaveHours}>
            <Save size={12} />
            Save Hours
          </ActionButton>
          <ActionButton size="sm" status="amber" disabled={busy} onClick={onRebalance}>
            <RefreshCw size={12} />
            Rebalance Durations
          </ActionButton>
        </div>
      }
    >
      <PanelFrame padding="sm" className="flex-col gap-2">
        {sections.map((section) => {
          let sectionChapters = section.chapterIds
            .map((chapterId) => chapterById.get(chapterId))
            .filter((chapter): chapter is NonNullable<typeof chapter> => Boolean(chapter));
          if (sections.length === 1 && sectionChapters.length === 0 && subject.chapters.length > 0) {
            sectionChapters = subject.chapters;
          }
          const lectures = sectionChapters.flatMap((chapter) => chapter.lectures);
          const allocated = lectures.reduce((sum, lec) => sum + lec.durationMinutes, 0);
          const targetMinutes = Math.round(Number(section.targetHours || 0) * 60);
          const done = lectures.filter((lec) => lec.completed).length;
          const diff = allocated - targetMinutes;
          return (
            <div key={section.id} className="flex-between flex-wrap gap-2" style={{ padding: '4px 2px' }}>
              <div className="flex-col" style={{ gap: '2px', minWidth: '180px', flex: 1 }}>
                <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                  <strong style={{ fontSize: '13px' }}>{section.label}</strong>
                  <span className="badge badge-neutral tabular-nums">
                    {done}/{lectures.length} Lec
                  </span>
                  {Math.abs(diff) <= 1 ? (
                    <span className="badge badge-olive tabular-nums">Allocated {allocated}m ✓</span>
                  ) : (
                    <span className="badge badge-amber tabular-nums">
                      Allocated {allocated}m ({diff > 0 ? '+' : ''}
                      {diff}m vs target)
                    </span>
                  )}
                </div>
                <span className="font-mono-tech text-muted" style={{ fontSize: '10px' }}>
                  {section.originTag ?? 'Plan'} · {section.sourceFile ?? 'Manual sections'}
                  {section.lastRebalancedAt
                    ? ` · last rebalanced ${formatIsoTimestampLocalDate(section.lastRebalancedAt)}`
                    : ''}
                </span>
              </div>
              <div className="flex-row gap-2" style={{ alignItems: 'end' }}>
                <div style={{ width: '120px' }}>
                  <FieldInput
                    label="Target hours"
                    type="number"
                    min={0}
                    step={0.5}
                    value={hourDrafts[section.id] ?? formatHoursInput(section.targetHours)}
                    onChange={(e) => onChangeHourDraft(section.id, e.target.value)}
                  />
                </div>
                <span
                  className="font-mono-tech text-muted tabular-nums"
                  style={{ fontSize: '11px', paddingBottom: '10px' }}
                >
                  {lectures.length > 0
                    ? `~${Math.round((Math.round(Number(section.targetHours || 0) * 60) / lectures.length) * 10) / 10}m / lec`
                    : 'No lectures yet'}
                </span>
              </div>
            </div>
          );
        })}
        <span className="font-mono-tech text-muted" style={{ fontSize: '10px' }}>
          Edit hours and Save Hours to update targets. Rebalance overwrites planned minutes for incomplete lectures only (completed lectures stay fixed; rebalanced minutes become manual overrides).
        </span>
      </PanelFrame>
    </SurfaceCard>
  );
};
