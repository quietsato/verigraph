import type { NodeReference } from '../domain/types';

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

/** Favicon service used when a reference has no explicit `faviconUrl`. */
export const FAVICON_SERVICE = 'https://www.google.com/s2/favicons';

/**
 * Favicon to show for a reference. An explicit http(s) `faviconUrl` wins;
 * otherwise one is derived from the URL host. Null when neither is usable,
 * in which case the UI shows a generic globe icon.
 */
export function resolveFaviconUrl(ref: Pick<NodeReference, 'url' | 'faviconUrl'>): string | null {
  const explicit = parseHttpUrl(ref.faviconUrl);
  if (explicit) return explicit.href;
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
