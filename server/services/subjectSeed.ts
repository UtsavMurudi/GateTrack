import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Subject, SubjectTemplateSummary } from '../types.js';
import { mergeSubjectTemplate, selectNewTemplateSubjects } from './subjectMatch.js';
export { mergeSubjectTemplate, selectNewTemplateSubjects };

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
  return selectNewTemplateSubjects(existing, template, onlyIds).toAdd.length;
}
