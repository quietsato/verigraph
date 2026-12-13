import type { InvestigationPhase, ScenarioProgress } from '../agent/scenarioRunner.ts';
import type { GraphEvent } from '../domain/events.ts';
import type { PrGateConfig } from '../domain/prGate.ts';
import type { HerdrSettings, HerdrTarget, InvestigationStatus, InvestigationSummary, ProjectMeta } from '../domain/workspace.ts';

/**
 * Wire contract between the localhost SSE server (`server/`) and the browser
 * client (`src/sse/`). Type-only plus constants, so both sides can import it
 * without pulling in transport code.
 */

export const API_PATHS = {
  events: '/api/events',
  status: '/api/scenario/status',
  start: '/api/scenario/start',
  pause: '/api/scenario/pause',
  step: '/api/scenario/step',
  runAll: '/api/scenario/run-all',
  reset: '/api/scenario/reset',
} as const;

export const DEFAULT_PLAYBACK_INTERVAL_MS = 900;

// ── Multi-project workspace ──────────────────────────────────────────────

/** Fixed workspace-level endpoints. */
export const WORKSPACE_API_PATHS = {
  /**
   * Meta stream: one `workspaces` frame on connect, then one per change.
   * With `?patch=1`, changes come as `workspaces-patch` frames instead (see `diffWorkspace`).
   */
  events: '/api/workspaces/events',
  projects: '/api/projects',
} as const;

// ── Server ───────────────────────────────────────────────────────────────

/** `GET` returns the server's settings that the UI shows. */
export const SERVER_INFO_PATH = '/api/server';
export const SERVER_UPDATE_PATH = '/api/server/update';

/**
 * Version of the routes described in `openapi.json`. Breaking changes require
 * a minor bump in 0.x or a major bump thereafter. Other routes may change freely.
 */
export const API_VERSION = '0.5.0';

/** What `npm start`'s update check found; `updated` means the server restarts right after answering. */
export interface ServerUpdateResult {
  status: 'up_to_date' | 'updated' | 'dirty' | 'skipped' | 'error';
  reason?: string;
  message?: string;
  fromSha?: string;
  toSha?: string;
}

export interface ServerInfo {
  /** `API_VERSION`: lets a client check it understands this server's API before using it. */
  apiVersion: string;
  /** The code the server runs, e.g. `b49cc5d` or `b49cc5d-dirty`. Absent when git could not tell. */
  version?: string;
  /** When the server started, as an ISO 8601 time. */
  startedAt: string;
  /** Names the server answers to besides IP addresses; a leading dot also allows the names under it. Absent when Host is not checked. */
  allowedHosts?: string[];
  /** Whether this browser is logged in to reach agents. Absent when the server has no agent view password. */
  agentLogin?: { loggedIn: boolean };
  /** Whether this browser may ask the server to update itself: it runs under `npm start`, and the request comes from this machine or a logged-in browser. */
  canUpdate?: boolean;
}

// ── Trusted networks ─────────────────────────────────────────────────────

/**
 * Networks a server listening beyond loopback accepts other machines on. `GET` returns
 * `NetworkInfo`, 404 on a server that listens on loopback only. From this machine only:
 * `POST { name }` trusts the current network, `PATCH ?id= { archived }` stops or resumes trusting one,
 * and `DELETE ?id=` forgets one that is no longer trusted.
 */
export const NETWORK_API_PATH = '/api/network';

export interface TrustedNetwork {
  /** SHA-256 of the router's IP and MAC address. */
  id: string;
  /** What the user calls it, e.g. "Home". */
  name: string;
  addedAt: string;
  /** Set while no longer trusted: kept so it can be trusted again, and only then can it be deleted. */
  archivedAt?: string;
}

export interface NetworkInfo {
  /** Whether other machines may connect now. */
  trusted: boolean;
  /** False when the current network cannot be told apart, e.g. offline: it cannot be trusted then. */
  identified: boolean;
  /** Id of the current network, when identified. */
  current?: string;
  networks: TrustedNetwork[];
  /** Whether this page may change the list: only a page on the server's machine may. */
  canEdit: boolean;
}

// ── Agent screen ─────────────────────────────────────────────────────────

/**
 * Logging in to reach agents from another machine. `POST { password }` checks the password set with
 * `VERIGRAPH_AGENT_VIEW_PASSWORD` and sets `AGENT_LOGIN_COOKIE` for 30 days; `DELETE` clears it.
 * 401 PASSWORD_REQUIRED on a wrong password, 429 TOO_MANY_ATTEMPTS after too many, 404 AGENT_SCREEN_DISABLED without one.
 */
export const AGENT_LOGIN_API_PATH = '/api/agent-login';
export const AGENT_LOGIN_COOKIE = 'verigraph_agent_login';

/** `GET .../agent-screen`: the last lines of the assignee's terminal, without colors. */
export interface AgentScreenResponse {
  paneId: string;
  text: string;
  /** Only the screen as it is now: herdr keeps the history out of reach while the agent works. */
  visibleOnly?: true;
  readAt: string;
}

// ── Search ───────────────────────────────────────────────────────────────

/** `GET ?q=<query>[&projectId=<id>][&limit=<n>]` searches every investigation but the demo; returns a `SearchResult`. */
export const SEARCH_API_PATH = '/api/search';

// ── herdr ────────────────────────────────────────────────────────────────

/**
 * `GET` lists the herdr servers this server can reach, with the settings;
 * `PUT` with a `HerdrSettings` body replaces the settings. Only a request
 * from this machine may change them.
 */
/**
 * Emergency stop of every investigation at once. `GET` lists, as `StopAllPreview`, the
 * investigations not stopped yet whose herdr agents it would press Esc in; `POST`
 * `StopAllRequest` stops those the user kept, answering `PokeResult`.
 */
export const STOP_ALL_API_PATH = '/api/stop-all';

export interface StopAllCandidate {
  projectId: string;
  investigationId: string;
  /** The agents it would interrupt, by name or else pane id. */
  agents: string[];
  /** Set when one of them runs outside a herdr worktree, as the session delegating the work does; left out unless the user picks it. */
  outsideWorktree?: true;
}

export interface StopAllPreview {
  candidates: StopAllCandidate[];
}

export interface StopAllRequest {
  investigations: { projectId: string; investigationId: string }[];
}

export const HERDR_API_PATH = '/api/herdr';

export interface HerdrSettingsInfo extends HerdrSettings {
  /** Reachable herdr servers, plus watched ones that are gone. Empty without herdr. */
  targets: HerdrTarget[];
  /** The request came from this machine. */
  canEdit: boolean;
}

// ── Usage limits ─────────────────────────────────────────────────────────

/**
 * `GET` the Claude Code usage limits the status line last wrote, while the
 * user has turned the display on; `PUT` `{ enabled }` turns it on or off.
 * Only a request from this machine may change it. Absent on a server not
 * started from `server/main.ts`.
 */
export const USAGE_API_PATH = '/api/usage';

/** One usage-limit window as Claude Code's status line reports it. */
export interface UsageWindow {
  /** 0 to 100. */
  usedPercentage: number;
  /** Epoch milliseconds. */
  resetsAt: number;
}

export interface UsageInfo {
  /** The user turned the display on, so the status line writes the numbers. */
  enabled: boolean;
  /** The request came from this machine. */
  canEdit: boolean;
  /** When the status line wrote the values, in epoch milliseconds; absent until it has. */
  at?: number;
  fiveHour?: UsageWindow;
  sevenDay?: UsageWindow;
}

/** One model's requests in a period, from the session records on the server's machine. */
export interface TokenHealthRow {
  model: string;
  /** Requests, each re-reading its whole conversation. */
  calls: number;
  /** Average tokens a request read: input plus cache writes and reads. */
  context: number;
  /** Requests that read more than 200K tokens. */
  large: number;
  /** Tokens in and out. */
  tokens: number;
}

/** One Claude Code session's requests in the last 24 hours. */
export interface TokenHealthSession {
  sessionId: string;
  /** The investigation the session last wrote to, or else the name of the directory it ran in. */
  place: string;
  /** The model that used the most tokens in it. */
  model: string;
  calls: number;
  /** Average tokens a request read. */
  context: number;
  tokens: number;
  /** Epoch milliseconds of its last request. */
  lastAt: number;
}

/** How large Claude Code's requests were on the server's machine, and where the weekly limit is heading. */
export interface TokenHealth {
  /** The last 24 hours and the last 7 days, largest model first. */
  day: TokenHealthRow[];
  week: TokenHealthRow[];
  /** The three sessions that used the most tokens in the last 24 hours, largest first. */
  sessions: TokenHealthSession[];
  /** Tokens of the last 24 hours used by sessions whose average context was over 200K, and all of them. */
  heavy: { tokens: number; total: number };
  /** Percentages of the weekly limit: used, of the week gone by, and used at the reset if the rest goes the same way. Absent without limits or right after a reset. */
  pace?: { used: number; elapsed: number; projected: number; resetsAt: number };
}

// ── Agent alerts ─────────────────────────────────────────────────────────

/**
 * `GET` whether the scripts on this machine that sound agent notifications or
 * read agent updates aloud should run; `PUT` `{ notifications?, speech? }`
 * changes either. Only a request from this machine may change them. The
 * server only stores the switches: the scripts read them with
 * `verigraph-cli alerts --check`.
 */
export const ALERTS_API_PATH = '/api/alerts';

export interface AgentAlerts {
  notifications: boolean;
  speech: boolean;
}

export interface AlertsInfo extends AgentAlerts {
  /** The request came from this machine. */
  canEdit: boolean;
}

// ── Behavior settings ────────────────────────────────────────────────────

/**
 * `GET` the settings that change what the server does on its own; `PUT` any
 * of them. They apply without a restart. A setting whose environment variable
 * is set takes that value and cannot be changed here. Only a request from this
 * machine, or a logged-in browser, may change them.
 */
export const BEHAVIOR_API_PATH = '/api/behavior';

/** `POST` with no body when the user opens the header's list of process trees left behind; recorded for the KPIs. */
export const LEFTOVERS_SEEN_API_PATH = '/api/kpis/leftovers-seen';
/** POST `{ trees: [{ pid, startedAt }] }` stops those leftover process trees; answers `{ stopped }`. */
export const LEFTOVERS_STOP_API_PATH = '/api/leftovers/stop';

export interface BehaviorSettings {
  /** Minutes an idle herdr agent's turn waits before the server tells it; 0 is off. */
  autoPokeMinutes: number;
  /** Minutes an investigation needs a next step before the server asks its idle assignee; 0 is off. */
  nextStepAskMinutes: number;
  /** Hours between scheduled `claude -p` runs that propose presets and audit decisions; 0 stops the hourly schedule. */
  presetExtractHours: number;
  invariantsMode: 'off' | 'warn' | 'enforce';
  /** The project whose KPIs count the process trees left behind on this machine; empty is none. */
  resourceKpiProject: string;
}

export interface BehaviorInfo extends BehaviorSettings {
  /** The environment variable that fixes each setting set by one. */
  locked: Partial<Record<keyof BehaviorSettings, string>>;
  canEdit: boolean;
}

// ── Quick tasks ──────────────────────────────────────────────────────────

/**
 * `GET` the user's quick tasks; `PUT` `{ tasks }` replaces the whole list.
 * Only a request from this machine may change it, since a task names a
 * directory and a herdr server to start agents on.
 */
export const QUICK_TASKS_API_PATH = '/api/quick-tasks';

/** `GET ?project=` lists a project's critical user journeys; `PUT ?project=` with `{ journeys }` replaces the list, in order. */
export const JOURNEYS_API_PATH = '/api/journeys';

export interface JourneysInfo {
  journeys: import('../domain/journeys.ts').Journey[];
}

export interface QuickTasksInfo {
  tasks: import('../domain/quickTasks.ts').QuickTask[];
  /** The request came from this machine. */
  canEdit: boolean;
}

// ── Graph invariants ─────────────────────────────────────────────────────

/**
 * `GET` the "Graph invariants (Beta)" switch and the error codes that block
 * writes now; `PUT` `{ beta }` turns the switch on or off. Only a request from
 * this machine may change it.
 */
export const INVARIANTS_API_PATH = '/api/invariants';

export interface InvariantsInfo {
  /** The switch; on unless the user turned it off. */
  beta: boolean;
  /** `VERIGRAPH_INVARIANTS_MODE`: `off` checks nothing, `enforce` blocks every error code. */
  mode: 'off' | 'warn' | 'enforce';
  /** The error codes that block writes in `warn` mode. */
  enforced: string[];
  /** `VERIGRAPH_INVARIANTS_ENFORCE_CODES` is set and replaces the switch's codes. */
  fixedByEnv: boolean;
  /** The request came from this machine. */
  canEdit: boolean;
}

// ── Model judge ──────────────────────────────────────────────────────────

/**
 * `GET` which judge picks the model when the launch form says auto; `PUT`
 * `{ judge }` changes it for the next judgment. Only a request from this
 * machine may change it. Absent on a server without a judge.
 */
export const MODEL_JUDGE_API_PATH = '/api/model-judge';

export type ModelJudge = 'haiku' | 'jev';

export interface ModelJudgeInfo {
  /** The saved choice; with `jev` but no key the server judges with Haiku. */
  judge: ModelJudge;
  /** The server has TYPESAFE_API_KEY. The key itself is never sent. */
  jevAvailable: boolean;
  /** The request came from this machine. */
  canEdit: boolean;
}

/** What the launch dialog starts from: the herdr servers sending is on for, and the project's last repository. */
export interface LaunchAgentInfo {
  targets: HerdrTarget[];
  /** The repository the project's last launch used, or where its agents recently worked. */
  cwd?: string;
  /** The Claude Code session that wrote to the graph last, which the form offers to resume. */
  resume?: ResumeCandidate;
}

export interface ResumeCandidate {
  sessionId: string;
  /** Where the session ran; a resumed session starts here again. */
  cwd: string;
  lastWriteAt: string;
  /** herdr still runs it, so it should be linked rather than resumed a second time. */
  running: boolean;
  /** `cwd` is gone from this machine, as after the worktree was removed. */
  missing: boolean;
}

export interface LaunchAgentRequest {
  target: string;
  cwd: string;
  /** Start in a new worktree whose branch and path herdr picks; false starts in `cwd` itself. */
  worktree: boolean;
  /** claude's `--model`, or `antigravity` to start agy on its default model; absent keeps claude's default. */
  model?: LaunchChoice;
  /** `ResumeCandidate.sessionId` to resume it in its own directory; `cwd` and `worktree` are then ignored. */
  resume?: string;
}

export type LaunchModel = 'sonnet' | 'opus';
/** What the launch form starts: a Claude model, or Antigravity CLI. */
export type LaunchChoice = LaunchModel | 'fable' | 'antigravity';

/** `GET <launchAgent>/model?locale=ja|en`: the model the launch form's "auto" choice starts with. */
export interface LaunchModelSuggestion {
  model: LaunchModel;
  /** One sentence on why, in the language of the objectives. */
  reason?: string;
  /** The judge failed, so this is the Sonnet default. */
  fallback?: true;
}

export interface LaunchAgentResponse {
  name: string;
  paneId: string;
  /** The agent waits in a startup dialog, such as trusting the folder, and needs the user in herdr. */
  blocked: boolean;
}

// ── Presets ──────────────────────────────────────────────────────────────

/** `GET` lists and `POST` adds presets; `PATCH`/`DELETE` on `/api/presets/<id>` change one. Human only. */
export const PRESETS_API_PATH = '/api/presets';

/**
 * `POST /api/preset-suggestions/<id>/accept` turns a suggestion into a preset
 * (the body may edit its text, when and projects); `.../reject` sets it aside.
 * Pending suggestions come with `GET /api/presets`. Human only.
 */
export const PRESET_SUGGESTIONS_API_PATH = '/api/preset-suggestions';

/**
 * `POST /api/preset-reviews/run` with `{ projectId }` has claude review the
 * presets that reach the project and resolves with the run; `POST
 * /api/preset-reviews/<id>/adopt` applies a proposal and `.../reject` sets it
 * aside. Pending proposals come with `GET /api/presets`. Human only.
 */
export const PRESET_REVIEWS_API_PATH = '/api/preset-reviews';

/**
 * `POST /api/decision-audits/run` with `{ projectId }` has claude judge the
 * decisions agents made since the last audit and resolves with the run;
 * `POST /api/decision-audits/findings/<id>/dismiss` clears a finding.
 * Findings and runs come with `GET /api/presets`. Human only.
 */
export const DECISION_AUDITS_API_PATH = '/api/decision-audits';

// ── Image assets ─────────────────────────────────────────────────────────

/** `POST` uploads an image; `GET /api/assets/<filename>` serves it. */
export const ASSET_API_PATH = '/api/assets';
export const MAX_ASSET_BYTES = 10 * 1024 * 1024;

/** Raster image types accepted for verification details, with their file extension. SVG is never accepted. */
export const ASSET_MIME_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
} as const;

export type AssetMimeType = keyof typeof ASSET_MIME_TYPES;

/** JSON form of an upload; a raw image body with `Content-Type: image/*` (and `?alt=`) works as well. */
export interface AssetUploadRequest {
  dataBase64: string;
  mimeType: AssetMimeType;
  alt?: string;
}

export interface AssetUploadResponse {
  id: string;
  /** Same-origin path, e.g. `/api/assets/<uuid>.png`. */
  url: string;
  mimeType: AssetMimeType;
  bytes: number;
  /** Ready to paste into `detail`: `![alt](url)`. */
  markdown: string;
}

/** SSE event name of the frames sent by `WORKSPACE_API_PATHS.events`. */
export const WORKSPACE_SSE_EVENT = 'workspaces';
/** SSE event name of the change frames sent to a client that asked for `?patch=1`. */
export const WORKSPACE_PATCH_SSE_EVENT = 'workspaces-patch';

/** Request headers that select a target or attribute a write. */
export const VERIGRAPH_HEADERS = {
  session: 'X-Verigraph-Session',
  actor: 'X-Verigraph-Actor',
  project: 'X-Verigraph-Project',
  investigation: 'X-Verigraph-Investigation',
  mcpSession: 'Mcp-Session-Id',
} as const;

export type ScenarioAction = 'status' | 'start' | 'pause' | 'step' | 'run-all' | 'reset';

const seg = (id: string): string => encodeURIComponent(id);

/** URL builders for project- and investigation-scoped endpoints. */
export const workspacePaths = {
  project: (projectId: string): string => `${WORKSPACE_API_PATHS.projects}/${seg(projectId)}`,
  investigations: (projectId: string): string => `${workspacePaths.project(projectId)}/investigations`,
  investigation: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigations(projectId)}/${seg(investigationId)}`,
  events: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/events`,
  /** `GET` every logged event of the investigation, oldest first, as `HistoryResponse`. */
  history: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/history`,
  /** `GET` the investigation's `CrossMention`s both ways, as `{ mentionedBy, mentions }`. */
  mentions: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/mentions`,
  /** `POST` telling the idle herdr agents whose turn it is to read the graph, answering `PokeResult`. */
  poke: (projectId: string, investigationId: string): string => `${workspacePaths.investigation(projectId, investigationId)}/poke`,
  cleanUp: (projectId: string, investigationId: string): string => `${workspacePaths.investigation(projectId, investigationId)}/clean-up`,
  /** `POST` emergency stop (`stop`, `terminate`) or `resume` of the investigation's herdr agents. */
  agentControl: (projectId: string, investigationId: string, action: 'stop' | 'terminate' | 'resume'): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/${action}`,
  /** `GET` the project's `LaunchAgentInfo` without `resume`, for settings chosen before the investigation exists. */
  launchDefaults: (projectId: string): string => `${workspacePaths.project(projectId)}/launch-agent`,
  /** `GET` `LaunchAgentInfo`, `POST` `LaunchAgentRequest` to start a herdr agent in charge; this machine only. */
  launchAgent: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/launch-agent`,
  /** `POST` moves herdr's focus to the assignee's pane, answering `AgentFocusResponse`. */
  agentFocus: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/focus`,
  /** `GET` the assignee's terminal as `AgentScreenResponse`, with the `AGENT_LOGIN_COOKIE`. */
  agentScreen: (projectId: string, investigationId: string): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/agent-screen`,
  /** `subPath` is appended as is, e.g. `/symptoms` or `/nodes/H1`. */
  graph: (projectId: string, investigationId: string, subPath = ''): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/graph${subPath}`,
  /** `GET` deterministic Markdown export of the investigation graph. */
  graphMarkdown: (projectId: string, investigationId: string, options?: { detail?: 'summary' | 'full'; mermaid?: boolean; reply?: boolean; since?: number }): string => {
    const params = new URLSearchParams();
    if (options?.detail) params.set('detail', options.detail);
    if (options?.mermaid !== undefined) params.set('mermaid', options.mermaid ? '1' : '0');
    if (options?.reply) params.set('reply', '1');
    if (options?.since !== undefined) params.set('since', String(options.since));
    const qs = params.toString();
    return workspacePaths.graph(projectId, investigationId, `/markdown${qs ? `?${qs}` : ''}`);
  },
  /** `POST` target that checks, and with `apply` writes, a reply pasted from a chat-only agent. */
  graphReply: (projectId: string, investigationId: string): string => workspacePaths.graph(projectId, investigationId, '/reply'),
  /** `PATCH` target for editing one node's content fields. */
  graphNode: (projectId: string, investigationId: string, nodeId: string): string =>
    workspacePaths.graph(projectId, investigationId, `/nodes/${seg(nodeId)}`),
  /** `POST` target acknowledging that a stale node still holds after an upstream premise change. */
  graphNodeClearStale: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/clear-stale`,
  /** `POST` target carrying the human's answer to the node's request. */
  graphNodeRespondHuman: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/respond-human`,
  /** `POST` target taking back an answer the user has not sent yet. */
  graphNodeDiscardResponse: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/discard-response`,
  /** `POST` target recording that the human did what the node was waiting for. */
  graphNodeResolveHuman: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/resolve-human`,
  /** `POST` target putting back a request the user dismissed without answering. */
  graphNodeRestoreHuman: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/restore-human`,
  /** `POST` target recording what a passed PR gate let through. */
  graphNodeFlagGateMiss: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/flag-gate-miss`,
  /** `POST` target marking a proxy answer as seen and kept by the user. */
  graphNodeKeepProxy: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/keep-proxy`,
  /** `POST` target replacing a proxy answer with the user's own. */
  graphNodeOverturnProxy: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/overturn-proxy`,
  /** `POST` target asking an agent to act on the node (the user's side of `request-human`). */
  graphNodeRequestAgent: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/request-agent`,
  /** `POST` target clearing the user's request once handled or withdrawn. */
  graphNodeResolveAgent: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/resolve-agent`,
  /** `POST` target taking back the user's request on a node, sent or still a draft. */
  graphNodeWithdrawRequest: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/withdraw-request`,
  /** `POST` target where the user accepts an agent's answer to their question. */
  graphNodeSettleRequest: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/settle-request`,
  /** `POST` target where the user sends an agent's answer back with a reason. */
  graphNodeSendBackRequest: (projectId: string, investigationId: string, nodeId: string): string =>
    `${workspacePaths.graphNode(projectId, investigationId, nodeId)}/send-back-request`,
  /** `POST` target sending every draft request and memo at once. */
  graphSendDrafts: (projectId: string, investigationId: string): string => workspacePaths.graph(projectId, investigationId, '/drafts/send'),
  /** `POST` target taking back a memo no agent has handled yet. */
  graphMemoWithdraw: (projectId: string, investigationId: string, memoId: string): string =>
    workspacePaths.graph(projectId, investigationId, `/memos/${seg(memoId)}/withdraw`),
  scenario: (projectId: string, investigationId: string, action: ScenarioAction): string =>
    `${workspacePaths.investigation(projectId, investigationId)}/scenario/${action}`,
} as const;

export type { InvestigationSummary, ProjectMeta, ProjectSummary, SessionPresence, WorkspaceSnapshot } from '../domain/workspace.ts';

export interface CreateProjectRequest {
  id?: string;
  name: string;
  description?: string;
}

export interface CreateProjectResponse {
  project: ProjectMeta;
}

/** Body of `PATCH /api/projects/:pid`; at least one field is required. */
export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  archived?: boolean;
  prGate?: PrGateConfig;
  /** Lets `verigraph-cli structure-diff` run for this project. */
  structureDiff?: boolean;
  /** The investigation the KPI watch writes to; null stops it writing. */
  kpiWatchInvestigation?: string | null;
  /** The herdr server the KPI watch opens an investigation and starts an agent on; null stops it. */
  kpiWatchLaunch?: string | null;
}

/** Body of `POST workspacePaths.agentFocus(...)`. */
export interface AgentFocusResponse {
  paneId: string;
  /** True when the herdr app was also brought to the front, which only a page on the server's machine gets. */
  raised: boolean;
}

/** Body of `GET workspacePaths.history(...)`. */
export interface HistoryResponse {
  /** Oldest first. A seq jump marks events that were never logged. */
  events: GraphEvent[];
}

export interface CreateInvestigationRequest {
  id?: string;
  title: string;
  /** Back the investigation with the scripted demo scenario. */
  seedDemo?: boolean;
  createProjectIfMissing?: boolean;
  projectName?: string;
}

export interface UpdateInvestigationRequest {
  title?: string;
  status?: InvestigationStatus;
  /** Conversation id of a herdr agent to put in charge, or null to clear it. */
  assignee?: string | null;
  /** True takes the investigation out of the steward's scope; false puts it back. */
  stewardOptOut?: boolean;
  /** Replaces every label; [] clears them. */
  labels?: string[];
}

export interface InvestigationResponse {
  investigation: InvestigationSummary;
}

/** Body of every non-2xx response from the workspace and graph APIs. */
export interface ApiErrorBody {
  error: { code: string; message: string; [key: string]: unknown };
}

export interface ScenarioStatus {
  playing: boolean;
  intervalMs: number;
  /** Connected SSE clients. */
  clients: number;
  progress: ScenarioProgress;
  complete: boolean;
  graphVersion: number;
  seq: number;
}

export interface ExecutedStepInfo {
  index: number;
  id: string;
  title: string;
  phase: InvestigationPhase;
  eventCount: number;
}

export interface StepResponse {
  status: ScenarioStatus;
  step: ExecutedStepInfo | null;
}

export interface RunAllResponse {
  status: ScenarioStatus;
  stepsRun: number;
}

export interface StartRequest {
  /** Rewind to step 0 before playing. Implied when the scenario is complete. */
  restart?: boolean;
  intervalMs?: number;
}

// ── GitHub link states ───────────────────────────────────────────────────

/**
 * `POST { urls, refresh? }` answers `{ states }` keyed by the URLs sent, for
 * github.com pull request and issue links only. `refresh` skips the server's
 * cache. 404 when the server has no GitHub lookup.
 */
export const GITHUB_LINK_STATUS_PATH = '/api/github/link-status';
export const MAX_GITHUB_LINKS_PER_REQUEST = 500;

export interface GithubLinkState {
  kind: 'pull' | 'issue';
  state: 'open' | 'draft' | 'merged' | 'closed';
}

export interface GithubLinkStatusResponse {
  states: Record<string, GithubLinkState>;
}

/**
 * `owner/name#number` for a github.com pull request or issue link, lowercased
 * so one item has one key; null for anything else. The server looks only
 * these up, and the UI sends only these, so other hosts never leave the page.
 */
export function githubLinkKey(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') return null;
  const m = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/(?:pull|issues)\/(\d{1,9})(?:\/|$)/.exec(url.pathname);
  return m ? `${m[1]!.toLowerCase()}/${m[2]!.toLowerCase()}#${Number(m[3])}` : null;
}

// ── Steward KPIs ─────────────────────────────────────────────────────────

/**
 * `GET ?project=<id>&days=<7|30>` the steward's KPIs for one project over
 * the last days, or over everything recorded when `days` is absent. A
 * server without the answer drafts reports no tokens and no kinds.
 */
export const KPI_API_PATH = '/api/kpis';

/**
 * `POST` when the reader marks an investigation's changes as seen: how many
 * changed nodes there were and how many of them the reader had opened, for
 * the "changes checked" KPI. A server that keeps no KPI records answers 404.
 */
export const SINCE_REVIEW_API_PATH = '/api/kpis/since-review';

export interface SinceReviewRequest {
  projectId: string;
  investigationId: string;
  /** Nodes that read differently than when the reader last marked the investigation as seen. */
  updated: number;
  /** Those of them whose changes the reader opened in the details. */
  viewed: number;
  /** The reader had opened the list of every change before marking as seen. */
  list?: boolean;
}

/**
 * `POST` when the reader opens one of the ways to read a node beside its
 * history, or clicks inside it, for the KPI that picks which way to keep.
 * A server that keeps no KPI records answers 404.
 */
export const UI_USE_API_PATH = '/api/kpis/ui-use';

/**
 * `node-history`: the history section in the node details.
 * `events-split`: the events listed below the details.
 * `new-investigation`: the overview's button that opens the new investigation form; `use` when the form creates one.
 * `event-cause`: `use` when a request, answer or wait row in an event list is clicked.
 * `event-diff`: `use` when an update or status change row that shows a diff is clicked.
 * `event-milestones`: `open` when an event list switches to milestones only; `use` when a row is clicked while it shows them.
 * `event-oldest`: `open` when an event list switches to oldest first; `use` when a row is clicked while it reads that way.
 * `row-moved`: `open` when another investigation becomes the open one; `use` when its row moves while nobody changed the sort order or a status.
 * `markdown-export`: `open` when the Markdown export menu opens; `use` when the reader copies or downloads Markdown.
 * `writer-cost`: `open` when the KPI panel shows the investigations by writer cost, sent for the costliest one; `use` when the reader opens an investigation from that list.
 * `canvas-memo`: `open` when the memo form opens on the graph from its button, the `M` key or the touch menu; `use` when a memo is sent or drafted from it.
 * `node-memo`: `open` when the memo form opens from a node's menu with the node's id in it; `use` when a memo is sent or drafted from it.
 * `memo-mention`: `open` when typing `@` in a memo form shows the node list; `use` when a node is picked from it.
 * `markdown-reply`: `open` when a reply pasted from a chat-only agent is checked; `use` when it is written to the graph.
 * `markdown-diff`: `open` when Markdown is copied while a diff since the last copy is offered; `use` when the diff is the one copied, with its length and the full export's.
 * `inbox-row`: `open` when a sidebar or header-inbox row opens an investigation, from the tree or a waiting list; `use` when that row was in a waiting list or the pins.
 * `row-pin`: `open` when an investigation is pinned; `use` when the row's pin button pinned it rather than its menu.
 * `sidebar-filter`: `open` when the sidebar filter starts narrowing the list; `use` when a row opens an investigation while it narrows.
 * `label-filter`: `open` when a row's label is clicked to narrow the list by it; `use` when a row opens an investigation whose label the filter matches.
 * `header-new-investigation`: `open` when a project is picked from the sidebar header's New investigation menu; `use` when that form creates the investigation.
 * `status-filter`: `open` when the sidebar's status filter starts narrowing the list; `use` when a row opens an investigation while it narrows.
 * `draft-bar`: `open` when drafts are sent with Send all from anywhere; `use` when they are sent from the bar at the top of the side panel.
 * `kpi-section`: `open` when the KPI panel opens; `use` when the reader expands one of its sections.
 * `kpi-delta`: `open` when an opening of the KPI panel shows a change since the previous period; `use` when the reader points at or focuses one of them for a moment in that opening.
 * `kpi-note`: `open` when an opening of the KPI panel shows a tile's help icon; `use` when the reader points at or focuses one of them for a moment in that opening.
 * `answer-focus`: `open` when the reader picks an answered question in the settle list, which lights its evidence on the graph; `use` when they open a node cited in an answer, from that list or from the node details.
 */
export type UiVariant = 'node-history' | 'events-split' | 'new-investigation' | 'event-cause' | 'event-diff' | 'event-milestones' | 'event-oldest' | 'row-moved' | 'markdown-export' | 'writer-cost' | 'answer-focus' | 'canvas-memo' | 'node-memo' | 'memo-mention' | 'markdown-reply' | 'markdown-diff' | 'inbox-row' | 'draft-bar' | 'row-pin' | 'sidebar-filter' | 'label-filter' | 'status-filter' | 'header-new-investigation' | 'kpi-section' | 'kpi-delta' | 'kpi-note';

/** Counts of the previous period, found as those of a report twice as long minus the current one's, since the counts have no upper bound in time. */
export interface KpiPrevious {
  sinceReview: Pick<KpiReport['sinceReview'], 'updated' | 'viewed'>;
  questions: Pick<KpiReport['questions'], 'answered' | 'freshEvidence' | 'settled' | 'sentBack'>;
  requestResults: KpiReport['requestResults'];
}

export type KpiSectionId = 'people' | 'agents' | 'features' | 'cost' | 'watch';

export interface UiUseRequest {
  projectId: string;
  /** Leave out for a view that belongs to the project, such as the KPI panel. */
  investigationId?: string;
  variant: UiVariant;
  /** The KPI panel section a `kpi-section` use expanded. */
  section?: KpiSectionId;
  /** `open` when the reader opens it, `use` when they click a row inside. */
  action: 'open' | 'use';
  /** For a `markdown-diff` use: characters copied, and those the full export would have had. */
  chars?: number;
  fullChars?: number;
}

/**
 * `POST` after each try to start an agent from the page, and when the new
 * investigation form creates one without starting it, for the KPIs of
 * starting an agent in one click. A server that keeps no KPI records answers 404.
 */
export const LAUNCH_KPI_API_PATH = '/api/kpis/launch';

/** `create`: the new investigation form. `menu`: an investigation's launch form. `quick-task`: a quick task. */
export type LaunchVia = 'create' | 'menu' | 'quick-task';
/** `blocked`: started but waiting for a permission. `skipped`: Create only. The rest say why it did not start. */
export const LAUNCH_OUTCOMES = ['ok', 'blocked', 'skipped', 'no-dir', 'no-target', 'local-only', 'login', 'failed'] as const;
export type LaunchOutcome = (typeof LAUNCH_OUTCOMES)[number];
export type LaunchFailureReason = Exclude<LaunchOutcome, 'ok' | 'blocked' | 'skipped'>;

/**
 * `POST` by `verigraph-cli structure-diff` after each run, for the KPIs of how often it runs and
 * whether its images reach evidence. A server that keeps no KPI records answers 404.
 */
export const STRUCTURE_DIFF_KPI_API_PATH = '/api/kpis/structure-diff';

/** `off`: the project has not turned it on. `drawn`: at least one image came out. The rest say why none did. */
export const STRUCTURE_DIFF_OUTCOMES = ['off', 'no-tool', 'no-candidate', 'no-change', 'failed', 'drawn'] as const;
export type StructureDiffOutcome = (typeof STRUCTURE_DIFF_OUTCOMES)[number];

export interface StructureDiffKpiRequest {
  projectId: string;
  investigationId?: string;
  outcome: StructureDiffOutcome;
  /** Extractors compared. */
  candidates: number;
  /** URLs of the uploaded images, to tell later whether evidence shows them. */
  images: string[];
  ms: number;
}

export interface LaunchKpiRequest {
  projectId: string;
  investigationId: string;
  via: LaunchVia;
  outcome: LaunchOutcome;
  /** On `create`: the launch options differed from the project's defaults. */
  custom?: boolean;
}

/**
 * `POST` when the reader marks the questions waiting on them as seen, once
 * per project: how many of the project's questions were new and how many had
 * taken the place of one they saw. A server that keeps no KPI records answers 404.
 */
export const ASKS_SEEN_API_PATH = '/api/kpis/asks-seen';

export interface AsksSeenRequest {
  projectId: string;
  added: number;
  replaced: number;
}

/**
 * `POST` when the reader presses good or bad on a feature, or sends a note
 * after pressing bad. A server that keeps no KPI records answers 404.
 */
export const FEEDBACK_API_PATH = '/api/kpis/feedback';

/** The features that carry the buttons. `since-list`: the list of every change since the reader last marked an investigation as seen. */
export const FEEDBACK_FEATURES = ['since-list'] as const;
export type FeedbackFeature = (typeof FEEDBACK_FEATURES)[number];
export type FeedbackVote = 'good' | 'bad';
/** The longest note kept. */
export const FEEDBACK_NOTE_MAX = 280;
/** The newest notes a KPI report carries. */
export const FEEDBACK_NOTES_SHOWN = 10;

/** One press (`vote`), or the note sent after a press of bad (`note`): exactly one of the two. */
export interface FeedbackRequest {
  projectId: string;
  investigationId?: string;
  feature: FeedbackFeature;
  vote?: FeedbackVote;
  note?: string;
}

/** The metrics the loop inspector counts: each has chances for a feature to be used and the times it was. */
export const INSPECT_METRICS = ['since-review', 'draft-match', 'new-investigation', 'markdown-export', 'answer-day', 'request-result'] as const;
export type InspectMetric = (typeof INSPECT_METRICS)[number];

/** One condition that says a feature is due for an inspection. */
export interface InspectTrigger {
  /** What fired, so the same trigger is not recorded twice in a row. */
  key: string;
  metric: InspectMetric;
  /**
   * `due-count` and `due-date`: a change declared it would be inspected after this many chances, or on this day.
   * `unused`: the feature had chances and was never used. `declined`: it is used less often than in the span before.
   */
  reason: 'due-count' | 'due-date' | 'unused' | 'declined';
  opportunities: number;
  uses: number;
  /** `project/investigation/node` of the declaring hypothesis, for the two `due` reasons. */
  target?: string;
}

/** What the inspector says should happen to a feature. `extend`: it had no chances yet, look again later. */
export const INSPECT_VERDICTS = ['keep', 'fix', 'remove', 'extend'] as const;
export type InspectVerdict = (typeof INSPECT_VERDICTS)[number];

/** How one chance to use a feature went: used and kept, used and undone, used and done over, or not used. */
export const SCENE_LABELS = ['kept', 'reverted', 'redone', 'unused'] as const;
export type SceneLabel = (typeof SCENE_LABELS)[number];

/** A KPI the watch saw move: a share by 20 points, tokens to twice their daily level, a daily count to none, or one large call. */
export interface KpiChange {
  key: string;
  metric: string;
  rule: 'rate' | 'tokens' | 'stopped' | 'call' | 'traffic';
  before: number;
  after: number;
}

export interface KpiDay {
  /** `YYYY-MM-DD` in UTC. */
  day: string;
  /** Questions the user answered themselves that day. */
  answered: number;
  /** Median minutes from the question to the user's answer, or null on a day without answers. */
  medianMinutes: number | null;
  /** Tokens the answer drafts used that day. */
  tokens: number;
  /** Share of the changed nodes the reader opened before marking them as seen that day, 0 to 1, or null on a day without any. */
  sinceViewedRate: number | null;
  /** Clicks inside each way to read a node beside its history that day. */
  uiUse: Record<UiVariant, number>;
  /** Share of the investigations the new investigation form created that day that it also started an agent for, or null on a day without any. */
  oneClickRate: number | null;
  /** The cases behind `sinceViewedRate` and `oneClickRate`: changed nodes marked as seen, and investigations the form created. */
  sinceUpdated: number;
  created: number;
  /** Bytes this project's graph streams sent that day, and the hours they were connected. */
  streamBytes: number;
  streamHours: number;
  /** List-price cost in USD of the agents writing this project's investigations that day; present with `KpiReport.writers`. */
  writerCostUsd?: number;
}

/** What the Claude Code sessions that wrote this project's investigations spent, read from their records on this machine. */
export interface WriterUsage {
  /** Tokens of every kind, subagents included. */
  tokens: number;
  /** Estimate at list prices; excludes `unpricedTokens`. */
  costUsd: number;
  /** Tokens of models missing from the price table, and of fast mode calls. */
  unpricedTokens: number;
  sessions: number;
  /** Writes by any agent. */
  agentWrites: number;
  /** Of `agentWrites`, those by a session whose record was found, so its tokens are counted. */
  measuredWrites: number;
  /** The same tokens and cost per investigation, costliest first; ids only, as the screen has the titles. */
  byInvestigation: { investigationId: string; tokens: number; costUsd: number; unpricedTokens: number }[];
}

export interface KpiReport {
  /** Days counted, including today. */
  days: number;
  /** Not of this project but of the whole machine; present while the usage display is on. */
  tokenHealth?: TokenHealth;
  /** Present while the usage display is on. */
  writers?: WriterUsage;
  answered: number;
  /** Minutes from the question to the user's answer, or null before the first answer. */
  answerMinutes: { median: number; p90: number } | null;
  tokens: number;
  costUsd: number;
  draftTokens: number;
  /** Tokens of the largest single drafting run. */
  draftMaxTokens: number;
  /** Tokens the judge that picks a launched agent's model used. */
  modelTokens: number;
  /** Changed nodes the reader marked as seen, and how many of them they had opened first. */
  /** `reviews` counts the times changes were marked as seen; `lists` those of them made with the list of changes opened. */
  sinceReview: { updated: number; viewed: number; reviews: number; lists: number };
  /** How often each way to read a node beside its history came into view and was clicked inside. */
  uiUse: Record<UiVariant, { open: number; use: number }>;
  /** How often each section of the KPI panel was expanded. */
  kpiSections: Partial<Record<KpiSectionId, number>>;
  /** The counts behind the rate tiles in the period of the same length just before this one; absent for All time. */
  previous?: KpiPrevious;
  /** Characters of the Markdown diffs copied, and of the full exports they replaced. */
  markdownDiff: { chars: number; fullChars: number };
  /**
   * Times the reader marked the waiting questions as seen, the questions asked after a mark that have ended, and
   * those of them that ended before the next mark without the reader answering or closing them. A mark is a
   * press of the button in any browser: reading the questions without pressing it does not count as seeing them.
   */
  askMarks: { marks: number; ended: number; endedUnseen: number };
  /**
   * Answers agents gave in the user's place in the period: all of them, those the user replaced
   * with their own, and those the user has neither kept nor replaced yet.
   */
  proxyAnswers: { answered: number; overturned: number; unreviewed: number };
  /** Requests to an agent that an agent cleared in the period, and those of them it left a result on (nodes or a note). */
  /** `released`: requests held behind a question, sent when it was settled or withdrawn, that an agent closed; `releasedEmpty`: those closed with no node named. */
  requestResults: { closed: number; recorded: number; released: number; releasedEmpty: number };
  /**
   * Questions the user asked an agent: those first answered in the period, those of them whose last answer cites
   * a node made after the question, those the user settled and sent back in the period, and those answered now
   * and waiting on the user. `reasked` counts the settled ones whose node the user sent another question afterwards, and
   * `oldestWaitingMinutes` is how long the oldest answer still waiting on the user has waited.
   */
  questions: { answered: number; freshEvidence: number; withWrite: number; overwritten: number; settled: number; sentBack: number; waiting: number; settleMinutes: number | null; reasked: number; oldestWaitingMinutes: number | null };
  /**
   * What agents spend on the graph tools: the get_graph replies in the period with the median and largest size in bytes,
   * and the requests the user sent an agent that it answered or cleared in the period, with the median number of graph
   * tool calls made in that investigation from the send until then.
   */
  /** What the workspace streams sent, over every project: bytes and hours connected, and the hours of streams that took patches. */
  workspaceStream: { bytes: number; hours: number; patchHours: number };
  /** What this project's graph streams sent: bytes and hours connected. */
  graphStream: { bytes: number; hours: number };
  /** HTTP response bodies over every project, before compression and as sent, and UI requests answered 304. */
  http: { raw: number; sent: number; notModified: number };
  toolCalls: {
    graphReads: number;
    graphMedianBytes: number | null;
    graphMaxBytes: number | null;
    requests: number;
    callsPerRequest: number | null;
    /** get_graph replies that carried the presets. */
    presetsSent: number;
    /** get_graph replies that left the presets out because the SessionStart hook had given them. */
    presetsFromHook: number;
    /** get_graph replies that passed sinceSeq and carried only the changes. */
    changeReads: number;
    /** Median size of those replies, and of the other get_graph replies, in bytes. */
    changeMedianBytes: number | null;
    fullMedianBytes: number | null;
    /** get_graph replies that passed sinceSeq but carried the full outline: a seq the server did not remember, or changes no smaller. */
    fullAfterSince: number;
  };
  /** The user's own answers in the period that picked from two or more options, and those of them that picked several. */
  /** Answers to multiSelect questions: those that picked a choice, and of them those that picked several. */
  multiPick: { answered: number; several: number };
  /**
   * Process trees left behind on this machine, counted only in the project the settings pick: those that showed up,
   * those that went away and the median minutes until they did, and how often the header's list of them was opened.
   */
  leftovers: { appeared: number; gone: number; goneMinutes: number | null; seen: number };
  /** Agent memory tied to an investigation, summed over the quarter-hourly reads of the project the settings pick; `reads` is how many. */
  processes: { linkedKb: number; totalKb: number; reads: number };
  /** Answers to single-choice questions, and of them those that picked no choice. */
  singlePick: { answered: number; textOnly: number };
  /**
   * PR gate decisions in the period: those that let a PR through without asking, those that sent
   * the agent to ask, and the passed ones the user later flagged a miss on.
   */
  prGate: { passed: number; blocked: number; missed: number };
  /** `verigraph-cli structure-diff` runs in the period by outcome, the drawn ones whose images some evidence shows, and the median run time. */
  structureDiff: { runs: number; outcomes: Partial<Record<StructureDiffOutcome, number>>; pasted: number; medianMs: number | null };
  /**
   * Deterministic graph invariant checks on write operations in the period:
   * total checks, warnings emitted, writes blocked in enforce mode, human overrides,
   * median validation latency in milliseconds, per-code trigger counts (write checks in
   * which each code fired as an error or warning, excluding human-override passes), and
   * agent self-correction episodes across consecutive writes in the same investigation
   * (human writes/overrides close an open episode without counting as agent self-correction).
   */
  invariants: {
    checked: number;
    warned: number;
    blocked: number;
    overridden: number;
    medianMs: number | null;
    byCode: Record<string, number>;
    /** Evidence withdrawn in the window, kept in the graph but no longer counted. */
    retracted: number;
    selfCorrection: {
      triggered: number;
      resolved: number;
      oneTurn: number;
      medianWrites: number | null;
    };
  };
  /** Decision-audit runs in the period: LLM tokens/cost, decisions judged, and doubtful/violation findings. */
  audit: {
    runs: number;
    judged: number;
    doubtful: number;
    violation: number;
    tokens: number;
    costUsd: number;
  };
  /** The KPI watch's runs in the period, those that found something move, and what moved, newest first; then the memos it left for an agent and those the agent turned into nodes. */
  kpiWatch: {
    runs: number;
    flagged: number;
    changes: (KpiChange & { at: string })[];
    memos: number;
    acted: number;
    /** Investigations the watch opened, oldest first; the agents it started that got to work, not stopping at a prompt; and the investigations that reached a conclusion or were closed. */
    opened: string[];
    launched: number;
    settled: number;
    /** Tokens the agents writing the opened investigations used; present with `writers`. */
    tokens: number | null;
  };
  /** Times the server asked an idle assignee what the user must decide, and of those, the ones to an agent already asked with no turn between. */
  nextStepAsks: { asked: number; repeated: number };
  /** The inspector's runs in the period, and what became due for an inspection, newest first. */
  inspections: {
    runs: number;
    triggers: (InspectTrigger & { at: string })[];
    /** Features claude inspected, the investigations that asked the user about one, those of them that went on to a fix or a removal, and the tokens the inspections used. */
    inspected: number;
    opened: number;
    acted: number;
    tokens: number;
  };
  /** How the project's journeys were used in the period: reads and writes by agents, writes by the user, the inspections told which journey their metric measures; and the investigations that name one, ever. */
  journeys: { reads: number; agentWrites: number; humanWrites: number; inspections: number; investigations: number };
  /** What the user pressed on each feature in the period, and the newest notes they left after pressing bad, newest first. */
  feedback: { votes: Record<FeedbackFeature, { good: number; bad: number }>; notes: { feature: FeedbackFeature; at: string; text: string }[] };
  /** Each metric's chances and uses in the period, counted the way the inspector counts them, so a journey shows the numbers an inspection would be opened on. */
  metrics: Record<InspectMetric, { opportunities: number; uses: number }>;
  /**
   * Investigations the new investigation form created, counted once each: `started` got an agent from it,
   * `failed` tried and did not, `recovered` of those got one from their menu later, `custom` started with changed options.
   * `reasons` counts each failed one by its last reason. `quickTasks`: agents quick tasks started.
   */
  launches: { created: number; started: number; /** Started, but stopped at a prompt before taking up the task. */ blocked: number; failed: number; recovered: number; custom: number; reasons: Partial<Record<LaunchFailureReason, number>>; quickTasks: number };
  daily: KpiDay[];
  /** Per kind of question, over option answers: how many the draft matched, how many the first option matched, how many were compared. */
  byKind: Record<string, { draft: number; first: number; compared: number }>;
}
