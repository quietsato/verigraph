import { describe, expect, it } from 'vitest';
import { FAVICON_SERVICE, describeReferenceUrl, parseHttpUrl, resolveFaviconUrl } from '../references.ts';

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
