import { z } from 'zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import type { ScenarioController } from '../src/agent/scenarioRunner.ts';
import { INVESTIGATION_STATUSES, LABEL_MAX_LENGTH, LABELS_MAX, RESUME_SESSION_ID_PATTERN, type ActorMeta, type HerdrAgent, type HerdrSettings, type HerdrTarget, type WorkspaceSnapshot } from '../src/domain/workspace.ts';
import { diffWorkspace, type WorkspacePatch } from '../src/domain/workspacePatch.ts';
import { PRESETS_GUIDANCE } from '../src/domain/presets.ts';
import {
  AGENT_LOGIN_API_PATH,
  AGENT_LOGIN_COOKIE,
  API_PATHS,
  DEFAULT_PLAYBACK_INTERVAL_MS,
  GITHUB_LINK_STATUS_PATH,
  MAX_GITHUB_LINKS_PER_REQUEST,
  HERDR_API_PATH,
  STOP_ALL_API_PATH,
  type StopAllPreview,
  type StopAllRequest,
  NETWORK_API_PATH,
  USAGE_API_PATH,
  KPI_API_PATH,
  ASKS_SEEN_API_PATH,
  SINCE_REVIEW_API_PATH,
  FEEDBACK_API_PATH,
  FEEDBACK_FEATURES,
  FEEDBACK_NOTE_MAX,
  UI_USE_API_PATH,
  LEFTOVERS_SEEN_API_PATH,
  LEFTOVERS_STOP_API_PATH,
  LAUNCH_KPI_API_PATH,
  STRUCTURE_DIFF_KPI_API_PATH,
  STRUCTURE_DIFF_OUTCOMES,
  LAUNCH_OUTCOMES,
  type UsageInfo,
  MODEL_JUDGE_API_PATH,
  INVARIANTS_API_PATH,
  type InvariantsInfo,
  type ModelJudgeInfo,
  ALERTS_API_PATH,
  BEHAVIOR_API_PATH,
  type BehaviorInfo,
  type BehaviorSettings,
  type AlertsInfo,
  QUICK_TASKS_API_PATH,
  JOURNEYS_API_PATH,
  type JourneysInfo,
  type QuickTasksInfo,
  PRESETS_API_PATH,
  PRESET_SUGGESTIONS_API_PATH,
  PRESET_REVIEWS_API_PATH,
  DECISION_AUDITS_API_PATH,
  SEARCH_API_PATH,
  API_VERSION,
  SERVER_INFO_PATH,
  SERVER_UPDATE_PATH,
  WORKSPACE_API_PATHS,
  WORKSPACE_SSE_EVENT,
  WORKSPACE_PATCH_SSE_EVENT,
  type CreateInvestigationRequest,
  type CreateProjectRequest,
  type HerdrSettingsInfo,
  type LaunchAgentInfo,
  type LaunchAgentRequest,
  type LaunchAgentResponse,
  type LaunchModelSuggestion,
  type RunAllResponse,
  type ScenarioAction,
  type ScenarioStatus,
  type ServerInfo,
  type ServerUpdateResult,
  type StartRequest,
  type StepResponse,
  type UpdateInvestigationRequest,
  type UpdateProjectRequest,
} from '../src/sse/protocol.ts';
import {
  ASSET_URL_PREFIX,
  AssetError,
  MAX_ASSET_BYTES,
  MemoryAssetStore,
  decodeBase64Image,
  describeUpload,
  isValidAssetFilename,
  parseAssetMimeType,
  type AssetStore,
} from './assetStore.ts';
import { GRAPH_API_PREFIX, createGraphApi, isGraphApiPath } from './graphApi.ts';
import { BETA_ENFORCE_CODES, parseEnforceCodes, type InvariantCode, type InvariantsMode } from './graphInvariants.ts';
import { buildHumanInstructionsReport, describeRequestError, objectSchema, str, validateInput, type GraphContext } from './graphOperations.ts';
import { createAgentUsageReader, readUsageLimits, setUsageEnabled, usageEnabled } from './usageLimits.ts';
import { createTokenHealthReader } from './tokenHealth.ts';
import type { TrustedNetworks } from './trustedNetworks.ts';
import { HttpError, isLocalOrigin, isLoopbackRequest, readActor, readBodyBuffer, readCookie, readJsonObject, readQuery, sendJson } from './http.ts';
import { isSearchMode, SEARCH_MAX_LIMIT, SEARCH_MODES } from '../src/graph/search.ts';
import { CLAUDE_PRESETS_PATH, CLAUDE_TOOL_USE_PATH, createClaudeToolUseHandler, createClaudeToolUses, createHookPresets, createHookPresetsHandler } from './clientResume.ts';
import { MCP_PATH, createMcpHandler, sendMcpForbidden, type McpHandler } from './mcpHandler.ts';
import type { EventLog } from './eventLog.ts';
import type { LeftoverTree } from '../src/domain/workspace.ts';
import { HERDR_TARGET, runHerdr, targetArgs, type AgentsListener, type HerdrWatcher, type RunHerdr } from './herdrAgents.ts';
import type { LeftoverWatcher } from './leftoverWatcher.ts';
import type { Summary } from '../scripts/processUsage.mjs';
import { BEHAVIOR_DEFAULTS, BEHAVIOR_ENV, BehaviorPatchSchema } from './behaviorSettings.ts';
import { createHerdrPoker, type HerdrPokerOptions } from './herdrPoke.ts';
import { createHerdrStopper, type HerdrStopperOptions } from './herdrStop.ts';
import { repositoryOf, type LaunchAgent } from './herdrLaunch.ts';
import { LAUNCH_MODELS, type SuggestModel } from './modelRouter.ts';
import { createAgentScreen, LOGIN_TTL_MS, type AgentScreenOptions, type ScreenRead } from './herdrScreen.ts';
import { createGithubLinkStatus, type GithubLinkStatusOptions } from './githubLinks.ts';
import type { ClaudeUsage, PresetExtractor } from './presetExtractor.ts';
import { JourneyInputSchema, QuickTaskSchema, type WorkspacePersistence } from './persistence.ts';
import { JOURNEY_LIMIT } from '../src/domain/journeys.ts';
import { QUICK_TASK_LIMIT } from '../src/domain/quickTasks.ts';
import { SSE_HEADERS, type SseBroker, type SseBrokerOptions } from './sseBroker.ts';
import { WorkspaceRegistry, type InvestigationRuntime } from './workspaceRegistry.ts';
import { errorMessage } from './errorMessage.ts';
import { fileDraftStore, type Line, type StreamLine } from './answerDrafter.ts';
import { computeKpis, previousCounts } from './kpis.ts';
import { computeWriterUsage, createSessionCallsReader, type ProjectHistory } from './writerUsage.ts';

/**
 * Localhost runtime behind one endpoint: owns a `WorkspaceRegistry` (every
 * project and investigation, each with its own `GraphStore`,
 * `InvestigationAgent` and `SseBroker`), per-investigation demo playback
 * timers and a workspace meta stream. Exposed as a connect-style middleware
 * so it can be mounted on Vite's dev and preview servers.
 *
 * Data flow is strictly one-way per investigation:
 * ScenarioController / external agent -> InvestigationAgent -> GraphStore -> SseBroker -> HTTP.
 *
 * Endpoints:
 * - `/api/events`, `/api/scenario/*`, `/api/graph/*`: the default investigation
 *   (single-investigation API).
 * - `/api/workspaces/events`: workspace meta stream (`WorkspaceSnapshot` frames).
 * - `/api/projects[/:pid[/investigations[/:iid[/events|/graph/*|/scenario/*]]]]`.
 * - `/api/assets`, `/api/assets/:filename`: image upload and download for verification details.
 * - `/api/github/link-status`: states of github.com pull request and issue links, looked up in one batch.
 * - `/api/claude-code/tool-uses`: Claude Code hook registering which session makes a tool call.
 * - `/mcp`: MCP tools (domain operations, workspace selection and image upload).
 *
 * External agents only reach domain operations, never brokers or playback.
 */

export interface ScenarioServerOptions {
  /** Delay between playback steps. */
  intervalMs?: number;
  broker?: SseBrokerOptions;
  /** Defaults to in-memory persistence, so tests never touch `~/.verigraph`. Ignored when `registry` is given. */
  persistence?: WorkspacePersistence;
  /** Defaults to an in-memory log, so tests never touch `~/.verigraph`. Ignored when `registry` is given. */
  eventLog?: EventLog;
  /** Injected for tests; created otherwise. Disposed with the server either way. */
  registry?: WorkspaceRegistry;
  /** Image storage for `/api/assets` and `verigraph_upload_image`. Defaults to in-memory, so tests never touch `~/.verigraph`. */
  assets?: AssetStore;
  /** Interval between workspace stream keep-alive comments. */
  workspaceHeartbeatMs?: number;
  /**
   * Creates the watcher that reads herdr's agents while a browser follows the
   * workspace stream. Absent by default, so tests never run `herdr`.
   */
  watchHerdr?: (onAgents: AgentsListener, watched: () => readonly string[]) => HerdrWatcher;
  /** Creates the watcher that reads `ps` for process trees left behind while a browser follows the workspace stream. Absent by default, so tests never run `ps`. */
  watchLeftovers?: (onTrees: (trees: LeftoverTree[], usage: Pick<Summary, 'agents' | 'kinds'>) => void) => LeftoverWatcher;
  /** Lists the herdr servers the user may turn on in the settings. Absent: none, as without herdr. */
  herdrTargets?: () => Promise<HerdrTarget[]>;
  /** Where Claude Code's status line writes usage limits; see `usageLimits.ts`. Absent: no `/api/usage`, so tests never touch `~/.claude`. */
  usageDir?: string;
  /** The answer drafts' `drafts.jsonl`, for the steward's KPIs. Absent: the KPIs count the user's answers only. */
  draftsFile?: string;
  /** Claude Code's session records (`~/.claude/projects`), for the tokens each agent used while the usage display is on. */
  claudeProjectsDir?: string;
  /**
   * Lets the UI tell an idle herdr agent that an investigation waits on it,
   * on the herdr servers the user turned sending on for. Absent: no poke
   * route, and sending cannot be turned on. With `autoAfterMs` or `nextStepAfterMs` the server also tells it on its
   * own, and keeps reading herdr's agents while no browser is open.
   */
  herdrPoke?: Omit<HerdrPokerOptions, 'registry' | 'log'>;
  /**
   * Lets the UI start a new claude in herdr in charge of an investigation, on
   * the herdr servers sending is on for, from this machine only. Absent: 404.
   */
  launchAgent?: LaunchAgent;
  /**
   * Lets the UI stop an investigation's herdr agents in an emergency, end the
   * assignee's process, and resume them. Absent: 404.
   */
  herdrStop?: Omit<HerdrStopperOptions, 'registry'>;
  /**
   * Lets the UI move herdr's focus to an investigation's assignee. `raise`
   * brings the herdr app to the front on this machine, for a page opened
   * here; without it only the focus moves. Absent: 404.
   */
  herdrFocus?: {
    run?: RunHerdr;
    raise?: () => Promise<void>;
    desktop?: (conversationId: string) => Promise<{ paneId: string; focus: () => Promise<void> } | undefined>;
  };
  /** Suggests the model for the launch form's "auto" choice from the investigation's objectives. Absent: always Sonnet. */
  suggestModel?: SuggestModel;
  /** TypeSafe's Jev, used instead of `suggestModel` while the settings choose it. Absent without an API key. */
  jevSuggestModel?: SuggestModel;
  /**
   * Lets the UI read the assignee's terminal through herdr, behind a password.
   * Absent: the route answers 404 AGENT_SCREEN_DISABLED.
   */
  agentScreen?: AgentScreenOptions;
  /** Checks for a newer commit and applies it; present only under the `npm start` supervisor. */
  update?: () => Promise<ServerUpdateResult>;
  /**
   * Looks up GitHub pull request and issue states for links. Absent by
   * default, so tests never reach GitHub; then the route answers 404.
   */
  githubLinks?: GithubLinkStatusOptions;
  /**
   * Creates the extractor that proposes presets with `claude -p`. Absent by
   * default, so tests never run `claude`; then extraction requests get 404.
   */
  extractPresets?: (registry: WorkspaceRegistry, behavior: () => BehaviorSettings) => PresetExtractor;
  /**
   * The networks other machines may connect on, for a server listening beyond loopback. Elsewhere
   * the server answers them 403 NETWORK_NOT_TRUSTED, its UI included. Absent: no check, and
   * `/api/network` answers 404.
   */
  trustedNetworks?: TrustedNetworks;
  /** Host names the server checks requests against, shown in the UI. Absent: not checked. */
  allowedHosts?: string[];
  /** The code the server runs, such as `git describe` output, shown in the UI. Absent: not shown. */
  version?: string;
  /** Mode for deterministic graph invariant checks on writes (`off` / `warn` / `enforce`), fixed. Absent: the behavior settings decide. */
  invariantsMode?: InvariantsMode;
  /**
   * Error codes that block writes even in `warn` mode, in place of the
   * "Graph invariants (Beta)" setting; defaults to
   * `VERIGRAPH_INVARIANTS_ENFORCE_CODES` when that is set.
   */
  invariantEnforceCodes?: ReadonlySet<InvariantCode>;
  /** Behavior settings fixed by environment variables; the settings show them and cannot change them. */
  behaviorEnv?: Partial<BehaviorSettings>;
  log?: (message: string) => void;
}

export type NextFunction = (error?: unknown) => void;

export interface ScenarioServer {
  readonly registry: WorkspaceRegistry;
  readonly assets: AssetStore;
  /** Scenario controller of the default investigation; throws when it has none. */
  readonly controller: ScenarioController;
  /** SSE broker of the default investigation. */
  readonly broker: SseBroker;
  /** Handles `/api/*` and `/mcp`; calls `next()` for everything else. */
  middleware: (req: IncomingMessage, res: ServerResponse, next: NextFunction) => void;
  /** Playback status of the default investigation. */
  getStatus: () => ScenarioStatus;
  /** Playback status of any demo-backed investigation. */
  getInvestigationStatus: (runtime: InvestigationRuntime) => ScenarioStatus;
  /** Stops timers and streams, then flushes and disposes the registry. */
  dispose: () => Promise<void>;
}

const MIN_INTERVAL_MS = 100;
const MAX_INTERVAL_MS = 10_000;
const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_WORKSPACE_HEARTBEAT_MS = 15_000;
/** Base64 inflates by 4/3; leave room for the JSON envelope and alt text. */
const MAX_ASSET_JSON_BYTES = Math.ceil((MAX_ASSET_BYTES * 4) / 3) + 64 * 1024;
const ASSET_FILE_PATH = new RegExp(`^${ASSET_URL_PREFIX}/([^/]+)$`);

const clampInterval = (ms: number): number => Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.round(ms)));

const readJsonBody = (req: IncomingMessage) => readJsonObject(req, MAX_BODY_BYTES);

const keyOf = (runtime: InvestigationRuntime): string => `${runtime.meta.projectId}/${runtime.meta.id}`;

/** A demo-backed investigation; scenario endpoints reject anything else. */
class NoScenarioError extends Error {
  readonly status = 404;
  readonly code = 'NO_SCENARIO';
}

const SCENARIO_ACTIONS: Record<ScenarioAction, 'GET' | 'POST'> = {
  status: 'GET',
  start: 'POST',
  pause: 'POST',
  step: 'POST',
  'run-all': 'POST',
  reset: 'POST',
};

const DEFAULT_SCENARIO_ROUTES: Record<string, ScenarioAction> = {
  [API_PATHS.status]: 'status',
  [API_PATHS.start]: 'start',
  [API_PATHS.pause]: 'pause',
  [API_PATHS.step]: 'step',
  [API_PATHS.runAll]: 'run-all',
  [API_PATHS.reset]: 'reset',
};

const text = (description: string) => str(description, 1);

const CREATE_PROJECT_SCHEMA = objectSchema(
  { id: text('Project id'), name: text('Project name'), description: z.string().describe('Description') },
  ['name'],
);
const UPDATE_PROJECT_SCHEMA = objectSchema(
  {
    name: text('Project name'),
    description: z.string().describe('Description'),
    archived: z.boolean().describe('Archived'),
    prGate: z.object({ enabled: z.boolean(), checks: z.array(z.record(z.string(), z.unknown())) }).describe('PR gate'),
    structureDiff: z.boolean().describe('Let verigraph-cli structure-diff run'),
    kpiWatchInvestigation: z.string().min(1).nullable().describe('Investigation the KPI watch writes to'),
    kpiWatchLaunch: z.string().min(1).nullable().describe('herdr server the KPI watch starts agents on'),
  },
  [],
  { minProperties: 1 },
);
const CREATE_INVESTIGATION_SCHEMA = objectSchema(
  {
    id: text('Investigation id'),
    title: text('Investigation title'),
    seedDemo: z.boolean(),
    createProjectIfMissing: z.boolean(),
    projectName: text('Name for a project created on the fly'),
  },
  ['title'],
);
const PRESET_FIELDS = {
  text: text('The instruction'),
  when: z.string().describe('When it applies; empty means always'),
  projects: z.array(z.string()).describe('Project ids; empty means every project'),
  enabled: z.boolean(),
};
const CREATE_PRESET_SCHEMA = objectSchema(PRESET_FIELDS, ['text']);
const UPDATE_PRESET_SCHEMA = objectSchema(
  { ...PRESET_FIELDS, archived: z.boolean().describe('Archives or restores; only an archived preset can be deleted') },
  [],
  { minProperties: 1 },
);
const PRESET_PATH = new RegExp(`^${PRESETS_API_PATH}/([^/]+)$`);
const HERDR_TARGET_IDS = z.array(z.string().regex(HERDR_TARGET).max(300)).max(100);
const HERDR_SETTINGS_SCHEMA = objectSchema({ watch: HERDR_TARGET_IDS, send: HERDR_TARGET_IDS }, ['watch', 'send']);
const SUGGESTION_PATH = new RegExp(`^${PRESET_SUGGESTIONS_API_PATH}/([^/]+)/(accept|reject)$`);
const ACCEPT_SUGGESTION_SCHEMA = objectSchema(PRESET_FIELDS, []);
const EXTRACT_PATH = `${PRESET_SUGGESTIONS_API_PATH}/extract`;
const EXTRACT_SCHEMA = objectSchema({ projectId: text('Project to read') }, ['projectId']);
const REVIEW_RUN_PATH = `${PRESET_REVIEWS_API_PATH}/run`;
const REVIEW_PATH = new RegExp(`^${PRESET_REVIEWS_API_PATH}/([^/]+)/(adopt|reject)$`);
const AUDIT_RUN_PATH = `${DECISION_AUDITS_API_PATH}/run`;
const FINDING_PATH = new RegExp(`^${DECISION_AUDITS_API_PATH}/findings/([^/]+)/dismiss$`);
const EXTRACT_PROMPT_PATH = `${PRESET_SUGGESTIONS_API_PATH}/prompt`;
const EXTRACT_PROMPT_SCHEMA = objectSchema(
  { projectId: text('Project'), text: z.string().max(4000).describe('Extra instructions for finding suggestions; empty clears them') },
  ['projectId', 'text'],
);

const LAUNCH_AGENT_SCHEMA = objectSchema(
  {
    target: z.string().regex(HERDR_TARGET).max(300),
    cwd: z.string().regex(/^\/[^\n\r]*$/).max(1000).describe('Absolute path of the repository'),
    worktree: z.boolean().describe('Start in a new worktree herdr names; false starts in cwd'),
    model: z.enum([...LAUNCH_MODELS, 'fable', 'antigravity']).describe("claude's --model, or antigravity to start agy; absent keeps claude's default"),
    resume: z.string().regex(RESUME_SESSION_ID_PATTERN).describe('Session id to resume in its own directory'),
  },
  ['target', 'cwd', 'worktree'],
);

const UPDATE_INVESTIGATION_SCHEMA = objectSchema(
  {
    title: text('Investigation title'),
    status: z.enum(INVESTIGATION_STATUSES),
    assignee: z.string().min(1).max(200).nullable(),
    stewardOptOut: z.boolean(),
    labels: z.array(z.string().trim().max(LABEL_MAX_LENGTH).regex(/^[^,、，\n]*$/, 'A label cannot contain a comma')).max(LABELS_MAX),
  },
  [],
  { minProperties: 1 },
);

// ── Workspace routes ─────────────────────────────────────────────────────

type WorkspaceRouteName =
  | 'projects'
  | 'project'
  | 'investigations'
  | 'investigation'
  | 'events'
  | 'history'
  | 'mentions'
  | 'graph'
  | 'scenario'
  | 'poke'
  | 'cleanUp'
  | 'launchAgent'
  | 'launchModel'
  | 'launchDefaults'
  | 'agentScreen'
  | 'agentStop'
  | 'agentFocus';

const ID = '([^/]+)';
const WORKSPACE_ROUTES: Array<{ name: WorkspaceRouteName; pattern: RegExp }> = [
  { name: 'projects', pattern: /^\/api\/projects\/?$/ },
  { name: 'project', pattern: new RegExp(`^/api/projects/${ID}/?$`) },
  { name: 'investigations', pattern: new RegExp(`^/api/projects/${ID}/investigations/?$`) },
  { name: 'investigation', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/?$`) },
  { name: 'events', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/events$`) },
  { name: 'history', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/history$`) },
  { name: 'mentions', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/mentions$`) },
  { name: 'graph', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/graph(/.*)?$`) },
  { name: 'scenario', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/scenario/([^/]+)$`) },
  { name: 'poke', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/poke$`) },
  { name: 'cleanUp', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/clean-up$`) },
  { name: 'launchAgent', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/launch-agent$`) },
  { name: 'launchDefaults', pattern: new RegExp(`^/api/projects/${ID}/launch-agent$`) },
  { name: 'launchModel', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/launch-agent/model$`) },
  { name: 'agentScreen', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/agent-screen$`) },
  { name: 'agentStop', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/(stop|terminate|resume)$`) },
  { name: 'agentFocus', pattern: new RegExp(`^/api/projects/${ID}/investigations/${ID}/focus$`) },
];

const isWorkspacePath = (pathname: string): boolean =>
  pathname === WORKSPACE_API_PATHS.projects || pathname.startsWith(`${WORKSPACE_API_PATHS.projects}/`);

const sendApiError = (res: ServerResponse, status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  sendJson(res, status, { error: { code, message } }, headers);

export function createScenarioServer(options: ScenarioServerOptions = {}): ScenarioServer {
  const log = options.log ?? (() => {});
  const registry = options.registry ?? new WorkspaceRegistry({ ...(options.persistence ? { persistence: options.persistence } : {}), ...(options.eventLog ? { eventLog: options.eventLog } : {}), ...(options.broker ? { broker: options.broker } : {}), log });
  const defaultIntervalMs = clampInterval(options.intervalMs ?? DEFAULT_PLAYBACK_INTERVAL_MS);
  const workspaceHeartbeatMs = options.workspaceHeartbeatMs ?? DEFAULT_WORKSPACE_HEARTBEAT_MS;
  const assets = options.assets ?? new MemoryAssetStore();

  // ── Playback (per investigation) ──────────────────────────────────────

  const timers = new Map<string, ReturnType<typeof setInterval>>();
  const intervals = new Map<string, number>();

  const requireController = (runtime: InvestigationRuntime): ScenarioController => {
    if (!runtime.scenarioController) {
      throw new NoScenarioError(`Investigation ${keyOf(runtime)} has no scenario attached; playback is only available for demo investigations`);
    }
    return runtime.scenarioController;
  };

  const getInvestigationStatus = (runtime: InvestigationRuntime): ScenarioStatus => {
    const controller = requireController(runtime);
    return {
      playing: timers.has(keyOf(runtime)),
      intervalMs: intervals.get(keyOf(runtime)) ?? defaultIntervalMs,
      clients: runtime.broker.getClientCount(),
      progress: controller.getProgress(),
      complete: controller.isComplete(),
      graphVersion: runtime.store.version,
      seq: runtime.store.seq,
    };
  };

  const stopTimer = (key: string): void => {
    const timer = timers.get(key);
    if (!timer) return;
    clearInterval(timer);
    timers.delete(key);
  };

  const pause = (runtime: InvestigationRuntime): void => stopTimer(keyOf(runtime));

  const start = (runtime: InvestigationRuntime, request: StartRequest): void => {
    const controller = requireController(runtime);
    const key = keyOf(runtime);
    if (request.intervalMs !== undefined) intervals.set(key, clampInterval(request.intervalMs));
    if (request.restart || controller.isComplete()) {
      pause(runtime);
      controller.reset();
    }
    if (timers.has(key)) return;
    const timer = setInterval(() => {
      try {
        controller.step();
      } catch (error) {
        stopTimer(key);
        log(`scenario step failed for ${key}: ${errorMessage(error)}`);
        return;
      }
      if (controller.isComplete()) stopTimer(key);
    }, intervals.get(key) ?? defaultIntervalMs);
    timer.unref();
    timers.set(key, timer);
  };

  const runScenarioAction = async (
    runtime: InvestigationRuntime,
    action: ScenarioAction,
    req: IncomingMessage,
  ): Promise<ScenarioStatus | StepResponse | RunAllResponse> => {
    const controller = requireController(runtime);
    switch (action) {
      case 'status':
        return getInvestigationStatus(runtime);
      case 'start': {
        const body = await readJsonBody(req);
        start(runtime, {
          restart: body.restart === true,
          ...(typeof body.intervalMs === 'number' && Number.isFinite(body.intervalMs) ? { intervalMs: body.intervalMs } : {}),
        });
        return getInvestigationStatus(runtime);
      }
      case 'pause':
        pause(runtime);
        return getInvestigationStatus(runtime);
      case 'step': {
        const result = controller.step();
        if (controller.isComplete()) pause(runtime);
        return {
          status: getInvestigationStatus(runtime),
          step: result
            ? { index: result.index, id: result.step.id, title: result.step.title, phase: result.step.phase, eventCount: result.events.length }
            : null,
        };
      }
      case 'run-all': {
        pause(runtime);
        const results = controller.runAll();
        return { status: getInvestigationStatus(runtime), stepsRun: results.length };
      }
      case 'reset':
        pause(runtime);
        controller.reset();
        return getInvestigationStatus(runtime);
    }
  };

  // ── Graph contexts ────────────────────────────────────────────────────

  const NO_ENFORCE_CODES: ReadonlySet<InvariantCode> = new Set();
  const fixedEnforceCodes =
    options.invariantEnforceCodes ??
    (process.env.VERIGRAPH_INVARIANTS_ENFORCE_CODES === undefined
      ? undefined
      : parseEnforceCodes(process.env.VERIGRAPH_INVARIANTS_ENFORCE_CODES));
  const invariantEnforceCodes = (): ReadonlySet<InvariantCode> =>
    fixedEnforceCodes ?? (registry.getInvariantsBeta() ? BETA_ENFORCE_CODES : NO_ENFORCE_CODES);
  const behaviorEnv = options.behaviorEnv ?? {};
  /** Read on every use, so a change in the settings applies without a restart. */
  const behavior = (): BehaviorSettings => ({ ...BEHAVIOR_DEFAULTS, ...registry.getBehavior(), ...behaviorEnv });
  const invariantsMode = (): InvariantsMode => options.invariantsMode ?? behavior().invariantsMode;

  const contextFor = (runtime: InvestigationRuntime, actor: ActorMeta | undefined): GraphContext => ({
    agent: runtime.agent,
    store: runtime.store,
    projectId: runtime.meta.projectId,
    investigationId: runtime.meta.id,
    investigationTitle: runtime.meta.title,
    ...(actor ? { actor } : {}),
    invariantsMode: invariantsMode(),
    invariantEnforceCodes: invariantEnforceCodes(),
    logInvariantWarning: (message) => log(`${runtime.meta.projectId}/${runtime.meta.id}: ${message}`),
    ...(options.draftsFile
      ? {
          recordInvariantCheck: (record) => {
            fileDraftStore(options.draftsFile!).append({
              type: 'invariant',
              projectId: runtime.meta.projectId,
              investigationId: runtime.meta.id,
              at: new Date().toISOString(),
              ...record,
            });
          },
        }
      : {}),
    beforeWrite: () => {
      pause(runtime);
      runtime.scenarioController?.setClock(new Date().toISOString());
    },
    recordActivity: () => registry.recordSessionActivity(runtime, actor),
    assertWaitable: (nodeId, target) =>
      registry.assertWaitable({ projectId: runtime.meta.projectId, investigationId: runtime.meta.id, nodeId }, target),
    mentionedBy: () => registry.crossMentions(runtime.meta.projectId, runtime.meta.id).mentionedBy,
    history: () => registry.readHistory(runtime.meta.projectId, runtime.meta.id),
    prGate: () => {
      return registry.getProject(runtime.meta.projectId)?.prGate;
    },
  });

  const defaultGraphApi = createGraphApi((req) => contextFor(registry.getDefaultInvestigation(), readActor(req)), log);
  /** Scoped graph API; the target runtime is attached per request. */
  const scopedTargets = new WeakMap<IncomingMessage, InvestigationRuntime>();
  const scopedGraphApi = createGraphApi((req) => contextFor(scopedTargets.get(req)!, readActor(req)), log);
  const claudeToolUses = createClaudeToolUses();
  const handleClaudeToolUse = createClaudeToolUseHandler(claudeToolUses);
  const hookPresets = createHookPresets();
  const handleHookPresets = createHookPresetsHandler(hookPresets);
  const mcp: McpHandler = createMcpHandler({ registry, contextFor, assets, log, claudeToolUses, hookPresets, onJourney: (projectId, action) => noteJourney(projectId, action, 'agent'),
    onToolCall: (call) => {
      if (!options.draftsFile) return;
      // The call has already happened; a lost KPI line is only logged, so the agent does not repeat a write.
      fileDraftStore(options.draftsFile, log).append({ type: 'tool', ...call });
    },
  });

  // ── Workspace meta stream ─────────────────────────────────────────────

  /** Each open workspace stream: the last snapshot it got when it takes patches, and the bytes sent since `since` for the KPIs. */
  interface WorkspaceClient { last?: WorkspaceSnapshot; patch: boolean; bytes: number; since: number; leftovers: boolean }
  /** Command lines can carry secrets, so only this machine and logged-in screens get the leftover processes. */
  const withoutLeftovers = ({ leftovers: _, processes: __, ...rest }: WorkspaceSnapshot): WorkspaceSnapshot => rest;
  const workspaceClients = new Map<ServerResponse, WorkspaceClient>();
  const sendWorkspace = (res: ServerResponse, client: WorkspaceClient, frame: string): void => {
    client.bytes += Buffer.byteLength(frame);
    res.write(frame);
  };
  /** Records the bytes a stream was sent since the last record, so the KPIs can show the traffic per hour. */
  const recordStreamTraffic = (stream: StreamLine['stream'], projectId: string, client: { bytes: number; since: number; patch?: boolean }, now = Date.now()): void => {
    if (options.draftsFile && client.bytes > 0) {
      fileDraftStore(options.draftsFile, log).append({ type: 'stream', projectId, stream, at: new Date(now).toISOString(), bytes: client.bytes, ms: now - client.since, patch: client.patch ?? false });
    }
    client.bytes = 0;
    client.since = now;
  };
  const recordWorkspaceTraffic = (client: WorkspaceClient, now = Date.now()): void => recordStreamTraffic('workspaces', '', client, now);
  /** Open graph streams, so the last of their traffic is recorded when the server stops. */
  const graphClients = new Map<ServerResponse, { projectId: string; bytes: number; since: number }>();
  /** Counts what the graph stream writes to `res` and records it hourly and when the stream closes. */
  const measureGraphStream = (projectId: string, res: ServerResponse): void => {
    const client = { projectId, bytes: 0, since: Date.now() };
    graphClients.set(res, client);
    const write = res.write.bind(res) as (...args: unknown[]) => boolean;
    res.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      client.bytes += Buffer.byteLength(chunk);
      if (Date.now() - client.since >= 3_600_000) recordStreamTraffic('graph', projectId, client);
      return write(chunk, ...rest);
    }) as typeof res.write;
    res.once('close', () => {
      if (graphClients.delete(res)) recordStreamTraffic('graph', projectId, client);
    });
  };
  const minutesMs = (minutes: number) => (minutes > 0 ? minutes * 60_000 : undefined);
  const poker = options.herdrPoke
    ? createHerdrPoker({
        autoAfterMs: () => minutesMs(behavior().autoPokeMinutes),
        nextStepAfterMs: () => minutesMs(behavior().nextStepAskMinutes),
        ...(options.draftsFile ? { store: fileDraftStore(options.draftsFile) } : {}),
        ...options.herdrPoke,
        registry,
        log,
      })
    : undefined;
  const stopper = options.herdrStop ? createHerdrStopper({ ...options.herdrStop, registry }) : undefined;
  const agentScreen = options.agentScreen ? createAgentScreen(options.agentScreen) : undefined;

  const loggedIn = (req: IncomingMessage): boolean => agentScreen!.verify(readCookie(req, AGENT_LOGIN_COOKIE));
  /** Settings may be changed on this machine, or from another one that logged in with the agent view password. Trusted networks stay on this machine. */
  const canEditSettings = (req: IncomingMessage): boolean => isLoopbackRequest(req) || (agentScreen !== undefined && loggedIn(req));

  /** Answers 401 and returns false unless this browser logged in with the agent view password. */
  const checkAgentViewPassword = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (loggedIn(req)) return true;
    sendApiError(res, 401, 'PASSWORD_REQUIRED', 'Log in with the agent view password first');
    return false;
  };

  /**
   * Trades the agent view password for a login cookie. Not Secure: the server is reached over plain http on the LAN.
   * HttpOnly keeps it from scripts, SameSite=Strict from other sites' requests; isLocalOrigin already refuses those too.
   */
  const handleAgentLogin = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'POST' && method !== 'DELETE') return methodNotAllowed(res, req, ['POST', 'DELETE']);
    if (!agentScreen) return sendApiError(res, 404, 'AGENT_SCREEN_DISABLED', 'The server has no agent view password');
    const cookie = (value: string, maxAgeSec: number) => `${AGENT_LOGIN_COOKIE}=${value}; Path=/api; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Strict`;
    if (method === 'DELETE') {
      res.setHeader('Set-Cookie', cookie('', 0));
      return sendJson(res, 200, {});
    }
    const body = await readJsonBody(req);
    const checked = agentScreen.check(typeof body.password === 'string' ? body.password : undefined);
    if (!checked.ok) {
      if (checked.retryAfterSec !== undefined) {
        return sendApiError(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many wrong passwords; try again later', { 'Retry-After': String(checked.retryAfterSec) });
      }
      return sendApiError(res, 401, 'PASSWORD_REQUIRED', 'Wrong agent view password');
    }
    res.setHeader('Set-Cookie', cookie(agentScreen.issue(), LOGIN_TTL_MS / 1000));
    sendJson(res, 200, {});
  };

  /** Another machine needs the agent view password to reach an agent: a phone on the LAN may, a stranger on it may not. */
  const checkRemoteAgentAccess = (req: IncomingMessage, res: ServerResponse, what: string): boolean => {
    if (isLoopbackRequest(req)) return true;
    if (!agentScreen) {
      sendApiError(res, 403, 'AGENT_SCREEN_DISABLED', `Start the server with VERIGRAPH_AGENT_VIEW_PASSWORD to ${what} from another machine`);
      return false;
    }
    return checkAgentViewPassword(req, res);
  };
  const githubLinks = options.githubLinks ? createGithubLinkStatus({ log, ...options.githubLinks }) : undefined;
  // The settings may turn sending on its own on at any time.
  const autoPoke = poker !== undefined;
  const readAgentUsage = options.usageDir && options.claudeProjectsDir ? createAgentUsageReader(options.usageDir, options.claudeProjectsDir) : undefined;
  const readTokenHealth = options.usageDir && options.claudeProjectsDir ? createTokenHealthReader(options.claudeProjectsDir) : undefined;
  const readSessionCalls = options.usageDir && options.claudeProjectsDir ? createSessionCallsReader(options.claudeProjectsDir) : undefined;
  // Only agents on this machine: the files of one on an SSH machine are there.
  const withUsage = (agents: ReadonlyMap<string, HerdrAgent>): ReadonlyMap<string, HerdrAgent> => {
    if (!readAgentUsage || !usageEnabled(options.usageDir!)) return agents;
    return new Map(
      [...agents].map(([id, agent]) => {
        const usage = agent.target.startsWith('session:') ? readAgentUsage(id) : undefined;
        return [id, usage ? { ...agent, usage } : agent];
      }),
    );
  };
  const herdr = options.watchHerdr?.(
    (agents) => {
      registry.setHerdrAgents(withUsage(agents));
      void poker?.auto();
    },
    () => registry.getHerdrSettings().watch,
  );
  // Keyed by pid and command, so a pid the system reuses counts as a new tree.
  let shownLeftovers = new Set<string>();
  let shownFor = '';
  let usageWrittenAt = 0;
  const leftoverWatcher = options.watchLeftovers?.((trees, usage) => {
    registry.setLeftovers(trees);
    const processes = registry.setProcesses(usage.agents, usage.kinds);
    const now = new Set(trees.map((t) => `${t.pid} ${t.args}`));
    const projectId = behavior().resourceKpiProject;
    // A newly picked project starts with what runs now, so it gets no "gone" without an "appear".
    if (projectId !== shownFor) shownLeftovers = new Set();
    shownFor = projectId;
    if (options.draftsFile && projectId) {
      const store = fileDraftStore(options.draftsFile);
      const at = new Date().toISOString();
      for (const key of now) if (!shownLeftovers.has(key)) store.append({ type: 'leftover', projectId, at, event: 'appear', key });
      for (const key of shownLeftovers) if (!now.has(key)) store.append({ type: 'leftover', projectId, at, event: 'gone', key });
    }
    shownLeftovers = now;
    // Every quarter hour is enough to tell how much of the agents' memory has an investigation to show it under.
    const linkedKb = processes.investigations.reduce((sum, i) => sum + i.rssKb, 0);
    if (options.draftsFile && projectId && linkedKb + processes.unlinked.rssKb > 0 && Date.now() - usageWrittenAt >= 15 * 60_000) {
      usageWrittenAt = Date.now();
      fileDraftStore(options.draftsFile).append({ type: 'processes', projectId, at: new Date().toISOString(), linkedKb, totalKb: linkedKb + processes.unlinked.rssKb });
    }
  });
  // Sending on its own needs herdr's agents even while no browser is open.
  if (autoPoke) herdr?.start();
  const extractor = options.extractPresets?.(registry, behavior);
  extractor?.start();
  let workspaceHeartbeat: ReturnType<typeof setInterval> | null = null;
  let unsubscribeWorkspace: (() => void) | null = null;
  let disposed = false;

  const workspaceFrame = (snapshot: WorkspaceSnapshot): string =>
    `event: ${WORKSPACE_SSE_EVENT}\ndata: ${JSON.stringify(snapshot)}\n\n`;
  const workspacePatchFrame = (patch: WorkspacePatch): string =>
    `event: ${WORKSPACE_PATCH_SSE_EVENT}\ndata: ${JSON.stringify(patch)}\n\n`;

  const stopWorkspaceFeed = (): void => {
    if (!autoPoke) herdr?.stop();
    leftoverWatcher?.stop();
    registry.clearProcesses();
    if (workspaceHeartbeat) clearInterval(workspaceHeartbeat);
    workspaceHeartbeat = null;
    unsubscribeWorkspace?.();
    unsubscribeWorkspace = null;
  };

  const dropWorkspaceClient = (res: ServerResponse): void => {
    const client = workspaceClients.get(res);
    if (!client) return;
    recordWorkspaceTraffic(client);
    workspaceClients.delete(res);
    if (workspaceClients.size === 0) stopWorkspaceFeed();
  };

  const broadcastWorkspace = (all: WorkspaceSnapshot): void => {
    const shared = withoutLeftovers(all);
    const fulls = new Map<WorkspaceSnapshot, string>();
    // Streams that last got the same snapshot share one patch frame.
    const patches = new Map<WorkspaceSnapshot, string>();
    for (const [client, state] of [...workspaceClients]) {
      if (client.writableEnded || client.destroyed) {
        dropWorkspaceClient(client);
        continue;
      }
      const snapshot = state.leftovers ? all : shared;
      const full = (): string => fulls.get(snapshot) ?? fulls.set(snapshot, workspaceFrame(snapshot)).get(snapshot)!;
      if (!state.last) {
        sendWorkspace(client, state, full());
        continue;
      }
      let frame = patches.get(state.last);
      if (frame === undefined) {
        const patch = diffWorkspace(state.last, snapshot);
        frame = patch === null ? full() : patch ? workspacePatchFrame(patch) : '';
        patches.set(state.last, frame);
      }
      state.last = snapshot;
      if (frame) sendWorkspace(client, state, frame);
    }
  };

  const handleWorkspaceStream = (req: IncomingMessage, res: ServerResponse): void => {
    if (disposed) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Server disposed\n');
      return;
    }
    res.writeHead(200, SSE_HEADERS);
    res.flushHeaders();
    req.socket.setKeepAlive?.(true);
    req.socket.setNoDelay?.(true);
    const leftovers = canEditSettings(req);
    const snapshot = leftovers ? registry.listProjects() : withoutLeftovers(registry.listProjects());
    const patch = new URL(req.url ?? '/', 'http://localhost').searchParams.get('patch') === '1';
    // Kept in the same synchronous step as the write: change notices arrive in a later microtask.
    const client: WorkspaceClient = { ...(patch ? { last: snapshot } : {}), patch, bytes: 0, since: Date.now(), leftovers };
    workspaceClients.set(res, client);
    sendWorkspace(res, client, `retry: 1500\n\n${workspaceFrame(snapshot)}`);
    herdr?.start();
    leftoverWatcher?.start();
    if (!unsubscribeWorkspace) {
      unsubscribeWorkspace = registry.subscribeWorkspaceChanges((snapshot) => {
        broadcastWorkspace(snapshot);
      });
    }
    if (!workspaceHeartbeat) {
      workspaceHeartbeat = setInterval(() => {
        const now = Date.now();
        for (const [res, client] of workspaceClients) {
          sendWorkspace(res, client, ': keep-alive\n\n');
          // A stream left open for days still shows up in the KPIs.
          if (now - client.since >= 3_600_000) recordWorkspaceTraffic(client, now);
        }
      }, workspaceHeartbeatMs);
      workspaceHeartbeat.unref();
    }
    const cleanup = () => dropWorkspaceClient(res);
    req.on('close', cleanup);
    res.on('close', cleanup);
  };

  // ── Workspace REST ────────────────────────────────────────────────────

  const methodNotAllowed = (res: ServerResponse, req: IncomingMessage, allowed: string[]): void =>
    sendApiError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method ?? '?'} not allowed`, { Allow: allowed.join(', ') });

  /** What the launch form starts with in a project: the servers sending is on for, and the repository to start from. */
  const launchDefaults = async (projectId: string): Promise<LaunchAgentInfo> => {
    const send = registry.getHerdrSettings().send;
    const targets = ((await options.herdrTargets?.()) ?? []).filter((target) => send.includes(target.id));
    const recent = registry.recentCwd(projectId);
    const saved = registry.getLaunchDir(projectId);
    const cwd = (saved && existsSync(saved) ? saved : undefined) ?? (recent ? await repositoryOf(recent) : undefined);
    return { targets, ...(cwd ? { cwd } : {}) };
  };

  const handleWorkspaceRequest = async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> => {
    const hit = WORKSPACE_ROUTES.map((route) => ({ route, match: route.pattern.exec(pathname) })).find((m) => m.match);
    if (!hit) {
      sendApiError(res, 404, 'NOT_FOUND', `No workspace API route for ${pathname}`);
      return;
    }
    const [, rawProject, rawInvestigation, rawRest] = hit.match!;
    const method = req.method ?? 'GET';
    const projectId = rawProject !== undefined ? decodeURIComponent(rawProject) : '';
    const investigationId = rawInvestigation !== undefined ? decodeURIComponent(rawInvestigation) : '';
    switch (hit.route.name) {
      case 'projects': {
        if (method === 'GET') return sendJson(res, 200, canEditSettings(req) ? registry.listProjects() : withoutLeftovers(registry.listProjects()));
        if (method !== 'POST') return methodNotAllowed(res, req, ['GET', 'POST']);
        const body = await readJsonBody(req);
        validateInput(CREATE_PROJECT_SCHEMA, body, 'body');
        const project = registry.createProject(body as unknown as CreateProjectRequest);
        return sendJson(res, 201, { project });
      }
      case 'project': {
        if (method === 'GET') {
          const investigations = registry.listInvestigations(projectId);
          return sendJson(res, 200, { project: registry.getProject(projectId), investigations, canEdit: canEditSettings(req) });
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          validateInput(UPDATE_PROJECT_SCHEMA, body, 'body');
          const { prGate, structureDiff, kpiWatchInvestigation, kpiWatchLaunch } = body as UpdateProjectRequest;
          if ((prGate !== undefined || structureDiff !== undefined || kpiWatchInvestigation !== undefined || kpiWatchLaunch !== undefined) && !canEditSettings(req)) {
            return sendApiError(res, 403, 'FORBIDDEN', 'The PR gate, structure diffs and the KPI watch can only be changed on the machine the server runs on, or after logging in');
          }
          if (kpiWatchLaunch && (!options.launchAgent || !registry.getHerdrSettings().send.includes(kpiWatchLaunch))) {
            return sendApiError(res, 403, 'FORBIDDEN', 'Sending is not turned on for that herdr server');
          }
          const project = registry.updateProject(projectId, body as UpdateProjectRequest);
          return sendJson(res, 200, { project });
        }
        return methodNotAllowed(res, req, ['GET', 'PATCH']);
      }
      case 'investigations': {
        if (method === 'GET') {
          const investigations = registry.listInvestigations(projectId);
          return sendJson(res, 200, { project: registry.getProject(projectId), investigations });
        }
        if (method !== 'POST') return methodNotAllowed(res, req, ['GET', 'POST']);
        const body = await readJsonBody(req);
        validateInput(CREATE_INVESTIGATION_SCHEMA, body, 'body');
        const runtime = registry.createInvestigation(projectId, body as unknown as CreateInvestigationRequest);
        const investigation = registry.getInvestigationSummary(runtime.meta.projectId, runtime.meta.id);
        return sendJson(res, 201, { investigation });
      }
      case 'investigation': {
        if (method === 'GET') {
          return sendJson(res, 200, { investigation: registry.getInvestigationSummary(projectId, investigationId) });
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          validateInput(UPDATE_INVESTIGATION_SCHEMA, body, 'body');
          const update = body as UpdateInvestigationRequest;
          const id = update.assignee;
          let desktopAssignee: string | undefined;
          if (id && isLoopbackRequest(req) && !registry.herdrAgent(id) && options.herdrFocus?.desktop) {
            try {
              if (await options.herdrFocus.desktop(id)) desktopAssignee = id;
            } catch (error) {
              return sendApiError(res, 502, 'HERDR_FOCUS_FAILED', errorMessage(error));
            }
          }
          registry.updateInvestigation(projectId, investigationId, update, desktopAssignee);
          return sendJson(res, 200, { investigation: registry.getInvestigationSummary(projectId, investigationId) });
        }
        // Investigations are archived, never deleted.
        return methodNotAllowed(res, req, ['GET', 'PATCH']);
      }
      case 'events': {
        if (method !== 'GET') return methodNotAllowed(res, req, ['GET']);
        const { broker } = registry.requireInvestigation(projectId, investigationId);
        measureGraphStream(projectId, res);
        broker.handleStreamRequest(req, res);
        return;
      }
      case 'history': {
        if (method !== 'GET') return methodNotAllowed(res, req, ['GET']);
        return sendJson(res, 200, { events: registry.readHistory(projectId, investigationId) });
      }
      case 'mentions': {
        if (method !== 'GET') return methodNotAllowed(res, req, ['GET']);
        return sendJson(res, 200, registry.crossMentions(projectId, investigationId));
      }
      case 'graph': {
        scopedTargets.set(req, registry.requireInvestigation(projectId, investigationId));
        await scopedGraphApi(req, res, pathname, rawRest ?? '');
        // An answer the user just sent may be to the loop inspector, which then shows its verdict.
        if (method === 'POST' && res.statusCode < 300 && /\/respond-human$|\/drafts\/send$/.test(rawRest ?? '')) extractor?.answered(projectId);
        return;
      }
      case 'scenario': {
        const action = decodeURIComponent(rawRest!) as ScenarioAction;
        if (!Object.hasOwn(SCENARIO_ACTIONS, action)) {
          return sendApiError(res, 404, 'NOT_FOUND', `Unknown scenario action: ${action}`);
        }
        if (method !== SCENARIO_ACTIONS[action]) return methodNotAllowed(res, req, [SCENARIO_ACTIONS[action]]);
        return sendJson(res, 200, await runScenarioAction(registry.requireInvestigation(projectId, investigationId), action, req));
      }
      case 'poke': {
        if (!poker) return sendApiError(res, 404, 'NOT_FOUND', 'Telling agents through herdr is not enabled');
        // GET only checks, so a question is not saved as a memo when the agents cannot be told about it.
        if (method !== 'POST' && method !== 'GET') return methodNotAllowed(res, req, ['GET', 'POST']);
        if (!checkRemoteAgentAccess(req, res, 'tell agents')) return;
        registry.requireInvestigation(projectId, investigationId);
        if (method === 'GET') return sendJson(res, 200, { ok: true });
        return sendJson(res, 200, await poker.poke(projectId, investigationId));
      }
      case 'cleanUp': {
        if (!poker || !options.herdrPoke?.removeWorktree) return sendApiError(res, 404, 'NOT_FOUND', 'Closing workspaces through herdr is not enabled');
        if (method !== 'POST') return methodNotAllowed(res, req, ['POST']);
        if (!checkRemoteAgentAccess(req, res, 'close agents')) return;
        const { meta } = registry.requireInvestigation(projectId, investigationId);
        if (meta.status !== 'resolved' && meta.status !== 'archived') return sendApiError(res, 409, 'NOT_RESOLVED', 'Cannot remove the workspace of an open investigation; resolve or archive it first');
        return sendJson(res, 200, { outcome: await poker.cleanUp(projectId, investigationId) });
      }
      case 'launchAgent': {
        const launch = options.launchAgent;
        if (!launch) return sendApiError(res, 404, 'NOT_FOUND', 'Starting agents through herdr is not enabled');
        if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res, req, ['GET', 'POST']);
        if (!checkRemoteAgentAccess(req, res, 'start agents')) return;
        registry.requireInvestigation(projectId, investigationId);
        const send = registry.getHerdrSettings().send;
        if (method === 'GET') {
          const candidate = registry.resumeCandidate(projectId, investigationId);
          const resume = candidate && { ...candidate, missing: !existsSync(candidate.cwd) };
          const info: LaunchAgentInfo = { ...(await launchDefaults(projectId)), ...(resume ? { resume } : {}) };
          return sendJson(res, 200, info);
        }
        const body = await readJsonBody(req);
        validateInput(LAUNCH_AGENT_SCHEMA, body, 'body');
        const input = body as unknown as LaunchAgentRequest;
        if (!send.includes(input.target)) {
          return sendApiError(res, 403, 'FORBIDDEN', 'Sending is not turned on for that herdr server');
        }
        // Only the session the form offered, so a client cannot run claude --resume on any id it names.
        const candidate = input.resume ? registry.resumeCandidate(projectId, investigationId) : undefined;
        if (input.resume && candidate?.sessionId !== input.resume) {
          return sendApiError(res, 409, 'RESUME_NOT_CANDIDATE', 'That session is not the one to resume for this investigation');
        }
        if (candidate?.running) {
          return sendApiError(res, 409, 'RESUME_RUNNING', 'That session is still running in herdr; link it instead');
        }
        let launched;
        try {
          launched = await launch({
            projectId,
            investigationId,
            ...input,
            ...(candidate ? { cwd: candidate.cwd, worktree: false } : {}),
            takenNames: registry.herdrAgentNames(input.target),
          });
        } catch (error) {
          log(`Starting an agent on ${input.target} failed: ${errorMessage(error)}`);
          return sendApiError(res, 502, 'HERDR_LAUNCH_FAILED', errorMessage(error));
        }
        // A resumed session's directory is usually a worktree, not the repository to start from next time.
        if (!candidate) registry.setLaunchDir(projectId, input.cwd);
        if (launched.conversationId) registry.assignLaunched(projectId, investigationId, launched.conversationId);
        else registry.assignOnPane(projectId, investigationId, input.target, launched.paneId);
        const response: LaunchAgentResponse = { name: launched.name, paneId: launched.paneId, blocked: launched.blocked };
        return sendJson(res, 200, response);
      }
      case 'launchDefaults': {
        if (!options.launchAgent) return sendApiError(res, 404, 'NOT_FOUND', 'Starting agents through herdr is not enabled');
        if (method !== 'GET') return methodNotAllowed(res, req, ['GET']);
        if (!checkRemoteAgentAccess(req, res, 'start agents')) return;
        if (!registry.getProject(projectId)) return sendApiError(res, 404, 'NOT_FOUND', `Project ${projectId} not found`);
        return sendJson(res, 200, await launchDefaults(projectId));
      }
      case 'launchModel': {
        if (!options.launchAgent) return sendApiError(res, 404, 'NOT_FOUND', 'Starting agents through herdr is not enabled');
        if (method !== 'GET') return methodNotAllowed(res, req, ['GET']);
        if (!checkRemoteAgentAccess(req, res, 'start agents')) return;
        const runtime = registry.requireInvestigation(projectId, investigationId);
        // The launched agent works toward the objectives, so they are what the judge reads.
        const objectives = Object.values(runtime.store.getGraph().nodes).filter((node) => node.kind === 'objective');
        const request = objectives.length
          ? objectives.map((node) => [node.title, node.detail, node.kind === 'objective' ? node.doneWhen : undefined].filter(Boolean).join('\n')).join('\n\n')
          : runtime.meta.title;
        let suggestion: LaunchModelSuggestion;
        try {
          // Read on every judgment, so a change in the settings applies to the next one.
          const judge = registry.getModelJudge() === 'jev' && options.jevSuggestModel ? options.jevSuggestModel : options.suggestModel;
          if (!judge) throw new Error('No judge');
          const draftsFile = options.draftsFile;
          const onUsage = draftsFile
            ? (usage: ClaudeUsage) => fileDraftStore(draftsFile).append({ type: 'usage', projectId, at: new Date().toISOString(), by: 'model', ...usage })
            : undefined;
          suggestion = await judge(request, new URL(req.url ?? '/', 'http://localhost').searchParams.get('locale') === 'en' ? 'en' : 'ja', onUsage);
        } catch (error) {
          log(`Model suggestion failed: ${errorMessage(error)}`);
          suggestion = { model: 'sonnet', fallback: true };
        }
        return sendJson(res, 200, suggestion);
      }
      case 'agentStop': {
        if (!stopper) return sendApiError(res, 404, 'NOT_FOUND', 'Stopping agents through herdr is not enabled');
        if (method !== 'POST') return methodNotAllowed(res, req, ['POST']);
        if (!checkRemoteAgentAccess(req, res, 'stop agents')) return;
        registry.requireInvestigation(projectId, investigationId);
        if (rawRest === 'stop') return sendJson(res, 200, await stopper.stop(projectId, investigationId));
        if (rawRest === 'terminate') return sendJson(res, 200, await stopper.terminate(projectId, investigationId));
        let restarted: boolean;
        try {
          ({ restarted } = await stopper.resume(projectId, investigationId));
        } catch (error) {
          return sendApiError(res, 502, 'HERDR_RESUME_FAILED', errorMessage(error));
        }
        // A restarted agent got the turn with its first prompt; one only interrupted is told once, as the poke button would.
        const told = restarted || !poker ? { sent: [], skipped: [] } : await poker.poke(projectId, investigationId);
        return sendJson(res, 200, { restarted, ...told });
      }
      case 'agentFocus': {
        const focus = options.herdrFocus;
        if (!focus) return sendApiError(res, 404, 'NOT_FOUND', 'Switching to agents in herdr is not enabled');
        if (method !== 'POST') return methodNotAllowed(res, req, ['POST']);
        if (!checkRemoteAgentAccess(req, res, 'focus agents')) return;
        // Only the assignee's pane: the client never names a pane.
        const assignee = registry.requireInvestigation(projectId, investigationId).meta.assignee;
        if (!assignee) return sendApiError(res, 404, 'NO_ASSIGNEE', 'This investigation has no assigned agent');
        const agent = registry.herdrAgent(assignee.conversationId);
        let paneId = agent?.paneId;
        try {
          if (agent) {
            await (focus.run ?? runHerdr)([...targetArgs(agent.target), 'agent', 'focus', agent.paneId]);
          } else if (isLoopbackRequest(req)) {
            const desktop = await focus.desktop?.(assignee.conversationId);
            await desktop?.focus();
            paneId = desktop?.paneId;
          }
          if (!paneId) return sendApiError(res, 404, 'AGENT_NOT_RUNNING', 'The assigned agent is not running in herdr');
        } catch (error) {
          return sendApiError(res, 502, 'HERDR_FOCUS_FAILED', errorMessage(error));
        }
        // A window popping up helps only whoever sits at this machine; the focus has moved either way.
        let raised = false;
        if (focus.raise && isLoopbackRequest(req)) {
          raised = await focus.raise().then(
            () => true,
            (error) => (log(`Raising the herdr app failed: ${errorMessage(error)}`), false),
          );
        }
        return sendJson(res, 200, { paneId, raised });
      }
      case 'agentScreen': {
        if (!agentScreen) {
          return sendApiError(res, 404, 'AGENT_SCREEN_DISABLED', 'Start the server with VERIGRAPH_AGENT_VIEW_PASSWORD to read agent screens');
        }
        if (method !== 'GET') return methodNotAllowed(res, req, ['GET']);
        // Before anything about the investigation, so a wrong password learns nothing.
        if (!checkAgentViewPassword(req, res)) return;
        // Only the assignee's pane: the client never names a pane, so this cannot read any other terminal.
        const assignee = registry.requireInvestigation(projectId, investigationId).meta.assignee;
        if (!assignee) return sendApiError(res, 404, 'NO_ASSIGNEE', 'The investigation has no assigned agent');
        const agent = registry.herdrAgent(assignee.conversationId);
        if (!agent) return sendApiError(res, 404, 'AGENT_NOT_RUNNING', 'The assigned agent is not running in herdr');
        let screen: ScreenRead;
        try {
          screen = await agentScreen.read(agent.target, agent.paneId);
        } catch (error) {
          log(`Reading ${agent.paneId} on ${agent.target} failed: ${errorMessage(error)}`);
          return sendApiError(res, 502, 'HERDR_READ_FAILED', errorMessage(error));
        }
        return sendJson(res, 200, {
          paneId: agent.paneId,
          text: screen.text,
          ...(screen.source === 'visible' ? { visibleOnly: true } : {}),
          readAt: new Date().toISOString(),
        });
      }
    }
  };

  // ── herdr ─────────────────────────────────────────────────────────────

  /** Watching and sending are the user's choice, made on this machine: a page opened over the network may only look. */
  const handleHerdr = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    if (method === 'PUT') {
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'herdr settings can only be changed on the machine the server runs on, or after logging in');
      const body = await readJsonBody(req);
      validateInput(HERDR_SETTINGS_SCHEMA, body, 'body');
      registry.setHerdrSettings(body as unknown as HerdrSettings);
    }
    const settings = registry.getHerdrSettings();
    const targets = (await options.herdrTargets?.()) ?? [];
    // A watched herdr server that is gone stays listed, so it can be turned off.
    for (const id of settings.watch) {
      if (!targets.some((target) => target.id === id)) {
        const [kind, label] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
        targets.push({ id, kind: kind as HerdrTarget['kind'], label, available: false });
      }
    }
    const info: HerdrSettingsInfo = { ...settings, targets, canEdit };
    return sendJson(res, 200, info);
  };

  const handleStopAll = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!stopper) return sendApiError(res, 404, 'NOT_FOUND', 'Stopping agents through herdr is not enabled');
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res, req, ['GET', 'POST']);
    if (!checkRemoteAgentAccess(req, res, 'stop agents')) return;
    if (method === 'GET') return sendJson(res, 200, { candidates: await stopper.preview() } satisfies StopAllPreview);
    const body = (await readJsonBody(req)) as Partial<StopAllRequest> | undefined;
    const investigations = body?.investigations;
    if (!Array.isArray(investigations) || !investigations.every((i) => typeof i?.projectId === 'string' && typeof i?.investigationId === 'string')) {
      return sendApiError(res, 400, 'INVALID_INPUT', 'investigations must list { projectId, investigationId }');
    }
    for (const { projectId, investigationId } of investigations) registry.requireInvestigation(projectId, investigationId);
    return sendJson(res, 200, await stopper.stopAll({ investigations }));
  };

  /** Only this machine may trust a network: a machine on an untrusted one cannot reach the server at all. */
  const handleNetwork = async (req: IncomingMessage, res: ServerResponse, networks: TrustedNetworks): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST' && method !== 'PATCH' && method !== 'DELETE') return methodNotAllowed(res, req, ['GET', 'POST', 'PATCH', 'DELETE']);
    const canEdit = isLoopbackRequest(req);
    try {
      if (method !== 'GET' && !canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'Trusted networks can only be changed on the machine the server runs on');
      if (method === 'POST') {
        const body = await readJsonBody(req);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 100) return sendApiError(res, 400, 'INVALID_INPUT', 'body.name must be 1 to 100 characters');
        await networks.refresh();
        if (!networks.info(canEdit).identified) return sendApiError(res, 409, 'NETWORK_UNIDENTIFIED', 'The current network cannot be told apart');
        networks.add(name);
      }
      if (method === 'PATCH') {
        const id = readQuery(req, 'id');
        const body = await readJsonBody(req);
        if (!id || typeof body.archived !== 'boolean') return sendApiError(res, 400, 'INVALID_INPUT', 'id and body.archived (a boolean) are required');
        if (!networks.setArchived(id, body.archived)) return sendApiError(res, 404, 'NOT_FOUND', `No trusted network ${id}`);
      }
      if (method === 'DELETE') {
        const id = readQuery(req, 'id');
        if (!id) return sendApiError(res, 400, 'INVALID_INPUT', 'id is required');
        if (!networks.info(canEdit).networks.some((n) => n.id === id)) return sendApiError(res, 404, 'NOT_FOUND', `No trusted network ${id}`);
        if (!networks.remove(id)) return sendApiError(res, 409, 'CONFLICT', 'Stop trusting the network before deleting it');
      }
      return sendJson(res, 200, networks.info(canEdit));
    } catch (error) {
      if (error instanceof HttpError) return sendApiError(res, error.status, 'INVALID_REQUEST', error.message);
      throw error;
    }
  };

  const handleUsage = async (req: IncomingMessage, res: ServerResponse, dir: string): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    if (method === 'PUT') {
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'The usage display can only be turned on or off on the machine the server runs on');
      const body = await readJsonBody(req);
      if (typeof body.enabled !== 'boolean') return sendApiError(res, 400, 'INVALID_INPUT', 'body.enabled must be a boolean');
      setUsageEnabled(dir, body.enabled);
    }
    const enabled = usageEnabled(dir);
    const info: UsageInfo = { enabled, canEdit, ...(enabled ? readUsageLimits(dir) : {}) };
    return sendJson(res, 200, info);
  };

  const handleAlerts = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    if (method === 'PUT') {
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'Agent alerts can only be turned on or off on the machine the server runs on');
      const body = await readJsonBody(req);
      const input: Partial<{ notifications: boolean; speech: boolean }> = {};
      for (const key of ['notifications', 'speech'] as const) {
        if (body[key] === undefined) continue;
        if (typeof body[key] !== 'boolean') return sendApiError(res, 400, 'INVALID_INPUT', `body.${key} must be a boolean`);
        input[key] = body[key];
      }
      registry.setAlerts(input);
    }
    const info: AlertsInfo = { ...registry.getAlerts(), canEdit };
    return sendJson(res, 200, info);
  };

  const handleInvariants = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    if (method === 'PUT') {
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'Graph invariants can only be turned on or off on the machine the server runs on');
      const body = await readJsonBody(req);
      if (typeof body.beta !== 'boolean') return sendApiError(res, 400, 'INVALID_INPUT', 'body.beta must be a boolean');
      registry.setInvariantsBeta(body.beta);
    }
    const info: InvariantsInfo = {
      beta: registry.getInvariantsBeta(),
      mode: invariantsMode(),
      enforced: [...invariantEnforceCodes()],
      fixedByEnv: fixedEnforceCodes !== undefined,
      canEdit,
    };
    return sendJson(res, 200, info);
  };

  const handleBehavior = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    if (method === 'PUT') {
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'Behavior settings can only be changed on the machine the server runs on, or after logging in with the agent view password');
      const parsed = BehaviorPatchSchema.safeParse(await readJsonBody(req));
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        return sendApiError(res, 400, 'INVALID_INPUT', `body${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}: ${issue.message}`);
      }
      const fixed = Object.keys(parsed.data).filter((key) => key in behaviorEnv) as (keyof BehaviorSettings)[];
      if (fixed.length > 0) {
        return sendApiError(res, 409, 'SET_BY_ENV', `Unset ${fixed.map((key) => BEHAVIOR_ENV[key]).join(', ')} and restart the server to change ${fixed.join(', ')} here`);
      }
      registry.setBehavior(parsed.data);
    }
    const locked = Object.fromEntries(Object.keys(behaviorEnv).map((key) => [key, BEHAVIOR_ENV[key as keyof BehaviorSettings]]));
    const info: BehaviorInfo = { ...behavior(), locked, canEdit };
    return sendJson(res, 200, info);
  };

  const handleQuickTasks = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    if (method === 'PUT') {
      // A task names a directory and a herdr server to start agents on, so only this machine writes them.
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'Quick tasks can only be changed on the machine the server runs on');
      const parsed = z.object({ tasks: z.array(QuickTaskSchema).max(QUICK_TASK_LIMIT) }).safeParse(await readJsonBody(req));
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        return sendApiError(res, 400, 'INVALID_INPUT', `body.${issue.path.join('.')}: ${issue.message}`);
      }
      if (new Set(parsed.data.tasks.map((t) => t.id)).size !== parsed.data.tasks.length) {
        return sendApiError(res, 400, 'INVALID_INPUT', 'body.tasks: two tasks share an id');
      }
      registry.setQuickTasks(parsed.data.tasks);
    }
    const info: QuickTasksInfo = { tasks: registry.listQuickTasks(), canEdit };
    return sendJson(res, 200, info);
  };

  /** Notes a read or write of a project's journeys in the KPI records, when this server keeps any. */
  const noteJourney = (projectId: string, action: 'read' | 'write', by: 'agent' | 'human'): void => {
    if (options.draftsFile) fileDraftStore(options.draftsFile).append({ type: 'journey', projectId, at: new Date().toISOString(), action, by });
  };

  const handleJourneys = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const projectId = readQuery(req, 'project') ?? '';
    if (!registry.getProject(projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', `No project ${projectId}`);
    if (method === 'PUT') {
      const parsed = z.object({ journeys: z.array(JourneyInputSchema).max(JOURNEY_LIMIT) }).safeParse(await readJsonBody(req));
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        return sendApiError(res, 400, 'INVALID_INPUT', `body.${issue.path.join('.')}: ${issue.message}`);
      }
      if (new Set(parsed.data.journeys.flatMap((j) => (j.id ? [j.id] : []))).size !== parsed.data.journeys.filter((j) => j.id).length) {
        return sendApiError(res, 400, 'INVALID_INPUT', 'body.journeys: two journeys share an id');
      }
      registry.setJourneys(projectId, parsed.data.journeys, 'human');
      noteJourney(projectId, 'write', 'human');
    }
    const info: JourneysInfo = { journeys: registry.listJourneys(projectId).items };
    return sendJson(res, 200, info);
  };

  const handleKpis = (req: IncomingMessage, res: ServerResponse): void => {
    if ((req.method ?? 'GET') !== 'GET') return methodNotAllowed(res, req, ['GET']);
    const projectId = readQuery(req, 'project') ?? '';
    const daysText = readQuery(req, 'days');
    if (!registry.getProject(projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', `No project ${projectId}`);
    const days = daysText === undefined ? undefined : Number(daysText);
    if (days !== undefined && !(Number.isInteger(days) && days >= 1 && days <= 366)) return sendApiError(res, 400, 'INVALID_INPUT', 'days must be an integer from 1 to 366');
    const now = new Date();
    const lines = options.draftsFile ? fileDraftStore(options.draftsFile).read() : [];
    const report = computeKpis(registry, lines, projectId, now, days);
    if (days !== undefined) report.previous = previousCounts(computeKpis(registry, lines, projectId, now, days * 2), report);
    // The session records are read only while the user has the usage display on, as the status line's numbers are.
    let read: (ProjectHistory & { title: string })[] | undefined;
    const histories = () => (read ??= registry.listProjects().projects.flatMap((p) => p.investigations.map((inv) => ({ projectId: p.id, investigationId: inv.id, title: inv.title, events: registry.readHistory(p.id, inv.id) }))));
    if (readTokenHealth && usageEnabled(options.usageDir!)) {
      report.tokenHealth = readTokenHealth(now.getTime(), readUsageLimits(options.usageDir!).sevenDay);
      const ids = new Set(report.tokenHealth.sessions.map((s) => s.sessionId));
      if (ids.size) {
        // A session that writes investigations is named by the one it wrote to last.
        const last = new Map<string, { at: string; title: string }>();
        for (const h of histories()) {
          for (const event of h.events) {
            const id = event.actor?.resume?.client === 'claude-code' ? event.actor.resume.sessionId : undefined;
            if (id && ids.has(id) && event.timestamp >= (last.get(id)?.at ?? '')) last.set(id, { at: event.timestamp, title: h.title });
          }
        }
        for (const s of report.tokenHealth.sessions) s.place = last.get(s.sessionId)?.title ?? s.place;
      }
    }
    if (readSessionCalls && usageEnabled(options.usageDir!) && report.daily[0]) {
      const { usage, daily } = computeWriterUsage(histories(), projectId, `${report.daily[0].day}T00:00:00.000Z`, readSessionCalls);
      report.writers = usage;
      const opened = new Set(report.kpiWatch.opened);
      if (opened.size) report.kpiWatch.tokens = usage.byInvestigation.filter((row) => opened.has(row.investigationId)).reduce((sum, row) => sum + row.tokens, 0);
      for (const d of report.daily) d.writerCostUsd = daily.get(d.day) ?? 0;
    }
    return sendJson(res, 200, report);
  };

  const SinceReviewSchema = z
    .object({ projectId: z.string(), investigationId: z.string(), updated: z.number().int().min(1).max(10_000), viewed: z.number().int().min(0), list: z.boolean().optional() })
    .refine((r) => r.viewed <= r.updated, { path: ['viewed'], message: 'must not exceed updated' });

  const UiUseSchema = z.object({
    projectId: z.string(),
    investigationId: z.string().optional(),
    variant: z.enum(['node-history', 'events-split', 'new-investigation', 'event-cause', 'event-diff', 'event-milestones', 'event-oldest', 'row-moved', 'markdown-export', 'writer-cost', 'answer-focus', 'canvas-memo', 'node-memo', 'memo-mention', 'markdown-reply', 'markdown-diff', 'inbox-row', 'draft-bar', 'row-pin', 'sidebar-filter', 'label-filter', 'status-filter', 'header-new-investigation', 'kpi-section', 'kpi-delta', 'kpi-note']),
    action: z.enum(['open', 'use']),
    section: z.enum(['people', 'agents', 'features', 'cost', 'watch']).optional(),
    chars: z.number().int().min(0).optional(),
    fullChars: z.number().int().min(0).optional(),
  });

  const FeedbackSchema = z
    .object({
      projectId: z.string(),
      investigationId: z.string().optional(),
      feature: z.enum(FEEDBACK_FEATURES),
      vote: z.enum(['good', 'bad']).optional(),
      note: z.string().trim().min(1).max(FEEDBACK_NOTE_MAX).optional(),
    })
    .refine((r) => (r.vote === undefined) !== (r.note === undefined), { path: ['vote'], message: 'send either vote or note' });

  const LaunchKpiSchema = z.object({
    projectId: z.string(),
    investigationId: z.string(),
    via: z.enum(['create', 'menu', 'quick-task']),
    outcome: z.enum(LAUNCH_OUTCOMES),
    custom: z.boolean().optional(),
  });

  /** Appends a KPI record the page sends, after checking its body and investigation. */
  const kpiRecord =
    <T extends { projectId: string; investigationId?: string }>(schema: z.ZodType<T>, line: (body: T, at: string) => Line) =>
    async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
      if (!options.draftsFile) return sendApiError(res, 404, 'KPIS_DISABLED', 'This server keeps no KPI records');
      const parsed = schema.safeParse(await readJsonBody(req));
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        return sendApiError(res, 400, 'INVALID_INPUT', `body.${issue.path.join('.')}: ${issue.message}`);
      }
      const { projectId, investigationId } = parsed.data;
      if (investigationId === undefined && !registry.getProject(projectId)) return sendApiError(res, 404, 'PROJECT_NOT_FOUND', `No project ${projectId}`);
      if (investigationId !== undefined && !registry.listInvestigations(projectId).some((inv) => inv.id === investigationId)) {
        return sendApiError(res, 404, 'INVESTIGATION_NOT_FOUND', `No investigation ${projectId}/${investigationId}`);
      }
      fileDraftStore(options.draftsFile).append(line(parsed.data, new Date().toISOString()));
      return sendJson(res, 200, {});
    };
  const handleSinceReview = kpiRecord(SinceReviewSchema, (body, at) => ({ type: 'since', at, ...body }));
  const handleFeedback = kpiRecord(FeedbackSchema, (body, at) => ({ type: 'feedback', at, ...body }));
  const handleUiUse = kpiRecord(UiUseSchema, (body, at) => ({ type: 'ui', at, ...body }));
  const handleLeftoversSeen = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    const projectId = behavior().resourceKpiProject;
    if (options.draftsFile && projectId) fileDraftStore(options.draftsFile).append({ type: 'leftover', projectId, at: new Date().toISOString(), event: 'seen' });
    sendJson(res, 200, {});
  };
  const LeftoversStopSchema = z.object({ trees: z.array(z.object({ pid: z.number().int().positive(), startedAt: z.number().int().positive() })).max(200) });
  const handleLeftoversStop = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    if (!leftoverWatcher) return sendApiError(res, 404, 'NOT_FOUND', 'Leftover processes are not watched');
    if (!canEditSettings(req)) return sendApiError(res, 403, 'FORBIDDEN', 'Leftover processes can only be stopped on this machine or after logging in');
    const parsed = LeftoversStopSchema.safeParse(await readJsonBody(req));
    if (!parsed.success) return sendApiError(res, 400, 'INVALID_INPUT', 'trees must list { pid, startedAt }');
    sendJson(res, 200, { stopped: await leftoverWatcher.kill(parsed.data.trees) });
  };
  const count = z.number().int().min(0).max(10_000);
  const handleAsksSeen = kpiRecord(z.object({ projectId: z.string(), added: count, replaced: count }), (body, at) => ({ type: 'asks-seen', at, ...body }));
  const handleLaunchKpi = kpiRecord(LaunchKpiSchema, (body, at) => ({ type: 'launch', at, ...body }));
  const StructureDiffKpiSchema = z.object({
    projectId: z.string(),
    investigationId: z.string().optional(),
    outcome: z.enum(STRUCTURE_DIFF_OUTCOMES),
    candidates: count,
    images: z.array(z.string().min(1).max(500)).max(100),
    ms: z.number().int().min(0).max(86_400_000),
  });
  const handleStructureDiffKpi = kpiRecord(StructureDiffKpiSchema, (body, at) => ({ type: 'structure-diff', at, ...body }));

  /** Jev sends the objectives to TypeSafe: turning it on needs this machine or a login. */
  const handleModelJudge = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(res, req, ['GET', 'PUT']);
    const canEdit = canEditSettings(req);
    const jevAvailable = options.jevSuggestModel !== undefined;
    if (method === 'PUT') {
      if (!canEdit) return sendApiError(res, 403, 'FORBIDDEN', 'The model judge can only be changed on the machine the server runs on');
      const body = await readJsonBody(req);
      if (body.judge !== 'haiku' && body.judge !== 'jev') return sendApiError(res, 400, 'INVALID_INPUT', "body.judge must be 'haiku' or 'jev'");
      if (body.judge === 'jev' && !jevAvailable) return sendApiError(res, 409, 'JEV_UNAVAILABLE', 'Start the server with TYPESAFE_API_KEY to judge with Jev');
      registry.setModelJudge(body.judge);
    }
    const info: ModelJudgeInfo = { judge: registry.getModelJudge(), jevAvailable, canEdit };
    return sendJson(res, 200, info);
  };

  // ── Presets ───────────────────────────────────────────────────────────

  /** Only the UI writes presets: agents can only read them, and propose new ones with verigraph_suggest_preset. */
  const handlePresets = async (req: IncomingMessage, res: ServerResponse, rawId: string | undefined): Promise<void> => {
    const method = req.method ?? 'GET';
    if (rawId === undefined) {
      if (method === 'GET') {
        // `?project=` gives what an agent in that project receives, for the SessionStart hook,
        // and `&investigation=` adds what the user asked for in the investigation it was launched for.
        const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
        const projectId = params.get('project');
        const investigationId = params.get('investigation');
        if (projectId) {
          const runtime = investigationId ? registry.getInvestigation(projectId, investigationId) : undefined;
          return sendJson(res, 200, {
            presets: registry.presetsFor(projectId),
            presetsGuidance: PRESETS_GUIDANCE,
            ...(runtime ? buildHumanInstructionsReport(runtime.store.getGraph()) : {}),
          });
        }
        return sendJson(res, 200, {
          presets: registry.listPresets(),
          suggestions: registry.listSuggestions(),
          reviews: registry.listReviews(),
          ...(extractor
            ? { extractions: registry.listExtractions(), extractPrompts: registry.listExtractPrompts(), audits: registry.listAudits(), findings: registry.listFindings() }
            : {}),
        });
      }
      if (method !== 'POST') return methodNotAllowed(res, req, ['GET', 'POST']);
      const body = await readJsonBody(req);
      validateInput(CREATE_PRESET_SCHEMA, body, 'body');
      return sendJson(res, 201, { preset: registry.createPreset(body) });
    }
    const id = decodeURIComponent(rawId);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      validateInput(UPDATE_PRESET_SCHEMA, body, 'body');
      return sendJson(res, 200, { preset: registry.updatePreset(id, body) });
    }
    if (method !== 'DELETE') return methodNotAllowed(res, req, ['PATCH', 'DELETE']);
    registry.deletePreset(id);
    return sendJson(res, 200, { presetId: id });
  };

  /** Reads what the user wrote in one project now and proposes presets from it; resolves when the run ends. */
  const handleExtract = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!extractor) return sendApiError(res, 404, 'NOT_FOUND', 'Preset extraction is not enabled on this server');
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    const body = await readJsonBody(req);
    validateInput(EXTRACT_SCHEMA, body, 'body');
    return sendJson(res, 200, { run: await extractor.extract((body as { projectId: string }).projectId) });
  };

  /** Has claude review the presets, or audit agents' decisions, in one project; resolves when the run ends. */
  const handleRun =
    (action: 'review' | 'audit') =>
    async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!extractor) return sendApiError(res, 404, 'NOT_FOUND', `Preset ${action} is not enabled on this server`);
      if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
      const body = await readJsonBody(req);
      validateInput(EXTRACT_SCHEMA, body, 'body');
      return sendJson(res, 200, { run: await extractor[action]((body as { projectId: string }).projectId) });
    };

  /** The user has seen an audit finding and clears it. */
  const handleDismissFinding = (req: IncomingMessage, res: ServerResponse, rawId: string): void => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    const id = decodeURIComponent(rawId);
    registry.dismissFinding(id);
    return sendJson(res, 200, { findingId: id });
  };

  /** The user adopts or rejects a review proposal. */
  const handleReview = (req: IncomingMessage, res: ServerResponse, rawId: string, action: string): void => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    const id = decodeURIComponent(rawId);
    if (action === 'reject') {
      registry.rejectReview(id);
      return sendJson(res, 200, { reviewId: id });
    }
    return sendJson(res, 200, { presets: registry.adoptReview(id) });
  };

  /** Sets what the user adds to the extractor's built-in instructions for one project. */
  const handleExtractPrompt = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!extractor) return sendApiError(res, 404, 'NOT_FOUND', 'Preset extraction is not enabled on this server');
    if (req.method !== 'PUT') return methodNotAllowed(res, req, ['PUT']);
    const body = await readJsonBody(req);
    validateInput(EXTRACT_PROMPT_SCHEMA, body, 'body');
    const { projectId, text } = body as { projectId: string; text: string };
    return sendJson(res, 200, { prompt: registry.setExtractPrompt(projectId, text) ?? null });
  };

  /** The user adopts or rejects what an agent proposed with verigraph_suggest_preset. */
  const handleSuggestion = async (req: IncomingMessage, res: ServerResponse, rawId: string, action: string): Promise<void> => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    const id = decodeURIComponent(rawId);
    if (action === 'reject') {
      registry.rejectSuggestion(id);
      return sendJson(res, 200, { suggestionId: id });
    }
    const body = await readJsonBody(req);
    validateInput(ACCEPT_SUGGESTION_SCHEMA, body, 'body');
    return sendJson(res, 201, { preset: registry.acceptSuggestion(id, body) });
  };

  // ── Assets ────────────────────────────────────────────────────────────

  const handleAssetUpload = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    try {
      const contentType = req.headers['content-type'] ?? '';
      const rawMime = parseAssetMimeType(contentType);
      let upload: { data: Buffer; mimeType: string; alt?: unknown };
      if (rawMime) {
        const alt = new URL(req.url ?? '/', 'http://localhost').searchParams.get('alt') ?? undefined;
        upload = { data: await readBodyBuffer(req, MAX_ASSET_BYTES), mimeType: rawMime, alt };
      } else if (/^application\/json\b/i.test(contentType) || contentType === '') {
        const body = await readJsonObject(req, MAX_ASSET_JSON_BYTES);
        if (typeof body.dataBase64 !== 'string') throw new AssetError('INVALID_INPUT', 'body.dataBase64 must be a base64 string');
        if (body.mimeType !== undefined && typeof body.mimeType !== 'string') {
          throw new AssetError('INVALID_INPUT', 'body.mimeType must be a string');
        }
        if (body.alt !== undefined && typeof body.alt !== 'string') throw new AssetError('INVALID_INPUT', 'body.alt must be a string');
        upload = { ...decodeBase64Image(body.dataBase64, body.mimeType as string | undefined), alt: body.alt };
      } else {
        throw new AssetError(
          'INVALID_INPUT',
          `Unsupported Content-Type ${JSON.stringify(contentType)}: send image/png, image/jpeg, image/webp, image/gif or application/json`,
        );
      }
      const stored = assets.save(upload.data, upload.mimeType);
      sendJson(res, 201, describeUpload(stored, upload.alt));
    } catch (error) {
      if (error instanceof HttpError && error.status === 413) throw new AssetError('PAYLOAD_TOO_LARGE', `Image exceeds ${MAX_ASSET_BYTES} bytes`);
      throw error;
    }
  };

  const handleAssetDownload = (req: IncomingMessage, res: ServerResponse, rawName: string): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, req, ['GET', 'HEAD']);
    let filename: string;
    try {
      filename = decodeURIComponent(rawName);
    } catch {
      return sendApiError(res, 400, 'INVALID_INPUT', 'Malformed asset name');
    }
    if (!isValidAssetFilename(filename)) return sendApiError(res, 400, 'INVALID_INPUT', 'Invalid asset name');
    const file = assets.get(filename);
    if (!file) return sendApiError(res, 404, 'NOT_FOUND', `Asset ${filename} not found`);
    res.writeHead(200, {
      'Content-Type': file.mimeType,
      'Content-Length': String(file.data.length),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.end(req.method === 'HEAD' ? undefined : file.data);
  };

  // ── Default (single-investigation) routes ─────────────────────────────

  const handleDefaultScenario = async (req: IncomingMessage, res: ServerResponse, action: ScenarioAction): Promise<void> => {
    const expected = SCENARIO_ACTIONS[action];
    if (req.method !== expected) {
      res.setHeader('Allow', expected);
      sendJson(res, 405, { error: `Method ${req.method ?? '?'} not allowed` });
      return;
    }
    try {
      sendJson(res, 200, await runScenarioAction(registry.getDefaultInvestigation(), action, req));
    } catch (error) {
      // Default scenario routes respond with `{ error: message }`.
      if (error instanceof NoScenarioError) sendJson(res, error.status, { error: error.message, code: error.code });
      else if (error instanceof HttpError) sendJson(res, error.status, { error: error.message });
      else throw error;
    }
  };

  const handleDefaultEvents = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { error: `Method ${req.method ?? '?'} not allowed` });
      return;
    }
    const actor = readActor(req);
    const runtime = registry.getDefaultInvestigation();
    if (actor) registry.recordSessionActivity(runtime, actor);
    measureGraphStream(runtime.meta.projectId, res);
    runtime.broker.handleStreamRequest(req, res);
  };

  const handleWorkspaceEvents = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') {
      methodNotAllowed(res, req, ['GET']);
      return;
    }
    handleWorkspaceStream(req, res);
  };

  const startedAt = new Date().toISOString();
  const handleServerInfo = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') return methodNotAllowed(res, req, ['GET']);
    const info: ServerInfo = {
      apiVersion: API_VERSION,
      startedAt,
      ...(options.version ? { version: options.version } : {}),
      ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
      ...(agentScreen ? { agentLogin: { loggedIn: loggedIn(req) } } : {}),
      ...(options.update && (isLoopbackRequest(req) || (agentScreen && loggedIn(req))) ? { canUpdate: true } : {}),
    };
    sendJson(res, 200, info);
  };

  const handleServerUpdate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    if (!options.update) return sendApiError(res, 404, 'UPDATE_DISABLED', 'Start the server with `npm start` to update it from the UI');
    if (!checkRemoteAgentAccess(req, res, 'update the server')) return;
    sendJson(res, 200, await options.update());
  };

  const handleSearch = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') return methodNotAllowed(res, req, ['GET']);
    const query = readQuery(req, 'q');
    if (!query) return sendApiError(res, 400, 'INVALID_REQUEST', 'q is required');
    const rawLimit = readQuery(req, 'limit');
    const limit = rawLimit === undefined ? undefined : Number(rawLimit);
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= SEARCH_MAX_LIMIT)) {
      return sendApiError(res, 400, 'INVALID_REQUEST', `limit must be an integer from 1 to ${SEARCH_MAX_LIMIT}`);
    }
    const mode = readQuery(req, 'mode') ?? 'exact';
    if (!isSearchMode(mode)) return sendApiError(res, 400, 'INVALID_REQUEST', `mode must be one of ${SEARCH_MODES.join(', ')}`);
    const projectId = readQuery(req, 'projectId');
    sendJson(res, 200, await registry.search(query, { mode, ...(projectId ? { projectId } : {}), ...(limit ? { limit } : {}) }));
  };

  const handleGithubLinkStatus = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') return methodNotAllowed(res, req, ['POST']);
    if (!githubLinks) return sendApiError(res, 404, 'GITHUB_LINKS_DISABLED', 'GitHub link states are not enabled on this server');
    const body = await readJsonObject(req, 256 * 1024);
    const urls = body.urls;
    if (!Array.isArray(urls) || urls.length > MAX_GITHUB_LINKS_PER_REQUEST || !urls.every((u) => typeof u === 'string')) {
      return sendApiError(res, 400, 'INVALID_INPUT', `body.urls must be at most ${MAX_GITHUB_LINKS_PER_REQUEST} strings`);
    }
    sendJson(res, 200, { states: await githubLinks.lookup(urls, { refresh: body.refresh === true }) });
  };

  const route = (pathname: string): ((req: IncomingMessage, res: ServerResponse) => Promise<void> | void) | null => {
    if (pathname === MCP_PATH) return mcp;
    if (pathname === SERVER_INFO_PATH) return handleServerInfo;
    if (pathname === SERVER_UPDATE_PATH) return handleServerUpdate;
    if (pathname === AGENT_LOGIN_API_PATH) return handleAgentLogin;
    if (pathname === SEARCH_API_PATH) return handleSearch;
    if (pathname === CLAUDE_TOOL_USE_PATH) return handleClaudeToolUse;
    if (pathname === CLAUDE_PRESETS_PATH) return handleHookPresets;
    if (pathname === HERDR_API_PATH) return handleHerdr;
    if (pathname === STOP_ALL_API_PATH) return handleStopAll;
    if (pathname === NETWORK_API_PATH && options.trustedNetworks) {
      const networks = options.trustedNetworks;
      return (req, res) => handleNetwork(req, res, networks);
    }
    if (pathname === USAGE_API_PATH && options.usageDir) {
      const dir = options.usageDir;
      return (req, res) => handleUsage(req, res, dir);
    }
    if (pathname === KPI_API_PATH) return handleKpis;
    if (pathname === SINCE_REVIEW_API_PATH) return handleSinceReview;
    if (pathname === FEEDBACK_API_PATH) return handleFeedback;
    if (pathname === UI_USE_API_PATH) return handleUiUse;
    if (pathname === LEFTOVERS_SEEN_API_PATH) return handleLeftoversSeen;
    if (pathname === LEFTOVERS_STOP_API_PATH) return handleLeftoversStop;
    if (pathname === ASKS_SEEN_API_PATH) return handleAsksSeen;
    if (pathname === LAUNCH_KPI_API_PATH) return handleLaunchKpi;
    if (pathname === STRUCTURE_DIFF_KPI_API_PATH) return handleStructureDiffKpi;
    if (pathname === MODEL_JUDGE_API_PATH && options.suggestModel) return handleModelJudge;
    if (pathname === ALERTS_API_PATH) return handleAlerts;
    if (pathname === INVARIANTS_API_PATH) return handleInvariants;
    if (pathname === BEHAVIOR_API_PATH) return handleBehavior;
    if (pathname === QUICK_TASKS_API_PATH) return handleQuickTasks;
    if (pathname === JOURNEYS_API_PATH) return handleJourneys;
    if (pathname === GITHUB_LINK_STATUS_PATH) return handleGithubLinkStatus;
    if (pathname === PRESETS_API_PATH) return (req, res) => handlePresets(req, res, undefined);
    const preset = PRESET_PATH.exec(pathname);
    if (preset) return (req, res) => handlePresets(req, res, preset[1]!);
    if (pathname === EXTRACT_PATH) return handleExtract;
    if (pathname === EXTRACT_PROMPT_PATH) return handleExtractPrompt;
    if (pathname === REVIEW_RUN_PATH) return handleRun('review');
    if (pathname === AUDIT_RUN_PATH) return handleRun('audit');
    const finding = FINDING_PATH.exec(pathname);
    if (finding) return (req, res) => handleDismissFinding(req, res, finding[1]!);
    const review = REVIEW_PATH.exec(pathname);
    if (review) return (req, res) => handleReview(req, res, review[1]!, review[2]!);
    const suggestion = SUGGESTION_PATH.exec(pathname);
    if (suggestion) return (req, res) => handleSuggestion(req, res, suggestion[1]!, suggestion[2]!);
    if (pathname === ASSET_URL_PREFIX || pathname === `${ASSET_URL_PREFIX}/`) return handleAssetUpload;
    const asset = ASSET_FILE_PATH.exec(pathname);
    if (asset) return (req, res) => handleAssetDownload(req, res, asset[1]!);
    if (isGraphApiPath(pathname)) return (req, res) => defaultGraphApi(req, res, pathname, pathname.slice(GRAPH_API_PREFIX.length));
    if (pathname === API_PATHS.events) return handleDefaultEvents;
    if (pathname === WORKSPACE_API_PATHS.events) return handleWorkspaceEvents;
    if (isWorkspacePath(pathname)) return (req, res) => handleWorkspaceRequest(req, res, pathname);
    const action = Object.hasOwn(DEFAULT_SCENARIO_ROUTES, pathname) ? DEFAULT_SCENARIO_ROUTES[pathname] : undefined;
    if (action) return (req, res) => handleDefaultScenario(req, res, action);
    return null;
  };

  const middleware: ScenarioServer['middleware'] = (req, res, next) => {
    // Before routing, so the UI's files are refused too.
    if (options.trustedNetworks && !isLoopbackRequest(req) && !options.trustedNetworks.trusted()) {
      sendApiError(res, 403, 'NETWORK_NOT_TRUSTED', 'This server accepts other machines only on networks its user trusts');
      return;
    }
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    const handler = route(pathname);
    if (!handler) {
      next();
      return;
    }
    // One check for every API route, so a new route cannot forget it. MCP clients expect a JSON-RPC error body.
    if (!isLocalOrigin(req)) {
      if (pathname === MCP_PATH) sendMcpForbidden(res);
      else sendApiError(res, 403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed');
      return;
    }
    Promise.resolve()
      .then(() => handler(req, res))
      .catch((error: unknown) => {
        const mapped =
          error instanceof NoScenarioError
            ? { status: error.status, body: { error: { code: error.code, message: error.message } } }
            : describeRequestError(error);
        if (mapped && !res.headersSent) return sendJson(res, mapped.status, mapped.body);
        log(`${req.method} ${pathname} failed: ${errorMessage(error)}`);
        if (!res.headersSent) sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: errorMessage(error) } });
        else if (!res.writableEnded) res.end();
      });
  };

  const defaultController = (): ScenarioController => requireController(registry.getDefaultInvestigation());

  return {
    registry,
    assets,
    get controller() {
      return defaultController();
    },
    get broker() {
      return registry.getDefaultInvestigation().broker;
    },
    middleware,
    getStatus: () => getInvestigationStatus(registry.getDefaultInvestigation()),
    getInvestigationStatus,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      for (const key of [...timers.keys()]) stopTimer(key);
      extractor?.stop();
      stopWorkspaceFeed();
      herdr?.stop();
      leftoverWatcher?.stop();
      options.trustedNetworks?.stop();
      for (const [res, client] of workspaceClients) {
        recordWorkspaceTraffic(client);
        res.end();
      }
      workspaceClients.clear();
      for (const client of graphClients.values()) recordStreamTraffic('graph', client.projectId, client);
      graphClients.clear();
      await registry.dispose();
    },
  };
}
