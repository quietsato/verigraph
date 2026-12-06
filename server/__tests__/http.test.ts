import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { allowedHostNames, isAllowedHost, isLocalOrigin, isLoopbackRequest } from '../http.ts';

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

describe('isAllowedHost', () => {
  const names = ['localhost', '.localhost', 'example.local', 'box.example.test', '.lab.example.test'];

  it('accepts IP addresses and the allowed names', () => {
    for (const host of ['192.0.2.10:5174', '[2001:db8::1]:5174', '127.0.0.1', 'localhost:5174', 'verigraph.localhost:5174', 'example.local:5174', 'box.example.test', 'lab.example.test', 'a.lab.example.test']) {
      expect(isAllowedHost(req({ host }), names), host).toBe(true);
    }
  });

  it('rejects other names, lookalikes and a missing Host', () => {
    for (const host of ['evil.example:5174', 'localhost.evil.example', 'example.local.evil.example', 'xlab.example.test', '']) {
      expect(isAllowedHost(req({ host }), names), host).toBe(false);
    }
    expect(isAllowedHost(req({}), names)).toBe(false);
  });
});

describe('allowedHostNames', () => {
  it('adds the comma-separated names, lowercased', () => {
    const names = allowedHostNames(' Box.Example.Test, .lab.example.test ,');
    expect(names.slice(0, 2)).toEqual(['localhost', '.localhost']);
    expect(names[2]).toMatch(/\.local$/);
    expect(names.slice(3)).toEqual(['box.example.test', '.lab.example.test']);
  });
});

describe('isLoopbackRequest', () => {
  const from = (remoteAddress: string, headers: Record<string, string>) => ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;

  it('accepts a loopback socket addressed to a loopback name', () => {
    for (const host of ['127.0.0.1:5174', 'localhost:5174', '[::1]:5174', 'verigraph.localhost']) {
      expect(isLoopbackRequest(from('127.0.0.1', { host })), host).toBe(true);
    }
    expect(isLoopbackRequest(from('::ffff:127.0.0.1', { host: 'localhost' }))).toBe(true);
  });

  it('rejects other machines and proxies on this one', () => {
    expect(isLoopbackRequest(from('192.0.2.10', { host: 'localhost' }))).toBe(false);
    // A proxy that adds no headers still passes on the address other machines opened.
    expect(isLoopbackRequest(from('127.0.0.1', { host: '192.0.2.5:5173' }))).toBe(false);
    expect(isLoopbackRequest(from('127.0.0.1', { host: 'example.local:5173' }))).toBe(false);
    expect(isLoopbackRequest(from('127.0.0.1', { host: 'localhost', 'x-forwarded-for': '192.0.2.10' }))).toBe(false);
    expect(isLoopbackRequest(from('127.0.0.1', {}))).toBe(false);
  });
});
