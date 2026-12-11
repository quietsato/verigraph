import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HypothesisGraph, Timestamp } from '../src/domain/types.ts';
import {
  ASSIGNEE_LINKS,
  INVESTIGATION_STATUSES,
  isValidWorkspaceId,
  type HerdrSettings,
  type InvestigationMeta,
  type ProjectMeta,
} from '../src/domain/workspace.ts';
import {
  PRESET_REVIEW_KINDS,
  PROPOSAL_STATUSES,
  type Preset,
  type PresetExtraction,
  type PresetReview,
  type PresetSuggestion,
} from '../src/domain/presets.ts';
import { AGENT_DECISION_KINDS, AUDIT_FINDING_KINDS, type AuditFinding, type DecisionAudit } from '../src/domain/audit.ts';
import { QUICK_TASK_LIMIT, type QuickTask } from '../src/domain/quickTasks.ts';
import { JOURNEY_BODY_MAX, JOURNEY_LIMIT, JOURNEY_METRICS_MAX, JOURNEY_METRIC_NAME_MAX, JOURNEY_TITLE_MAX, type ProjectJourneys } from '../src/domain/journeys.ts';
import { upgradePersistedState } from './migrations/index.ts';
import { z } from 'zod';
import { errorMessage } from './errorMessage.ts';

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
  /** The user's presets; absent in files saved before presets existed. */
  presets?: PersistedPresets;
  /** The herdr servers the user turned on; absent means none. */
  herdr?: HerdrSettings;
  /** Per project, the repository a new herdr agent last started from; absent means none. */
  launchDirs?: Record<string, string>;
  /** What picks the model when the launch form says auto; absent means Haiku. */
  modelJudge?: 'haiku' | 'jev';
  /** Agent notification and read-aloud switches; absent means both on. */
  alerts?: { notifications: boolean; speech: boolean };
  /** The "Graph invariants (Beta)" switch; absent means on. */
  invariantsBeta?: boolean;
  /** Settings that change what the server does on its own, as the user saved them; absent ones take the defaults. */
  /** Checked setting by setting when loaded, see `savedBehavior`. */
  behavior?: Record<string, unknown>;
  /** The user's quick tasks; absent means none. */
  quickTasks?: QuickTask[];
  /** Each project's critical user journeys, by project id; absent means none. */
  journeys?: Record<string, ProjectJourneys>;
}

export interface PersistedPresets {
  items: Preset[];
  /** Highest `P<n>` ever handed out, so a deleted preset's id is never reused. */
  lastNumber: number;
  /** Absent in files saved before suggestions existed. */
  suggestions?: PresetSuggestion[];
  /** Highest `S<n>` ever handed out. */
  lastSuggestionNumber?: number;
  /** Absent in files saved before reviews existed. */
  reviews?: PresetReview[];
  /** Highest `R<n>` ever handed out. */
  lastReviewNumber?: number;
  /** Per project: the server's last extraction run. */
  extractions?: Record<string, PresetExtraction>;
  /** Per project: the user's extra instructions for extraction. */
  extractPrompts?: Record<string, string>;
  /** Per project: the last decision audit. */
  audits?: Record<string, DecisionAudit>;
  /** Audit findings the user has not dismissed. */
  findings?: AuditFinding[];
  /** Highest `F<n>` ever handed out. */
  lastFindingNumber?: number;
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

// Only checked, never used to rewrite the document: extra keys survive a load and the next save.
const workspaceId = z.string().refine(isValidWorkspaceId);
const count = z.int().min(0);

const ProjectMetaSchema = z.object({
  id: workspaceId,
  name: z.string(),
  description: z.string().optional(),
  archived: z.literal(true).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const PersistedInvestigationSchema = z.object({
  meta: z.object({
    id: workspaceId,
    projectId: workspaceId,
    title: z.string(),
    status: z.enum(INVESTIGATION_STATUSES),
    createdAt: z.string(),
    updatedAt: z.string(),
    updatedWhileArchivedAt: z.string().optional(),
    assignee: z.object({ conversationId: z.string(), linkedBy: z.enum(ASSIGNEE_LINKS) }).optional(),
    stopped: z
      .object({
        at: z.string(),
        terminated: z.object({ conversationId: z.string(), target: z.string(), cwd: z.string(), repoRoot: z.string() }).optional(),
      })
      .optional(),
    stewardOptOut: z.literal(true).optional(),
    labels: z.array(z.string()).optional(),
  }),
  graph: z.object({
    nodes: z.record(z.string(), z.unknown()),
    edges: z.record(z.string(), z.unknown()),
    memos: z.record(z.string(), z.unknown()),
    version: count,
  }),
  seq: count,
  isDemo: z.boolean().optional(),
  scenario: z.object({ completedSteps: z.int() }).optional(),
});

const PresetSchema = z.object({
  id: z.string().regex(/^P\d+$/),
  text: z.string(),
  when: z.string(),
  projects: z.array(z.string()),
  enabled: z.boolean(),
  archivedAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const PresetSuggestionSchema = z.object({
  id: z.string().regex(/^S\d+$/),
  text: z.string(),
  when: z.string(),
  projects: z.array(z.string()),
  rationale: z.string(),
  source: z.object({ projectId: z.string(), investigationId: z.string(), nodeIds: z.array(z.string()) }),
  status: z.enum(PROPOSAL_STATUSES),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const PresetReviewSchema = z.object({
  id: z.string().regex(/^R\d+$/),
  projectId: z.string(),
  kind: z.enum(PRESET_REVIEW_KINDS),
  presetIds: z.array(z.string()),
  text: z.string(),
  when: z.string(),
  rationale: z.string(),
  status: z.enum(PROPOSAL_STATUSES),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const AuditFindingSchema = z.object({
  id: z.string().regex(/^F\d+$/),
  projectId: z.string(),
  investigationId: z.string(),
  nodeId: z.string().optional(),
  kind: z.enum(AUDIT_FINDING_KINDS),
  decisionKind: z.enum(AGENT_DECISION_KINDS),
  decision: z.string(),
  agent: z.string().optional(),
  decidedAt: z.string(),
  presetIds: z.array(z.string()),
  reason: z.string(),
  confidence: z.number().optional(),
  createdAt: z.string(),
});

/** Also what `PUT /api/quick-tasks` accepts. */
export const QuickTaskSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(60),
  input: z.enum(['none', 'pr']),
  repo: z.string().max(140).regex(/^([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)?$/),
  prompt: z.string().trim().min(1).max(4000),
  title: z.string().trim().min(1).max(200),
  projectId: z.string().min(1).max(64),
  target: z.string().min(1).max(200),
  cwd: z.string().trim().min(1).max(1000),
  worktree: z.boolean(),
  model: z.enum(['sonnet', 'opus', 'fable', 'antigravity']).optional(),
  enabled: z.boolean(),
  launches: z.number().int().min(0),
}).refine((task) => task.input !== 'pr' || task.repo !== '', { path: ['repo'], message: 'a task started from a pull request needs its repository' });

/** What a writer sends for one journey; also what `PUT /api/journeys` accepts per item. */
export const JourneyInputSchema = z.object({
  id: z.string().regex(/^J\d+$/).optional(),
  title: z.string().trim().min(1).max(JOURNEY_TITLE_MAX),
  body: z.string().max(JOURNEY_BODY_MAX),
  archived: z.boolean().optional(),
  // Any short name is taken: one the code dropped must not make the whole list unsavable.
  metrics: z.array(z.string().trim().min(1).max(JOURNEY_METRIC_NAME_MAX)).max(JOURNEY_METRICS_MAX).optional(),
});

const JourneySchema = z.object({
  id: z.string().regex(/^J\d+$/),
  title: z.string().min(1),
  body: z.string(),
  archived: z.literal(true).optional(),
  metrics: z.array(z.string()).optional(),
  updatedAt: z.string(),
  updatedBy: z.string(),
});

const PersistedStateSchema = z.object({
  savedAt: z.string(),
  projects: z.array(ProjectMetaSchema),
  investigations: z.array(PersistedInvestigationSchema),
  presets: z
    .object({
      items: z.array(PresetSchema),
      lastNumber: count,
      suggestions: z.array(PresetSuggestionSchema).optional(),
      lastSuggestionNumber: count.optional(),
      reviews: z.array(PresetReviewSchema).optional(),
      lastReviewNumber: count.optional(),
      extractions: z
        .record(
          z.string(),
          z.object({ ranAt: z.string(), read: count, suggested: count, error: z.string().optional(), until: z.string().optional() }),
        )
        .optional(),
      extractPrompts: z.record(z.string(), z.string()).optional(),
      audits: z
        .record(z.string(), z.object({ ranAt: z.string(), judged: count, found: count, error: z.string().optional(), until: z.string().optional() }))
        .optional(),
      findings: z.array(AuditFindingSchema).optional(),
      lastFindingNumber: count.optional(),
    })
    .optional(),
  herdr: z.object({ watch: z.array(z.string()), send: z.array(z.string()) }).optional(),
  launchDirs: z.record(z.string(), z.string()).optional(),
  modelJudge: z.enum(['haiku', 'jev']).optional(),
  alerts: z.object({ notifications: z.boolean(), speech: z.boolean() }).optional(),
  invariantsBeta: z.boolean().optional(),
  behavior: z.record(z.string(), z.unknown()).optional(),
  quickTasks: z.array(QuickTaskSchema).max(QUICK_TASK_LIMIT).optional(),
  journeys: z.record(z.string(), z.object({ items: z.array(JourneySchema).max(JOURNEY_LIMIT), lastNumber: count })).optional(),
});

/**
 * Checks the document's shape and returns the reason it is unusable, or
 * null when it is fine. Individual malformed entries make the whole
 * document invalid so a partial load never silently drops data that a
 * later save would then overwrite.
 */
export function describePersistedStateProblem(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'state must be a JSON object';
  const { schemaVersion } = value as { schemaVersion?: unknown };
  if (schemaVersion !== PERSISTED_SCHEMA_VERSION) return `unsupported schemaVersion ${JSON.stringify(schemaVersion)}`;
  const result = PersistedStateSchema.safeParse(value);
  if (result.success) return null;
  const [field, index] = result.error.issues[0]!.path;
  return typeof index === 'number' ? `${String(field)}[${index}] is malformed` : `${String(field)} is malformed`;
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
