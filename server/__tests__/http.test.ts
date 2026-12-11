import http, { type IncomingMessage } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { allowedHostNames, httpTraffic, isAllowedHost, isLocalOrigin, isLoopbackRequest, sendJson } from '../http.ts';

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

  it('accepts a loopback socket under any name', () => {
    for (const host of ['127.0.0.1:5174', 'localhost:5174', '[::1]:5174', 'example.local:5174']) {
      expect(isLoopbackRequest(from('127.0.0.1', { host })), host).toBe(true);
    }
    expect(isLoopbackRequest(from('::ffff:127.0.0.1', { host: 'localhost' }))).toBe(true);
    expect(isLoopbackRequest(from('::1', { host: 'localhost' }))).toBe(true);
  });

  it('rejects other machines and proxies that name them', () => {
    expect(isLoopbackRequest(from('192.0.2.10', { host: 'localhost' }))).toBe(false);
    expect(isLoopbackRequest(from('127.0.0.1', { host: 'localhost', 'x-forwarded-for': '192.0.2.10' }))).toBe(false);
    expect(isLoopbackRequest(from('127.0.0.1', { host: 'localhost', forwarded: 'for=192.0.2.10' }))).toBe(false);
    expect(isLoopbackRequest(from('127.0.0.1', { host: 'localhost', via: '1.1 proxy' }))).toBe(false);
  });
});

describe('sendJson', () => {
  it('gzips a large body for a client that takes it and counts both sizes', async () => {
    const server = http.createServer((q, res) => sendJson(res, 200, { text: q.url === '/large' ? 'x'.repeat(5000) : 'x' }));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const get = (pathname: string) =>
      new Promise<{ encoding?: string; body: Buffer }>((resolve) =>
        http.get({ port, path: pathname, headers: { 'accept-encoding': 'gzip, deflate, br' } }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve({ encoding: res.headers['content-encoding'], body: Buffer.concat(chunks) }));
        }),
      );
    httpTraffic.raw = httpTraffic.sent = 0;
    const large = await get('/large');
    const small = await get('/small');
    server.close();
    expect(large.encoding).toBe('gzip');
    expect(JSON.parse(gunzipSync(large.body).toString()).text).toHaveLength(5000);
    expect(small.encoding).toBeUndefined();
    expect(httpTraffic.raw).toBe(5011 + 12);
    expect(httpTraffic.sent).toBe(large.body.length + 12);
  });
});
