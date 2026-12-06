import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { hasLocalHost, isLocalOrigin } from '../http.ts';

const req = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

describe('isLocalOrigin', () => {
  it('lets a page write through the name it was opened under', () => {
    expect(isLocalOrigin(req({ host: '192.0.2.10:5174', origin: 'http://192.0.2.10:5174' }))).toBe(true);
    expect(isLocalOrigin(req({ host: 'example.local:5174', origin: 'http://example.local:5174' }))).toBe(true);
    expect(isLocalOrigin(req({ host: '[2001:db8::1]:5174', origin: 'http://[2001:db8::1]:5174' }))).toBe(true);
    expect(isLocalOrigin(req({ host: 'verigraph.localhost:5174', origin: 'http://verigraph.localhost:5174' }))).toBe(true);
    expect(isLocalOrigin(req({ host: '127.0.0.1:5174', origin: 'http://localhost:5173' }))).toBe(true);
  });

  it('rejects other sites, even on the same host or a lookalike name', () => {
    expect(isLocalOrigin(req({ host: '192.0.2.10:5174', origin: 'https://evil.example' }))).toBe(false);
    expect(isLocalOrigin(req({ host: '192.0.2.10:5174', origin: 'http://192.0.2.10:8080' }))).toBe(false);
    expect(isLocalOrigin(req({ host: 'example.local:5174', origin: 'http://localhost.evil.example' }))).toBe(false);
    expect(isLocalOrigin(req({ origin: 'http://192.0.2.10:5174' }))).toBe(false);
    expect(isLocalOrigin(req({ host: '192.0.2.10:5174', origin: 'null' }))).toBe(false);
  });

  it('lets clients without an Origin through', () => {
    expect(isLocalOrigin(req({ host: '192.0.2.10:5174' }))).toBe(true);
  });
});

describe('hasLocalHost', () => {
  it('accepts *.localhost and rejects other names', () => {
    expect(hasLocalHost(req({ host: 'verigraph.localhost:5174' }))).toBe(true);
    expect(hasLocalHost(req({ host: 'evil.example:5174' }))).toBe(false);
    expect(hasLocalHost(req({ host: 'localhost.evil.example' }))).toBe(false);
  });
});
