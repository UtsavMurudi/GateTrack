import type { BranchSyllabusSubject, GaCategory } from '../../types.js';

export const GENERAL_APTITUDE_SUBJECT: BranchSyllabusSubject = {
  id: 'pw-ae',
  code: 'AE',
  name: 'General Aptitude',
  accent: 'olive',
  isGeneralAptitude: true,
  aliases: ['Aptitude', 'GA', 'General Aptitude', 'Analytical Aptitude', 'Verbal Aptitude', 'Quantitative Aptitude', 'Spatial Aptitude'],
  chapters: [
    {
      title: 'Verbal Aptitude',
      aliases: ['Verbal', 'English', 'Grammar', 'Vocabulary', 'Reading Comprehension'],
      topics: [
        'Basic English grammar',
        'Tenses and articles',
        'Adjectives, prepositions and conjunctions',
        'Verb-noun agreement',
        'Vocabulary, idioms and phrases',
        'Reading comprehension',
        'Narrative sequencing',
        'Sentence completion',
        'Verbal analogies',
      ],
    },
    {
      title: 'Quantitative Aptitude',
      aliases: ['Quant', 'Numerical Aptitude', 'Numerical Ability', 'Arithmetic', 'Data Interpretation'],
      topics: [
        'Data interpretation',
        'Bar graphs, pie charts and tables',
        '2D and 3D plots and maps',
        'Ratios and percentages',
        'Powers, exponents and logarithms',
        'Permutations and combinations',
        'Number series',
        'Mensuration and geometry',
        'Elementary statistics and probability',
        'Profit, loss and interest',
        'Time, speed and distance',
        'Time and work',
      ],
    },
    {
      title: 'Analytical Aptitude',
      aliases: ['Analytical', 'Logical Reasoning', 'Reasoning', 'Deduction', 'Induction'],
      topics: [
        'Logic: deduction and induction',
        'Analogy',
        'Numerical relations and reasoning',
        'Syllogisms',
        'Blood relations and seating arrangement',
        'Coding-decoding and directions',
        'Statements and conclusions',
        'Critical reasoning',
      ],
    },
    {
      title: 'Spatial Aptitude',
      aliases: ['Spatial', 'Geometry Patterns', 'Paper Folding', 'Shapes'],
      topics: [
        'Transformation of shapes',
        'Translation, rotation, scaling and mirroring',
        'Assembling and grouping',
        'Paper folding and cutting',
        'Patterns in 2D and 3D',
        'Cubes, dice and views',
      ],
    },
  ],
};

/**
 * Out-of-syllabus tags occasionally mixed into third-party GA PDFs (e.g. Gate Overflow)
 * that should be quarantined into a toggleable bucket instead of polluting GA stats.
 */
export const QUARANTINED_GA_TOPIC_PATTERNS: RegExp[] = [
  /\bdigital\s+image\s+processing\b/i,
  /\bnumber\s+representation\b/i,
  /\bfloating\s+point\b/i,
  /\bboolean\s+algebra\b/i,
  /\bcompiler\b/i,
  /\boperating\s+system\b/i,
  /\bdatabase\b/i,
  /\bcomputer\s+network\b/i,
  /\bdata\s+structure\b/i,
  /\bcircuit\s+theory\b/i,
  /\bsignals?\s+and\s+systems?\b/i,
];

export function classifyGaTopic(
  topicHint: string,
  subjectHint = '',
): { category: GaCategory; chapterTitle: string; quarantined: boolean } {
  const combined = `${subjectHint} ${topicHint}`.trim();
  if (QUARANTINED_GA_TOPIC_PATTERNS.some((re) => re.test(topicHint))) {
    return { category: 'quarantined', chapterTitle: 'Quarantined / Out-of-Syllabus', quarantined: true };
  }
  if (/spatial|paper\s*fold|mirror|rotat|scaling|assembl|cube|dice|pattern|transform|3d\s*view|2d\s*view|cutting/i.test(combined)) {
    return { category: 'spatial', chapterTitle: 'Spatial Aptitude', quarantined: false };
  }
  if (/verbal|grammar|tense|article|preposition|conjunction|vocab|idiom|phrase|comprehension|narrative|sentence|english|synonym|antonym|spelling|pronoun|adjective/i.test(combined)) {
    return { category: 'verbal', chapterTitle: 'Verbal Aptitude', quarantined: false };
  }
  if (/deduct|induct|analog|syllog|blood\s*relation|seating|direction|coding|decoding|puzzle|statement|conclusion|critical\s*reason|logical|analytical|clock|calendar|rank|order|Venn/i.test(combined)) {
    return { category: 'analytical', chapterTitle: 'Analytical Aptitude', quarantined: false };
  }
  return { category: 'quantitative', chapterTitle: 'Quantitative Aptitude', quarantined: false };
}
