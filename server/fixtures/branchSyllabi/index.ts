import type { BranchSyllabusTemplate, GateBranchCode } from '../../types.js';
import { CSE_SYLLABUS, DA_SYLLABUS, EC_SYLLABUS, EE_SYLLABUS } from './coreA.js';
import { CE_SYLLABUS, CH_SYLLABUS, IN_SYLLABUS, ME_SYLLABUS } from './coreB.js';
import { GENERAL_APTITUDE_SUBJECT } from './ga.js';

export const OTHER_SYLLABUS: BranchSyllabusTemplate = {
  code: 'OTHER',
  name: 'Other / Auto-from-PDF',
  shortName: 'OTHER',
  description: 'Derive subjects and chapters directly from indexed PDF bookmarks while keeping General Aptitude.',
  hasOfficialGoPdfs: false,
  subjects: [GENERAL_APTITUDE_SUBJECT],
};

export const BRANCH_ORDER: GateBranchCode[] = [
  'CSE',
  'DA',
  'EC',
  'EE',
  'ME',
  'CE',
  'IN',
  'CH',
  'OTHER',
];

export const BRANCH_SYLLABI: Record<GateBranchCode, BranchSyllabusTemplate> = {
  CSE: CSE_SYLLABUS,
  DA: DA_SYLLABUS,
  EC: EC_SYLLABUS,
  EE: EE_SYLLABUS,
  ME: ME_SYLLABUS,
  CE: CE_SYLLABUS,
  IN: IN_SYLLABUS,
  CH: CH_SYLLABUS,
  OTHER: OTHER_SYLLABUS,
};

export function getBranchSyllabus(code: GateBranchCode): BranchSyllabusTemplate {
  return BRANCH_SYLLABI[code] ?? CSE_SYLLABUS;
}
