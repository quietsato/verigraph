import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { GraphEvent } from '../src/domain/events.ts';

/**
 * Every `GraphEvent` of every investigation, kept beside `state.json` as one
 * JSON Lines file per investigation: `<dir>/<projectId>/<investigationId>.jsonl`.
 *
 * `state.json` holds only the current graph, and `SseBroker` keeps only the
 * last few events in memory, so this log is the one place where past states
 * (an answered request, a replaced detail, a reset graph) survive. Events are
 * written as emitted, full node included, so reading the log back replays
 * through the same reducer as the live stream.
 *
 * Logging must never fail a graph write: an append error is logged and the
 * write goes on. A seq jump in the log means events were not logged, e.g.
 * those made before this log existed.
 */
export interface EventLog {
  append(projectId: string, investigationId: string, event: GraphEvent): void;
  /** Logged events, oldest first; empty when there are none. */
  read(projectId: string, investigationId: string): GraphEvent[];
  /** Drops one investigation's log, or the whole project's when `investigationId` is omitted. */
  remove(projectId: string, investigationId?: string): void;
}

export interface FileEventLogOptions {
  /** Usually `$VERIGRAPH_DATA_DIR/events`. */
  dir: string;
  log?: (message: string) => void;
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class FileEventLog implements EventLog {
  readonly #dir: string;
  readonly #log: (message: string) => void;

  constructor(options: FileEventLogOptions) {
    this.#dir = options.dir;
    this.#log = options.log ?? ((message) => console.warn(`[verigraph] ${message}`));
  }

  // Project and investigation ids are validated workspace ids ([a-z0-9_-]),
  // so they are safe as path segments.
  #file(projectId: string, investigationId: string): string {
    return path.join(this.#dir, projectId, `${investigationId}.jsonl`);
  }

  append(projectId: string, investigationId: string, event: GraphEvent): void {
    const file = this.#file(projectId, investigationId);
    try {
      // ponytail: one synchronous append per event keeps order trivially; batch per commit if writes get slow.
      mkdirSync(path.dirname(file), { recursive: true });
      appendFileSync(file, `${JSON.stringify(event)}\n`, 'utf8');
    } catch (error) {
      this.#log(`could not log event ${event.id} to ${file}: ${errorMessage(error)}`);
    }
  }

  read(projectId: string, investigationId: string): GraphEvent[] {
    let text: string;
    try {
      text = readFileSync(this.#file(projectId, investigationId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const events: GraphEvent[] = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        events.push(JSON.parse(line) as GraphEvent);
      } catch {
        // A crash mid-append leaves at most one torn line; the rest still reads.
      }
    }
    return events;
  }

  remove(projectId: string, investigationId?: string): void {
    const target = investigationId === undefined ? path.join(this.#dir, projectId) : this.#file(projectId, investigationId);
    try {
      rmSync(target, { recursive: true, force: true });
    } catch (error) {
      this.#log(`could not remove event log ${target}: ${errorMessage(error)}`);
    }
  }
}

/** Keeps the log in memory only. The default for `WorkspaceRegistry`, so tests never touch disk. */
export class MemoryEventLog implements EventLog {
  readonly #logs = new Map<string, GraphEvent[]>();

  append(projectId: string, investigationId: string, event: GraphEvent): void {
    const key = `${projectId}/${investigationId}`;
    const events = this.#logs.get(key) ?? [];
    events.push(structuredClone(event));
    this.#logs.set(key, events);
  }

  read(projectId: string, investigationId: string): GraphEvent[] {
    return structuredClone(this.#logs.get(`${projectId}/${investigationId}`) ?? []);
  }

  remove(projectId: string, investigationId?: string): void {
    for (const key of [...this.#logs.keys()]) {
      if (investigationId === undefined ? key.startsWith(`${projectId}/`) : key === `${projectId}/${investigationId}`) {
        this.#logs.delete(key);
      }
    }
  }
}
