import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GraphEvent } from '../src/domain/events.ts';
import type { GraphStore } from '../src/domain/graphStore.ts';

/**
 * Fans `GraphStore` events out to Server-Sent Events clients.
 *
 * The broker only reads from the store (`createSnapshotEvent`, `subscribe`);
 * it never mutates the graph. Recent events are kept in a bounded replay
 * buffer so a reconnecting client can catch up from its `Last-Event-ID`
 * instead of receiving a full snapshot.
 */

export interface SseBrokerOptions {
  /** Events kept for `Last-Event-ID` replay. */
  replayLimit?: number;
  /** Interval between `: keep-alive` comments. */
  heartbeatMs?: number;
  /** Reconnect delay advertised to clients via `retry:`. */
  retryMs?: number;
}

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const;

const HEARTBEAT_FRAME = ': keep-alive\n\n';
const SNAPSHOT_ID = /^snapshot@(\d+)$/;

/** Serialises an event into one SSE frame (terminated by a blank line). */
export function formatSseFrame(event: GraphEvent): string {
  // JSON.stringify never emits raw newlines, so `data:` stays on one line.
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** `Last-Event-ID` header, falling back to the `?lastEventId=` query param. */
export function readLastEventId(req: IncomingMessage): string | null {
  const header = req.headers['last-event-id'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  if (fromHeader) return fromHeader.trim() || null;
  const url = new URL(req.url ?? '/', 'http://localhost');
  return url.searchParams.get('lastEventId')?.trim() || null;
}

export class SseBroker {
  readonly #store: GraphStore;
  readonly #clients = new Set<ServerResponse>();
  readonly #buffer: GraphEvent[] = [];
  readonly #replayLimit: number;
  readonly #heartbeatMs: number;
  readonly #retryMs: number;
  readonly #unsubscribe: () => void;
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #disposed = false;

  constructor(store: GraphStore, options: SseBrokerOptions = {}) {
    this.#store = store;
    this.#replayLimit = options.replayLimit ?? 200;
    this.#heartbeatMs = options.heartbeatMs ?? 15_000;
    this.#retryMs = options.retryMs ?? 1_500;
    this.#unsubscribe = store.subscribe((event) => this.#publish(event));
  }

  getClientCount(): number {
    return this.#clients.size;
  }

  handleStreamRequest(req: IncomingMessage, res: ServerResponse): void {
    if (this.#disposed) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('SSE broker disposed\n');
      return;
    }

    res.writeHead(200, SSE_HEADERS);
    res.flushHeaders();
    req.socket.setKeepAlive?.(true);
    req.socket.setNoDelay?.(true);

    let frames = `retry: ${this.#retryMs}\n\n`;
    const missed = this.#eventsAfter(readLastEventId(req));
    if (missed) {
      for (const event of missed) frames += formatSseFrame(event);
    } else {
      frames += formatSseFrame(this.#store.createSnapshotEvent());
    }
    res.write(frames);

    this.#clients.add(res);
    this.#ensureHeartbeat();

    const remove = () => this.#removeClient(res);
    req.once('close', remove);
    res.once('close', remove);
    res.once('error', remove);
  }

  /** Unsubscribes from the store, stops the heartbeat and ends every stream. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#unsubscribe();
    this.#stopHeartbeat();
    for (const res of this.#clients) {
      if (!res.writableEnded) res.end();
    }
    this.#clients.clear();
    this.#buffer.length = 0;
  }

  /**
   * Events a client that last saw `lastEventId` has missed, or null when the
   * id is unknown (or too old for the buffer) and a snapshot is needed.
   */
  #eventsAfter(lastEventId: string | null): GraphEvent[] | null {
    if (!lastEventId) return null;

    const index = this.#buffer.findIndex((e) => e.id === lastEventId);
    if (index >= 0) return this.#buffer.slice(index + 1);

    // A snapshot produced for an earlier connection is not in the buffer,
    // but its seq tells us exactly where the client stands.
    const match = SNAPSHOT_ID.exec(lastEventId);
    if (!match) return null;
    const seq = Number(match[1]);
    if (seq > this.#store.seq) return null;
    if (seq === this.#store.seq) return [];
    const first = this.#buffer.findIndex((e) => e.seq === seq + 1);
    return first >= 0 ? this.#buffer.slice(first) : null;
  }

  #publish(event: GraphEvent): void {
    this.#buffer.push(event);
    if (this.#buffer.length > this.#replayLimit) this.#buffer.splice(0, this.#buffer.length - this.#replayLimit);
    this.#broadcast(formatSseFrame(event));
  }

  #broadcast(frame: string): void {
    for (const res of this.#clients) {
      if (res.writableEnded || res.destroyed) {
        this.#removeClient(res);
        continue;
      }
      try {
        res.write(frame);
      } catch {
        this.#removeClient(res);
      }
    }
  }

  #removeClient(res: ServerResponse): void {
    if (!this.#clients.delete(res)) return;
    if (this.#clients.size === 0) this.#stopHeartbeat();
  }

  #ensureHeartbeat(): void {
    if (this.#heartbeat || this.#heartbeatMs <= 0) return;
    this.#heartbeat = setInterval(() => this.#broadcast(HEARTBEAT_FRAME), this.#heartbeatMs);
    this.#heartbeat.unref();
  }

  #stopHeartbeat(): void {
    if (!this.#heartbeat) return;
    clearInterval(this.#heartbeat);
    this.#heartbeat = null;
  }
}
