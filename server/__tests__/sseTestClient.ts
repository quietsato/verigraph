import http, { type IncomingHttpHeaders, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GraphEvent } from '../../src/domain/events.ts';

/** Minimal SSE client over `node:http` for tests. */

export interface SseFrame {
  id?: string;
  event?: string;
  data?: string;
  /** Comment lines (`: ...`). */
  comments: string[];
  retry?: number;
}

export function parseSseFrames(text: string): SseFrame[] {
  return text
    .split('\n\n')
    .filter((block) => block.length > 0)
    .map((block) => {
      const frame: SseFrame = { comments: [] };
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) {
          frame.comments.push(line.slice(1).trim());
          continue;
        }
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'id') frame.id = value;
        else if (field === 'event') frame.event = value;
        else if (field === 'data') frame.data = frame.data === undefined ? value : `${frame.data}\n${value}`;
        else if (field === 'retry') frame.retry = Number(value);
      }
      return frame;
    });
}

export interface SseConnection {
  status: number;
  headers: IncomingHttpHeaders;
  /** Complete frames received so far. */
  frames: () => SseFrame[];
  /** Graph events received so far (frames with `data`). */
  events: () => GraphEvent[];
  /** Resolves once at least `count` graph events have arrived. */
  waitForEvents: (count: number, timeoutMs?: number) => Promise<GraphEvent[]>;
  close: () => void;
}

export function connectSse(baseUrl: string, path = '/api/events', headers: Record<string, string> = {}): Promise<SseConnection> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}${path}`, { headers: { Accept: 'text/event-stream', ...headers } }, (res) => {
      res.setEncoding('utf8');
      let buffer = '';
      const waiters = new Set<() => void>();
      res.on('data', (chunk: string) => {
        buffer += chunk;
        for (const w of [...waiters]) w();
      });
      res.on('error', () => {});

      const frames = () => parseSseFrames(buffer.slice(0, buffer.lastIndexOf('\n\n') + 2));
      const events = () =>
        frames()
          .filter((f) => f.data !== undefined)
          .map((f) => JSON.parse(f.data!) as GraphEvent);

      resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        frames,
        events,
        waitForEvents: (count, timeoutMs = 2000) =>
          new Promise((done, fail) => {
            const check = () => {
              const got = events();
              if (got.length >= count) {
                waiters.delete(check);
                clearTimeout(timer);
                done(got);
              }
            };
            const timer = setTimeout(() => {
              waiters.delete(check);
              fail(new Error(`Timed out waiting for ${count} events; got ${events().length}`));
            }, timeoutMs);
            waiters.add(check);
            check();
          }),
        close: () => req.destroy(),
      });
    });
    req.on('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
    });
  });
}

export async function listen(handler: RequestListener): Promise<{ server: Server; baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Polls `predicate` until it holds (for server-side effects of client actions). */
export async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Logs in with the agent view password as another machine would and returns the `Cookie` header to send next, or the refusal. */
export async function agentLogin(baseUrl: string, password: string, headers: Record<string, string> = {}): Promise<{ cookie?: string; res: Response }> {
  const res = await fetch(`${baseUrl}/api/agent-login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ password }) });
  const set = res.headers.get('set-cookie');
  return { res, ...(set ? { cookie: set.split(';')[0] } : {}) };
}
