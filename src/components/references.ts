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

function inlineText(inlines: readonly Inline[]): string {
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

/**
 * Every http(s) link the nodes cite, from `references` and from links in the
 * Markdown of `summary` and `detail`. Links in code blocks and images are not
 * citations and are skipped. A URL cited by several nodes appears once; a
 * `references` title wins over link text, which wins over the bare URL.
 * Ordered by how many nodes cite the link, then by first appearance.
 */
export function collectCitedLinks(nodes: readonly GraphNode[]): CitedLink[] {
  const byKey = new Map<string, CitedLink & { titled: 0 | 1 | 2 }>();
  const add = (raw: string, title: string, titled: 0 | 1 | 2, nodeId: string) => {
    const url = parseHttpUrl(raw);
    if (!url) return;
    const key = linkKey(url);
    const entry = byKey.get(key) ?? { url: url.href, title: raw, nodeIds: [], fromReferences: false, titled: 0 };
    if (titled === 2) entry.fromReferences = true;
    if (titled > entry.titled && title.trim()) Object.assign(entry, { title: title.trim(), titled });
    if (!entry.nodeIds.includes(nodeId)) entry.nodeIds.push(nodeId);
    byKey.set(key, entry);
  };
  for (const node of nodes) {
    for (const ref of node.references ?? []) add(ref.url, ref.title, 2, node.id);
    const found: { href: string; label: string }[] = [];
    for (const text of [node.summary, node.detail]) if (text) blockLinks(parseMarkdown(text), found);
    for (const { href, label } of found) add(href, label === href ? '' : label, 1, node.id);
  }
  return [...byKey.values()]
    .map(({ titled: _, ...link }) => link)
    .sort((a, b) => b.nodeIds.length - a.nodeIds.length);
}
