import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphEvent } from '../src/domain/events.ts';
import type { PrGateConfig } from '../src/domain/prGate.ts';
import type { Timestamp } from '../src/domain/types.ts';
import type { ActorMeta, Assignee, InvestigationStatus } from '../src/domain/workspace.ts';
import { noteLostWrite } from './diskSpace.ts';
import { errorMessage } from './errorMessage.ts';

/**
 * A change to a project or an investigation itself, as opposed to its graph.
 * `state.json` keeps only the current state, so this is what tells who
 * archived what and when, and how the assignee moved. Each update event
 * carries only the fields it changed; `assignee: null` means it was cleared.
 */
export type WorkspaceEvent = { at: Timestamp; projectId: string; actor?: ActorMeta } & (
  | { type: 'project_created'; name: string }
  | { type: 'project_updated'; name?: string; description?: string; archived?: boolean; prGate?: PrGateConfig; structureDiff?: boolean; kpiWatchInvestigation?: string | null; kpiWatchLaunch?: string | null }
  | { type: 'investigation_created'; investigationId: string; title: string }
  | {
      type: 'investigation_updated';
      investigationId: string;
      title?: string;
      status?: InvestigationStatus;
      assignee?: Assignee | null;
      labels?: readonly string[];
    }
);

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
 *
 * Logs are never removed: an investigation id that has a log stays taken, so
 * a new investigation never inherits an old one's history or links.
 */
export interface EventLog {
  append(projectId: string, investigationId: string, event: GraphEvent): void;
  /** Logged events, oldest first; empty when there are none. */
  read(projectId: string, investigationId: string): GraphEvent[];
  /** Whether anything was ever logged under this id. */
  has(projectId: string, investigationId: string): boolean;
  /** Logs a project or investigation change to the one workspace log. Never throws. */
  appendWorkspace(event: WorkspaceEvent): void;
  /** Every logged workspace event, oldest first. */
  readWorkspace(): WorkspaceEvent[];
}

export interface FileEventLogOptions {
  /** Usually `$VERIGRAPH_DATA_DIR/events`. */
  dir: string;
  log?: (message: string) => void;
}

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

  // A file beside the project folders; its name cannot clash with a project folder.
  get #workspaceFile(): string {
    return path.join(this.#dir, '_workspace.jsonl');
  }

  #appendLine(file: string, value: unknown, what: string): void {
    try {
      // ponytail: one synchronous append per event keeps order trivially; batch per commit if writes get slow.
      mkdirSync(path.dirname(file), { recursive: true });
      appendFileSync(file, `${JSON.stringify(value)}\n`, 'utf8');
    } catch (error) {
      noteLostWrite();
      this.#log(`could not log ${what} to ${file}: ${errorMessage(error)}`);
    }
  }

  #readLines<T>(file: string): T[] {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const values: T[] = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        values.push(JSON.parse(line) as T);
      } catch {
        // A crash mid-append leaves at most one torn line; the rest still reads.
      }
    }
    return values;
  }

  append(projectId: string, investigationId: string, event: GraphEvent): void {
    this.#appendLine(this.#file(projectId, investigationId), event, `event ${event.id}`);
  }

  read(projectId: string, investigationId: string): GraphEvent[] {
    return this.#readLines<GraphEvent>(this.#file(projectId, investigationId));
  }

  appendWorkspace(event: WorkspaceEvent): void {
    this.#appendLine(this.#workspaceFile, event, event.type);
  }

  readWorkspace(): WorkspaceEvent[] {
    return this.#readLines<WorkspaceEvent>(this.#workspaceFile);
  }

  has(projectId: string, investigationId: string): boolean {
    return existsSync(this.#file(projectId, investigationId));
  }
}

/** Keeps the log in memory only. The default for `WorkspaceRegistry`, so tests never touch disk. */
export class MemoryEventLog implements EventLog {
  readonly #logs = new Map<string, GraphEvent[]>();
  readonly #workspace: WorkspaceEvent[] = [];

  append(projectId: string, investigationId: string, event: GraphEvent): void {
    const key = `${projectId}/${investigationId}`;
    const events = this.#logs.get(key) ?? [];
    events.push(structuredClone(event));
    this.#logs.set(key, events);
  }

  read(projectId: string, investigationId: string): GraphEvent[] {
    return structuredClone(this.#logs.get(`${projectId}/${investigationId}`) ?? []);
  }

  has(projectId: string, investigationId: string): boolean {
    return this.#logs.has(`${projectId}/${investigationId}`);
  }

  appendWorkspace(event: WorkspaceEvent): void {
    this.#workspace.push(structuredClone(event));
  }

  readWorkspace(): WorkspaceEvent[] {
    return structuredClone(this.#workspace);
  }
}
