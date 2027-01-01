import type {
  AppDatabase,
  ChapterPyqStat,
  GateBranchCode,
  PyqDifficulty,
  PyqIndex,
  PyqOverview,
  PyqQuestion,
  PyqQuestionType,
  Subject,
  SubjectPyqStat,
} from '../types.js';
import { getBranchTopicSynonyms } from './branchSyllabus.js';
import { addDays } from './dateUtils.js';
import { normalizeText } from './subjectMatch.js';

export const UNASSIGNED_CHAPTER_LABEL = 'Unassigned / General';

export interface ResolvedQuestionTarget {
  subjectId?: string;
  chapterId?: string;
  isUnassigned: boolean;
  quarantined: boolean;
}

export function getEffectiveQuestionDifficulty(
  q: PyqQuestion,
  db: Pick<AppDatabase, 'pyqDifficultyOverrides'>,
): { difficulty: PyqDifficulty; overridden: boolean } {
  const ov = db.pyqDifficultyOverrides?.[q.id];
  if (ov) return { difficulty: ov, overridden: true };
  return { difficulty: q.difficulty ?? 'untagged', overridden: false };
}

export function getEffectiveQuestionKey(
  q: PyqQuestion,
  db: Pick<AppDatabase, 'pyqAnswerOverrides'>,
): {
  answerKey?: string;
  hasKey: boolean;
  questionType: PyqQuestionType;
  marks: 1 | 2;
  overridden: boolean;
} {
  const ov = db.pyqAnswerOverrides?.[q.id];
  if (ov && ov.answerKey && ov.answerKey.trim()) {
    return {
      answerKey: ov.answerKey.trim(),
      hasKey: true,
      questionType: ov.questionType ?? q.questionType,
      marks: ov.marks ?? q.marks,
      overridden: true,
    };
  }
  return {
    answerKey: q.answerKey,
    hasKey: q.hasKey,
    questionType: q.questionType,
    marks: q.marks,
    overridden: false,
  };
}

function findSubjectByHint(
  hint: string,
  subjects: Subject[],
  synonyms: ReturnType<typeof getBranchTopicSynonyms>,
): Subject | undefined {
  const norm = normalizeText(hint);
  if (!norm) return undefined;

  // 1. Exact subject name or code match
  for (const s of subjects) {
    if (normalizeText(s.name) === norm || normalizeText(s.code) === norm) return s;
  }

  // 2. Branch syllabus aliases (e.g., "CO & Architecture" -> COA, "Programming in C" -> PDS)
  for (const syn of synonyms) {
    const candidates = [syn.name, syn.code, ...syn.aliases].map(normalizeText);
    if (candidates.some((c) => c && (norm === c || (c.length >= 4 && norm.includes(c))))) {
      const matched = subjects.find(
        (s) =>
          s.id === syn.subjectId ||
          normalizeText(s.name) === normalizeText(syn.name) ||
          normalizeText(s.code) === normalizeText(syn.code),
      );
      if (matched) return matched;
    }
  }

  // 3. Fuzzy substring fallback on subject name
  for (const s of subjects) {
    const sNorm = normalizeText(s.name);
    if (sNorm.length >= 5 && (norm.includes(sNorm) || sNorm.includes(norm))) return s;
  }

  return undefined;
}

function hasWordPhrase(hay: string, needle: string): boolean {
  if (!hay || !needle) return false;
  if (hay === needle) return true;
  if (needle.length < 2) return false;
  return ` ${hay} `.includes(` ${needle} `);
}

interface TopicChapterAliasRule {
  chapterHints: string[];
  topicTerms: string[];
}

/**
 * Fallback topic-to-chapter rules that bridge GateOverflow topic hints/tags to both
 * canonical syllabus chapter titles and PW/custom chapter title variants.
 */
const TOPIC_CHAPTER_ALIASES: Record<string, TopicChapterAliasRule[]> = {
  DL: [
    {
      chapterHints: ['optimization', 'boolean algebra', 'minimization'],
      topicTerms: ['k map', 'karnaugh', 'min sum of products', 'sum of products', 'product of sums', 'prime implicant', 'essential prime implicant', 'boolean minimization', 'quine mccluskey'],
    },
    {
      chapterHints: ['boolean theorems', 'logical gates', 'logic gates', 'boolean algebra'],
      topicTerms: ['boolean algebra', 'boolean function', 'boolean expression', 'canonical normal form', 'min no gates', 'logic gate', 'logic gates', 'universal gate', 'de morgan', 'truth table', 'minterm', 'maxterm'],
    },
    {
      chapterHints: ['combinational circuit', 'combinational circuits'],
      topicTerms: ['adder', 'full adder', 'half adder', 'carry look ahead', 'multiplexer', 'mux', 'demultiplexer', 'decoder', 'encoder', 'comparator', 'circuit output', 'ripple carry'],
    },
    {
      chapterHints: ['sequential circuit', 'sequential circuits'],
      topicTerms: ['digital counter', 'counter', 'synchronous counter', 'asynchronous counter', 'ripple counter', 'flip flop', 'jk flip flop', 'd flip flop', 'sr flip flop', 't flip flop', 'latch', 'shift register', 'register', 'state diagram', 'state table', 'mealy', 'moore'],
    },
    {
      chapterHints: ['number representation', 'miscellaneous'],
      topicTerms: ['number representation', 'number system', 'ieee representation', 'floating point representation', 'floating point', 'booths algorithm', 'digital circuits', 'signed representation', 'twos complement', 'ones complement', 'base conversion', 'radix', 'bcd', 'gray code'],
    },
  ],
  COA: [
    {
      chapterHints: ['floating point'],
      topicTerms: ['floating point', 'ieee 754', 'ieee representation'],
    },
    {
      chapterHints: ['cache organization', 'cache', 'memory hierarchy'],
      topicTerms: ['cache memory', 'cache', 'direct mapping', 'set associative', 'fully associative', 'average memory access time', 'amat', 'write back', 'write through', 'cache miss', 'cache hit', 'locality of reference'],
    },
    {
      chapterHints: ['pipeline processing', 'instruction pipelining', 'pipelining'],
      topicTerms: ['pipelining', 'pipeline', 'speedup', 'data dependency', 'pipeline hazard', 'data hazard', 'control hazard', 'structural hazard', 'branch prediction', 'operand forwarding', 'stall'],
    },
    {
      chapterHints: ['instruction and addressing', 'machine instructions', 'addressing modes'],
      topicTerms: ['machine instruction', 'instruction format', 'addressing mode', 'addressing modes', 'instruction execution', 'opcode', 'risc', 'cisc', 'assembly'],
    },
    {
      chapterHints: ['cpu and control', 'alu data path', 'control unit'],
      topicTerms: ['microprogramming', 'microprogrammed', 'microinstruction', 'data path', 'datapath', 'control unit', 'hardwired', 'alu'],
    },
    {
      chapterHints: ['io organization', 'i o interface', 'io interface'],
      topicTerms: ['interrupts', 'interrupt', 'io handling', 'dma', 'direct memory access', 'input output', 'programmed io', 'memory mapped io', 'cycle stealing'],
    },
    {
      chapterHints: ['memory organization', 'memory hierarchy'],
      topicTerms: ['memory interfacing', 'main memory', 'dram', 'sram', 'ram', 'rom', 'memory chip'],
    },
    {
      chapterHints: ['disk', 'secondary storage', 'memory hierarchy'],
      topicTerms: ['magnetic disk', 'disk access', 'seek time', 'rotational latency', 'track', 'sector'],
    },
    {
      chapterHints: ['basics of coa'],
      topicTerms: ['endianness', 'byte ordering', 'computer arithmetic', 'performance', 'amdahl', 'cpi'],
    },
  ],
  PDS: [
    {
      chapterHints: ['array & pointer', 'array pointer', 'pointers'],
      topicTerms: ['pointers', 'pointer', 'pointer arithmetic', 'dangling pointer'],
    },
    {
      chapterHints: ['array', 'linear data structures'],
      topicTerms: ['array', 'arrays', 'row major', 'column major'],
    },
    {
      chapterHints: ['function storage class', 'recursion', 'programming in c'],
      topicTerms: ['recursion', 'recursive', 'parameter passing', 'functions', 'function', 'storage class', 'static variable', 'scope', 'call by reference', 'call by value', 'identify function'],
    },
    {
      chapterHints: ['control flow', 'programming in c'],
      topicTerms: ['loop invariants', 'loop invariant', 'switch case', 'goto', 'for loop', 'while loop', 'control flow', 'break', 'continue'],
    },
    {
      chapterHints: ['data types operator', 'programming in c'],
      topicTerms: ['type checking', 'data types', 'operator', 'operators', 'sizeof', 'output', 'programming in c', 'programming constructs', 'programming paradigms'],
    },
    {
      chapterHints: ['structure unon', 'structure', 'programming in c'],
      topicTerms: ['structure', 'struct', 'union'],
    },
    {
      chapterHints: ['string', 'programming in c'],
      topicTerms: ['string', 'strings', 'strlen', 'strcmp'],
    },
    {
      chapterHints: ['tree', 'trees and heaps'],
      topicTerms: ['binary heap', 'min heap', 'max heap', 'heap', 'binary tree', 'binary search tree', 'bst', 'avl tree', 'avl', 'traversal', 'inorder', 'preorder', 'postorder'],
    },
    {
      chapterHints: ['linked list', 'linear data structures'],
      topicTerms: ['linked list', 'doubly linked', 'circular linked'],
    },
    {
      chapterHints: ['stack', 'linear data structures'],
      topicTerms: ['stack', 'infix', 'postfix', 'prefix'],
    },
    {
      chapterHints: ['queue', 'linear data structures'],
      topicTerms: ['queue', 'circular queue', 'priority queue'],
    },
    {
      chapterHints: ['graph hashing', 'graphs and hashing'],
      topicTerms: ['hashing', 'hash table', 'linear probing', 'quadratic probing', 'double hashing', 'chaining', 'load factor'],
    },
  ],
  ALGO: [
    {
      chapterHints: ['divide and conquer', 'algorithm design'],
      topicTerms: ['divide and conquer', 'binary search', 'master theorem', 'recurrence relation', 'strassen', 'closest pair'],
    },
    {
      chapterHints: ['greedy', 'algorithm design'],
      topicTerms: ['greedy', 'greedy algorithms', 'huffman', 'huffman code', 'fractional knapsack', 'job sequencing', 'activity selection', 'optimal merge'],
    },
    {
      chapterHints: ['dynamic programming', 'dp', 'algorithm design'],
      topicTerms: ['dynamic programming', 'matrix chain', 'longest common subsequence', 'lcs', 'knapsack', 'floyd warshall', 'optimal binary search'],
    },
    {
      chapterHints: ['sorting', 'searching and sorting'],
      topicTerms: ['quick sort', 'quicksort', 'merge sort', 'mergesort', 'heap sort', 'heapsort', 'insertion sort', 'bubble sort', 'selection sort', 'counting sort', 'radix sort', 'sorting', 'number of swap', 'inversion'],
    },
    {
      chapterHints: ['graph algorithms', 'graph'],
      topicTerms: ['graph search', 'breadth first search', 'bfs', 'depth first search', 'dfs', 'dijkstra', 'dijkstras algorithm', 'bellman ford', 'kruskal', 'prim', 'prims algorithm', 'minimum spanning tree', 'mst', 'topological sort', 'strongly connected components', 'shortest path'],
    },
    {
      chapterHints: ['analysis of algorithms', 'asymptotic analysis'],
      topicTerms: ['time complexity', 'space complexity', 'asymptotic notations', 'asymptotic', 'big o', 'recurrence relation', 'identify function', 'worst case', 'best case', 'average case'],
    },
    {
      chapterHints: ['miscelleneous', 'miscellaneous', 'np completeness'],
      topicTerms: ['searching', 'linear search', 'np complete', 'np hard', 'polynomial time', 'reduction', 'algorithm design', 'algorithm design techniques'],
    },
  ],
  TOC: [
    {
      chapterHints: ['dfa', 'regular languages and finite automata', 'finite automata'],
      topicTerms: ['finite automata', 'finite state machines', 'minimal state automata', 'dfa', 'nfa', 'number of states', 'non determinism', 'mealy', 'moore'],
    },
    {
      chapterHints: ['regular expression', 'regular languages and finite automata'],
      topicTerms: ['regular expression', 'regular expressions', 'arden'],
    },
    {
      chapterHints: ['regular language', 'regular languages and finite automata'],
      topicTerms: ['regular language', 'regular languages', 'pumping lemma', 'closure property', 'identify class language', 'myhill nerode'],
    },
    {
      chapterHints: ['grammar', 'context free languages and pda'],
      topicTerms: ['context free grammar', 'cfg', 'ambiguous grammar', 'chomsky normal form', 'cnf', 'greibach normal form', 'gnf', 'grammar'],
    },
    {
      chapterHints: ['pushdown automata', 'cfl', 'context free languages'],
      topicTerms: ['context free language', 'context free languages', 'cfl', 'dpda', 'npda', 'pda', 'pushdown automata', 'dcfl'],
    },
    {
      chapterHints: ['turing machine', 'turing machines and undecidability'],
      topicTerms: ['turing machine', 'decidability', 'undecidable', 'undecidability', 'recursive and recursively enumerable', 'recursively enumerable', 'halting problem', 'rice theorem', 'reduction', 'countable uncountable set'],
    },
  ],
  CD: [
    {
      chapterHints: ['parsing'],
      topicTerms: ['grammar', 'operator precedence', 'll 1', 'lr 0', 'slr', 'lalr', 'clr', 'first and follow', 'shift reduce', 'recursive descent', 'parse tree', 'left recursion', 'left factoring', 'lexical analysis', 'tokens'],
    },
    {
      chapterHints: ['syntax directed translation', 'runtime environments'],
      topicTerms: ['syntax directed', 'sdt', 'sdd', 'attribute', 'runtime environment', 'activation record', 'parameter passing', 'static scoping', 'dynamic scoping', 'lexical scope'],
    },
    {
      chapterHints: ['intermediate code', 'code optimization'],
      topicTerms: ['code optimization', 'register allocation', 'basic blocks', 'directed acyclic graph', 'live variable analysis', 'data flow', 'three address code', 'ssa', 'static single assignment', 'compilation phases', 'assembler', 'macros', 'linker', 'expression evaluation', 'constant folding', 'common subexpression'],
    },
  ],
  OS: [
    {
      chapterHints: ['multithreading', 'processes threads'],
      topicTerms: ['threads', 'thread', 'multithreading', 'user level thread', 'kernel level thread'],
    },
    {
      chapterHints: ['basics of os', 'processes threads and system calls'],
      topicTerms: ['fork system call', 'fork', 'system calls', 'system call', 'context switch', 'interrupts', 'interrupt', 'os protection', 'dual mode', 'kernel', 'user mode', 'process state'],
    },
    {
      chapterHints: ['cpu scheduling'],
      topicTerms: ['round robin', 'round robin scheduling', 'sjf', 'srtf', 'fcfs', 'priority scheduling', 'scheduling', 'turnaround time', 'waiting time', 'response time', 'gantt'],
    },
    {
      chapterHints: ['process synchronization', 'synchronization and deadlock'],
      topicTerms: ['semaphore', 'mutex', 'monitor', 'critical section', 'inter process communication', 'ipc', 'producer consumer', 'dining philosopher', 'peterson', 'precedence graph', 'race condition', 'busy waiting'],
    },
    {
      chapterHints: ['deadlock', 'synchronization and deadlock'],
      topicTerms: ['deadlock', 'resource allocation', 'resource allocation graph', 'bankers algorithm', 'circular wait', 'safe state'],
    },
    {
      chapterHints: ['memory management'],
      topicTerms: ['paging', 'page table', 'page fault', 'page replacement', 'lru', 'belady', 'thrashing', 'tlb', 'virtual memory', 'segmentation', 'fragmentation', 'working set', 'effective memory access'],
    },
    {
      chapterHints: ['file system', 'file systems and disk'],
      topicTerms: ['file system', 'inode', 'io handling', 'input output', 'directory', 'file allocation', 'linked allocation', 'indexed allocation'],
    },
    {
      chapterHints: ['disk scheduling', 'file systems and disk'],
      topicTerms: ['disk scheduling', 'seek time', 'sstf', 'scan', 'c scan', 'look', 'c look'],
    },
  ],
  DBMS: [
    {
      chapterHints: ['er model'],
      topicTerms: ['er diagram', 'er model', 'entity relationship', 'cardinality', 'weak entity', 'participation constraint', 'foreign key mapping'],
    },
    {
      chapterHints: ['queries', 'relational algebra trc and sql'],
      topicTerms: ['sql', 'relational algebra', 'relational calculus', 'tuple relational calculus', 'domain relational calculus', 'joins', 'natural join', 'outer join', 'query', 'group by', 'having', 'subquery', 'correlated'],
    },
    {
      chapterHints: ['relational model', 'normal forms'],
      topicTerms: ['database normalization', 'normalization', 'normal form', 'bcnf', '3nf', '2nf', '1nf', 'candidate key', 'super key', 'functional dependency', 'armstrong axioms', 'referential integrity', 'lossless', 'dependency preserving', 'minimal cover', 'closure'],
    },
    {
      chapterHints: ['indexing', 'file organization'],
      topicTerms: ['b tree', 'b plus tree', 'indexing', 'primary index', 'secondary index', 'clustering index', 'sparse index', 'dense index', 'file organization', 'block factor'],
    },
    {
      chapterHints: ['transaction', 'concurrency control'],
      topicTerms: ['conflict serializable', 'view serializable', 'serializability', 'two phase locking', '2pl', 'timestamp', 'recoverability', 'cascading rollback', 'strict schedule', 'acid', 'thomas write rule', 'wound wait', 'wait die', 'concurrency'],
    },
  ],
  CN: [
    {
      chapterHints: ['flow control', 'data link layer'],
      topicTerms: ['sliding window', 'stop and wait', 'go back n', 'selective repeat', 'network flow', 'flow control', 'piggybacking'],
    },
    {
      chapterHints: ['error control', 'data link layer'],
      topicTerms: ['error detection', 'error correction', 'crc polynomial', 'crc', 'checksum', 'hamming', 'parity', 'bit stuffing'],
    },
    {
      chapterHints: ['mac sublayer', 'data link layer'],
      topicTerms: ['ethernet', 'lan technologies', 'csma cd', 'csma ca', 'csma', 'aloha', 'bridges', 'token ring', 'collision domain', 'broadcast domain', 'backoff'],
    },
    {
      chapterHints: ['ipv4 address', 'network layer'],
      topicTerms: ['subnetting', 'ip addressing', 'ipv4 addressing', 'cidr', 'supernetting', 'classful', 'classless', 'subnet mask', 'nat', 'arp', 'dhcp'],
    },
    {
      chapterHints: ['ipv4 header', 'network layer'],
      topicTerms: ['ip packet', 'ipv4 header', 'fragmentation', 'ttl', 'time to live', 'ip header', 'mf bit', 'identification field', 'icmp'],
    },
    {
      chapterHints: ['routing', 'network layer'],
      topicTerms: ['routing', 'distance vector', 'link state', 'ospf', 'bgp', 'rip', 'count to infinity', 'shortest path routing', 'forwarding table', 'longest prefix'],
    },
    {
      chapterHints: ['network delays', 'layering and switching'],
      topicTerms: ['propagation delay', 'transmission delay', 'queuing delay', 'bandwidth delay', 'efficiency', 'throughput', 'latency'],
    },
    {
      chapterHints: ['transport layer'],
      topicTerms: ['tcp', 'udp', 'congestion control', 'slow start', 'congestion avoidance', 'three way handshake', 'socket', 'port number', 'syn', 'ack'],
    },
    {
      chapterHints: ['application layer'],
      topicTerms: ['dns', 'http', 'smtp', 'pop', 'imap', 'ftp', 'email', 'persistent http', 'application layer'],
    },
    {
      chapterHints: ['introduction', 'layering and switching'],
      topicTerms: ['network switching', 'packet switching', 'circuit switching', 'virtual circuit', 'osi', 'tcp ip'],
    },
    {
      chapterHints: ['miscellaneous topics'],
      topicTerms: ['network protocols', 'network layer', 'network security', 'rsa', 'firewall', 'vpn', 'cipher', 'mac address'],
    },
  ],
  DM: [
    {
      chapterHints: ['set theory'],
      topicTerms: ['partial order', 'poset', 'lattice', 'hasse diagram', 'binary operation', 'group theory', 'abelian', 'monoid', 'semigroup', 'cyclic group', 'subgroup', 'lagrange theorem', 'equivalence relation', 'bijective', 'injective', 'surjective', 'power set', 'cartesian product', 'number theory', 'polynomials'],
    },
    {
      chapterHints: ['mathematical logic'],
      topicTerms: ['mathematical induction', 'propositional logic', 'first order logic', 'predicate logic', 'tautology', 'satisfiability', 'quantifier'],
    },
    {
      chapterHints: ['combinatorics'],
      topicTerms: ['combinatory', 'balls in bins', 'pigeonhole', 'generating function', 'inclusion exclusion', 'derangement', 'recurrence', 'summation', 'modular arithmetic'],
    },
  ],
  EM: [
    {
      chapterHints: ['single variable calculus', 'calculus'],
      topicTerms: ['limit', 'limits', 'continuity', 'differentiability', 'maxima', 'minima', 'mean value theorem', 'integration', 'definite integral', 'taylor series', 'l hospital'],
    },
    {
      chapterHints: ['linear algebra'],
      topicTerms: ['matrix', 'matrices', 'determinant', 'eigenvalue', 'eigenvector', 'rank', 'system of linear equations', 'lu decomposition', 'vector space'],
    },
    {
      chapterHints: ['probability'],
      topicTerms: ['probability', 'random variable', 'bayes theorem', 'conditional probability', 'poisson', 'binomial', 'normal distribution', 'uniform distribution', 'exponential distribution', 'variance', 'expectation', 'standard deviation', 'mean', 'median'],
    },
  ],
};

function getSubjectGenericLabels(
  subject: Subject,
  synonyms: ReturnType<typeof getBranchTopicSynonyms>,
): Set<string> {
  const labels = new Set<string>();
  const sName = normalizeText(subject.name);
  const sCode = normalizeText(subject.code);
  if (sName) labels.add(sName);
  if (sCode) labels.add(sCode);
  const synSubj = synonyms.find(
    (x) =>
      x.subjectId === subject.id ||
      normalizeText(x.name) === sName ||
      normalizeText(x.code) === sCode,
  );
  if (synSubj) {
    for (const a of [synSubj.name, synSubj.code, ...synSubj.aliases]) {
      const n = normalizeText(a);
      if (n) labels.add(n);
    }
  }
  return labels;
}

function findChapterByHint(
  topicHint: string,
  subject: Subject,
  synonyms: ReturnType<typeof getBranchTopicSynonyms>,
  genericLabels?: Set<string>,
  blockGeneric = false,
): string | undefined {
  const norm = normalizeText(topicHint);
  if (!norm || norm === 'general' || norm === 'unassigned') return undefined;
  const blocked = genericLabels ?? getSubjectGenericLabels(subject, synonyms);
  if (blockGeneric && blocked.has(norm)) return undefined;

  // 1. Exact match against subject's chapters
  for (const ch of subject.chapters) {
    const chNorm = normalizeText(ch.title);
    if (chNorm && chNorm === norm) return ch.id;
  }

  // 2. Word-phrase match against subject's chapters (prefer longest/most specific title; skip generic buckets)
  let bestDirect: { id: string; score: number } | undefined;
  for (const ch of subject.chapters) {
    const chNorm = normalizeText(ch.title);
    if (!chNorm || chNorm.length < 4) continue;
    if (/^(miscellaneous|misc|miscelleneous|other|others|introduction|general)$/.test(chNorm)) continue;
    if (hasWordPhrase(norm, chNorm)) {
      const score = chNorm.length + 100;
      if (!bestDirect || score > bestDirect.score) bestDirect = { id: ch.id, score };
    } else if (norm.length >= 4 && hasWordPhrase(chNorm, norm)) {
      const score = norm.length;
      if (!bestDirect || score > bestDirect.score) bestDirect = { id: ch.id, score };
    }
  }
  if (bestDirect) return bestDirect.id;

  // 3. Match via branch syllabus chapter aliases / topics (exact title link)
  const synSubj = synonyms.find(
    (x) =>
      x.subjectId === subject.id ||
      normalizeText(x.name) === normalizeText(subject.name) ||
      normalizeText(x.code) === normalizeText(subject.code),
  );
  if (synSubj) {
    for (const synCh of synSubj.chapters) {
      const terms = [synCh.title, ...synCh.aliases, ...synCh.topics].map(normalizeText);
      if (terms.some((t) => t && t.length >= 4 && (hasWordPhrase(norm, t) || hasWordPhrase(t, norm)))) {
        const realCh = subject.chapters.find(
          (c) => normalizeText(c.title) === normalizeText(synCh.title),
        );
        if (realCh) return realCh.id;
      }
    }
  }

  // 4. Topic-cluster alias fallback (bridges PW/custom chapter titles & GateOverflow topic hints)
  const codeKey = (synSubj?.code || subject.code).toUpperCase();
  const rules = TOPIC_CHAPTER_ALIASES[codeKey];
  if (rules) {
    for (const rule of rules) {
      const matchedTerm = rule.topicTerms.some((term) => hasWordPhrase(norm, term));
      if (!matchedTerm) continue;
      for (const chHint of rule.chapterHints) {
        const cleanHint = chHint.replace(/\s*&\s*/g, ' ').replace(/\s+/g, ' ').trim();
        const chMatch = subject.chapters.find((c) => {
          const cNorm = normalizeText(c.title).replace(/\s*&\s*/g, ' ').replace(/\s+/g, ' ').trim();
          return cNorm === cleanHint || hasWordPhrase(cNorm, cleanHint) || hasWordPhrase(cleanHint, cNorm);
        });
        if (chMatch) return chMatch.id;
      }
    }
  }

  return undefined;
}

/**
 * Resolves a question to `{ subjectId, chapterId }` respecting manual topic mapping overrides first,
 * then branch-aware synonyms, then falling back to `"Unassigned / General"` at Subject level.
 */
export function resolveQuestionTarget(
  q: PyqQuestion,
  db: Pick<AppDatabase, 'subjects' | 'settings' | 'pyqTopicMappings'>,
  synonymsCache?: ReturnType<typeof getBranchTopicSynonyms>,
): ResolvedQuestionTarget {
  const override = db.pyqTopicMappings?.[q.topicSlug];
  if (override) {
    return {
      subjectId: override.subjectId || undefined,
      chapterId: override.chapterId || undefined,
      isUnassigned: !override.chapterId,
      quarantined: Boolean(override.quarantined),
    };
  }

  if (q.isQuarantinedGa) {
    return { isUnassigned: true, quarantined: true };
  }

  const branch: GateBranchCode = db.settings.examBranch ?? 'CSE';
  const synonyms =
    synonymsCache ?? getBranchTopicSynonyms(branch, db.settings.secondaryBranch);

  // Special case: route Discrete Math hints to DM if split out, else EM
  let hint = q.subjectHint;
  if (/discrete\s+math/i.test(hint)) {
    const hasDm = db.subjects.some((s) => s.id === 'gg-cs-dm' || s.code.toUpperCase() === 'DM');
    hint = hasDm ? 'Discrete Mathematics' : 'Engineering Mathematics';
  }

  const subject = findSubjectByHint(hint, db.subjects, synonyms);
  if (!subject) {
    return { isUnassigned: true, quarantined: false };
  }

  const genericLabels = getSubjectGenericLabels(subject, synonyms);
  let chapterId = findChapterByHint(q.topicHint, subject, synonyms, genericLabels);
  // Multi-tag chapter rescue: when the single header topicHint falls through to Unassigned,
  // try matching every normalized PDF concept tag against the subject's chapters & synonyms,
  // skipping generic subject-level tags (e.g. "algorithms") that would pollute broad chapters.
  if (!chapterId && Array.isArray(q.tags) && q.tags.length > 0) {
    for (const tag of q.tags) {
      if (
        /^(easy|normal|difficult|hard|one-mark|two-marks|descriptive|numerical-answers|multiple-selects|gate\d|gate[a-z]+)/i.test(
          tag,
        )
      ) {
        continue;
      }
      if (genericLabels.has(normalizeText(tag))) continue;
      chapterId = findChapterByHint(tag, subject, synonyms, genericLabels, true);
      if (chapterId) break;
    }
  }
  return {
    subjectId: subject.id,
    chapterId,
    isUnassigned: !chapterId,
    quarantined: false,
  };
}

export function classifyChapterPhase(
  subject: Subject,
  chapterId: string,
): ChapterPyqStat['phase'] {
  const ch = subject.chapters.find((c) => c.id === chapterId);
  if (!ch || ch.lectures.length === 0) return 'upcoming';
  const done = ch.lectures.filter((l) => l.completed).length;
  if (done >= ch.lectures.length) return 'completed';
  if (done > 0) return 'completing_now';
  return 'upcoming';
}

export function computeCurriculumPyqStats(
  index: PyqIndex | null,
  db: AppDatabase,
): Record<string, SubjectPyqStat> {
  const out: Record<string, SubjectPyqStat> = {};
  for (const subj of db.subjects) {
    const chapters: Record<string, ChapterPyqStat> = {};
    for (const ch of subj.chapters) {
      chapters[ch.id] = {
        chapterId: ch.id,
        subjectId: subj.id,
        total: 0,
        keyed: 0,
        solved: 0,
        graded: 0,
        correct: 0,
        accuracyPct: null,
        phase: classifyChapterPhase(subj, ch.id),
      };
    }
    out[subj.id] = {
      subjectId: subj.id,
      total: 0,
      keyed: 0,
      solved: 0,
      graded: 0,
      correct: 0,
      accuracyPct: null,
      unassignedCount: 0,
      chapters,
    };
  }

  if (!index) return out;
  const branch: GateBranchCode = db.settings.examBranch ?? 'CSE';
  const synonyms = getBranchTopicSynonyms(branch, db.settings.secondaryBranch);
  const attempts = db.pyqAttempts ?? {};

  for (const q of index.questions) {
    const target = resolveQuestionTarget(q, db, synonyms);
    if (target.quarantined && !db.settings.pyqSettings?.showQuarantinedGa) continue;
    if (!target.subjectId || !out[target.subjectId]) continue;

    const eff = getEffectiveQuestionKey(q, db);
    const rec = attempts[q.id];
    const subjStat = out[target.subjectId];
    subjStat.total += 1;
    if (eff.hasKey) subjStat.keyed += 1;
    if (rec?.solved) {
      subjStat.solved += 1;
      if (rec.latestCorrect === true) {
        subjStat.graded += 1;
        subjStat.correct += 1;
      } else if (rec.latestCorrect === false) {
        subjStat.graded += 1;
      }
    }

    if (target.chapterId && subjStat.chapters[target.chapterId]) {
      const chStat = subjStat.chapters[target.chapterId];
      chStat.total += 1;
      if (eff.hasKey) chStat.keyed += 1;
      if (rec?.solved) {
        chStat.solved += 1;
        if (rec.latestCorrect === true) {
          chStat.graded += 1;
          chStat.correct += 1;
        } else if (rec.latestCorrect === false) {
          chStat.graded += 1;
        }
      }
    } else {
      subjStat.unassignedCount += 1;
    }
  }

  for (const subjStat of Object.values(out)) {
    subjStat.accuracyPct =
      subjStat.graded > 0 ? Math.round((subjStat.correct / subjStat.graded) * 100) : null;
    for (const chStat of Object.values(subjStat.chapters)) {
      chStat.accuracyPct =
        chStat.graded > 0 ? Math.round((chStat.correct / chStat.graded) * 100) : null;
    }
  }

  return out;
}

export function computeDailyStreak(db: AppDatabase, today: string): number {
  const daily = db.pyqDailyChallenges ?? {};
  const completedDates = Object.values(daily)
    .filter((d) => Boolean(d.completedAt))
    .map((d) => d.date)
    .sort()
    .reverse();
  if (completedDates.length === 0) return 0;

  let streak = 0;
  let cursor = today;
  const completedSet = new Set(completedDates);
  // Allow streak to stay alive if today isn't completed yet but yesterday is
  if (!completedSet.has(cursor)) {
    cursor = addDays(cursor, -1);
  }
  while (completedSet.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function buildPyqOverview(
  index: PyqIndex | null,
  db: AppDatabase,
  today: string,
): PyqOverview {
  const attempts = db.pyqAttempts ?? {};
  let uniqueSolved = 0;
  let gradedCorrect = 0;
  let gradedTotal = 0;
  let totalAttempts = 0;
  let pendingSelfCheckCount = 0;

  for (const rec of Object.values(attempts)) {
    totalAttempts += rec.attempts.length;
    if (rec.solved) {
      uniqueSolved += 1;
      if (rec.latestCorrect === true) {
        gradedCorrect += 1;
        gradedTotal += 1;
      } else if (rec.latestCorrect === false) {
        gradedTotal += 1;
      } else {
        pendingSelfCheckCount += 1;
      }
    }
  }

  const fetchedPdfs = index?.pdfs.filter((p) => p.origin === 'fetched') ?? [];
  const localPdfs = index?.pdfs.filter((p) => p.origin === 'local') ?? [];

  return {
    hasIndex: Boolean(index && index.questions.length > 0),
    indexedAt: index?.indexedAt,
    totalQuestions: index?.questions.length ?? 0,
    keyedQuestions: index
      ? index.questions.filter((q) => getEffectiveQuestionKey(q, db).hasKey).length
      : 0,
    uniqueSolved,
    totalAttempts,
    accuracyPct: gradedTotal > 0 ? Math.round((gradedCorrect / gradedTotal) * 100) : null,
    fetchedPdfCount: fetchedPdfs.length,
    localPdfCount: localPdfs.length,
    fetchedBytes: fetchedPdfs.reduce((sum, p) => sum + p.sizeBytes, 0),
    paperCount: index?.papers.length ?? 0,
    warningCount: index?.warnings.length ?? 0,
    pendingSelfCheckCount,
    dailyStreak: computeDailyStreak(db, today),
    dailyToday: db.pyqDailyChallenges?.[today],
    activeBranch: db.settings.examBranch ?? 'CSE',
    ...(db.settings.secondaryBranch ? { secondaryBranch: db.settings.secondaryBranch } : {}),
  };
}
