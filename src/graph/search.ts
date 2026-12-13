import type { GraphNode, HypothesisGraph, NodeKind, Timestamp } from '../domain/types.ts';
import type { InvestigationStatus } from '../domain/workspace.ts';

/**
 * Full-text search across investigations: every query scans the text as it is,
 * with no index. Text and query are compared after NFKC and lower-casing, so
 * full-width letters, half-width katakana and case do not matter.
 */

export const SEARCH_DEFAULT_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 100;
export const SEARCH_HITS_PER_INVESTIGATION = 5;
const SNIPPET_RADIUS = 40;

/** Normalized text plus, for each of its UTF-16 units, the index in the original text it came from. */
interface Folded {
  text: string;
  origin: number[] | undefined;
}

/**
 * Folds one code point at a time, so a match in the folded text maps back to
 * the original for the snippet. Only for snippets: it is slower than
 * `normalizeSearchText` and does not join separate combining marks.
 */
function fold(text: string): Folded {
  let folded = '';
  const origin: number[] = [];
  let i = 0;
  for (const ch of text) {
    const piece = ch.normalize('NFKC').toLowerCase();
    folded += piece;
    for (let k = 0; k < piece.length; k += 1) origin.push(i);
    i += ch.length;
  }
  return { text: folded, origin };
}

export function normalizeSearchText(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/**
 * Splits a query into normalized terms: words separated by whitespace, and
 * `"..."` kept together with its spaces. Every term must match.
 */
export function parseSearchQuery(query: string): string[] {
  const terms: string[] = [];
  for (const m of normalizeSearchText(query).matchAll(/"([^"]*)"?|(\S+)/g)) {
    const term = m[1] ?? m[2] ?? '';
    if (term.trim()) terms.push(term);
  }
  return terms;
}

/** True when every term occurs in at least one of the texts. No terms matches everything. */
export function matchesSearchTerms(texts: readonly (string | undefined)[], terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const folded = texts.filter((t): t is string => !!t).map(normalizeSearchText);
  return terms.every((term) => folded.some((t) => t.includes(term)));
}

/** `exact` takes words as they are, `fuzzy` lets each word differ by a few edits, `regex` takes the query as one pattern. */
export const SEARCH_MODES = ['exact', 'fuzzy', 'regex'] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];
export const isSearchMode = (value: string): value is SearchMode => (SEARCH_MODES as readonly string[]).includes(value);
export const SEARCH_REGEX_MAX_LENGTH = 200;

/** A query the mode cannot take: a pattern that does not compile or is too long. */
/** `message` reads on its own, for the API; `reason` is what the UI puts after its own translated prefix. */
export class SearchQueryError extends Error {
  readonly reason: string;
  constructor(message: string, reason = message) {
    super(message);
    this.reason = reason;
  }
}

/** A match in normalized text, `cost` edits away from what was asked. */
interface Match {
  start: number;
  end: number;
  cost: number;
}

/** One word, phrase or pattern of a query. A text set matches the query when every part matches somewhere in it. */
interface QueryPart {
  /** The first match ending after `from`, at its fewest edits. */
  find(text: string, from: number): Match | undefined;
  /** The fewest edits of any match in `text`; undefined when nothing matches. */
  best(text: string): number | undefined;
}

export interface SearchQuery {
  mode: SearchMode;
  parts: readonly QueryPart[];
}

/** Edits a fuzzy word may differ by. None up to 4 characters, so short words and most Japanese words stay exact. */
export function fuzzyBudget(length: number): number {
  return length <= 4 ? 0 : length <= 8 ? 1 : 2;
}

function exactPart(term: string): QueryPart {
  return {
    find: (text, from) => {
      const i = text.indexOf(term, from);
      return i < 0 ? undefined : { start: i, end: i + term.length, cost: 0 };
    },
    best: (text) => (text.includes(term) ? 0 : undefined),
  };
}

/**
 * ponytail: dynamic programming over the whole text, about 240 ms where every node of 25 times today's data
 * nearly matches; switch to Myers' bit-parallel algorithm if searches get slow.
 */
function fuzzyPart(term: string): QueryPart {
  const budget = fuzzyBudget(term.length);
  if (budget === 0) return exactPart(term);
  const m = term.length;
  const codes = Int32Array.from({ length: m }, (_, i) => term.charCodeAt(i));
  // Split into budget + 1 pieces, a match within budget holds one of them as it is: a text with none needs no scan.
  const size = Math.ceil(m / (budget + 1));
  const pieces = Array.from({ length: budget + 1 }, (_, i) => term.slice(i * size, (i + 1) * size)).filter(Boolean);
  // Sellers' algorithm: cost[i] is the fewest edits turning term[0, i) into some text ending at j, start[i] where that text begins.
  const find = (text: string, from: number): Match | undefined => {
    let cost = Int32Array.from({ length: m + 1 }, (_, i) => i);
    let start = new Int32Array(m + 1).fill(from);
    let nextCost = new Int32Array(m + 1);
    let nextStart = new Int32Array(m + 1);
    let found: Match | undefined;
    for (let j = from; j < text.length; j += 1) {
      const ch = text.charCodeAt(j);
      nextCost[0] = 0;
      nextStart[0] = j + 1;
      for (let i = 1; i <= m; i += 1) {
        // Of equally close matches, the one starting first, so `tmeout` marks all of `timeout`.
        let c = cost[i - 1]! + (codes[i - 1] === ch ? 0 : 1);
        let s = start[i - 1]!;
        if (nextCost[i - 1]! + 1 < c || (nextCost[i - 1]! + 1 === c && nextStart[i - 1]! < s)) {
          c = nextCost[i - 1]! + 1;
          s = nextStart[i - 1]!;
        }
        if (cost[i]! + 1 < c || (cost[i]! + 1 === c && start[i]! < s)) {
          c = cost[i]! + 1;
          s = start[i]!;
        }
        nextCost[i] = c;
        nextStart[i] = s;
      }
      [cost, nextCost] = [nextCost, cost];
      [start, nextStart] = [nextStart, start];
      const c = cost[m]!;
      // Once within budget, keep going while the match gets closer: `timeou` gives way to `timeout`.
      if (found ? c >= found.cost : c > budget) {
        if (found) return found;
        continue;
      }
      found = { start: start[m]!, end: j + 1, cost: c };
    }
    return found;
  };
  return {
    find,
    best: (text) => {
      if (text.includes(term)) return 0;
      if (!pieces.some((piece) => text.includes(piece))) return undefined;
      let best: number | undefined;
      for (let hit = find(text, 0); hit; hit = find(text, hit.end)) {
        if (best === undefined || hit.cost < best) best = hit.cost;
      }
      return best;
    },
  };
}

/**
 * The pattern, NFKC-normalized like the text, case-insensitive. Throws `SearchQueryError` when it is too long or does not compile.
 * Text is matched lower-cased, so a pattern that relies on case, such as `\p{Lu}`, finds nothing.
 */
export function compileSearchRegex(pattern: string): RegExp {
  if (pattern.length > SEARCH_REGEX_MAX_LENGTH) {
    throw new SearchQueryError(`Regular expression exceeds the ${SEARCH_REGEX_MAX_LENGTH}-character limit`);
  }
  try {
    return new RegExp(pattern.normalize('NFKC'), 'giu');
  } catch (error) {
    // Keep only the engine's reason: its message also repeats the pattern, as in "Invalid regular expression: /(/giu: Unterminated group".
    const message = error instanceof Error ? error.message : String(error);
    const reason = message.replace(/^Invalid regular expression: \/.*\/[a-z]*: /s, '');
    throw new SearchQueryError(`Invalid regular expression: ${reason}`, reason);
  }
}

function regexPart(pattern: string): QueryPart {
  const re = compileSearchRegex(pattern);
  return {
    find: (text, from) => {
      // Empty matches, as `a*` finds everywhere, count for `best` but have nothing to show.
      for (re.lastIndex = from; re.lastIndex <= text.length; re.lastIndex += 1) {
        const m = re.exec(text);
        if (!m) return undefined;
        if (m[0]) return { start: m.index, end: m.index + m[0].length, cost: 0 };
        re.lastIndex = m.index;
      }
      return undefined;
    },
    best: (text) => {
      re.lastIndex = 0;
      return re.test(text) ? 0 : undefined;
    },
  };
}

/** Parses `query` for `mode`; throws `SearchQueryError` for a regex that is too long or does not compile. */
export function compileSearchQuery(query: string, mode: SearchMode = 'exact'): SearchQuery {
  if (mode === 'regex') return { mode, parts: query.trim() ? [regexPart(query)] : [] };
  return { mode, parts: parseSearchQuery(query).map(mode === 'fuzzy' ? fuzzyPart : exactPart) };
}

/** `text` folded for matching, and a map from a folded index back to the original. */
function foldForMatch(text: string): { folded: string; at: (i: number) => number } {
  // Most text keeps its length when normalized; then positions line up and the slow fold is not needed.
  const normalized = normalizeSearchText(text);
  if (normalized.length === text.length) return { folded: normalized, at: (i) => i };
  const { text: folded, origin } = fold(text);
  return { folded, at: (i) => origin![i]! };
}

/** About `SNIPPET_RADIUS` characters either side of the first match in `text`; undefined when there is none. */
export function searchSnippet(text: string, query: SearchQuery): string | undefined {
  const { folded, at: origin } = foldForMatch(text);
  let first: Match | undefined;
  for (const part of query.parts) {
    const hit = part.find(folded, 0);
    if (hit && (!first || hit.start < first.start)) first = hit;
  }
  if (!first) return undefined;
  const from = origin(first.start);
  const to = origin(first.end - 1) + 1;
  const start = Math.max(0, from - SNIPPET_RADIUS);
  const end = Math.min(text.length, to + SNIPPET_RADIUS);
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`;
}

export type MatchRange = [start: number, end: number];

/** Every `[start, end)` of `text` that a part matches, in order and merged where they overlap. For highlighting. */
export function searchMatchRanges(text: string, query: SearchQuery): MatchRange[] {
  const { folded, at } = foldForMatch(text);
  const found: MatchRange[] = [];
  for (const part of query.parts) {
    for (let hit = part.find(folded, 0); hit; hit = part.find(folded, hit.end)) found.push([at(hit.start), at(hit.end - 1) + 1]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: MatchRange[] = [];
  for (const [start, end] of found) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export interface SearchSource {
  projectId: string;
  projectName: string;
  investigationId: string;
  title: string;
  status: InvestigationStatus;
  updatedAt: Timestamp;
  graph: HypothesisGraph;
}

/** Where the title and the snippet match, for highlighting; omitted when they do not. */
interface HitMarks {
  titleMarks?: MatchRange[];
  snippetMarks?: MatchRange[];
}

export type SearchHit =
  | ({ type: 'investigation'; title: string } & Pick<HitMarks, 'titleMarks'>)
  | ({ type: 'node'; id: string; kind: NodeKind; title: string; snippet: string } & HitMarks)
  | ({ type: 'memo'; id: string; snippet: string } & Pick<HitMarks, 'snippetMarks'>);

export interface InvestigationSearchResult {
  projectId: string;
  projectName: string;
  investigationId: string;
  title: string;
  status: InvestigationStatus;
  updatedAt: Timestamp;
  /** Every match in the investigation; `hits` holds at most `SEARCH_HITS_PER_INVESTIGATION` of them. */
  hitCount: number;
  hits: SearchHit[];
}

export interface SearchResult {
  query: string;
  mode: SearchMode;
  /** Investigations that matched, before `limit` cut the list. */
  total: number;
  investigations: InvestigationSearchResult[];
}

export interface SearchOptions {
  mode?: SearchMode;
  limit?: number;
}

/** Order of hits within an investigation: what settles it first, raw observations last. */
const KIND_ORDER: readonly NodeKind[] = ['conclusion', 'decision', 'hypothesis', 'evidence', 'next_action', 'objective', 'symptom'];
const byId = new Intl.Collator('en', { numeric: true });

/** Searched text besides the node's title and id, in the order a snippet is taken from. */
function nodeBodyTexts(node: GraphNode): string[] {
  const texts = [node.summary ?? '', node.detail ?? ''];
  if (node.kind === 'decision') texts.push(node.priority, node.tradeoff ?? '', node.comparison?.question ?? '',
    ...node.comparison?.options.flatMap(o => [o.title, o.summary ?? '', ...(o.references ?? []).map(r => r.title), o.reason, o.revisit ?? '', ...o.assessments.flatMap(a => [a.criterion, a.text])]) ?? [], node.deciderName ?? '', node.delegation ?? '',
    node.alternatives ?? '', node.deferred ?? '', node.revisit ?? '');
  if (node.kind === 'objective') texts.push(node.doneWhen ?? '', ...(node.constraints ?? []));
  for (const ref of node.references ?? []) texts.push(ref.title, ref.url);
  return texts;
}

function snippetOf(texts: readonly string[], query: SearchQuery): string {
  for (const text of texts) {
    const snippet = searchSnippet(text, query);
    if (snippet !== undefined) return snippet;
  }
  return '';
}

/**
 * Normalized text per node or memo. Graph objects are replaced, never mutated, on every change,
 * so an entry stays valid for as long as its object is in a graph.
 */
const normalizedCache = new WeakMap<object, string[]>();

function normalizedTexts(key: object, texts: () => string[]): string[] {
  let normalized = normalizedCache.get(key);
  if (!normalized) normalizedCache.set(key, (normalized = texts().map(normalizeSearchText)));
  return normalized;
}

/** Total edits over the parts, each at its closest match in any of the texts; undefined when a part matches none. */
function costOf(texts: readonly string[], query: SearchQuery): number | undefined {
  let total = 0;
  for (const part of query.parts) {
    let best: number | undefined;
    for (const text of texts) {
      const cost = part.best(text);
      if (cost !== undefined && (best === undefined || cost < best)) best = cost;
      if (best === 0) break;
    }
    if (best === undefined) return undefined;
    total += best;
  }
  return total;
}

function marks(key: 'titleMarks' | 'snippetMarks', text: string, query: SearchQuery): HitMarks {
  const ranges = text ? searchMatchRanges(text, query) : [];
  return ranges.length > 0 ? { [key]: ranges } : {};
}

type Scored<T> = { item: T; cost: number };

function scored<T>(items: Iterable<T>, texts: (item: T) => string[], query: SearchQuery): Scored<T>[] {
  const out: Scored<T>[] = [];
  for (const item of items) {
    const cost = costOf(normalizedTexts(item as object, () => texts(item)), query);
    if (cost !== undefined) out.push({ item, cost });
  }
  return out;
}

/** Every hit counts; `hits` cuts snippets for the first `SEARCH_HITS_PER_INVESTIGATION` only when called. */
function searchOne(source: SearchSource, query: SearchQuery): { hitCount: number; cost: number; hits: () => SearchHit[] } {
  const titleCost = costOf([normalizeSearchText(source.title)], query);
  const nodes = scored(Object.values(source.graph.nodes), (node) => [node.id, node.title, ...nodeBodyTexts(node)], query).sort(
    (a, b) => a.cost - b.cost || KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind) || byId.compare(a.item.id, b.item.id),
  );
  const memos = scored(Object.values(source.graph.memos ?? {}), (memo) => [memo.text], query).sort((a, b) => a.cost - b.cost);
  const hits = (): SearchHit[] => {
    const hits: SearchHit[] = titleCost === undefined ? [] : [{ type: 'investigation', title: source.title, ...marks('titleMarks', source.title, query) }];
    for (const { item: node } of nodes) {
      if (hits.length >= SEARCH_HITS_PER_INVESTIGATION) break;
      // A match in the title alone leaves the snippet empty: the title is already shown.
      const snippet = snippetOf(nodeBodyTexts(node), query);
      hits.push({
        type: 'node',
        id: node.id,
        kind: node.kind,
        title: node.title,
        snippet,
        ...marks('titleMarks', node.title, query),
        ...marks('snippetMarks', snippet, query),
      });
    }
    for (const { item: memo } of memos) {
      if (hits.length >= SEARCH_HITS_PER_INVESTIGATION) break;
      const snippet = snippetOf([memo.text], query);
      hits.push({ type: 'memo', id: memo.id, snippet, ...marks('snippetMarks', snippet, query) });
    }
    return hits;
  };
  const cost = Math.min(titleCost ?? Infinity, nodes[0]?.cost ?? Infinity, memos[0]?.cost ?? Infinity);
  return { hitCount: Number(titleCost !== undefined) + nodes.length + memos.length, cost, hits };
}

/**
 * Investigations whose title, nodes or memos match `query`: every word, or the pattern in `regex` mode.
 * Archived ones come after the rest; within each group the closest fuzzy match first, then the latest update.
 * Throws `SearchQueryError` for a regex that is too long or does not compile.
 */
export function searchInvestigations(sources: Iterable<SearchSource>, query: string, options: SearchOptions = {}): SearchResult {
  const { mode = 'exact', limit = SEARCH_DEFAULT_LIMIT } = options;
  const compiled = compileSearchQuery(query, mode);
  if (compiled.parts.length === 0) return { query, mode, total: 0, investigations: [] };
  const matched: (Omit<InvestigationSearchResult, 'hits'> & { cost: number; hits: () => SearchHit[] })[] = [];
  for (const source of sources) {
    const { hitCount, cost, hits } = searchOne(source, compiled);
    if (hitCount === 0) continue;
    const { graph: _graph, ...meta } = source;
    matched.push({ ...meta, hitCount, cost, hits });
  }
  matched.sort(
    (a, b) =>
      Number(a.status === 'archived') - Number(b.status === 'archived') || a.cost - b.cost || b.updatedAt.localeCompare(a.updatedAt),
  );
  return {
    query,
    mode,
    total: matched.length,
    investigations: matched.slice(0, limit).map(({ cost: _cost, hits, ...m }) => ({ ...m, hits: hits() })),
  };
}
