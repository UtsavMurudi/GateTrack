import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Subject, SubjectTemplateSummary } from '../types.js';

export interface SubjectsTemplateFile {
  schemaVersion: number;
  description?: string;
  subjects: Subject[];
}

export function getSubjectsTemplatePath(): string {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(selfDir, '..', 'fixtures', 'subjectsTemplate.json'),
    path.resolve(selfDir, '..', '..', 'server', 'fixtures', 'subjectsTemplate.json'),
    path.resolve(process.cwd(), 'server', 'fixtures', 'subjectsTemplate.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

export function loadSubjectsTemplate(): SubjectsTemplateFile {
  const templatePath = getSubjectsTemplatePath();
  return JSON.parse(fs.readFileSync(templatePath, 'utf-8')) as SubjectsTemplateFile;
}

export function summarizeSubjectsTemplate(template: SubjectsTemplateFile): SubjectTemplateSummary[] {
  return template.subjects.map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    accent: s.accent,
    chapterCount: s.chapters.length,
    lectureCount: s.chapters.reduce((sum, ch) => sum + ch.lectures.length, 0),
    dppCount: s.dpps.length,
    plannedTestCount: s.plannedTests?.length ?? 0,
  }));
}

export function countNewTemplateSubjects(
  existing: Subject[],
  template: Subject[],
  onlyIds?: string[],
): number {
  const allowSet =
    Array.isArray(onlyIds) && onlyIds.length > 0 ? new Set(onlyIds) : null;
  const existingIds = new Set(existing.map((s) => s.id));
  const existingCodes = new Set(existing.map((s) => (s.code ?? '').toUpperCase()));
  let count = 0;

  for (const subj of template) {
    if (allowSet && !allowSet.has(subj.id)) continue;
    const code = (subj.code ?? '').toUpperCase();
    if (existingIds.has(subj.id) || existingCodes.has(code)) continue;
    existingIds.add(subj.id);
    existingCodes.add(code);
    count += 1;
  }

  return count;
}

export function mergeSubjectTemplate(
  existing: Subject[],
  template: Subject[],
  onlyIds?: string[],
): {
  addedSubjects: number;
  skippedSubjects: number;
  addedIds: string[];
} {
  const allowSet =
    Array.isArray(onlyIds) && onlyIds.length > 0 ? new Set(onlyIds) : null;
  const existingIds = new Set(existing.map((s) => s.id));
  const existingCodes = new Set(existing.map((s) => (s.code ?? '').toUpperCase()));
  let addedSubjects = 0;
  let skippedSubjects = 0;
  const addedIds: string[] = [];

  for (const subj of template) {
    if (allowSet && !allowSet.has(subj.id)) continue;
    const code = (subj.code ?? '').toUpperCase();
    if (existingIds.has(subj.id) || existingCodes.has(code)) {
      skippedSubjects += 1;
      continue;
    }
    const clone = structuredClone(subj);
    clone.order = existing.length + 1;
    existing.push(clone);
    existingIds.add(clone.id);
    existingCodes.add(code);
    addedIds.push(clone.id);
    addedSubjects += 1;
  }

  return { addedSubjects, skippedSubjects, addedIds };
}
