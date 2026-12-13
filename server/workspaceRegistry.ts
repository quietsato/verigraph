import { InvestigationAgent } from '../src/agent/investigationAgent.ts';
import { existsSync } from 'node:fs';
import { ScenarioController } from '../src/agent/scenarioRunner.ts';
import { DagValidationError, validateActor } from '../src/domain/dagValidator.ts';
import { isStaleMarkEvent, type GraphEvent } from '../src/domain/events.ts';
import { GraphStore } from '../src/domain/graphStore.ts';
import {
  nextPresetId,
  presetsForProject,
  sameInstruction,
  type DeliveredPreset,
  type Preset,
  type PresetInput,
  type PresetSuggestion,
  type PresetExtraction,
  type PresetSuggestionInput,
  type PresetReview,
  type PresetReviewProposal,
  PRESET_REVIEW_KINDS,
  sameReview,
} from '../src/domain/presets.ts';
import type { QuickTask } from '../src/domain/quickTasks.ts';
import { JOURNEY_LIMIT, replaceJourneys, saveJourney, type JourneyInput, type ProjectJourneys } from '../src/domain/journeys.ts';
import { agentTurnOf, countDrafts, formatWaitTarget, isSentMemo, sentResponse, stillAsking, type Timestamp, type WaitTarget } from '../src/domain/types.ts';
import type { AuditFinding, DecisionAudit } from '../src/domain/audit.ts';
import { waitTargetState } from '../src/domain/waits.ts';
import { Worker } from 'node:worker_threads';
import {
  compileSearchQuery,
  searchInvestigations,
  SearchQueryError,
  type SearchOptions,
  type SearchResult,
  type SearchSource,
} from '../src/graph/search.ts';
import {
  INVESTIGATION_STATUSES,
  isArchived,
  isValidWorkspaceId,
  isHumanActor,
  normalizeLabels,
  slugifyId,
  type ActorMeta,
  type Assignee,
  type DiskStatus,
  type StoppedMark,
  type HerdrAgent,
  type HerdrSettings,
  type InvestigationMeta,
  type InvestigationSummary,
  type ProjectMeta,
  type ProjectSummary,
  type SessionPresence,
  type WorkspaceSnapshot,
  type LeftoverTree,
  type ProcessTotal,
  type ProcessUsage,
} from '../src/domain/workspace.ts';
import {
  MemoryWorkspacePersistence,
  PERSISTED_SCHEMA_VERSION,
  type PersistedInvestigation,
  type PersistedWorkspaceState,
  type WorkspacePersistence,
} from './persistence.ts';
import { collectCrossMentions, type CrossMention, type MentionSource } from '../src/domain/crossMentions.ts';
import type { BehaviorSettings, CreateInvestigationRequest, CreateProjectRequest, UpdateInvestigationRequest, UpdateProjectRequest } from '../src/sse/protocol.ts';
import { parsePrGateConfig } from '../src/domain/prGate.ts';
import { savedBehavior } from './behaviorSettings.ts';
import { MemoryEventLog, type EventLog } from './eventLog.ts';
import { SseBroker, type SseBrokerOptions } from './sseBroker.ts';
import { errorMessage } from './errorMessage.ts';

/**
 * Server-side owner of every project and investigation behind one endpoint.
 *
 * Each investigation gets its own `GraphStore`, `InvestigationAgent` and
 * `SseBroker`, so writes and streams never cross investigations. Several
 * agent sessions may share one investigation; their writes are attributed
 * through `ActorMeta` and tracked as `SessionPresence`.
 *
 * Every structural or graph change schedules a save through the injected
 * `WorkspacePersistence` and a (microtask-coalesced) workspace notification.
 */

export const DEFAULT_PROJECT_ID = 'demo';
export const DEFAULT_PROJECT_NAME = 'Demo';
export const DEFAULT_INVESTIGATION_ID = 'inc-4127';
export const DEFAULT_INVESTIGATION_TITLE = 'Checkout latency regression';
/** A session counts as active for this long after its last activity. */
export const DEFAULT_SESSION_WINDOW_MS = 15 * 60 * 1000;

export type WorkspaceErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'INVALID_INPUT' | 'TIMEOUT';

/** How long a regex search may run before it is stopped. */
export const SEARCH_REGEX_TIMEOUT_MS = 1000;

export class WorkspaceError extends Error {
  readonly code: WorkspaceErrorCode;

  constructor(code: WorkspaceErrorCode, message: string) {
    super(message);
    this.name = 'WorkspaceError';
    this.code = code;
  }
}

export interface InvestigationRuntime {
  /** Replaced (never mutated) by the registry on every change. */
  meta: InvestigationMeta;
  readonly store: GraphStore;
  readonly agent: InvestigationAgent;
  readonly broker: SseBroker;
  /** Present for investigations backed by the scripted demo scenario. */
  readonly scenarioController?: ScenarioController;
  /** Keyed by `sessionId`; includes sessions outside the active window. */
  readonly sessions: Map<string, SessionPresence>;
}

export interface WorkspaceRegistryOptions {
  /** Defaults to `MemoryWorkspacePersistence`, which never touches disk. */
  persistence?: WorkspacePersistence;
  /** Defaults to `MemoryEventLog`, which never touches disk. */
  eventLog?: EventLog;
  broker?: SseBrokerOptions;
  /** Clock for metadata and session presence. */
  now?: () => Timestamp;
  sessionWindowMs?: number;
  log?: (message: string) => void;
}

export type CreateProjectInput = CreateProjectRequest;
export type UpdateProjectInput = UpdateProjectRequest;

export interface CreateInvestigationInput extends CreateInvestigationRequest {
  /** Who asked for it, recorded in the workspace log. */
  actor?: ActorMeta;
}

export interface OpenInvestigationInput {
  projectId: string;
  /** Omit to find an investigation by `title`, or create one from it. */
  investigationId?: string;
  title?: string;
  /** Create the project and/or investigation when missing. Defaults to true. */
  createIfMissing?: boolean;
  projectName?: string;
  actor?: ActorMeta;
}

export type UpdateInvestigationInput = UpdateInvestigationRequest;

export type WorkspaceListener = (snapshot: WorkspaceSnapshot) => void;

interface RuntimeEntry {
  runtime: InvestigationRuntime;
  unsubscribe: () => void;
}

const defaultNow = (): Timestamp => new Date().toISOString();

const readWhen = (value: unknown): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new WorkspaceError('INVALID_INPUT', 'when must be a string');
  return value.trim();
};

function readProjects(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((id) => isValidWorkspaceId(id))) {
    throw new WorkspaceError('INVALID_INPUT', 'projects must be an array of project ids');
  }
  return [...new Set(value as string[])];
}

const copyReview = (r: PresetReview): PresetReview => ({ ...r, presetIds: [...r.presetIds] });
const copyFinding = (f: AuditFinding): AuditFinding => ({ ...f, presetIds: [...f.presetIds] });

const copySuggestion = (s: PresetSuggestion): PresetSuggestion => ({
  ...s,
  projects: [...s.projects],
  source: { ...s.source, nodeIds: [...s.source.nodeIds] },
});

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new WorkspaceError('INVALID_INPUT', `${field} must be a non-empty string`);
  }
  return value.trim();
}

function requireId(value: unknown, field: string): string {
  if (!isValidWorkspaceId(value)) {
    throw new WorkspaceError(
      'INVALID_INPUT',
      `${field} must be 1-64 characters of lowercase letters, digits, "-" or "_" (got ${JSON.stringify(value)})`,
    );
  }
  return value;
}

/** `base`, or `base-2`, `base-3`, ... whichever is free, within 64 characters. */
function uniqueId(base: string, taken: (id: string) => boolean): string {
  if (!taken(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

/** A herdr agent whose turn it is; see `WorkspaceRegistry.agentTurns`. */
export interface AgentTurn {
  /** The agent's conversation id: herdr's `agent_session`, Verigraph's `resume.sessionId`. */
  conversationId: string;
  agent: HerdrAgent;
  /** Latest time the turn went to this agent. */
  since: Timestamp;
  /** Last time this conversation called Verigraph on the investigation, if it is still remembered. */
  seenAt?: Timestamp;
}

export class WorkspaceRegistry {
  readonly #projects = new Map<string, ProjectMeta>();
  readonly #investigations = new Map<string, Map<string, RuntimeEntry>>();
  readonly #listeners = new Set<WorkspaceListener>();
  readonly #persistence: WorkspacePersistence;
  readonly #eventLog: EventLog;
  readonly #brokerOptions: SseBrokerOptions | undefined;
  readonly #now: () => Timestamp;
  readonly #sessionWindowMs: number;
  readonly #log: (message: string) => void;
  /** Saved investigations that could not be rebuilt; written back untouched. */
  readonly #unrestorable: PersistedInvestigation[] = [];
  /** herdr agents keyed by their conversation id (`agent_session`). */
  #herdrAgents: ReadonlyMap<string, HerdrAgent> = new Map();
  #leftovers: readonly LeftoverTree[] = [];
  #processes: ProcessUsage | undefined;
  /** Agents started without a conversation id, by `<target> <paneId>`, and the investigation each takes charge of. */
  readonly #pendingPanes = new Map<string, { projectId: string; investigationId: string }>();
  #herdrSettings: HerdrSettings = { watch: [], send: [] };
  /** Per project, the repository a new herdr agent last started from. */
  readonly #launchDirs = new Map<string, string>();
  #modelJudge: 'haiku' | 'jev' = 'haiku';
  #alerts = { notifications: true, speech: true };
  #disk: DiskStatus | undefined;
  #invariantsBeta = true;
  #behavior: Partial<BehaviorSettings> = {};
  #quickTasks: QuickTask[] = [];
  /** Per project, its critical user journeys. */
  readonly #journeys = new Map<string, ProjectJourneys>();
  #presets: Preset[] = [];
  #lastPresetNumber = 0;
  #suggestions: PresetSuggestion[] = [];
  #lastSuggestionNumber = 0;
  #reviews: PresetReview[] = [];
  #lastReviewNumber = 0;
  #presetsRevision = 0;
  /** Per project: the last preset extraction and how far it read. */
  #extractions = new Map<string, PresetExtraction>();
  /** Per project: what the user added to the extractor's built-in instructions. */
  #extractPrompts = new Map<string, string>();
  /** Per project: the last decision audit and how far it read. */
  #audits = new Map<string, DecisionAudit>();
  /** Audit findings the user has not dismissed yet, oldest first. */
  #findings: AuditFinding[] = [];
  #lastFindingNumber = 0;
  #notifyQueued = false;
  #releaseQueued = false;
  #disposed = false;

  constructor(options: WorkspaceRegistryOptions = {}) {
    this.#persistence = options.persistence ?? new MemoryWorkspacePersistence();
    this.#eventLog = options.eventLog ?? new MemoryEventLog();
    this.#brokerOptions = options.broker;
    this.#now = options.now ?? defaultNow;
    this.#sessionWindowMs = options.sessionWindowMs ?? DEFAULT_SESSION_WINDOW_MS;
    this.#log = options.log ?? ((message) => console.warn(`[verigraph] ${message}`));

    const saved = this.#persistence.load();
    if (saved?.herdr) this.#herdrSettings = { watch: [...saved.herdr.watch], send: [...saved.herdr.send] };
    for (const [projectId, dir] of Object.entries(saved?.launchDirs ?? {})) this.#launchDirs.set(projectId, dir);
    if (saved?.modelJudge) this.#modelJudge = saved.modelJudge;
    if (saved?.alerts) this.#alerts = { ...saved.alerts };
    if (saved?.invariantsBeta === false) this.#invariantsBeta = false;
    if (saved?.behavior) this.#behavior = savedBehavior(saved.behavior);
    if (saved?.quickTasks) this.#quickTasks = saved.quickTasks.map((t) => ({ ...t }));
    for (const [projectId, journeys] of Object.entries(saved?.journeys ?? {})) this.#journeys.set(projectId, { items: journeys.items.map((j) => ({ ...j })), lastNumber: journeys.lastNumber });
    if (saved?.presets) {
      this.#presets = saved.presets.items.map((p) => ({ ...p, projects: [...p.projects] }));
      this.#lastPresetNumber = saved.presets.lastNumber;
      this.#suggestions = (saved.presets.suggestions ?? []).map(copySuggestion);
      this.#lastSuggestionNumber = saved.presets.lastSuggestionNumber ?? 0;
      this.#reviews = (saved.presets.reviews ?? []).map(copyReview);
      this.#lastReviewNumber = saved.presets.lastReviewNumber ?? 0;
      for (const [projectId, extraction] of Object.entries(saved.presets.extractions ?? {})) this.#extractions.set(projectId, { ...extraction });
      for (const [projectId, prompt] of Object.entries(saved.presets.extractPrompts ?? {})) this.#extractPrompts.set(projectId, prompt);
      for (const [projectId, audit] of Object.entries(saved.presets.audits ?? {})) this.#audits.set(projectId, { ...audit });
      this.#findings = (saved.presets.findings ?? []).map(copyFinding);
      this.#lastFindingNumber = saved.presets.lastFindingNumber ?? 0;
    }
    if (saved && saved.projects.length > 0) {
      this.#restore(saved);
    } else {
      this.#seedDefault();
    }
  }

  // ── Projects ───────────────────────────────────────────────────────────

  listProjects(): WorkspaceSnapshot {
    const projects: ProjectSummary[] = [...this.#projects.values()].map((project) => ({
      ...project,
      investigations: this.#summaries(project.id),
    }));
    const fallback = this.#resolveDefault();
    const assigned = new Set<string>();
    for (const projectEntries of this.#investigations.values()) {
      for (const { runtime } of projectEntries.values()) {
        if (runtime.meta.assignee) assigned.add(runtime.meta.assignee.conversationId);
      }
    }
    const linkableAgents = [...this.#herdrAgents]
      .filter(([conversationId]) => !assigned.has(conversationId))
      .map(([conversationId, agent]) => ({ ...agent, conversationId }));
    return {
      projects,
      // With sending on, the picker opens even without agents: it can start one.
      ...(this.#herdrAgents.size > 0 || this.#herdrSettings.send.length > 0 ? { linkableAgents } : {}),
      defaultTarget: fallback
        ? { projectId: fallback.meta.projectId, investigationId: fallback.meta.id }
        : { projectId: DEFAULT_PROJECT_ID, investigationId: DEFAULT_INVESTIGATION_ID },
      presetsRevision: this.#presetsRevision,
      ...(this.#disk ? { disk: this.#disk } : {}),
      ...(this.#leftovers.length > 0 ? { leftovers: this.#leftovers } : {}),
      ...(this.#processes ? { processes: this.#processes } : {}),
    };
  }

  /** Drops the usage once nothing reads `ps`, so a page that connects later does not show old numbers. */
  clearProcesses(): void {
    if (!this.#processes) return;
    this.#processes = undefined;
    this.#queueNotify();
  }

  /**
   * Totals the agents of the last `ps` read per investigation: the one named in the agent's prompt, else the one its
   * conversation wrote to last, else the one it is in charge of. The rest count as unlinked.
   */
  setProcesses(agents: readonly (ProcessTotal & { session?: string; investigation?: string })[], kinds: ProcessUsage['kinds']): ProcessUsage {
    const known = new Set<string>();
    const wrote = new Map<string, { key: string; at: string }>();
    // A conversation stays assignee of an investigation it finished, so one in charge of several goes to the latest updated.
    const assigned = new Map<string, { key: string; at: string }>();
    for (const [projectId, entries] of this.#investigations) {
      for (const { runtime } of entries.values()) {
        const key = `${projectId}/${runtime.meta.id}`;
        known.add(key);
        const conversation = runtime.meta.assignee?.conversationId;
        if (conversation && runtime.meta.status !== 'archived' && (assigned.get(conversation)?.at ?? '') < runtime.meta.updatedAt) assigned.set(conversation, { key, at: runtime.meta.updatedAt });
        for (const s of runtime.sessions.values()) {
          const id = s.resume?.sessionId;
          if (id && (wrote.get(id)?.at ?? '') < s.lastSeenAt) wrote.set(id, { key, at: s.lastSeenAt });
        }
      }
    }
    const zero = (): ProcessTotal => ({ count: 0, rssKb: 0, cpu: 0 });
    const plus = (t: ProcessTotal, a: ProcessTotal): void => {
      t.count += a.count;
      t.rssKb += a.rssKb;
      t.cpu += a.cpu;
    };
    const byKey = new Map<string, ProcessTotal>();
    const unlinked = zero();
    for (const a of agents) {
      const key = a.investigation && known.has(a.investigation) ? a.investigation : a.session && (wrote.get(a.session)?.key ?? assigned.get(a.session)?.key);
      if (!key) plus(unlinked, a);
      else plus(byKey.get(key) ?? byKey.set(key, zero()).get(key)!, a);
    }
    const round = <T extends ProcessTotal>(t: T): T => ({ ...t, cpu: Math.round(t.cpu * 10) / 10 });
    const next: ProcessUsage = {
      investigations: [...byKey]
        .map(([key, t]) => {
          const slash = key.indexOf('/');
          return round({ projectId: key.slice(0, slash), investigationId: key.slice(slash + 1), count: t.count, rssKb: t.rssKb, cpu: t.cpu });
        })
        .sort((a, b) => b.rssKb - a.rssKb),
      unlinked: round(unlinked),
      kinds: kinds.filter((k) => k.kind !== 'rest of system').map((k) => round({ kind: k.kind, count: k.count, rssKb: k.rssKb, cpu: k.cpu })),
    };
    if (JSON.stringify(next) === JSON.stringify(this.#processes)) return next;
    this.#processes = next;
    this.#queueNotify();
    return next;
  }

  /** Replaces the process trees left behind, as the last `ps` read listed them. */
  setLeftovers(trees: readonly LeftoverTree[]): void {
    if (JSON.stringify(trees) === JSON.stringify(this.#leftovers)) return;
    this.#leftovers = trees;
    this.#queueNotify();
  }

  getProject(projectId: string): ProjectMeta | undefined {
    return this.#projects.get(projectId);
  }

  createProject(input: CreateProjectInput): ProjectMeta {
    const name = requireText(input.name, 'name');
    let id: string;
    if (input.id !== undefined) {
      id = requireId(input.id, 'project id');
      if (this.#projects.has(id)) throw new WorkspaceError('CONFLICT', `Project ${id} already exists`);
    } else {
      id = uniqueId(slugifyId(name, 'project'), (candidate) => this.#projects.has(candidate));
    }
    const now = this.#now();
    const project: ProjectMeta = {
      id,
      name,
      ...(input.description !== undefined ? { description: String(input.description) } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.#projects.set(id, project);
    this.#investigations.set(id, new Map());
    this.#changed();
    this.#eventLog.appendWorkspace({ type: 'project_created', at: now, projectId: id, name });
    return project;
  }

  /** Renames a project, replaces its description, and/or archives or restores it. */
  updateProject(projectId: string, patch: UpdateProjectInput): ProjectMeta {
    const project = this.#requireProject(projectId);
    if (patch.name === undefined && patch.description === undefined && patch.archived === undefined && patch.prGate === undefined && patch.structureDiff === undefined && patch.kpiWatchInvestigation === undefined && patch.kpiWatchLaunch === undefined) {
      throw new WorkspaceError('INVALID_INPUT', 'Nothing to update: pass name, description, archived, prGate, structureDiff, kpiWatchInvestigation and/or kpiWatchLaunch');
    }
    const watchTo = patch.kpiWatchInvestigation;
    if (watchTo !== undefined && watchTo !== null && !this.#investigations.get(projectId)?.has(watchTo)) {
      throw new WorkspaceError('INVALID_INPUT', `kpiWatchInvestigation: ${projectId} has no investigation ${String(watchTo)}`);
    }
    const prGate = patch.prGate !== undefined ? parsePrGateConfig(patch.prGate) : undefined;
    if (typeof prGate === 'string') throw new WorkspaceError('INVALID_INPUT', prGate);
    const name = patch.name !== undefined ? requireText(patch.name, 'name') : undefined;
    if (patch.description !== undefined && typeof patch.description !== 'string') {
      throw new WorkspaceError('INVALID_INPUT', 'description must be a string');
    }
    if (patch.archived !== undefined && typeof patch.archived !== 'boolean') {
      throw new WorkspaceError('INVALID_INPUT', 'archived must be a boolean');
    }
    if (patch.structureDiff !== undefined && typeof patch.structureDiff !== 'boolean') {
      throw new WorkspaceError('INVALID_INPUT', 'structureDiff must be a boolean');
    }
    const { archived: _was, structureDiff: _diff, kpiWatchInvestigation: _to, kpiWatchLaunch: _on, ...rest } = project;
    const kpiWatchInvestigation = watchTo === undefined ? project.kpiWatchInvestigation : (watchTo ?? undefined);
    const kpiWatchLaunch = patch.kpiWatchLaunch === undefined ? project.kpiWatchLaunch : (patch.kpiWatchLaunch ?? undefined);
    const archived = patch.archived ?? project.archived === true;
    const structureDiff = patch.structureDiff ?? project.structureDiff === true;
    const next: ProjectMeta = {
      ...rest,
      ...(name !== undefined ? { name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(archived ? { archived: true as const } : {}),
      ...(prGate ? { prGate } : {}),
      ...(structureDiff ? { structureDiff: true as const } : {}),
      ...(kpiWatchInvestigation ? { kpiWatchInvestigation } : {}),
      ...(kpiWatchLaunch ? { kpiWatchLaunch } : {}),
      updatedAt: this.#now(),
    };
    this.#projects.set(projectId, next);
    this.#changed();
    this.#eventLog.appendWorkspace({
      type: 'project_updated',
      at: next.updatedAt,
      projectId,
      ...(name !== undefined ? { name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.archived !== undefined ? { archived } : {}),
      ...(prGate ? { prGate } : {}),
      ...(patch.structureDiff !== undefined ? { structureDiff } : {}),
      ...(watchTo !== undefined ? { kpiWatchInvestigation: watchTo } : {}),
      ...(patch.kpiWatchLaunch !== undefined ? { kpiWatchLaunch: patch.kpiWatchLaunch } : {}),
    });
    return next;
  }

  // ── Investigations ─────────────────────────────────────────────────────

  listInvestigations(projectId: string): InvestigationSummary[] {
    this.#requireProject(projectId);
    return this.#summaries(projectId);
  }

  getInvestigation(projectId: string, investigationId: string): InvestigationRuntime | undefined {
    return this.#investigations.get(projectId)?.get(investigationId)?.runtime;
  }

  /** Like getInvestigation, but throws WorkspaceError NOT_FOUND, naming the project when it is the project that is missing. */
  requireInvestigation(projectId: string, investigationId: string): InvestigationRuntime {
    return this.#requireEntry(projectId, investigationId).runtime;
  }

  /** Summary (counts, version, active sessions) of one investigation. */
  getInvestigationSummary(projectId: string, investigationId: string): InvestigationSummary {
    this.#requireEntry(projectId, investigationId);
    return this.#summaries(projectId).find((s) => s.id === investigationId)!;
  }

  /**
   * Full-text search over every investigation but the scripted demo, or over one project.
   * ponytail: scans the in-memory graphs on each call (0.5 ms for 60 investigations); once
   * investigations are stored in files of their own, keep their normalized text in memory instead.
   */
  async search(query: string, options: SearchOptions & { projectId?: string } = {}): Promise<SearchResult> {
    if (options.projectId !== undefined) this.#requireProject(options.projectId);
    const sources: SearchSource[] = [];
    for (const [projectId, entries] of this.#investigations) {
      if (options.projectId !== undefined && projectId !== options.projectId) continue;
      const projectName = this.#projects.get(projectId)?.name ?? projectId;
      for (const { runtime } of entries.values()) {
        if (runtime.scenarioController) continue;
        const { id, title, status, updatedAt } = runtime.meta;
        sources.push({ projectId, projectName, investigationId: id, title, status, updatedAt, graph: runtime.store.getGraph() });
      }
    }
    const { projectId: _projectId, ...searchOptions } = options;
    try {
      compileSearchQuery(query, options.mode);
    } catch (error) {
      if (error instanceof SearchQueryError) throw new WorkspaceError('INVALID_INPUT', error.message);
      throw error;
    }
    if (options.mode !== 'regex') return searchInvestigations(sources, query, searchOptions);
    return searchInWorker(sources, query, searchOptions);
  }

  /**
   * Mentions of other investigations in node text, both ways for one investigation:
   * `mentionedBy` from other investigations into it, `mentions` from it to others that exist.
   * ponytail: scans every graph on each call, as search does; keep the mentions per investigation once that shows up.
   */
  crossMentions(projectId: string, investigationId: string): { mentionedBy: CrossMention[]; mentions: CrossMention[] } {
    this.#requireEntry(projectId, investigationId);
    const sources: MentionSource[] = [];
    for (const [pid, entries] of this.#investigations) {
      for (const { runtime } of entries.values()) sources.push({ projectId: pid, investigationId: runtime.meta.id, graph: runtime.store.getGraph() });
    }
    const self = `${projectId}/${investigationId}`;
    const all = collectCrossMentions(sources, this.#projects.keys());
    return {
      mentionedBy: all.filter((m) => m.to === self),
      mentions: all.filter((m) => m.from.startsWith(`${self}/`) && this.#exists(m.to)),
    };
  }

  #exists(target: string): boolean {
    const [pid, iid] = target.split('/');
    return this.getInvestigation(pid!, iid!) !== undefined;
  }

  createInvestigation(projectId: string, input: CreateInvestigationInput): InvestigationRuntime {
    const title = requireText(input.title, 'title');
    if (!this.#projects.has(projectId)) {
      if (!input.createProjectIfMissing) throw new WorkspaceError('NOT_FOUND', `Project ${projectId} does not exist`);
      this.createProject({ id: requireId(projectId, 'project id'), name: input.projectName?.trim() || projectId });
    }
    const siblings = this.#investigations.get(projectId)!;
    let id: string;
    if (input.id !== undefined) {
      id = requireId(input.id, 'investigation id');
      if (this.#investigationIdTaken(projectId, id)) throw new WorkspaceError('CONFLICT', `Investigation ${projectId}/${id} already exists or existed`);
    } else {
      id = uniqueId(slugifyId(title, 'inv'), (candidate) => this.#investigationIdTaken(projectId, candidate));
    }
    const now = this.#now();
    const meta: InvestigationMeta = { id, projectId, title, status: 'active', createdAt: now, updatedAt: now };
    const entry = this.#createEntry(meta, input.seedDemo === true);
    siblings.set(id, entry);
    this.#touchProject(projectId);
    this.#changed();
    this.#eventLog.appendWorkspace({
      type: 'investigation_created',
      at: now,
      projectId,
      investigationId: id,
      title,
      ...(input.actor ? { actor: input.actor } : {}),
    });
    return entry.runtime;
  }

  /**
   * Resolves (and by default creates) the investigation an agent session
   * wants to work on:
   * - with `investigationId`: that investigation, created with `title` (or
   *   the id) as its title when missing;
   * - without it: an investigation in the project whose title matches
   *   `title` (case-insensitively), or a new one with that title.
   * The project is created as well when missing. `actor` is recorded as a
   * session present on the investigation.
   */
  openInvestigation(input: OpenInvestigationInput): { runtime: InvestigationRuntime; created: boolean } {
    const projectId = requireId(input.projectId, 'projectId');
    const createIfMissing = input.createIfMissing !== false;
    if (input.actor !== undefined) this.#assertActor(input.actor);

    let runtime: InvestigationRuntime | undefined;
    if (input.investigationId !== undefined) {
      runtime = this.getInvestigation(projectId, requireId(input.investigationId, 'investigationId'));
    } else {
      const title = requireText(input.title, 'title');
      const wanted = title.toLowerCase();
      runtime = [...(this.#investigations.get(projectId)?.values() ?? [])]
        .map((e) => e.runtime)
        .find((r) => r.meta.title.toLowerCase() === wanted);
    }

    let created = false;
    if (!runtime) {
      if (!createIfMissing) {
        const what = input.investigationId ?? input.title;
        throw new WorkspaceError(
          'NOT_FOUND',
          this.#projects.has(projectId)
            ? `Investigation ${projectId}/${String(what)} does not exist`
            : `Project ${projectId} does not exist`,
        );
      }
      runtime = this.createInvestigation(projectId, {
        ...(input.investigationId !== undefined ? { id: input.investigationId } : {}),
        title: input.title?.trim() || input.investigationId || '',
        createProjectIfMissing: true,
        ...(input.projectName !== undefined ? { projectName: input.projectName } : {}),
        ...(input.actor ? { actor: input.actor } : {}),
      });
      created = true;
    }
    if (input.actor) this.recordSessionActivity(runtime, input.actor);
    return { runtime, created };
  }

  updateInvestigation(projectId: string, investigationId: string, input: UpdateInvestigationInput, desktopAssignee?: string): InvestigationMeta {
    const entry = this.#requireEntry(projectId, investigationId);
    if (input.title === undefined && input.status === undefined && input.assignee === undefined && input.stewardOptOut === undefined && input.labels === undefined) {
      throw new WorkspaceError('INVALID_INPUT', 'Nothing to update: pass title, status, assignee, stewardOptOut and/or labels');
    }
    if (typeof input.assignee === 'string' && input.assignee !== desktopAssignee && !this.#herdrAgents.has(input.assignee)) {
      throw new WorkspaceError('INVALID_INPUT', `No herdr agent has conversation id ${input.assignee}`);
    }
    if (input.status !== undefined && !INVESTIGATION_STATUSES.includes(input.status)) {
      throw new WorkspaceError(
        'INVALID_INPUT',
        `status must be one of ${INVESTIGATION_STATUSES.join(', ')} (got ${JSON.stringify(input.status)})`,
      );
    }
    const title = input.title !== undefined ? requireText(input.title, 'title') : undefined;
    const runtime = entry.runtime;
    const before = runtime.meta.assignee;
    // Any status change, archiving again included, counts as having seen the writes made while archived.
    const { updatedWhileArchivedAt: _seen, ...rest } = runtime.meta;
    const { assignee: _old, stewardOptOut: _optOut, labels: _labels, ...base } = input.status !== undefined ? rest : runtime.meta;
    const labels = input.labels !== undefined ? normalizeLabels(input.labels) : runtime.meta.labels;
    const stewardOptOut = input.stewardOptOut ?? runtime.meta.stewardOptOut === true;
    const assignee: Assignee | undefined =
      input.assignee === undefined
        ? runtime.meta.assignee
        : input.assignee === null
          ? undefined
          : { conversationId: input.assignee, linkedBy: 'human' };
    runtime.meta = {
      ...base,
      ...(title !== undefined ? { title } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(assignee ? { assignee } : {}),
      ...(stewardOptOut ? { stewardOptOut: true as const } : {}),
      ...(labels?.length ? { labels } : {}),
      // Who is in charge and the labels are not progress: changing only those leaves the stall clock alone.
      updatedAt: title !== undefined || input.status !== undefined ? this.#now() : runtime.meta.updatedAt,
    };
    this.#changed();
    this.#eventLog.appendWorkspace({
      type: 'investigation_updated',
      at: this.#now(),
      projectId,
      investigationId,
      ...(title !== undefined ? { title } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(before?.conversationId !== runtime.meta.assignee?.conversationId ? { assignee: runtime.meta.assignee ?? null } : {}),
      ...(input.labels !== undefined ? { labels: runtime.meta.labels ?? [] } : {}),
    });
    return runtime.meta;
  }

  /** Every logged event of the investigation, oldest first. */
  readHistory(projectId: string, investigationId: string): GraphEvent[] {
    this.#requireEntry(projectId, investigationId);
    return this.#eventLog.read(projectId, investigationId);
  }

  /**
   * `demo / inc-4127` when present, otherwise the first investigation of the
   * first project that has one. When no project has an investigation yet,
   * the demo investigation is seeded so callers always get a target.
   */
  getDefaultInvestigation(): InvestigationRuntime {
    const existing = this.#resolveDefault();
    if (existing) return existing;
    return this.#seedDefault();
  }

  // ── Waits across investigations ────────────────────────────────────────

  /**
   * Refuses a wait by `from` on `target` that could never end: a target that
   * does not exist or has already settled, the node itself, its own
   * investigation, or a chain of waits that leads back to `from`.
   */
  assertWaitable(from: Required<WaitTarget>, target: WaitTarget): void {
    const fail = (message: string) =>
      new DagValidationError('INVALID_WAIT_TARGET', `${message}: ${formatWaitTarget(target)}`, { nodeId: from.nodeId });
    if (target.projectId === from.projectId && target.investigationId === from.investigationId) {
      if (target.nodeId === undefined) throw fail('A node cannot wait on its own investigation');
      if (target.nodeId === from.nodeId) throw fail('A node cannot wait on itself');
    }
    const state = waitTargetState(target, this.#waitView(target));
    if (state === 'gone') throw fail('No such investigation or node');
    if (state === 'settled') throw fail('Already settled, nothing to wait for');
    // Follow the target's own waits; reaching `from` would deadlock both.
    let next: WaitTarget | undefined = target;
    for (let hops = 0; next?.nodeId !== undefined && hops < 100; hops += 1) {
      if (next.projectId === from.projectId && next.investigationId === from.investigationId && next.nodeId === from.nodeId) {
        throw fail('Waiting here would close a loop of waits');
      }
      next = this.#waitView(next)?.nodes[next.nodeId]?.awaitingNode?.target;
    }
  }

  #waitView(target: WaitTarget) {
    const runtime = this.#investigations.get(target.projectId)?.get(target.investigationId)?.runtime;
    if (!runtime) return undefined;
    const project = this.#projects.get(target.projectId);
    // A wait on an investigation in an archived project ends as if the investigation itself were archived.
    return { status: project?.archived ? ('archived' as const) : runtime.meta.status, nodes: runtime.store.getGraph().nodes };
  }

  #queueReleaseCheck(): void {
    if (this.#releaseQueued || this.#disposed) return;
    this.#releaseQueued = true;
    // After the write that triggered it, so a release never nests inside another commit.
    queueMicrotask(() => {
      this.#releaseQueued = false;
      if (!this.#disposed) this.#releaseSettledWaits();
    });
  }

  /**
   * Swaps every wait whose target settled for an `awaitingAgent` request, so
   * the agent's turn shows up where answered requests already do. Releasing
   * changes the graph, which queues one more check; that one finds nothing.
   */
  // ponytail: scans every node on each change; keep an index of waits if the workspace grows past a few thousand nodes.
  #releaseSettledWaits(): void {
    for (const project of this.#investigations.values()) {
      for (const { runtime } of project.values()) {
        for (const node of Object.values(runtime.store.getGraph().nodes)) {
          const wait = node.awaitingNode;
          if (!wait) continue;
          const state = waitTargetState(wait.target, this.#waitView(wait.target));
          if (state === 'open') continue;
          const what = formatWaitTarget(wait.target);
          const ended = state === 'gone' ? `${what} no longer exists` : `${what} has settled`;
          try {
            // A demo runs on the scenario's clock; stamp the release with real time like any external write.
            runtime.scenarioController?.setClock(this.#now());
            runtime.store.releaseWait(
              node.id,
              `The wait is over: ${ended}. Pick the work back up.\n\nWhy it waited: ${wait.reason}`,
              {},
              wait.requestedBy,
            );
          } catch (error) {
            this.#log(`releasing the wait on ${node.id}: ${errorMessage(error)}`);
          }
        }
      }
    }
  }

  // ── Sessions ───────────────────────────────────────────────────────────

  /**
   * Replaces the herdr agents, keyed by conversation id. Summaries list the
   * ones whose id matches an active session's `resume.sessionId`. Not
   * persisted: the next poll rebuilds them.
   */
  setHerdrAgents(reported: ReadonlyMap<string, HerdrAgent>): void {
    // A poll that began before the settings changed may still carry agents of a herdr server no longer watched.
    const { watch, send } = this.#herdrSettings;
    const agents = new Map<string, HerdrAgent>();
    for (const [id, { send: _, ...agent }] of reported) {
      if (watch.includes(agent.target)) agents.set(id, send.includes(agent.target) ? { ...agent, send: true } : agent);
    }
    for (const [id, agent] of agents) {
      const key = `${agent.target} ${agent.paneId}`;
      const pending = this.#pendingPanes.get(key);
      if (!pending) continue;
      this.#pendingPanes.delete(key);
      if (this.#investigations.get(pending.projectId)?.has(pending.investigationId)) this.assignLaunched(pending.projectId, pending.investigationId, id);
    }
    const same =
      agents.size === this.#herdrAgents.size &&
      [...agents].every(([id, agent]) => JSON.stringify(agent) === JSON.stringify(this.#herdrAgents.get(id)));
    if (same) return;
    this.#herdrAgents = agents;
    this.#queueNotify();
  }

  /** Called with each reading of the disk; tells the pages only when the status changes. */
  setDisk(disk: DiskStatus | undefined): void {
    if (JSON.stringify(disk) === JSON.stringify(this.#disk)) return;
    this.#disk = disk;
    this.#queueNotify();
  }

  /** The herdr agents by conversation id, as the last poll listed them. */
  herdrAgents(): ReadonlyMap<string, HerdrAgent> {
    return this.#herdrAgents;
  }

  /** The herdr agent with this conversation id, as the last poll listed it. */
  herdrAgent(conversationId: string): HerdrAgent | undefined {
    return this.#herdrAgents.get(conversationId);
  }

  getHerdrSettings(): HerdrSettings {
    return { watch: [...this.#herdrSettings.watch], send: [...this.#herdrSettings.send] };
  }

  /** Replaces which herdr servers are watched and sent to; sending to one also watches it. Applies to the agents at once. */
  setHerdrSettings(input: HerdrSettings): HerdrSettings {
    const send = [...new Set(input.send)];
    this.#herdrSettings = { watch: [...new Set([...input.watch, ...send])], send };
    this.setHerdrAgents(this.#herdrAgents);
    this.#changed();
    return this.getHerdrSettings();
  }

  getModelJudge(): 'haiku' | 'jev' {
    return this.#modelJudge;
  }

  setModelJudge(judge: 'haiku' | 'jev'): void {
    if (this.#modelJudge === judge) return;
    this.#modelJudge = judge;
    this.#changed();
  }

  getInvariantsBeta(): boolean {
    return this.#invariantsBeta;
  }

  setInvariantsBeta(on: boolean): void {
    if (this.#invariantsBeta === on) return;
    this.#invariantsBeta = on;
    this.#changed();
  }

  getAlerts(): { notifications: boolean; speech: boolean } {
    return { ...this.#alerts };
  }

  setAlerts(input: Partial<{ notifications: boolean; speech: boolean }>): void {
    const next = { ...this.#alerts, ...input };
    if (next.notifications === this.#alerts.notifications && next.speech === this.#alerts.speech) return;
    this.#alerts = next;
    this.#changed();
  }

  /** The behavior settings the user saved; the ones never saved are absent. */
  getBehavior(): Partial<BehaviorSettings> {
    return { ...this.#behavior };
  }

  setBehavior(input: Partial<BehaviorSettings>): void {
    const next = { ...this.#behavior, ...input };
    if (JSON.stringify(next) === JSON.stringify(this.#behavior)) return;
    this.#behavior = next;
    this.#changed();
  }

  listQuickTasks(): QuickTask[] {
    return this.#quickTasks.map((t) => ({ ...t }));
  }

  /** Replaces the whole list; the caller has validated `tasks`. */
  setQuickTasks(tasks: readonly QuickTask[]): void {
    this.#quickTasks = tasks.map((t) => ({ ...t }));
    this.#changed();
  }

  /** The project's critical user journeys, most important first. */
  listJourneys(projectId: string): ProjectJourneys {
    this.#requireProject(projectId);
    const journeys = this.#journeys.get(projectId);
    return { items: (journeys?.items ?? []).map((j) => ({ ...j })), lastNumber: journeys?.lastNumber ?? 0 };
  }

  /** Replaces the project's whole list, in the order given; `by` is who writes, `human` for the user. */
  setJourneys(projectId: string, inputs: readonly JourneyInput[], by: string): ProjectJourneys {
    return this.#storeJourneys(projectId, replaceJourneys(this.listJourneys(projectId), inputs, by, this.#now()));
  }

  /** Adds one journey to the project, or changes the one with the input's id. */
  saveJourney(projectId: string, input: JourneyInput, by: string): ProjectJourneys {
    return this.#storeJourneys(projectId, saveJourney(this.listJourneys(projectId), input, by, this.#now()));
  }

  #storeJourneys(projectId: string, next: ProjectJourneys | { missing: string } | { unknown: string }): ProjectJourneys {
    if ('missing' in next) throw new WorkspaceError('INVALID_INPUT', `Missing journey ${next.missing}: journeys cannot be deleted. Include ${next.missing} in the list and set archived: true to retire it.`);
    if ('unknown' in next) throw new WorkspaceError('NOT_FOUND', `Journey ${next.unknown} does not exist in ${projectId}`);
    if (next.items.length > JOURNEY_LIMIT) throw new WorkspaceError('INVALID_INPUT', `A project holds at most ${JOURNEY_LIMIT} journeys`);
    this.#journeys.set(projectId, next);
    this.#changed();
    return this.listJourneys(projectId);
  }

  /** The repository a new agent of the project last started from. */
  getLaunchDir(projectId: string): string | undefined {
    return this.#launchDirs.get(projectId);
  }

  setLaunchDir(projectId: string, dir: string): void {
    if (this.#launchDirs.get(projectId) === dir) return;
    this.#launchDirs.set(projectId, dir);
    this.#changed();
  }

  /** Where the project's most recent agent worked, from the sessions still remembered whose directory still exists. */
  recentCwd(projectId: string): string | undefined {
    let latest: { at: string; cwd: string } | undefined;
    for (const { runtime } of this.#investigations.get(projectId)?.values() ?? []) {
      for (const session of runtime.sessions.values()) {
        const cwd = session.resume?.cwd;
        if (cwd && existsSync(cwd) && (!latest || session.lastSeenAt > latest.at)) latest = { at: session.lastSeenAt, cwd };
      }
    }
    return latest?.cwd;
  }

  /**
   * The Claude Code session that wrote to the investigation last, which the
   * launch form offers to resume. From the graph rather than the sessions in
   * memory, so it survives unlinking and restarts.
   */
  resumeCandidate(projectId: string, investigationId: string): { sessionId: string; cwd: string; lastWriteAt: string; running: boolean } | undefined {
    let latest: { sessionId: string; cwd: string; lastWriteAt: string } | undefined;
    for (const node of Object.values(this.#requireEntry(projectId, investigationId).runtime.store.getGraph().nodes)) {
      const resume = node.updatedBy?.resume;
      if (resume?.client !== 'claude-code' || !resume.cwd) continue;
      if (!latest || node.updatedAt > latest.lastWriteAt) latest = { sessionId: resume.sessionId, cwd: resume.cwd, lastWriteAt: node.updatedAt };
    }
    return latest && { ...latest, running: this.#herdrAgents.has(latest.sessionId) };
  }

  /** Names of the live herdr agents on `target`, which a new agent's name must not repeat. */
  herdrAgentNames(target: string): string[] {
    return [...this.#herdrAgents.values()].flatMap((agent) => (agent.target === target && agent.name ? [agent.name] : []));
  }

  /** Puts an agent the server just started in charge, before herdr lists it. */
  assignLaunched(projectId: string, investigationId: string, conversationId: string): void {
    const runtime = this.#requireEntry(projectId, investigationId).runtime;
    const changed = runtime.meta.assignee?.conversationId !== conversationId;
    runtime.meta = { ...runtime.meta, assignee: { conversationId, linkedBy: 'human' } };
    this.#changed();
    if (changed) this.#logAssignee(runtime);
  }

  /**
   * Puts the agent in `paneId` in charge once herdr reports its conversation id,
   * for agy, which has none until it takes up its first prompt.
   */
  // ponytail: kept in memory only; a restart before herdr reports the id leaves the agent to be linked by hand.
  assignOnPane(projectId: string, investigationId: string, target: string, paneId: string): void {
    this.#requireEntry(projectId, investigationId);
    this.#pendingPanes.set(`${target} ${paneId}`, { projectId, investigationId });
  }

  /** Sets or, with undefined, clears the emergency stop of the investigation. */
  setStopped(projectId: string, investigationId: string, stopped: StoppedMark | undefined): void {
    const runtime = this.#requireEntry(projectId, investigationId).runtime;
    const { stopped: _old, ...meta } = runtime.meta;
    runtime.meta = stopped ? { ...meta, stopped } : meta;
    this.#changed();
  }

  /** Marks `actor` as present on `runtime` without counting a write. */
  recordSessionActivity(runtime: InvestigationRuntime, actor?: ActorMeta): void {
    if (!actor) return;
    this.#assertActor(actor);
    this.#touchSession(runtime, actor, 0);
    this.#queueNotify();
  }

  /** Sessions active within the window, most recent first. */
  getActiveSessions(runtime: InvestigationRuntime): SessionPresence[] {
    const cutoff = Date.parse(this.#now()) - this.#sessionWindowMs;
    return [...runtime.sessions.values()]
      .filter((s) => Date.parse(s.lastSeenAt) >= cutoff)
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  /** The assignee's herdr agent, while herdr lists it. */
  assigneeAgent(projectId: string, investigationId: string): HerdrAgent | undefined {
    const assignee = this.#requireEntry(projectId, investigationId).runtime.meta.assignee;
    return assignee ? this.#herdrAgents.get(assignee.conversationId) : undefined;
  }

  /**
   * herdr agents whose turn it is on the investigation, one per conversation,
   * with the latest time the turn went to each and when it last called
   * Verigraph. Answered requests go back to the agent that asked; requests
   * from a human, memos and requests with no known asker go to the agent
   * seen most recently, or after a restart to the one that wrote to the graph
   * last. While a request still waits on a human, only memos count: the
   * agent is rightly waiting on its answer, but a memo is about something
   * else. Empty when no agent is running in herdr.
   */
  agentTurns(projectId: string, investigationId: string): AgentTurn[] {
    const runtime = this.#requireEntry(projectId, investigationId).runtime;
    const graph = runtime.store.getGraph();
    const nodes = Object.values(graph.nodes);
    const asking = stillAsking(graph);
    const turns: { at: Timestamp; conversationId?: string }[] = [];
    for (const node of asking ? [] : nodes) {
      const answer = sentResponse(node);
      if (answer) turns.push({ at: answer.respondedAt, conversationId: node.awaitingHuman!.requestedBy?.resume?.sessionId });
      const turn = agentTurnOf(node);
      if (turn) turns.push({ at: turn.at, conversationId: turn.requestedBy?.resume?.sessionId });
    }
    for (const memo of Object.values(graph.memos ?? {})) {
      if (isSentMemo(memo)) turns.push({ at: memo.createdAt });
    }
    // Known sessions, most recent first; pruned ones are gone, which only loses seenAt.
    const sessions = [...runtime.sessions.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
    // Sessions live in memory only; after a restart, the graph still names who wrote last.
    const writers = nodes
      .filter((node) => node.updatedBy?.resume)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((node) => node.updatedBy!.resume!.sessionId);
    // Turns nobody asked for go to the assignee, which outlives both. Without one, the agent seen or writing last.
    const assignee = runtime.meta.assignee?.conversationId;
    const candidates = assignee ? [assignee] : [...sessions.flatMap((s) => (s.resume ? [s.resume.sessionId] : [])), ...writers];
    const latest = candidates.find((id) => this.#herdrAgents.has(id));
    const byConversation = new Map<string, AgentTurn>();
    for (const turn of turns) {
      const conversationId = turn.conversationId && this.#herdrAgents.has(turn.conversationId) ? turn.conversationId : latest;
      if (!conversationId) continue;
      const previous = byConversation.get(conversationId);
      if (previous && previous.since >= turn.at) continue;
      const seenAt = sessions.find((s) => s.resume?.sessionId === conversationId)?.lastSeenAt;
      byConversation.set(conversationId, {
        conversationId,
        agent: this.#herdrAgents.get(conversationId)!,
        since: turn.at,
        ...(seenAt ? { seenAt } : {}),
      });
    }
    return [...byConversation.values()];
  }

  // ── Presets ────────────────────────────────────────────────────────────

  listPresets(): Preset[] {
    return this.#presets.map((p) => ({ ...p, projects: [...p.projects] }));
  }

  /** What an agent working in `projectId` should follow. */
  presetsFor(projectId: string): DeliveredPreset[] {
    return presetsForProject(this.#presets, projectId);
  }

  createPreset(input: PresetInput): Preset {
    const text = requireText(input.text, 'text');
    const { id, number } = nextPresetId(this.#lastPresetNumber);
    const now = this.#now();
    const preset: Preset = {
      id,
      text,
      when: readWhen(input.when),
      projects: readProjects(input.projects),
      enabled: input.enabled ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.#lastPresetNumber = number;
    this.#presets.push(preset);
    this.#presetsChanged();
    return { ...preset, projects: [...preset.projects] };
  }

  updatePreset(presetId: string, patch: PresetInput): Preset {
    const index = this.#presets.findIndex((p) => p.id === presetId);
    if (index < 0) throw new WorkspaceError('NOT_FOUND', `Preset ${presetId} does not exist`);
    const next: Preset = {
      ...this.#presets[index]!,
      ...(patch.text !== undefined ? { text: requireText(patch.text, 'text') } : {}),
      ...(patch.when !== undefined ? { when: readWhen(patch.when) } : {}),
      ...(patch.projects !== undefined ? { projects: readProjects(patch.projects) } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      updatedAt: this.#now(),
    };
    if (patch.archived === true && !next.archivedAt) next.archivedAt = next.updatedAt;
    if (patch.archived === false) delete next.archivedAt;
    this.#presets[index] = next;
    this.#presetsChanged();
    return { ...next, projects: [...next.projects] };
  }

  deletePreset(presetId: string): void {
    const index = this.#presets.findIndex((p) => p.id === presetId);
    if (index < 0) throw new WorkspaceError('NOT_FOUND', `Preset ${presetId} does not exist`);
    if (!this.#presets[index]!.archivedAt) throw new WorkspaceError('CONFLICT', `Archive preset ${presetId} before deleting it`);
    this.#presets.splice(index, 1);
    this.#presetsChanged();
  }

  /** Suggestions still waiting for the user, oldest first. */
  listSuggestions(): PresetSuggestion[] {
    return this.#suggestions.filter((s) => s.status === 'pending').map(copySuggestion);
  }

  /**
   * Records an agent's proposal for the user to adopt or reject. Refuses text
   * that is already a preset or was suggested before, rejected ones included,
   * so the user is never asked twice.
   */
  suggestPreset(input: PresetSuggestionInput): PresetSuggestion {
    const text = requireText(input.text, 'text');
    if (this.#presets.some((p) => sameInstruction(p.text, text))) {
      throw new WorkspaceError('CONFLICT', 'The same instruction is already a preset');
    }
    const earlier = this.#suggestions.find((s) => sameInstruction(s.text, text));
    if (earlier) {
      throw new WorkspaceError(
        'CONFLICT',
        earlier.status === 'rejected'
          ? `The user rejected the same suggestion (${earlier.id}); do not propose it again`
          : `The same suggestion is already waiting for the user (${earlier.id})`,
      );
    }
    const number = this.#lastSuggestionNumber + 1;
    const now = this.#now();
    const suggestion: PresetSuggestion = {
      id: `S${number}`,
      text,
      when: readWhen(input.when),
      projects: [input.projectId],
      rationale: input.rationale?.trim() ?? '',
      source: { projectId: input.projectId, investigationId: input.investigationId, nodeIds: [...new Set(input.nodeIds ?? [])] },
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    this.#lastSuggestionNumber = number;
    this.#suggestions.push(suggestion);
    this.#presetsChanged();
    return copySuggestion(suggestion);
  }

  /** Turns a pending suggestion into a preset; `edits` are the user's changes to it. */
  acceptSuggestion(suggestionId: string, edits: PresetInput = {}): Preset {
    const index = this.#pendingSuggestionIndex(suggestionId);
    const suggestion = this.#suggestions[index]!;
    const preset = this.createPreset({
      text: edits.text ?? suggestion.text,
      when: edits.when ?? suggestion.when,
      projects: edits.projects ?? suggestion.projects,
      enabled: edits.enabled ?? true,
    });
    this.#suggestions.splice(index, 1);
    this.#presetsChanged();
    return preset;
  }

  rejectSuggestion(suggestionId: string): void {
    const index = this.#pendingSuggestionIndex(suggestionId);
    this.#suggestions[index] = { ...this.#suggestions[index]!, status: 'rejected', updatedAt: this.#now() };
    this.#presetsChanged();
  }

  /** Every suggested text, rejected ones included, so an extractor can avoid them. */
  listSuggestionTexts(): string[] {
    return this.#suggestions.map((s) => s.text);
  }

  getExtraction(projectId: string): PresetExtraction | undefined {
    const found = this.#extractions.get(projectId);
    return found ? { ...found } : undefined;
  }

  listExtractions(): Record<string, PresetExtraction> {
    return Object.fromEntries([...this.#extractions].map(([id, e]) => [id, { ...e }]));
  }

  /** Records a run; `until` is the newest input read so far, where the next run starts. */
  recordExtraction<T extends Omit<PresetExtraction, 'until'>>(projectId: string, run: T, until: string | undefined): T {
    this.#extractions.set(projectId, { ...run, ...(until ? { until } : {}) });
    this.#presetsChanged();
    return run;
  }

  getExtractPrompt(projectId: string): string | undefined {
    return this.#extractPrompts.get(projectId);
  }

  listExtractPrompts(): Record<string, string> {
    return Object.fromEntries(this.#extractPrompts);
  }

  /** Sets the user's extra instructions for extraction in one project; blank text clears them. */
  setExtractPrompt(projectId: string, text: string): string | undefined {
    if (!this.#projects.has(projectId)) throw new WorkspaceError('NOT_FOUND', `Project ${projectId} does not exist`);
    const trimmed = text.trim();
    if (trimmed) this.#extractPrompts.set(projectId, trimmed);
    else this.#extractPrompts.delete(projectId);
    this.#presetsChanged();
    return trimmed || undefined;
  }

  getAudit(projectId: string): DecisionAudit | undefined {
    const found = this.#audits.get(projectId);
    return found ? { ...found } : undefined;
  }

  listAudits(): Record<string, DecisionAudit> {
    return Object.fromEntries([...this.#audits].map(([id, a]) => [id, { ...a }]));
  }

  /** Records an audit run and its findings; `until` is where the next run starts. */
  recordAudit<T extends Omit<DecisionAudit, 'until'>>(
    projectId: string,
    run: T,
    until: string | undefined,
    findings: readonly Omit<AuditFinding, 'id' | 'projectId' | 'createdAt'>[] = [],
  ): T {
    const createdAt = this.#now();
    for (const finding of findings) {
      this.#lastFindingNumber += 1;
      this.#findings.push({ ...finding, presetIds: [...finding.presetIds], id: `F${this.#lastFindingNumber}`, projectId, createdAt });
    }
    this.#audits.set(projectId, { ...run, ...(until ? { until } : {}) });
    this.#presetsChanged();
    return run;
  }

  /** Findings the user has not dismissed, every project's, oldest first. */
  listFindings(): AuditFinding[] {
    return this.#findings.map(copyFinding);
  }

  /** The user has seen a finding and needs nothing more from it. */
  dismissFinding(findingId: string): void {
    const index = this.#findings.findIndex((f) => f.id === findingId);
    if (index < 0) throw new WorkspaceError('NOT_FOUND', `Finding ${findingId} does not exist`);
    this.#findings.splice(index, 1);
    this.#presetsChanged();
  }

  /** Review proposals still waiting for the user, oldest first. */
  listReviews(): PresetReview[] {
    return this.#reviews.filter((r) => r.status === 'pending').map(copyReview);
  }

  /** The project's rejected proposals, so a review can avoid them. */
  listRejectedReviews(projectId: string): PresetReview[] {
    return this.#reviews.filter((r) => r.status === 'rejected' && r.projectId === projectId).map(copyReview);
  }

  /**
   * Replaces the project's pending review proposals with a new run's. A
   * proposal naming a preset that does not exist, or one the user rejected
   * before, is dropped. Returns how many were kept.
   */
  replaceReviews(projectId: string, proposals: readonly PresetReviewProposal[]): number {
    const now = this.#now();
    const kept: PresetReview[] = [];
    for (const proposal of proposals) {
      const presetIds = [...new Set(proposal.presetIds)];
      const rewrites = proposal.kind !== 'disable';
      if (!PRESET_REVIEW_KINDS.includes(proposal.kind) || presetIds.length === 0) continue;
      if (proposal.kind === 'merge' && presetIds.length < 2) continue;
      if (rewrites && !proposal.text?.trim()) continue;
      if (!presetIds.every((id) => this.#presets.some((p) => p.id === id && !p.archivedAt))) continue;
      const candidate = { kind: proposal.kind, presetIds };
      if (this.#reviews.some((r) => r.projectId === projectId && r.status === 'rejected' && sameReview(r, candidate))) continue;
      if (kept.some((r) => sameReview(r, candidate))) continue;
      this.#lastReviewNumber += 1;
      kept.push({
        id: `R${this.#lastReviewNumber}`,
        projectId,
        kind: proposal.kind,
        presetIds,
        text: rewrites ? proposal.text!.trim() : '',
        when: rewrites ? (proposal.when ?? '').trim() : '',
        rationale: (proposal.rationale ?? '').trim(),
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
    }
    this.#reviews = [...this.#reviews.filter((r) => r.status !== 'pending' || r.projectId !== projectId), ...kept];
    this.#presetsChanged();
    return kept.length;
  }

  /**
   * Applies a pending review proposal to the presets. Other pending proposals
   * that touch the same presets are dropped, since they were made against
   * the old wording. Returns the presets it created or changed.
   */
  adoptReview(reviewId: string): Preset[] {
    const review = this.#reviews[this.#pendingReviewIndex(reviewId)]!;
    const targets = review.presetIds.map((id) => this.#presets.find((p) => p.id === id));
    if (targets.some((p) => p === undefined || p.archivedAt)) {
      throw new WorkspaceError('CONFLICT', `A preset in ${reviewId} no longer exists or was archived; run the review again`);
    }
    const changed: Preset[] = [];
    if (review.kind === 'merge') {
      // The merged preset reaches every project any of its sources reached.
      const projects = targets.some((p) => p!.projects.length === 0) ? [] : [...new Set(targets.flatMap((p) => p!.projects))];
      changed.push(this.createPreset({ text: review.text, when: review.when, projects }));
      for (const id of review.presetIds) changed.push(this.updatePreset(id, { enabled: false }));
    } else if (review.kind === 'disable') {
      for (const id of review.presetIds) changed.push(this.updatePreset(id, { enabled: false }));
    } else {
      changed.push(this.updatePreset(review.presetIds[0]!, { text: review.text, when: review.when }));
    }
    this.#reviews = this.#reviews.filter((r) => r.status !== 'pending' || !r.presetIds.some((id) => review.presetIds.includes(id)));
    this.#presetsChanged();
    return changed;
  }

  rejectReview(reviewId: string): void {
    const index = this.#pendingReviewIndex(reviewId);
    this.#reviews[index] = { ...this.#reviews[index]!, status: 'rejected', updatedAt: this.#now() };
    this.#presetsChanged();
  }

  #pendingReviewIndex(reviewId: string): number {
    const index = this.#reviews.findIndex((r) => r.id === reviewId && r.status === 'pending');
    if (index < 0) throw new WorkspaceError('NOT_FOUND', `Review proposal ${reviewId} is not waiting for the user`);
    return index;
  }

  #pendingSuggestionIndex(suggestionId: string): number {
    const index = this.#suggestions.findIndex((s) => s.id === suggestionId && s.status === 'pending');
    if (index < 0) throw new WorkspaceError('NOT_FOUND', `Suggestion ${suggestionId} is not waiting for the user`);
    return index;
  }

  #presetsChanged(): void {
    this.#presetsRevision += 1;
    this.#changed();
  }

  // ── Change notifications & lifecycle ───────────────────────────────────

  /**
   * Notifies `listener` with a fresh snapshot after projects, investigations,
   * graphs or session presence change. Synchronous bursts (e.g. a scenario
   * `runAll()`) are coalesced into one notification.
   */
  subscribeWorkspaceChanges(listener: WorkspaceListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Whole workspace in its persisted form. */
  toPersistedState(): PersistedWorkspaceState {
    const investigations: PersistedInvestigation[] = [];
    for (const projectEntries of this.#investigations.values()) {
      for (const { runtime } of projectEntries.values()) {
        const controller = runtime.scenarioController;
        investigations.push({
          meta: runtime.meta,
          graph: runtime.store.getGraph(),
          seq: runtime.store.seq,
          ...(controller ? { isDemo: true, scenario: { completedSteps: controller.getProgress().completed } } : {}),
        });
      }
    }
    for (const raw of this.#unrestorable) {
      if (this.#projects.has(raw.meta.projectId) && !this.getInvestigation(raw.meta.projectId, raw.meta.id)) {
        investigations.push(raw);
      }
    }
    return {
      schemaVersion: PERSISTED_SCHEMA_VERSION,
      savedAt: this.#now(),
      projects: [...this.#projects.values()],
      investigations,
      presets: {
        items: this.listPresets(),
        lastNumber: this.#lastPresetNumber,
        suggestions: this.#suggestions.map(copySuggestion),
        lastSuggestionNumber: this.#lastSuggestionNumber,
        reviews: this.#reviews.map(copyReview),
        lastReviewNumber: this.#lastReviewNumber,
        extractions: this.listExtractions(),
        extractPrompts: this.listExtractPrompts(),
        audits: this.listAudits(),
        findings: this.#findings.map(copyFinding),
        lastFindingNumber: this.#lastFindingNumber,
      },
      herdr: this.getHerdrSettings(),
      ...(this.#launchDirs.size > 0 ? { launchDirs: Object.fromEntries(this.#launchDirs) } : {}),
      ...(this.#modelJudge !== 'haiku' ? { modelJudge: this.#modelJudge } : {}),
      ...(!this.#alerts.notifications || !this.#alerts.speech ? { alerts: this.getAlerts() } : {}),
      ...(!this.#invariantsBeta ? { invariantsBeta: false } : {}),
      ...(Object.keys(this.#behavior).length > 0 ? { behavior: this.getBehavior() } : {}),
      ...(this.#quickTasks.length > 0 ? { quickTasks: this.listQuickTasks() } : {}),
      ...(this.#journeys.size > 0 ? { journeys: Object.fromEntries(this.#journeys) } : {}),
    };
  }

  /** Writes the final state, then disposes every broker. Idempotent. */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#persistence.scheduleSave(() => this.toPersistedState());
    this.#disposed = true;
    this.#listeners.clear();
    for (const projectEntries of this.#investigations.values()) {
      for (const entry of projectEntries.values()) {
        entry.unsubscribe();
        entry.runtime.broker.dispose();
      }
    }
    await this.#persistence.flush();
  }

  // ── Internals ──────────────────────────────────────────────────────────

  #createEntry(
    meta: InvestigationMeta,
    demo: boolean,
    restore?: { graph: PersistedInvestigation['graph']; seq: number; completedSteps?: number },
  ): RuntimeEntry {
    let store: GraphStore;
    let agent: InvestigationAgent;
    let scenarioController: ScenarioController | undefined;
    if (demo) {
      scenarioController = new ScenarioController(
        restore
          ? {
              restore: {
                graph: restore.graph,
                seq: restore.seq,
                // When playback position is omitted, treat a non-empty
                // graph as fully played so steps never re-add existing nodes.
                completedSteps:
                  restore.completedSteps ?? (Object.keys(restore.graph.nodes).length > 0 ? Number.MAX_SAFE_INTEGER : 0),
              },
            }
          : {},
      );
      store = scenarioController.store;
      agent = scenarioController.agent;
    } else {
      store = new GraphStore(restore ? { restoredGraph: restore.graph, initialSeq: restore.seq } : {});
      agent = new InvestigationAgent(store);
    }
    const runtime: InvestigationRuntime = {
      meta,
      store,
      agent,
      broker: new SseBroker(store, this.#brokerOptions),
      ...(scenarioController ? { scenarioController } : {}),
      sessions: new Map(),
    };
    const unsubscribe = store.subscribe((event) => {
      this.#eventLog.append(runtime.meta.projectId, runtime.meta.id, event);
      // Downstream stale marks are side effects of the write that caused them.
      const writes = isStaleMarkEvent(event) ? 0 : 1;
      if (event.actor) this.#touchSession(runtime, event.actor, writes);
      // The latest agent to write takes charge, unless a human picked one or the work is over:
      // the assignee of an archived investigation gets its workspace closed, so a late writer must not become it.
      const conversationId = event.actor && writes > 0 ? runtime.sessions.get(event.actor.sessionId.trim())?.resume?.sessionId : undefined;
      const archived = isArchived(this.#projects.get(runtime.meta.projectId) ?? {}, runtime.meta);
      const takeOver = conversationId && runtime.meta.assignee?.linkedBy !== 'human' && !archived;
      const handedOver = takeOver && runtime.meta.assignee?.conversationId !== conversationId;
      // Every write from MCP, CLI, HTTP or the UI ends up here; an archived investigation stays archived but is flagged.
      const now = this.#now();
      runtime.meta = {
        ...runtime.meta,
        ...(takeOver ? { assignee: { conversationId, linkedBy: 'auto' } } : {}),
        ...(runtime.meta.status === 'archived' ? { updatedWhileArchivedAt: now } : {}),
        updatedAt: now,
      };
      this.#changed();
      if (handedOver) this.#logAssignee(runtime);
    });
    return { runtime, unsubscribe };
  }

  #restore(state: PersistedWorkspaceState): void {
    for (const project of state.projects) {
      if (this.#projects.has(project.id)) {
        this.#log(`skipping duplicate saved project ${project.id}`);
        continue;
      }
      this.#projects.set(project.id, { ...project });
      this.#investigations.set(project.id, new Map());
    }
    for (const saved of state.investigations) {
      const { meta } = saved;
      const siblings = this.#investigations.get(meta.projectId);
      const label = `${meta.projectId}/${meta.id}`;
      if (!siblings) {
        this.#log(`skipping saved investigation ${label}: its project is missing`);
        continue;
      }
      if (siblings.has(meta.id)) {
        this.#log(`skipping duplicate saved investigation ${label}`);
        continue;
      }
      try {
        const entry = this.#createEntry({ ...meta }, saved.isDemo === true, {
          graph: saved.graph,
          seq: saved.seq,
          ...(saved.scenario ? { completedSteps: saved.scenario.completedSteps } : {}),
        });
        siblings.set(meta.id, entry);
      } catch (error) {
        // Kept verbatim and written back on the next save, so a graph this
        // build rejects is not lost.
        this.#unrestorable.push(saved);
        this.#log(`could not restore ${label}: ${errorMessage(error)}`);
      }
    }
  }

  #seedDefault(): InvestigationRuntime {
    if (!this.#projects.has(DEFAULT_PROJECT_ID)) {
      this.createProject({ id: DEFAULT_PROJECT_ID, name: DEFAULT_PROJECT_NAME });
    }
    return (
      this.getInvestigation(DEFAULT_PROJECT_ID, DEFAULT_INVESTIGATION_ID) ??
      this.createInvestigation(DEFAULT_PROJECT_ID, {
        // The default id is taken when a state file was set aside but its logs were kept.
        id: uniqueId(DEFAULT_INVESTIGATION_ID, (candidate) => this.#investigationIdTaken(DEFAULT_PROJECT_ID, candidate)),
        title: DEFAULT_INVESTIGATION_TITLE,
        seedDemo: true,
      })
    );
  }

  /** Live, or once logged: a reused id would inherit the old log and the links to it. */
  #investigationIdTaken(projectId: string, id: string): boolean {
    return this.#investigations.get(projectId)?.has(id) === true || this.#eventLog.has(projectId, id);
  }

  #resolveDefault(): InvestigationRuntime | undefined {
    const preferred = this.getInvestigation(DEFAULT_PROJECT_ID, DEFAULT_INVESTIGATION_ID);
    if (preferred) return preferred;
    for (const projectEntries of this.#investigations.values()) {
      const first = projectEntries.values().next();
      if (!first.done) return first.value.runtime;
    }
    return undefined;
  }

  #summaries(projectId: string): InvestigationSummary[] {
    return [...(this.#investigations.get(projectId)?.values() ?? [])].map(({ runtime }) => {
      const graph = runtime.store.getGraph();
      const hypothesisStatuses = {
        pending: 0,
        investigating: 0,
        validated: 0,
        invalidated: 0,
        inconclusive: 0,
      };
      const nodes = Object.values(graph.nodes);
      const openAsks: { nodeId: string; requestedAt: Timestamp }[] = [];
      let openNextActions = 0;
      let conclusions = 0;
      const waitingOn = new Set<string>();
      // Latest time the turn went to the agent: a human answered its request, asked it something or wrote a memo.
      let agentTurnSince: Timestamp | undefined;
      for (const node of nodes) {
        if (node.kind === 'hypothesis') hypothesisStatuses[node.status]++;
        if (node.kind === 'conclusion') conclusions++;
        if (node.kind === 'next_action' && node.status !== 'finished' && node.status !== 'obsolete') openNextActions++;
        const respondedAt = sentResponse(node)?.respondedAt;
        if (node.awaitingHuman && !respondedAt) openAsks.push({ nodeId: node.id, requestedAt: node.awaitingHuman.requestedAt });
        if (node.awaitingNode) waitingOn.add(`${node.awaitingNode.target.projectId}/${node.awaitingNode.target.investigationId}`);
        for (const at of [respondedAt, agentTurnOf(node)?.at]) {
          if (at && (!agentTurnSince || at > agentTurnSince)) agentTurnSince = at;
        }
      }
      // A memo the user wrote is a request too: the agent has yet to place it.
      for (const memo of Object.values(graph.memos ?? {})) {
        if (!isSentMemo(memo)) continue;
        if (!agentTurnSince || memo.createdAt > agentTurnSince) agentTurnSince = memo.createdAt;
      }
      const awaitingHumanCount = openAsks.length;
      const drafts = countDrafts(graph);
      const activeSessions = this.getActiveSessions(runtime);
      const assigned = runtime.meta.assignee && this.#herdrAgents.get(runtime.meta.assignee.conversationId);
      const agents = assigned ? [assigned] : [];
      const turnAgents = this.#herdrAgents.size > 0 ? this.agentTurns(runtime.meta.projectId, runtime.meta.id).map((t) => t.agent) : [];
      return {
        ...runtime.meta,
        nodeCount: nodes.length,
        edgeCount: Object.keys(graph.edges).length,
        graphVersion: graph.version,
        hypothesisStatuses,
        awaitingHumanCount,
        ...(openAsks.length > 0 ? { openAsks } : {}),
        ...(drafts > 0 ? { draftCount: drafts } : {}),
        ...(waitingOn.size > 0 ? { waitingOn: [...waitingOn].sort() } : {}),
        // Settled: concluded, nothing left to do, nobody's turn and the agent in charge not at work. Not saved, so new work turns it active again.
        ...(conclusions > 0 &&
        openNextActions === 0 &&
        awaitingHumanCount === 0 &&
        !agentTurnSince &&
        waitingOn.size === 0 &&
        !agents.some((a) => a.status === 'working' || a.status === 'blocked')
          ? { actionsDone: true }
          : {}),
        // Only once every request is answered: while one is open, the agent is rightly still waiting.
        ...(awaitingHumanCount === 0 && agentTurnSince ? { agentTurnSince } : {}),
        activeSessions,
        ...(agents.length > 0 ? { agents } : {}),
        ...(turnAgents.length > 0 ? { turnAgents } : {}),
        ...(runtime.scenarioController ? { isDemo: true } : {}),
      };
    });
  }

  #touchSession(runtime: InvestigationRuntime, actor: ActorMeta, writes: number): void {
    // The user's own writes from the UI are not an agent session.
    if (isHumanActor(actor)) return;
    const sessionId = actor.sessionId.trim();
    const previous = runtime.sessions.get(sessionId);
    const label = actor.label ?? previous?.label;
    const resume = actor.resume ?? previous?.resume;
    runtime.sessions.set(sessionId, {
      sessionId,
      ...(label !== undefined ? { label } : {}),
      lastSeenAt: this.#now(),
      writes: (previous?.writes ?? 0) + writes,
      ...(resume ? { resume } : {}),
    });
    this.#pruneSessions(runtime);
  }

  /** Drops sessions idle for more than twice the window to bound memory. */
  #pruneSessions(runtime: InvestigationRuntime): void {
    const cutoff = Date.parse(this.#now()) - 2 * this.#sessionWindowMs;
    for (const [id, session] of runtime.sessions) {
      if (Date.parse(session.lastSeenAt) < cutoff) runtime.sessions.delete(id);
    }
  }

  #assertActor(actor: ActorMeta): void {
    const error = validateActor(actor);
    if (error) throw new WorkspaceError('INVALID_INPUT', error.message);
  }

  #requireProject(projectId: string): ProjectMeta {
    const project = this.#projects.get(projectId);
    if (!project) throw new WorkspaceError('NOT_FOUND', `Project ${projectId} does not exist`);
    return project;
  }

  #requireEntry(projectId: string, investigationId: string): RuntimeEntry {
    this.#requireProject(projectId);
    const entry = this.#investigations.get(projectId)?.get(investigationId);
    if (!entry) throw new WorkspaceError('NOT_FOUND', `Investigation ${projectId}/${investigationId} does not exist`);
    return entry;
  }

  #touchProject(projectId: string): void {
    const project = this.#projects.get(projectId);
    if (project) this.#projects.set(projectId, { ...project, updatedAt: this.#now() });
  }

  #logAssignee(runtime: InvestigationRuntime): void {
    const { projectId, id, assignee } = runtime.meta;
    this.#eventLog.appendWorkspace({ type: 'investigation_updated', at: this.#now(), projectId, investigationId: id, assignee: assignee ?? null });
  }

  #changed(): void {
    if (this.#disposed) return;
    this.#persistence.scheduleSave(() => this.toPersistedState());
    this.#queueNotify();
    this.#queueReleaseCheck();
  }

  #queueNotify(): void {
    if (this.#notifyQueued || this.#disposed || this.#listeners.size === 0) return;
    this.#notifyQueued = true;
    queueMicrotask(() => {
      this.#notifyQueued = false;
      if (this.#disposed || this.#listeners.size === 0) return;
      const snapshot = this.listProjects();
      for (const listener of [...this.#listeners]) {
        try {
          listener(snapshot);
        } catch (error) {
          this.#log(`workspace listener failed: ${errorMessage(error)}`);
        }
      }
    });
  }
}

/**
 * Runs a regex search on a thread of its own, so a pattern that backtracks without end is stopped after
 * `SEARCH_REGEX_TIMEOUT_MS` instead of blocking the server.
 * ponytail: starts a thread and copies every graph per search; keep one worker with the graphs if regex searches get frequent.
 */
function searchInWorker(sources: SearchSource[], query: string, options: SearchOptions): Promise<SearchResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./searchWorker.ts', import.meta.url), { workerData: { sources, query, options } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new WorkspaceError('TIMEOUT', `Regular expression search timed out after ${SEARCH_REGEX_TIMEOUT_MS / 1000}s; use a simpler pattern`));
    }, SEARCH_REGEX_TIMEOUT_MS);
    worker.once('message', (result: SearchResult) => {
      clearTimeout(timer);
      resolve(result);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
