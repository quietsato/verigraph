import type { GraphEvent } from '../domain/events.ts';
import type { GraphNode, NodeReference } from '../domain/types.ts';
import { parseMarkdown, type Block, type Inline } from './markdown.ts';

/**
 * Pure helpers for rendering node references. Kept free of React so they
 * can be unit tested in Node.
 */

/** Parses an http(s) URL; null for anything else (including `javascript:` and `data:`). */
export function parseHttpUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? url : null;
  } catch {
    return null;
  }
}

/** Favicon service used to derive a favicon from a reference URL's host. */
export const FAVICON_SERVICE = 'https://www.google.com/s2/favicons';

/**
 * Favicon to show for a reference, derived from the URL host. Null when the
 * URL is not a valid http(s) URL, in which case the UI shows a generic globe
 * icon.
 */
export function resolveFaviconUrl(ref: Pick<NodeReference, 'url'>): string | null {
  const url = parseHttpUrl(ref.url);
  if (!url) return null;
  return `${FAVICON_SERVICE}?domain=${encodeURIComponent(url.hostname)}&sz=32`;
}

/**
 * Compact `host/path` label for a reference, e.g.
 * `www.postgresql.org/docs/current/monitoring-stats.html`. Query strings and
 * fragments are dropped; falls back to the raw value for unparsable URLs.
 */
export function describeReferenceUrl(value: string): string {
  const url = parseHttpUrl(value);
  if (!url) return value;
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  return `${url.host}${path}`;
}

/** One URL cited somewhere in the investigation, with every node that cites it. */
export interface CitedLink {
  url: string;
  title: string;
  nodeIds: string[];
  /** Whether some node lists it in `references`; body-only links get no remote favicon. */
  fromReferences: boolean;
}

/** Identity for merging: trailing slash and `#fragment` do not make a different page. */
function linkKey(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}`;
}

export function inlineText(inlines: readonly Inline[]): string {
  return inlines
    .map((n) => ('text' in n ? n.text : 'children' in n ? inlineText(n.children) : ''))
    .join('');
}

function inlineLinks(inlines: readonly Inline[], out: { href: string; label: string }[]): void {
  for (const n of inlines) {
    if (n.type === 'link') {
      if (n.href) out.push({ href: n.href, label: inlineText(n.children) });
    } else if ('children' in n) inlineLinks(n.children, out);
  }
}

function blockLinks(blocks: readonly Block[], out: { href: string; label: string }[]): void {
  for (const b of blocks) {
    if (b.type === 'heading' || b.type === 'paragraph') inlineLinks(b.children, out);
    else if (b.type === 'list') b.items.forEach((item) => blockLinks(item, out));
    else if (b.type === 'blockquote') blockLinks(b.children, out);
    else if (b.type === 'table') [b.header, ...b.rows].flat().forEach((cell) => inlineLinks(cell, out));
  }
}

/** Links one node cites, from `references` (titled 2) and body Markdown (titled 1), in order of appearance. */
function nodeLinks(node: Pick<GraphNode, 'references' | 'summary' | 'detail'>): { url: URL; raw: string; title: string; titled: 1 | 2 }[] {
  const out: { url: URL; raw: string; title: string; titled: 1 | 2 }[] = [];
  for (const ref of node.references ?? []) {
    const url = parseHttpUrl(ref.url);
    if (url) out.push({ url, raw: ref.url, title: ref.title, titled: 2 });
  }
  const found: { href: string; label: string }[] = [];
  for (const text of [node.summary, node.detail]) if (text) blockLinks(parseMarkdown(text), found);
  for (const { href, label } of found) {
    const url = parseHttpUrl(href);
    if (url) out.push({ url, raw: href, title: label === href ? '' : label, titled: 1 });
  }
  return out;
}

/**
 * Every http(s) link the nodes cite, from `references` and from links in the
 * Markdown of `summary` and `detail`. Links in code blocks and images are not
 * citations and are skipped. A URL cited by several nodes appears once; a
 * `references` title wins over link text, which wins over the bare URL.
 * Ordered by how many nodes cite the link, then by first appearance.
 */
export function collectCitedLinks(nodes: readonly GraphNode[]): CitedLink[] {
  const byKey = new Map<string, CitedLink & { titled: 0 | 1 | 2 }>();
  for (const node of nodes) {
    for (const { url, raw, title, titled } of nodeLinks(node)) {
      const key = linkKey(url);
      const entry = byKey.get(key) ?? { url: url.href, title: raw, nodeIds: [], fromReferences: false, titled: 0 };
      if (titled === 2) entry.fromReferences = true;
      if (titled > entry.titled && title.trim()) Object.assign(entry, { title: title.trim(), titled });
      if (!entry.nodeIds.includes(node.id)) entry.nodeIds.push(node.id);
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .map(({ titled: _, ...link }) => link)
    .sort((a, b) => b.nodeIds.length - a.nodeIds.length);
}

/** Orders for the investigation's Links list. */
export const LINK_SORTS = ['cited', 'added', 'updated'] as const;
export type LinkSort = (typeof LINK_SORTS)[number];
/** Orders for a node's References: as written, or as the Links list. */
export const REFERENCE_SORTS = ['written', ...LINK_SORTS] as const;
export type ReferenceSort = (typeof REFERENCE_SORTS)[number];

/** Where `linkAddedAt` looks up when a node first cited a link; `ref` limits it to the node's `references`. */
const seenKey = (nodeId: string, url: string, ref: boolean): string | null => {
  const parsed = parseHttpUrl(url);
  return parsed ? `${ref ? 'ref' : 'any'} ${nodeId} ${linkKey(parsed)}` : null;
};

/**
 * When each node first cited each link, from the event log (oldest first).
 * Logged nodes carry their full content, so no replay is needed; a link
 * already present in a snapshot counts from its node's `createdAt`.
 */
export function linkFirstSeen(events: readonly GraphEvent[]): Map<string, number> {
  const seen = new Map<string, number>();
  const record = (node: Pick<GraphNode, 'id' | 'references' | 'summary' | 'detail'>, at: number) => {
    for (const { url, titled } of nodeLinks(node)) {
      for (const ref of titled === 2 ? [false, true] : [false]) {
        const key = seenKey(node.id, url.href, ref)!;
        if (!seen.has(key)) seen.set(key, at);
      }
    }
  };
  for (const event of events) {
    const at = Date.parse(event.timestamp);
    switch (event.type) {
      case 'snapshot':
        for (const node of Object.values(event.payload.graph.nodes)) record(node, Date.parse(node.createdAt));
        break;
      case 'node_added':
      case 'node_updated':
        record(event.payload.node, at);
        break;
      case 'status_changed': {
        const { hypothesisId: id, summary, detail, references } = event.payload;
        record({ id, ...(summary !== undefined ? { summary } : {}), ...(detail !== undefined ? { detail } : {}), ...(references ? { references } : {}) }, at);
        break;
      }
      case 'drafts_sent':
        for (const node of event.payload.nodes) record(node, at);
        break;
    }
  }
  return seen;
}

/** The earliest time any of `nodeIds` cited `url`; a node missing from the log counts from its `createdAt`. */
function addedAt(url: string, nodeIds: readonly string[], nodes: Readonly<Record<string, GraphNode>>, seen: ReadonlyMap<string, number>, ref: boolean): number {
  let min = Infinity;
  for (const id of nodeIds) {
    const key = seenKey(id, url, ref);
    const at = (key ? seen.get(key) : undefined) ?? Date.parse(nodes[id]?.createdAt ?? '');
    if (at < min) min = at;
  }
  return Number.isFinite(min) ? min : 0;
}

function updatedAt(nodeIds: readonly string[], nodes: Readonly<Record<string, GraphNode>>): number {
  return Math.max(0, ...nodeIds.map((id) => Date.parse(nodes[id]?.updatedAt ?? '') || 0));
}

/** Sorts newest or most first; equal values keep the incoming order. */
const descBy = <T>(items: readonly T[], value: (item: T) => number): T[] =>
  items.map((item) => ({ item, v: value(item) })).sort((a, b) => b.v - a.v).map(({ item }) => item);

/**
 * Links in `order`: most citing nodes, the link first cited most recently,
 * or the citing node updated most recently.
 */
export function sortCitedLinks(
  links: readonly CitedLink[],
  order: LinkSort,
  nodes: Readonly<Record<string, GraphNode>>,
  seen: ReadonlyMap<string, number>,
): CitedLink[] {
  if (order === 'cited') return descBy(links, (l) => l.nodeIds.length);
  if (order === 'added') return descBy(links, (l) => addedAt(l.url, l.nodeIds, nodes, seen, false));
  return descBy(links, (l) => updatedAt(l.nodeIds, nodes));
}

/**
 * A node's references in `order`. `added` is when the link entered this
 * node's references; `cited` and `updated` look at every node in `nodes`
 * citing the same link, as the Links list does.
 */
export function sortReferences(
  node: GraphNode,
  order: ReferenceSort,
  nodes: Readonly<Record<string, GraphNode>>,
  seen: ReadonlyMap<string, number>,
): NodeReference[] {
  const refs = node.references ?? [];
  if (order === 'written') return [...refs];
  if (order === 'added') return descBy(refs, (r) => addedAt(r.url, [node.id], nodes, seen, true));
  const byKey = new Map<string, CitedLink>();
  for (const link of collectCitedLinks(Object.values(nodes))) byKey.set(seenKey('', link.url, false)!, link);
  const citing = (r: NodeReference) => byKey.get(seenKey('', r.url, false) ?? '')?.nodeIds ?? [node.id];
  return order === 'cited' ? descBy(refs, (r) => citing(r).length) : descBy(refs, (r) => updatedAt(citing(r), nodes));
}
