import React from 'react';
import type { SourceKind, Subject } from '@shared/types';
import { ActionButton, FieldInput, PanelFrame, StatusDot } from '../ui';
import { formatHoursInput } from './SubjectRail';
import { Clock, Save } from 'lucide-react';

export interface SourceDraft {
  kind: SourceKind;
  facultyName: string;
  programLabel: string;
  sourceUrl: string;
}

export interface SubjectSourcePanelProps {
  subject: Subject;
  sourceDraft: SourceDraft;
  busy: boolean;
  onChangeSourceDraft: React.Dispatch<React.SetStateAction<SourceDraft>>;
  onSaveSource: (kindOverride?: SourceKind) => void;
}

export const SubjectSourcePanel: React.FC<SubjectSourcePanelProps> = ({
  subject,
  sourceDraft,
  busy,
  onChangeSourceDraft,
  onSaveSource,
}) => {
  const sectionCount = subject.planSections?.length ?? 0;
  const totalHours =
    (subject.planSections ?? []).reduce(
      (sum, section) => sum + Number(section.targetHours || 0),
      0
    ) || (subject.targetLectureMinutes ?? 0) / 60;
  const isKhazana = sourceDraft.kind === 'khazana';

  return (
    <PanelFrame padding="sm" className="flex-col gap-2">
      <div data-tour="curr-source-panel" className="flex-col gap-2">
        <div className="flex-between flex-wrap gap-2">
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <span className="section-label-muted" style={{ fontSize: '10px' }}>
              SOURCE
            </span>
            <span className={`badge ${isKhazana ? 'badge-amber' : 'badge-olive'}`}>
              <StatusDot color={isKhazana ? 'amber' : 'olive'} />
              {isKhazana ? 'Khazana' : 'Current Batch'}
            </span>
            {totalHours > 0 && (
              <span className="badge badge-neutral tabular-nums">
                <Clock size={10} />
                {formatHoursInput(totalHours)}h target
              </span>
            )}
            {sectionCount > 0 && (
              <span className="badge badge-neutral">
                {sectionCount} section{sectionCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <div className="flex-row gap-1 flex-wrap">
            <ActionButton
              size="sm"
              status={sourceDraft.kind === 'batch' ? 'olive' : 'off'}
              disabled={busy || sourceDraft.kind === 'batch'}
              onClick={() => onSaveSource('batch')}
            >
              Batch
            </ActionButton>
            <ActionButton
              size="sm"
              status={sourceDraft.kind === 'khazana' ? 'amber' : 'off'}
              disabled={busy || sourceDraft.kind === 'khazana'}
              onClick={() => onSaveSource('khazana')}
            >
              Khazana
            </ActionButton>
          </div>
        </div>
        <div className="grid-3" style={{ gap: '8px' }}>
          <FieldInput
            label="Faculty / Teacher"
            placeholder={isKhazana ? 'e.g. Rahul Sir' : 'Batch faculty (optional)'}
            value={sourceDraft.facultyName}
            onChange={(e) =>
              onChangeSourceDraft((prev) => ({ ...prev, facultyName: e.target.value }))
            }
          />
          <FieldInput
            label="Program / Batch Label"
            placeholder="e.g. Parakram 3.0 2027"
            value={sourceDraft.programLabel}
            onChange={(e) =>
              onChangeSourceDraft((prev) => ({ ...prev, programLabel: e.target.value }))
            }
          />
          <FieldInput
            label="Source URL"
            placeholder="Optional link"
            value={sourceDraft.sourceUrl}
            onChange={(e) =>
              onChangeSourceDraft((prev) => ({ ...prev, sourceUrl: e.target.value }))
            }
          />
        </div>
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
          <ActionButton
            size="sm"
            status="olive"
            disabled={busy}
            onClick={() => onSaveSource()}
          >
            <Save size={12} />
            Save Source
          </ActionButton>
          <span className="font-mono-tech text-muted" style={{ fontSize: '10px' }}>
            Batch / Khazana labels keep your existing chapters, lectures, and progress intact.
          </span>
        </div>
      </div>
    </PanelFrame>
  );
};
