import { describe, expect, it } from 'vitest';
import { FAVICON_SERVICE, collectCitedLinks, describeReferenceUrl, parseHttpUrl, resolveFaviconUrl } from '../references.ts';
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
