import React, { useEffect, useState } from 'react';
import type { BlockType, DaySessionLogItem, StudySession, Subject } from '@shared/types';
import { offsetToMinutes, toLocalDateString } from '@shared/services/dateUtils';
import { api } from '@/utils/api';
import { formatMinutes, formatTimeInOffset } from '@/utils/format';
import { ActionButton, FieldInput, FieldSelect, Modal } from '../ui';

const KIND_OPTIONS: Array<{ value: BlockType; label: string }> = [
  { value: 'lecture', label: 'Lecture' },
  { value: 'dpp', label: 'DPP' },
  { value: 'pyq', label: 'PYQ' },
  { value: 'revision', label: 'Revision' },
  { value: 'test', label: 'Mock / Test' },
];

function localDateTimeToUtcIso(dateStr: string, timeStr: string, tzOffset: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{2}:\d{2}$/.test(timeStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  if (hh > 23 || mm > 59) return null;
  const utcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0) - offsetToMinutes(tzOffset) * 60_000;
  if (!Number.isFinite(utcMs)) return null;
  return new Date(utcMs).toISOString();
}

export interface StudySessionModalProps {
  open: boolean;
  defaultDate: string;
  timezoneOffset: string;
  subjects: Subject[];
  /** When provided, edits this existing session; otherwise creates a new manual session. */
  session: DaySessionLogItem | null;
  onClose: () => void;
  onSaved: (session: StudySession) => Promise<void> | void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const StudySessionModal: React.FC<StudySessionModalProps> = ({
  open,
  defaultDate,
  timezoneOffset,
  subjects,
  session,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [kind, setKind] = useState<BlockType>('lecture');
  const [startDate, setStartDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState('09:00');
  const [endDate, setEndDate] = useState(defaultDate);
  const [endTime, setEndTime] = useState('10:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    if (session) {
      setTitle(session.title);
      setSubjectId(session.subjectId ?? '');
      setKind(session.kind ?? 'lecture');
      setStartDate(toLocalDateString(session.startTime, timezoneOffset));
      setStartTime(formatTimeInOffset(session.startTime, timezoneOffset));
      setEndDate(toLocalDateString(session.endTime, timezoneOffset));
      setEndTime(formatTimeInOffset(session.endTime, timezoneOffset));
    } else {
      setTitle('');
      setSubjectId('');
      setKind('lecture');
      setStartDate(defaultDate);
      setStartTime('09:00');
      setEndDate(defaultDate);
      setEndTime('10:00');
    }
  }, [open, session, defaultDate, timezoneOffset]);

  const startIso = localDateTimeToUtcIso(startDate, startTime, timezoneOffset);
  const endIso = localDateTimeToUtcIso(endDate, endTime, timezoneOffset);
  const durationMinutes =
    startIso && endIso ? Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!startIso || !endIso) {
      setError('Enter valid start and end dates/times.');
      return;
    }
    if (Date.parse(endIso) - Date.parse(startIso) < 60_000) {
      setError('End time must be at least 1 minute after start time.');
      return;
    }
    const cleanTitle = title.trim() || 'Study Session';
    setSaving(true);
    try {
      let saved: StudySession;
      if (session) {
        const res = await api.patch<{ session: StudySession }>(
          `/study/sessions/${encodeURIComponent(session.id)}`,
          {
            title: cleanTitle,
            subjectId: subjectId || null,
            kind,
            startTime: startIso,
            endTime: endIso,
          },
        );
        saved = res.session;
        onNotify(`Updated session (${formatMinutes(saved.durationMinutes)}).`, 'olive');
      } else {
        const res = await api.post<{ session: StudySession }>('/study/sessions', {
          title: cleanTitle,
          subjectId: subjectId || undefined,
          kind,
          startTime: startIso,
          endTime: endIso,
        });
        saved = res.session;
        onNotify(`Logged manual session (${formatMinutes(saved.durationMinutes)}).`, 'olive');
      }
      await onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save session.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      code={session ? 'EDIT SESSION' : 'MANUAL LOG'}
      title={session ? 'Edit Study Session' : 'Log Study Session'}
      width="md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex-col gap-3">
        <div className="flex-col gap-1">
          <label htmlFor="ssm-title" className="field-label">
            Title
          </label>
          <FieldInput
            id="ssm-title"
            placeholder="e.g., DBMS Indexing PYQ Sprint"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={160}
            required
          />
        </div>

        <div className="grid-2" style={{ gap: '10px' }}>
          <div className="flex-col gap-1">
            <label htmlFor="ssm-subject" className="field-label">
              Subject
            </label>
            <FieldSelect
              id="ssm-subject"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              options={[
                { value: '', label: 'Unassigned' },
                ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
              ]}
            />
          </div>
          <div className="flex-col gap-1">
            <label htmlFor="ssm-kind" className="field-label">
              Type
            </label>
            <FieldSelect
              id="ssm-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as BlockType)}
              options={KIND_OPTIONS}
            />
          </div>
        </div>

        <div className="grid-2" style={{ gap: '10px' }}>
          <div className="flex-col gap-1">
            <label htmlFor="ssm-start-date" className="field-label">
              Start Date
            </label>
            <FieldInput
              id="ssm-start-date"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (!session && e.target.value > endDate) setEndDate(e.target.value);
              }}
              required
            />
          </div>
          <div className="flex-col gap-1">
            <label htmlFor="ssm-start-time" className="field-label">
              Start Time ({timezoneOffset})
            </label>
            <FieldInput
              id="ssm-start-time"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="grid-2" style={{ gap: '10px' }}>
          <div className="flex-col gap-1">
            <label htmlFor="ssm-end-date" className="field-label">
              End Date
            </label>
            <FieldInput
              id="ssm-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </div>
          <div className="flex-col gap-1">
            <label htmlFor="ssm-end-time" className="field-label">
              End Time ({timezoneOffset})
            </label>
            <FieldInput
              id="ssm-end-time"
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="flex-between font-mono-tech" style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
          <span>Duration preview</span>
          <strong className={durationMinutes && durationMinutes >= 1 ? 'text-bright' : 'text-red'}>
            {durationMinutes && durationMinutes >= 1 ? formatMinutes(durationMinutes) : 'Invalid range'}
          </strong>
        </div>

        {error && (
          <div className="feedback-callout font-mono-tech text-red" style={{ padding: '8px 10px', fontSize: '12px' }}>
            {error}
          </div>
        )}

        <div className="flex-between gap-2" style={{ paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
          <ActionButton type="button" size="sm" onClick={onClose}>
            Cancel
          </ActionButton>
          <ActionButton type="submit" size="sm" variant="primary" disabled={saving}>
            {saving ? 'Saving...' : session ? 'Save Changes' : 'Log Session'}
          </ActionButton>
        </div>
      </form>
    </Modal>
  );
};
