import type { PrGateConfig } from './prGate.ts';
import type { HypothesisStatus, Timestamp } from './types.ts';

/**
 * Workspace model: projects group investigations, and each investigation
 * owns one Hypothesis DAG. Several agent sessions may write to the same
 * investigation; `ActorMeta` attributes each change to the session that
 * made it.
 *
 * Like the rest of `src/domain`, this module is transport- and
 * storage-agnostic.
 */

/** The agent session (or human) responsible for a change. */
export interface ActorMeta {
  sessionId: string;
  /** Human-readable name such as `claude-db` or `agy-app`. */
  label?: string;
  /** `'human'` when a person wrote from the UI; absent for agent sessions. */
  kind?: 'human';
  /** The client conversation that made the change, when the client revealed it. */
  resume?: ClientResume;
}

/** Actor stamped on writes the user makes in the Verigraph UI. */
export const HUMAN_ACTOR: ActorMeta = Object.freeze({ sessionId: 'human', kind: 'human' });

export function isHumanActor(actor: ActorMeta | undefined): boolean {
  return actor?.kind === 'human';
}

export type ResumeClient = 'claude-code' | 'antigravity';

export const RESUME_CLIENTS: readonly ResumeClient[] = ['claude-code', 'antigravity'];

/**
 * Enough to reopen the client conversation that wrote a change: Claude Code
 * resumes by session id inside the directory it ran in, Antigravity CLI by
 * conversation id alone.
 */
export interface ClientResume {
  client: ResumeClient;
  sessionId: string;
  /** Working directory the client ran in; required to resume Claude Code. */
  cwd?: string;
}

/** Session ids are interpolated into a shell command, so only plain ids pass. */
export const RESUME_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** Shell command that reopens the conversation, or undefined when it cannot be built. */
export function resumeCommand(resume: ClientResume | undefined): string | undefined {
  if (!resume || !RESUME_SESSION_ID_PATTERN.test(resume.sessionId)) return undefined;
  if (resume.client === 'antigravity') return `agy --conversation ${resume.sessionId}`;
  if (!resume.cwd) return undefined;
  return `cd ${shellQuote(resume.cwd)} && claude --resume ${resume.sessionId}`;
}

export type InvestigationStatus = 'active' | 'resolved' | 'archived';

export const INVESTIGATION_STATUSES: readonly InvestigationStatus[] = ['active', 'resolved', 'archived'];

/** An investigation in an archived project counts as archived, whatever its own status. */
export function isArchived(project: { archived?: true }, investigation: { status: InvestigationStatus }): boolean {
  return project.archived === true || investigation.status === 'archived';
}

export interface ProjectMeta {
  id: string;
  name: string;
  description?: string;
  /** Archived projects are hidden but kept, and can be restored. Nothing is ever deleted. */
  archived?: true;
  /** The checks that let an agent open a PR without asking; absent means off, with the default checks. */
  prGate?: PrGateConfig;
  /** `verigraph-cli structure-diff` runs for this project only while set; absent means off. */
  structureDiff?: true;
  /** The investigation the KPI watch leaves a memo in when a KPI moves, waking its assignee; absent means the watch only records. */
  kpiWatchInvestigation?: string;
  /**
   * The herdr server the KPI watch starts an agent on. While set, a move opens a new investigation, made the one
   * `kpiWatchInvestigation` names, unless the one named is still active, which gets a memo instead.
   */
  kpiWatchLaunch?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InvestigationMeta {
  id: string;
  projectId: string;
  title: string;
  status: InvestigationStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** Latest graph write made while archived; cleared on the next status change. */
  updatedWhileArchivedAt?: Timestamp;
  /** The agent conversation in charge, kept across restarts so a stopped agent stays on its investigation. */
  assignee?: Assignee;
  /** Set by an emergency stop: the server types nothing into the investigation's agents until a human resumes it. */
  stopped?: StoppedMark;
  /** Set by a human: the steward drafts no answers, asks no next step and closes no workspace here. Pokes still go. */
  stewardOptOut?: true;
  /** Free-form names a human gives to find the investigation later; absent when there are none. */
  labels?: readonly string[];
}

/** Longest label and most labels on one investigation. */
export const LABEL_MAX_LENGTH = 40;
export const LABELS_MAX = 10;

/** What the label editor splits at, so a label cannot hold one. */
export const LABEL_SEPARATORS = /[,、，\n]/;

/** Trimmed labels with the empty ones dropped, each kept once ignoring case as the filter does, in the order given. */
export function normalizeLabels(labels: readonly string[]): string[] {
  const seen = new Set<string>();
  return labels
    .map((l) => l.trim())
    .filter((l) => {
      const key = l.toLowerCase();
      if (!l || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Labels typed as one line and split at commas, or null when one is too long or there are too many. */
export function parseLabels(text: string): string[] | null {
  const labels = normalizeLabels(text.split(LABEL_SEPARATORS));
  return labels.length > LABELS_MAX || labels.some((l) => [...l].length > LABEL_MAX_LENGTH) ? null : labels;
}

export interface StoppedMark {
  at: Timestamp;
  /** Set when the assignee's process was ended too: what it takes to start the conversation again. */
  terminated?: TerminatedAgent;
}

/** A Claude Code ended in a herdr worktree; its checkout and conversation stay, so `claude --resume` picks it up there. */
export interface TerminatedAgent {
  conversationId: string;
  target: string;
  /** The worktree checkout the agent worked in. */
  cwd: string;
  /** The repository the worktree belongs to, which herdr opens it from. */
  repoRoot: string;
}

/**
 * Conversation id (`resume.sessionId`, herdr's `agent_session`) of the agent
 * in charge. The latest writer takes it over unless a human picked it.
 */
export interface Assignee {
  conversationId: string;
  linkedBy: AssigneeLink;
}

/** Whether the latest writer took charge on its own or a human picked the agent. */
export type AssigneeLink = 'auto' | 'human';

export const ASSIGNEE_LINKS: readonly AssigneeLink[] = ['auto', 'human'];

export interface SessionPresence {
  sessionId: string;
  label?: string;
  lastSeenAt: Timestamp;
  /** Number of graph events attributed to this session. */
  writes: number;
  /** The client conversation behind the session, from its latest call that revealed one. */
  resume?: ClientResume;
}

export type HerdrAgentStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

export const HERDR_AGENT_STATUSES: readonly HerdrAgentStatus[] = ['idle', 'working', 'blocked', 'done', 'unknown'];

/** A herdr agent no investigation is assigned to, offered when a human links one. */
export interface LinkableAgent extends HerdrAgent {
  conversationId: string;
}

/** A coding agent running in a herdr pane, matched to a session by its conversation id. */
export interface HerdrAgent {
  /** The herdr server the pane belongs to, a `HerdrTarget` id; pane ids repeat across them. */
  target: string;
  paneId: string;
  /** The herdr workspace holding the pane; absent from older herdr. */
  workspaceId?: string;
  status: HerdrAgentStatus;
  /** Name given with `herdr agent start` or `rename`; absent for unnamed agents. */
  name?: string;
  /** Terminal title the agent set, usually what it is working on. */
  title?: string;
  /** Set when sending is turned on for its herdr server. */
  send?: true;
  /** Its context and the tokens it used, while the usage display is on and the numbers are known. */
  usage?: AgentUsage;
}

export interface AgentUsage {
  /** How full its context window is, 0 to 100, as the status line last wrote. */
  contextPercent?: number;
  /** Input, cache and output tokens of its session so far. */
  tokens?: number;
  /** The model id of its latest answer, such as `claude-opus-5-5`. */
  model?: string;
}

/** Idle and done agents wait for input; a working one reads the graph on its own, a blocked one is in a dialog. */
export const canPoke = (agent: HerdrAgent): boolean => agent.status === 'idle' || agent.status === 'done';

/** Whether the server may type into the agent's pane now: its herdr server has sending turned on and it waits for input. */
export const canSend = (agent: HerdrAgent): boolean => agent.send === true && canPoke(agent);

/**
 * A herdr server this Verigraph server can reach: a local session
 * (`session:<name>`) or a saved SSH machine (`machine:<profile id>`).
 */
export interface HerdrTarget {
  id: string;
  kind: 'session' | 'machine';
  /** The session name, or the machine's label. */
  label: string;
  /** The session is running, or the machine is enabled. */
  available: boolean;
}

/** Which herdr servers to read agents from, and which of those the server may also type into. Nothing by default. */
export interface HerdrSettings {
  watch: string[];
  /** Always a subset of `watch`. */
  send: string[];
}

/** What a poke did: the panes told, and the agents with the turn that were not, with herdr's status or error. */
export interface PokeResult {
  sent: string[];
  skipped: { paneId: string; reason: string }[];
}

/**
 * Result of cleaning up a resolved or archived investigation's assignee workspace:
 * - `closed`: removed the linked worktree or closed the workspace.
 * - `asked`: added a next action because the worktree has uncommitted changes.
 * - `later`: deferred until the agents in the workspace wait for input.
 * - `refused`: herdr refused to remove or close the workspace.
 * - `kept`: the user previously chose to keep the workspace.
 * - `in_use`: an agent in the workspace is assigned to an open investigation.
 * - `protected`: the workspace is the main checkout or runs the Verigraph server.
 * - `no_workspace`: the assignee has no workspace.
 */
export type CleanUpOutcome = 'closed' | 'asked' | 'later' | 'refused' | 'kept' | 'in_use' | 'protected' | 'no_workspace';

export type InvestigationSummary = InvestigationMeta & {
  nodeCount: number;
  edgeCount: number;
  graphVersion: number;
  /** Hypothesis counts grouped by status, used for project-level status proportion bars. */
  hypothesisStatuses?: Readonly<Record<HypothesisStatus, number>>;
  /** Nodes of any kind waiting on a human who has not answered yet. */
  awaitingHumanCount?: number;
  /**
   * The requests counted in `awaitingHumanCount`, each by its node and when it
   * was made. When a request replaces an answered one on the same node, a
   * reader who looks before and after sees the same count, so only the time
   * tells that the question changed. Absent when nothing waits on a human.
   */
  openAsks?: readonly { nodeId: string; requestedAt: Timestamp }[];
  /**
   * Latest time the turn went to the agent, from answers to its requests and
   * from requests a human made to it. Set only when nothing waits on a human
   * and at least one of those is still waiting for the agent to pick it up.
   */
  agentTurnSince?: Timestamp;
  /** Requests and memos the user wrote but has not sent; absent when there are none. */
  draftCount?: number;
  /**
   * `project/investigation` of each investigation a node here waits on
   * (`awaitingNode`), sorted. Absent when nothing waits.
   */
  waitingOn?: readonly string[];
  /**
   * True when the investigation has a conclusion, no next action is pending or
   * in progress, nothing waits on a human, the agent or another investigation,
   * and the agent in charge is not working or blocked.
   */
  actionsDone?: boolean;
  activeSessions: readonly SessionPresence[];
  /** The assignee's herdr agent; set only when herdr runs and lists it. */
  agents?: readonly HerdrAgent[];
  /** herdr agents whose turn it is, which a human may nudge; set only when at least one runs in herdr. */
  turnAgents?: readonly HerdrAgent[];
  /** True when the investigation is backed by the scripted demo scenario. */
  isDemo?: boolean;
};

/** What the row shows: an active investigation that `actionsDone` marks reads as done, without being saved as a status. */
export type InvestigationDisplayStatus = InvestigationStatus | 'done';

export function displayStatus(investigation: Pick<InvestigationSummary, 'status' | 'actionsDone'>): InvestigationDisplayStatus {
  return investigation.status === 'active' && investigation.actionsDone ? 'done' : investigation.status;
}

export type ProjectSummary = ProjectMeta & {
  investigations: readonly InvestigationSummary[];
};

export interface WorkspaceSnapshot {
  projects: readonly ProjectSummary[];
  defaultTarget: { projectId: string; investigationId: string };
  /** Bumped whenever presets or suggestions change, so an open UI knows to reload them. */
  presetsRevision?: number;
  /** herdr agents no investigation is assigned to; absent without herdr. */
  linkableAgents?: readonly LinkableAgent[];
  /** Absent while the server's disk has room and no write was lost. */
  disk?: DiskStatus;
  /** Process trees whose parent exited and that still hold Verigraph, vite or vitest; absent when there are none. */
  leftovers?: readonly LeftoverTree[];
  /** CPU and memory of the agents and the processes they started, from the same `ps` read; absent while no page is open. */
  processes?: ProcessUsage;
}

/** CPU is `ps`'s %CPU, a decaying average rather than the last minute; rssKb is resident memory. */
export interface ProcessTotal {
  count: number;
  rssKb: number;
  cpu: number;
}

export interface ProcessUsage {
  /** Each investigation an agent works on, with every process under its agents, heaviest memory first. */
  investigations: readonly (ProcessTotal & { projectId: string; investigationId: string })[];
  /** Agents no investigation could be tied to; counted here instead of guessed. */
  unlinked: ProcessTotal;
  /** This user's processes by kind, such as claude, verigraph-mcp or vitest, without the rest of the system. */
  kinds: readonly (ProcessTotal & { kind: string })[];
}

export interface DiskStatus {
  /** `warning` under 10 GiB free, `critical` under 2 GiB. */
  level: 'ok' | 'warning' | 'critical';
  /** Free bytes on the volume of the data directory; absent when it could not be read. */
  freeBytes?: number;
  /** Lines of the event logs and drafts.jsonl that could not be written since the server started, and are lost. */
  lostWrites: number;
}

/** A process tree left running after its parent exited, as `ps` listed it; rssKb sums the whole tree. */
export interface LeftoverTree {
  pid: number;
  /** The program, its paths and short plain words; options and the word after each are dropped. */
  args: string;
  count: number;
  rssKb: number;
  /** When the root process started, in epoch milliseconds; also tells it apart from a later process given the same PID. */
  startedAt?: number;
  /** The last part of the root's working directory, such as the worktree's name. */
  dir?: string;
  /** The working directory was moved to the Trash or removed, as when its worktree was deleted. */
  deleted?: boolean;
}

export const WORKSPACE_ID_MAX_LENGTH = 64;

const WORKSPACE_ID_PATTERN = /^[a-z0-9_-]{1,64}$/;

/**
 * True for ids made only of lowercase ASCII letters, digits, `-` and `_`,
 * 1..64 characters long. Dots and slashes are excluded, so a valid id can
 * never express a path such as `..` or `a/b` when used as a file or URL
 * segment.
 */
export function isValidWorkspaceId(id: unknown): id is string {
  return typeof id === 'string' && WORKSPACE_ID_PATTERN.test(id);
}

/**
 * Derives a valid workspace id from free text: lowercased, runs of other
 * characters collapsed into `-`, trimmed and capped at 64 characters. When
 * nothing usable remains (e.g. a title written only in Japanese), returns
 * `${fallbackPrefix}-${random}`.
 */
export function slugifyId(input: string, fallbackPrefix = 'item'): string {
  const slug = input
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, WORKSPACE_ID_MAX_LENGTH)
    .replace(/[-_]+$/, '');
  if (slug.length > 0) return slug;

  const prefix =
    fallbackPrefix
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, WORKSPACE_ID_MAX_LENGTH - 9) || 'item';
  const random = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${prefix}-${random}`;
}

const OBJECTIVE_TITLE_MAX = 80;

/**
 * An objective from what the user wrote to start an investigation: the first
 * line as the title, and the whole text as the summary when the title does not
 * already say it all. Nothing rewrites the words; the agent refines them.
 */
export function objectiveFromText(text: string): { title: string; summary?: string } {
  const trimmed = text.trim();
  const firstLine = trimmed.split('\n', 1)[0]!.trim();
  const title = firstLine.length > OBJECTIVE_TITLE_MAX ? `${firstLine.slice(0, OBJECTIVE_TITLE_MAX - 1)}…` : firstLine;
  return title === trimmed ? { title } : { title, summary: trimmed };
}
