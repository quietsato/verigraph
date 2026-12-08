import { describe, expect, it } from 'vitest';
import {
  FAVICON_SERVICE,
  collectCitedLinks,
  describeReferenceUrl,
  linkFirstSeen,
  parseHttpUrl,
  resolveFaviconUrl,
  sortCitedLinks,
  sortReferences,
} from '../references.ts';
import type { GraphEvent } from '../../domain/events.ts';
import type { GraphNode } from '../../domain/types.ts';

describe('resolveFaviconUrl', () => {
  it('derives a favicon from the URL hostname', () => {
    expect(resolveFaviconUrl({ url: 'https://www.postgresql.org/docs/current/monitoring-stats.html#X' })).toBe(
      `${FAVICON_SERVICE}?domain=www.postgresql.org&sz=32`,
    );
  });

  it('uses the hostname only, without port, credentials, path or query', () => {
    expect(resolveFaviconUrl({ url: 'http://user:pw@grafana.internal:3000/d/abc?from=now-1h' })).toBe(
      `${FAVICON_SERVICE}?domain=grafana.internal&sz=32`,
    );
  });

  it('returns null when the URL is not a valid http(s) URL', () => {
    expect(resolveFaviconUrl({ url: 'javascript:alert(1)' })).toBeNull();
    expect(resolveFaviconUrl({ url: 'not a url' })).toBeNull();
    expect(resolveFaviconUrl({ url: 'data:text/html,hi' })).toBeNull();
  });
});

describe('describeReferenceUrl', () => {
  it('shows host and path without query or fragment', () => {
    expect(
      describeReferenceUrl('https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW'),
    ).toBe('www.postgresql.org/docs/current/monitoring-stats.html');
    expect(describeReferenceUrl('https://status.stripe.com/')).toBe('status.stripe.com');
    expect(describeReferenceUrl('http://grafana.internal:3000/d/abc/?from=1')).toBe('grafana.internal:3000/d/abc');
  });

  it('returns unparsable values unchanged', () => {
    expect(describeReferenceUrl('nope')).toBe('nope');
  });
});

describe('parseHttpUrl', () => {
  it('admits only http(s)', () => {
    expect(parseHttpUrl('https://example.com')?.hostname).toBe('example.com');
    expect(parseHttpUrl('javascript:alert(1)')).toBeNull();
    expect(parseHttpUrl(undefined)).toBeNull();
  });
});

describe('collectCitedLinks', () => {
  const node = (id: string, extra: Partial<GraphNode>) =>
    ({ id, kind: 'evidence', title: id, createdAt: '', updatedAt: '', ...extra }) as GraphNode;

  it('merges references and body links by URL, keeping the reference title', () => {
    const links = collectCitedLinks([
      node('E1', { detail: 'See [the docs](https://example.com/a/#x) and https://other.test/p' }),
      node('E2', { references: [{ title: 'Doc A', url: 'https://example.com/a' }] }),
    ]);
    expect(links).toEqual([
      { url: 'https://example.com/a/#x', title: 'Doc A', nodeIds: ['E1', 'E2'], fromReferences: true },
      { url: 'https://other.test/p', title: 'https://other.test/p', nodeIds: ['E1'], fromReferences: false },
    ]);
  });

  it('skips images, code blocks, non-http links and repeat mentions in one node', () => {
    const links = collectCitedLinks([
      node('E1', {
        summary: 'https://a.test/x',
        detail: '![s](https://img.test/s.png)\n\n```\nhttps://code.test/\n```\n\n[m](mailto:x@y.z) https://a.test/x',
      }),
    ]);
    expect(links).toEqual([{ url: 'https://a.test/x', title: 'https://a.test/x', nodeIds: ['E1'], fromReferences: false }]);
  });
});

describe('sorting links and references', () => {
  const A = 'https://a.test/x';
  const B = 'https://b.test/y';
  const C = 'https://c.test/z';
  const ref = (url: string) => ({ title: url, url });
  const node = (id: string, createdAt: string, updatedAt: string, extra: Partial<GraphNode> = {}) =>
    ({ id, kind: 'evidence', title: id, createdAt, updatedAt, ...extra }) as GraphNode;
  // E1 is old but got C added late; E2 is newer and cites A and B.
  const e1 = node('E1', '2026-01-01T00:00:00Z', '2026-01-05T00:00:00Z', { references: [ref(A), ref(C)] });
  const e2 = node('E2', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z', { references: [ref(B), ref(A)] });
  const nodes = { E1: e1, E2: e2 };
  const event = (seq: number, type: GraphEvent['type'], timestamp: string, payload: unknown) =>
    ({ id: `ev${seq}`, seq, type, timestamp, version: seq, payload }) as GraphEvent;
  const events = [
    event(1, 'node_added', '2026-01-01T00:00:00Z', { node: { ...e1, references: [ref(A)] } }),
    event(2, 'node_added', '2026-01-02T00:00:00Z', { node: e2 }),
    event(3, 'node_updated', '2026-01-05T00:00:00Z', { nodeId: 'E1', patch: {}, node: e1 }),
  ];
  const seen = linkFirstSeen(events);
  const urls = (items: readonly { url: string }[]) => items.map((l) => l.url);

  it('orders Links by citations, first citation time and citing node update', () => {
    const links = collectCitedLinks([e1, e2]);
    expect(urls(sortCitedLinks(links, 'cited', nodes, seen))).toEqual([A, C, B]);
    expect(urls(sortCitedLinks(links, 'added', nodes, seen))).toEqual([C, B, A]);
    expect(urls(sortCitedLinks(links, 'updated', nodes, seen))).toEqual([A, C, B]);
  });

  it('falls back to the citing node creation time without a log', () => {
    const links = collectCitedLinks([e1, e2]);
    expect(urls(sortCitedLinks(links, 'added', nodes, new Map()))).toEqual([B, A, C]);
  });

  it('orders a node\'s references as written or by the same keys', () => {
    expect(urls(sortReferences(e1, 'written', nodes, seen))).toEqual([A, C]);
    expect(urls(sortReferences(e1, 'added', nodes, seen))).toEqual([C, A]);
    expect(urls(sortReferences(e2, 'cited', nodes, seen))).toEqual([A, B]);
    expect(urls(sortReferences(e2, 'updated', nodes, seen))).toEqual([A, B]);
  });

  it('counts when a link entered references, not when the body first mentioned it', () => {
    const body = node('E3', '2026-01-01T00:00:00Z', '2026-01-03T00:00:00Z', { detail: `see ${B}`, references: [ref(A), ref(B)] });
    const log = [
      event(1, 'node_added', '2026-01-01T00:00:00Z', { node: { ...body, references: [ref(A)] } }),
      event(2, 'node_updated', '2026-01-03T00:00:00Z', { nodeId: 'E3', patch: {}, node: body }),
    ];
    expect(urls(sortReferences(body, 'added', { E3: body }, linkFirstSeen(log)))).toEqual([B, A]);
  });
});
