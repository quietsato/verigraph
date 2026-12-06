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

/** `text` folded for matching, and a map from a folded index back to the original. */
function foldForMatch(text: string): { folded: string; at: (i: number) => number } {
  // Most text keeps its length when normalized; then positions line up and the slow fold is not needed.
  const normalized = normalizeSearchText(text);
  if (normalized.length === text.length) return { folded: normalized, at: (i) => i };
  const { text: folded, origin } = fold(text);
  return { folded, at: (i) => origin![i]! };
}

/** About `SNIPPET_RADIUS` characters either side of the first term found in `text`; undefined when none is. */
export function searchSnippet(text: string, terms: readonly string[]): string | undefined {
  const { folded, at: origin } = foldForMatch(text);
  let at = -1;
  let length = 0;
  for (const term of terms) {
    const i = folded.indexOf(term);
    if (i >= 0 && (at < 0 || i < at)) {
      at = i;
      length = term.length;
    }
  }
  if (at < 0) return undefined;
  const from = origin(at);
  const to = origin(at + length - 1) + 1;
  const start = Math.max(0, from - SNIPPET_RADIUS);
  const end = Math.min(text.length, to + SNIPPET_RADIUS);
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`;
}

/** Every `[start, end)` of `text` where a term occurs, in order and merged where they overlap. For highlighting. */
export function searchMatchRanges(text: string, terms: readonly string[]): [number, number][] {
  const { folded, at } = foldForMatch(text);
  const found: [number, number][] = [];
  for (const term of terms) {
    for (let i = folded.indexOf(term); i >= 0; i = folded.indexOf(term, i + term.length)) {
      found.push([at(i), at(i + term.length - 1) + 1]);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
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

export type SearchHit =
  | { type: 'investigation'; title: string }
  | { type: 'node'; id: string; kind: NodeKind; title: string; snippet: string }
  | { type: 'memo'; id: string; snippet: string };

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
  /** Investigations that matched, before `limit` cut the list. */
  total: number;
  investigations: InvestigationSearchResult[];
}

/** Order of hits within an investigation: what settles it first, raw observations last. */
const KIND_ORDER: readonly NodeKind[] = ['conclusion', 'hypothesis', 'evidence', 'next_action', 'objective', 'symptom'];
const byId = new Intl.Collator('en', { numeric: true });

/** Searched text besides the node's title and id, in the order a snippet is taken from. */
function nodeBodyTexts(node: GraphNode): string[] {
  const texts = [node.summary ?? '', node.detail ?? ''];
  if (node.kind === 'objective') texts.push(node.doneWhen ?? '', ...(node.constraints ?? []));
  for (const ref of node.references ?? []) texts.push(ref.title, ref.url);
  return texts;
}

function snippetOf(texts: readonly string[], terms: readonly string[]): string {
  for (const text of texts) {
    const snippet = searchSnippet(text, terms);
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

const hasEveryTerm = (texts: readonly string[], terms: readonly string[]) => terms.every((term) => texts.some((t) => t.includes(term)));

/** Every hit counts; `hits` cuts snippets for the first `SEARCH_HITS_PER_INVESTIGATION` only when called. */
function searchOne(source: SearchSource, terms: readonly string[]): { hitCount: number; hits: () => SearchHit[] } {
  const titleHit = matchesSearchTerms([source.title], terms);
  const nodes = Object.values(source.graph.nodes)
    .filter((node) => hasEveryTerm(normalizedTexts(node, () => [node.id, node.title, ...nodeBodyTexts(node)]), terms))
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byId.compare(a.id, b.id));
  const memos = Object.values(source.graph.memos ?? {}).filter((memo) => hasEveryTerm(normalizedTexts(memo, () => [memo.text]), terms));
  const hits = (): SearchHit[] => {
  const hits: SearchHit[] = titleHit ? [{ type: 'investigation', title: source.title }] : [];
  for (const node of nodes) {
    if (hits.length >= SEARCH_HITS_PER_INVESTIGATION) break;
    // A match in the title alone leaves the snippet empty: the title is already shown.
    hits.push({ type: 'node', id: node.id, kind: node.kind, title: node.title, snippet: snippetOf(nodeBodyTexts(node), terms) });
  }
  for (const memo of memos) {
    if (hits.length >= SEARCH_HITS_PER_INVESTIGATION) break;
    hits.push({ type: 'memo', id: memo.id, snippet: snippetOf([memo.text], terms) });
  }
  return hits;
  };
  return { hitCount: Number(titleHit) + nodes.length + memos.length, hits };
}

/**
 * Investigations whose title, nodes or memos contain every term of `query`.
 * Archived ones come after the rest; within each group the latest update first.
 */
export function searchInvestigations(sources: Iterable<SearchSource>, query: string, limit = SEARCH_DEFAULT_LIMIT): SearchResult {
  const terms = parseSearchQuery(query);
  if (terms.length === 0) return { query, total: 0, investigations: [] };
  const matched: (Omit<InvestigationSearchResult, 'hits'> & { hits: () => SearchHit[] })[] = [];
  for (const source of sources) {
    const { hitCount, hits } = searchOne(source, terms);
    if (hitCount === 0) continue;
    const { graph: _graph, ...meta } = source;
    matched.push({ ...meta, hitCount, hits });
  }
  matched.sort(
    (a, b) => Number(a.status === 'archived') - Number(b.status === 'archived') || b.updatedAt.localeCompare(a.updatedAt),
  );
  return { query, total: matched.length, investigations: matched.slice(0, limit).map((m) => ({ ...m, hits: m.hits() })) };
}
