import { computeOverallMastery } from '@shared/services/mastery';
import { getDemoDatabase } from '../demoStore';

export const DEMO_NOTICE_LOCAL_ONLY =
  'Demo Mode: This feature connects to local files/tokens on your computer. Clone GateTrack locally to use live integrations.';

export const NOT_HANDLED = Symbol('NOT_HANDLED');

export interface DemoRouteContext {
  method: string;
  pathname: string;
  query: URLSearchParams;
  b: Record<string, unknown>;
}

export class DemoHttpError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'DemoHttpError';
    this.status = status;
  }
}

export function buildCurriculumSummary() {
  const db = getDemoDatabase();
  const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
  const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
  return { subjects, mastery };
}

export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const pParts = pattern.split('/');
  const aParts = pathname.split('/');
  if (pParts.length !== aParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i += 1) {
    if (pParts[i].startsWith(':')) {
      try {
        params[pParts[i].slice(1)] = decodeURIComponent(aParts[i]);
      } catch {
        throw new DemoHttpError('Malformed URL path segment.', 400);
      }
    } else if (pParts[i] !== aParts[i]) {
      return null;
    }
  }
  return params;
}
