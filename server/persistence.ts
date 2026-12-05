import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HypothesisGraph, Timestamp } from '../src/domain/types.ts';
import {
  INVESTIGATION_STATUSES,
  isValidWorkspaceId,
  type InvestigationMeta,
  type ProjectMeta,
} from '../src/domain/workspace.ts';
import { upgradePersistedState } from './migrations/index.ts';

/**
 * Disk persistence for the whole workspace: every project, investigation and
 * graph lives in one JSON document. Writes are coalesced and atomic (temp
 * file + rename), so a crash mid-write never leaves a truncated state file.
 *
 * Graph integrity is checked later, when `WorkspaceRegistry` rebuilds each
 * `GraphStore`; this module only checks the document's shape.
 */

export const PERSISTED_SCHEMA_VERSION = 3;
export const SAVE_DEBOUNCE_MS = 200;

export interface PersistedInvestigation {
  meta: InvestigationMeta;
  graph: HypothesisGraph;
  /** Seq of the last emitted event, so seq stays monotonic across restarts. */
  seq: number;
  isDemo?: boolean;
  /** Demo playback position; only meaningful when `isDemo`. */
  scenario?: { completedSteps: number };
}

export interface PersistedWorkspaceState {
  schemaVersion: typeof PERSISTED_SCHEMA_VERSION;
  savedAt: Timestamp;
  projects: ProjectMeta[];
  investigations: PersistedInvestigation[];
}

export interface WorkspacePersistence {
  /** Saved state, or null when there is none (or it cannot be used). */
  load(): PersistedWorkspaceState | null;
  /** Requests a save; `stateProvider` is read when the save actually runs. */
  scheduleSave(stateProvider: () => PersistedWorkspaceState): void;
  /** Runs any pending save and waits for in-flight writes. */
  flush(): Promise<void>;
  saveSync(state: PersistedWorkspaceState): void;
}

/** `$VERIGRAPH_DATA_DIR`, or `~/.verigraph`. */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.VERIGRAPH_DATA_DIR?.trim();
  return dir ? dir : path.join(os.homedir(), '.verigraph');
}

/** `$VERIGRAPH_DATA_DIR/state.json`, or `~/.verigraph/state.json`. */
export function resolveDataFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveDataDir(env), 'state.json');
}

// ── Shape validation ─────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

function isProjectMeta(value: unknown): value is ProjectMeta {
  return (
    isRecord(value) &&
    isValidWorkspaceId(value.id) &&
    isString(value.name) &&
    (value.description === undefined || isString(value.description)) &&
    isString(value.createdAt) &&
    isString(value.updatedAt)
  );
}

function isInvestigationMeta(value: unknown): value is InvestigationMeta {
  return (
    isRecord(value) &&
    isValidWorkspaceId(value.id) &&
    isValidWorkspaceId(value.projectId) &&
    isString(value.title) &&
    (INVESTIGATION_STATUSES as readonly unknown[]).includes(value.status) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    (value.updatedWhileArchivedAt === undefined || isString(value.updatedWhileArchivedAt))
  );
}

function isGraphShape(value: unknown): value is HypothesisGraph {
  return (
    isRecord(value) &&
    isRecord(value.nodes) &&
    isRecord(value.edges) &&
    isRecord(value.memos) &&
    Number.isSafeInteger(value.version) &&
    (value.version as number) >= 0
  );
}

function isPersistedInvestigation(value: unknown): value is PersistedInvestigation {
  return (
    isRecord(value) &&
    isInvestigationMeta(value.meta) &&
    isGraphShape(value.graph) &&
    Number.isSafeInteger(value.seq) &&
    (value.seq as number) >= 0 &&
    (value.isDemo === undefined || typeof value.isDemo === 'boolean') &&
    (value.scenario === undefined ||
      (isRecord(value.scenario) && Number.isSafeInteger(value.scenario.completedSteps)))
  );
}

/**
 * Checks the document's shape and returns the reason it is unusable, or
 * null when it is fine. Individual malformed entries make the whole
 * document invalid so a partial load never silently drops data that a
 * later save would then overwrite.
 */
export function describePersistedStateProblem(value: unknown): string | null {
  if (!isRecord(value)) return 'state must be a JSON object';
  if (value.schemaVersion !== PERSISTED_SCHEMA_VERSION) {
    return `unsupported schemaVersion ${JSON.stringify(value.schemaVersion)}`;
  }
  if (!isString(value.savedAt)) return 'savedAt must be a string';
  if (!Array.isArray(value.projects)) return 'projects must be an array';
  if (!Array.isArray(value.investigations)) return 'investigations must be an array';
  const badProject = value.projects.findIndex((p) => !isProjectMeta(p));
  if (badProject >= 0) return `projects[${badProject}] is malformed`;
  const badInvestigation = value.investigations.findIndex((i) => !isPersistedInvestigation(i));
  if (badInvestigation >= 0) return `investigations[${badInvestigation}] is malformed`;
  return null;
}

export function isPersistedWorkspaceState(value: unknown): value is PersistedWorkspaceState {
  return describePersistedStateProblem(value) === null;
}

// ── File persistence ─────────────────────────────────────────────────────

export interface FileWorkspacePersistenceOptions {
  /** Defaults to `resolveDataFilePath()`. */
  filePath?: string;
  debounceMs?: number;
  log?: (message: string) => void;
}

const tempPathFor = (filePath: string): string =>
  `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 10)}`;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class FileWorkspacePersistence implements WorkspacePersistence {
  readonly filePath: string;
  readonly #debounceMs: number;
  readonly #log: (message: string) => void;
  #pending: (() => PersistedWorkspaceState) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** Serialises writes so an older state can never land after a newer one. */
  #writing: Promise<void> = Promise.resolve();
  /** Set when an existing file could neither be read nor moved aside, so saving would overwrite it. */
  #writesDisabled = false;

  constructor(options: FileWorkspacePersistenceOptions = {}) {
    this.filePath = options.filePath ?? resolveDataFilePath();
    this.#debounceMs = options.debounceMs ?? SAVE_DEBOUNCE_MS;
    this.#log = options.log ?? ((message) => console.warn(`[verigraph] ${message}`));
  }

  load(): PersistedWorkspaceState | null {
    let text: string;
    try {
      text = readFileSync(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      this.#disableWrites(`could not read ${this.filePath}: ${errorMessage(error)}`);
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      this.#setAside(`invalid JSON (${errorMessage(error)})`);
      return null;
    }
    const upgraded = upgradePersistedState(parsed);
    const problem = describePersistedStateProblem(upgraded);
    if (problem) {
      this.#setAside(problem);
      return null;
    }
    return upgraded as PersistedWorkspaceState;
  }

  /**
   * Moves an unusable state file out of the way instead of letting the next
   * save overwrite it. A file from a newer version, for example, is kept and
   * can be read again by that version.
   */
  #setAside(reason: string): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = `${this.filePath}.unusable-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      renameSync(this.filePath, backup);
      this.#log(`ignoring ${this.filePath}: ${reason}; moved it to ${backup}`);
    } catch (error) {
      this.#disableWrites(`ignoring ${this.filePath}: ${reason}; could not move it aside (${errorMessage(error)})`);
    }
  }

  #disableWrites(message: string): void {
    this.#writesDisabled = true;
    this.#log(`${message}; not saving, so the file is not overwritten`);
  }

  /**
   * Coalesces saves: the first request arms a timer, later ones within the
   * window only replace the provider, so a burst of writes costs one save
   * at most `debounceMs` after the first.
   */
  scheduleSave(stateProvider: () => PersistedWorkspaceState): void {
    if (this.#writesDisabled) return;
    this.#pending = stateProvider;
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#writePending();
    }, this.#debounceMs);
    this.#timer.unref();
  }

  async flush(): Promise<void> {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    await this.#writePending();
  }

  /** Synchronous atomic write, e.g. from a process `exit` handler. */
  saveSync(state: PersistedWorkspaceState): void {
    if (this.#writesDisabled) return;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#pending = null;
    const tmp = tempPathFor(this.filePath);
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      writeFileSync(tmp, serialise(state), 'utf8');
      renameSync(tmp, this.filePath);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
  }

  #writePending(): Promise<void> {
    const provider = this.#pending;
    this.#pending = null;
    if (provider) {
      this.#writing = this.#writing.then(async () => {
        try {
          await this.#writeAtomic(provider());
        } catch (error) {
          this.#log(`could not save ${this.filePath}: ${errorMessage(error)}`);
        }
      });
    }
    return this.#writing;
  }

  async #writeAtomic(state: PersistedWorkspaceState): Promise<void> {
    const tmp = tempPathFor(this.filePath);
    try {
      await mkdir(path.dirname(this.filePath), { recursive: true });
      await writeFile(tmp, serialise(state), 'utf8');
      await rename(tmp, this.filePath);
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
  }
}

function serialise(state: PersistedWorkspaceState): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

// ── In-memory persistence ────────────────────────────────────────────────

/**
 * Keeps the "saved" state in memory only. The default for
 * `WorkspaceRegistry`, so tests never touch `~/.verigraph`. A second
 * registry built on the same instance sees what the first one saved.
 */
export class MemoryWorkspacePersistence implements WorkspacePersistence {
  #saved: PersistedWorkspaceState | null;
  #pending: (() => PersistedWorkspaceState) | null = null;

  constructor(initialState: PersistedWorkspaceState | null = null) {
    this.#saved = initialState ? structuredClone(initialState) : null;
  }

  load(): PersistedWorkspaceState | null {
    this.#materialise();
    return this.#saved ? structuredClone(this.#saved) : null;
  }

  scheduleSave(stateProvider: () => PersistedWorkspaceState): void {
    this.#pending = stateProvider;
  }

  async flush(): Promise<void> {
    this.#materialise();
  }

  saveSync(state: PersistedWorkspaceState): void {
    this.#pending = null;
    this.#saved = structuredClone(state);
  }

  #materialise(): void {
    if (!this.#pending) return;
    const provider = this.#pending;
    this.#pending = null;
    this.#saved = structuredClone(provider());
  }
}
