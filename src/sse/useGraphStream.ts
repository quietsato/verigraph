import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { GRAPH_EVENT_TYPES, type GraphEvent } from '../domain/events.ts';
import { applyGraphEvent, createInitialStreamState, type GraphStreamState } from '../domain/graphReducer.ts';
import type { GraphNode, HypothesisGraph } from '../domain/types.ts';
import type { HumanAnswer, ObjectiveDraft } from '../domain/graphStore.ts';
import {
  workspacePaths,
  type ScenarioAction,
  type ScenarioStatus,
  type StartRequest,
} from './protocol.ts';
import { postJson, requestJson, sendJson } from './http.ts';

/**
 * Feeds the graph UI from the selected investigation's SSE endpoint
 * (`/api/projects/:pid/investigations/:iid/events`) through the idempotent
 * `applyGraphEvent` reducer. Demo investigations are driven through their
 * `.../scenario/*` HTTP API; agent-driven ones have no scenario, so playback
 * stays unavailable.
 *
 * The browser never edits verification details: AI agents author `detail`
 * and upload images through MCP, the CLI or the REST API.
 */

export type StreamConnection = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** The investigation a live stream is scoped to. */
export interface StreamTarget {
  projectId: string;
  investigationId: string;
  /** True when the investigation is backed by the scripted demo scenario. */
  hasScenario: boolean;
}

export interface PlaybackControls {
  play: () => void;
  pause: () => void;
  step: () => void;
  runAll: () => void;
  reset: () => void;
}

export interface GraphStreamResult {
  graph: HypothesisGraph;
  stream: GraphStreamState;
  /** Events delivered since the target was opened, including ignored duplicates. */
  received: number;
  /** Delivered events the reducer ignored as duplicate or stale. */
  ignored: number;
  connection: StreamConnection;
  /** Scenario playback status; null before the first fetch or without a scenario. */
  status: ScenarioStatus | null;
  /** Last control or status error, cleared on the next success. */
  error: string | null;
  busy: boolean;
  controls: PlaybackControls;
  /** False for agent-driven investigations, which have no scripted scenario to play. */
  scenarioAvailable: boolean;
  /**
   * Renames a node of the shown graph. The server persists the rename and
   * broadcasts `node_updated`. Resolves to false and sets `error` when the
   * rename fails.
   */
  updateNodeTitle: (nodeId: string, title: string) => Promise<boolean>;
  /**
   * Marks a stale node as reviewed: its premise still holds after an
   * upstream change. Resolves to false and sets `error` when it fails.
   */
  clearNodeStale: (nodeId: string) => Promise<boolean>;
  /** Records that the human did what the node was waiting for: clears its `awaitingHuman` flag. */
  resolveHuman: (nodeId: string) => Promise<boolean>;
  restoreHuman: (nodeId: string) => Promise<boolean>;
  keepProxy: (nodeId: string) => Promise<boolean>;
  flagGateMiss: (nodeId: string, text: string) => Promise<boolean>;
  overturnProxy: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  /** Writes received but not shown yet; always 0 unless slow mode is on. */
  backlog: number;
  /** Shows every held-back write at once. */
  flushBacklog: () => void;
  /** Sends the user's answer to a node's request. */
  respondHuman: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  discardResponse: (nodeId: string) => Promise<boolean>;
  /** Adds an objective the user wrote and asks an agent to act on it with `ask`. */
  addObjective: (draft: ObjectiveDraft, ask: string) => Promise<boolean>;
  /** Saves the user's edit of an objective and asks an agent to act on it with `ask`. */
  updateObjective: (nodeId: string, patch: Partial<ObjectiveDraft>, ask: string) => Promise<boolean>;
  /** Asks an agent to act on a node, e.g. to re-check a verdict; by default a question the agent answers and the user settles. */
  requestAgent: (nodeId: string, ask: string, origin?: 'human') => Promise<boolean>;
  /** Withdraws the user's request on a node. */
  resolveAgent: (nodeId: string) => Promise<boolean>;
  /** Accepts the agent's answer (`answeredAt`) to the user's question and closes it. */
  settleRequest: (nodeId: string, answeredAt: string) => Promise<boolean>;
  /** Sends the agent's answer (`answeredAt`) back with `reason`. */
  sendBackRequest: (nodeId: string, answeredAt: string, reason: string) => Promise<boolean>;
  /** Drops a memo in the inbox for an agent to place. Live and mock modes only. */
  addMemo: (text: string, draft: boolean) => Promise<boolean>;
  /** Takes back a memo no agent has handled yet. Live and mock modes only. */
  withdrawMemo: (memoId: string) => Promise<boolean>;
  /** Sends every draft request and memo of the investigation at once. */
  sendDrafts: () => Promise<boolean>;
}

// ── Reducer wrapper ─────────────────────────────────────────────────────

interface HookState {
  stream: GraphStreamState;
  received: number;
  ignored: number;
}

type HookAction = { type: 'event'; event: GraphEvent } | { type: 'reset' };

function hookReducer(state: HookState, action: HookAction): HookState {
  if (action.type === 'reset') return initHookState();
  const stream = applyGraphEvent(state.stream, action.event);
  return {
    stream,
    received: state.received + 1,
    ignored: state.ignored + (stream === state.stream ? 1 : 0),
  };
}

/** Fields of a new objective; blank ones are left out. */
function objectiveFields(draft: ObjectiveDraft) {
  return {
    title: draft.title,
    ...(draft.summary ? { summary: draft.summary } : {}),
    ...(draft.doneWhen ? { doneWhen: draft.doneWhen } : {}),
    ...(draft.constraints.length > 0 ? { constraints: draft.constraints } : {}),
  };
}

function initHookState(): HookState {
  return { stream: createInitialStreamState(), received: 0, ignored: 0 };
}

// ── Helpers ─────────────────────────────────────────────────────────────

function parseGraphEvent(data: unknown): GraphEvent | null {
  if (typeof data !== 'string') return null;
  try {
    const value = JSON.parse(data) as Partial<GraphEvent> | null;
    if (
      value &&
      typeof value.id === 'string' &&
      typeof value.seq === 'number' &&
      typeof value.version === 'number' &&
      (GRAPH_EVENT_TYPES as readonly string[]).includes(value.type ?? '') &&
      typeof value.payload === 'object' &&
      value.payload !== null
    ) {
      return value as GraphEvent;
    }
  } catch {
    // fall through
  }
  return null;
}

/** Responses either are a status or wrap one as `{ status }`. */
function extractStatus(body: ScenarioStatus | { status: ScenarioStatus }): ScenarioStatus {
  return 'progress' in body ? body : body.status;
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const STATUS_DEBOUNCE_MS = 150;
const STATUS_POLL_MS = 4000;
const MAX_RECONNECT_DELAY_MS = 10_000;

/** Wait before reopening a stream the browser gave up on: doubles per failed attempt, up to 10 s. */
export const reconnectDelay = (attempt: number): number => Math.min(1000 * 2 ** attempt, MAX_RECONNECT_DELAY_MS);
/**
 * Events slow mode may hold back. Past this the backlog is shown at once:
 * a live status view may skip to the latest state rather than lag minutes behind.
 */
export const SLOW_MODE_MAX_BACKLOG = 60;

/**
 * Length of the leading run of `queue` that one write produced: a store
 * transaction emits its events with one timestamp and one actor, so a node
 * and the edges it was created with appear together.
 */
export function firstWriteLength(queue: readonly GraphEvent[]): number {
  const head = queue[0];
  if (!head) return 0;
  let n = 1;
  while (
    n < queue.length &&
    queue[n]!.type !== 'snapshot' &&
    queue[n]!.timestamp === head.timestamp &&
    queue[n]!.actor?.sessionId === head.actor?.sessionId
  ) {
    n += 1;
  }
  return n;
}

// ── Hook ────────────────────────────────────────────────────────────────

export function useGraphStream(
  target: StreamTarget | null = null,
  slowMode = false,
  slowModeStepMs = 1200,
): GraphStreamResult {
  const projectId = target?.projectId ?? null;
  const investigationId = target?.investigationId ?? null;
  const hasScenario = target?.hasScenario ?? false;
  /** Identity of the target; everything is rebuilt when it changes. */
  const targetKey = projectId && investigationId ? `${projectId}/${investigationId}` : null;
  const targetKeyRef = useRef(targetKey);
  targetKeyRef.current = targetKey;

  const [state, dispatch] = useReducer(hookReducer, null, initHookState);
  const [connection, setConnection] = useState<StreamConnection>('connecting');
  const [status, setStatus] = useState<ScenarioStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Slow mode: incoming events wait here and are released one write per step.
  const queueRef = useRef<GraphEvent[]>([]);
  const [backlog, setBacklog] = useState(0);
  const slowModeRef = useRef(slowMode);
  slowModeRef.current = slowMode;
  const flushBacklog = useCallback(() => {
    for (const event of queueRef.current.splice(0)) dispatch({ type: 'event', event });
    setBacklog(0);
  }, []);
  /** Every incoming event goes through here. */
  const deliver = useCallback((event: GraphEvent) => {
    // A snapshot is a (re)load that replaces the whole graph: shown at once, and
    // anything still waiting is superseded by it.
    if (event.type === 'snapshot') queueRef.current = [];
    if (!slowModeRef.current || event.type === 'snapshot') {
      dispatch({ type: 'event', event });
      setBacklog(0);
      return;
    }
    queueRef.current.push(event);
    if (queueRef.current.length > SLOW_MODE_MAX_BACKLOG) {
      flushBacklog();
      return;
    }
    setBacklog(queueRef.current.length);
  }, [flushBacklog]);
  useEffect(() => {
    if (!slowMode) {
      flushBacklog();
      return;
    }
    const timer = setInterval(() => {
      const queue = queueRef.current;
      for (const event of queue.splice(0, firstWriteLength(queue))) dispatch({ type: 'event', event });
      setBacklog(queue.length);
    }, slowModeStepMs);
    return () => clearInterval(timer);
  }, [slowMode, slowModeStepMs, flushBacklog]);

  const lastEventIdRef = useRef<string | null>(null);
  const refreshStatusRef = useRef<() => void>(() => {});

  // Reset everything when the target changes.
  useEffect(() => {
    dispatch({ type: 'reset' });
    setStatus(null);
    setError(null);
    setBusy(false);
    setConnection('connecting');
    lastEventIdRef.current = null;
    queueRef.current = [];
    setBacklog(0);
  }, [targetKey]);

  // ── EventSource + status polling ────────────────────────────────────
  useEffect(() => {
    if (!projectId || !investigationId) return;
    const eventsPath = workspacePaths.events(projectId, investigationId);
    const statusPath = hasScenario ? workspacePaths.scenario(projectId, investigationId, 'status') : null;
    let disposed = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let statusTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const fetchStatus = () => {
      if (!statusPath) return;
      requestJson<ScenarioStatus>(statusPath)
        .then((s) => {
          if (!disposed) setStatus(s);
        })
        .catch(() => {
          // The connection badge already reports server reachability.
        });
    };

    const scheduleStatus = () => {
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = setTimeout(fetchStatus, STATUS_DEBOUNCE_MS);
    };
    refreshStatusRef.current = scheduleStatus;

    const onMessage = (message: MessageEvent<unknown>) => {
      const event = parseGraphEvent(message.data);
      if (!event) return;
      lastEventIdRef.current = event.id;
      deliver(event);
      scheduleStatus();
    };

    const open = () => {
      if (disposed) return;
      const lastId = lastEventIdRef.current;
      const url = lastId ? `${eventsPath}?lastEventId=${encodeURIComponent(lastId)}` : eventsPath;
      const es = new EventSource(url);
      source = es;
      setConnection(attempt === 0 ? 'connecting' : 'reconnecting');

      es.onopen = () => {
        attempt = 0;
        setConnection('connected');
        fetchStatus();
      };
      es.onerror = () => {
        if (disposed || source !== es) return;
        if (es.readyState === EventSource.CLOSED) {
          // The browser gave up (e.g. non-SSE response); retry with backoff.
          es.close();
          source = null;
          setConnection('disconnected');
          retryTimer = setTimeout(open, reconnectDelay(attempt));
          attempt += 1;
        } else {
          // Native auto-reconnect in progress; it resends Last-Event-ID.
          setConnection('reconnecting');
        }
      };
      for (const type of GRAPH_EVENT_TYPES) es.addEventListener(type, onMessage as EventListener);
    };

    open();
    fetchStatus();
    const poll = statusPath ? setInterval(fetchStatus, STATUS_POLL_MS) : undefined;

    return () => {
      disposed = true;
      source?.close();
      source = null;
      if (retryTimer) clearTimeout(retryTimer);
      if (statusTimer) clearTimeout(statusTimer);
      if (poll) clearInterval(poll);
      refreshStatusRef.current = () => {};
    };
  }, [projectId, investigationId, hasScenario, deliver]);

  // ── Controls ────────────────────────────────────────────────────────
  const live = useCallback((path: string, body?: StartRequest) => {
    // A response for an investigation the user has since left is dropped.
    const issuedFor = targetKeyRef.current;
    const current = () => targetKeyRef.current === issuedFor;
    setBusy(true);
    postJson<ScenarioStatus | { status: ScenarioStatus }>(path, body)
      .then((res) => {
        if (!current()) return;
        setStatus(extractStatus(res));
        setError(null);
      })
      .catch((e: unknown) => {
        if (current()) setError(errorMessage(e));
      })
      .finally(() => {
        if (!current()) return;
        setBusy(false);
        refreshStatusRef.current();
      });
  }, []);

  const controls = useMemo<PlaybackControls>(() => {
    if (!projectId || !investigationId || !hasScenario) {
      const noop = () => {};
      return { play: noop, pause: noop, step: noop, runAll: noop, reset: noop };
    }
    const path = (action: ScenarioAction) => workspacePaths.scenario(projectId, investigationId, action);
    return {
      play: () => live(path('start')),
      pause: () => live(path('pause')),
      step: () => live(path('step')),
      runAll: () => live(path('run-all')),
      reset: () => live(path('reset')),
    };
  }, [projectId, investigationId, hasScenario, live]);

  /** Runs one user write against the server; resolves to false and sets `error` when it fails. */
  const writeGraph = useCallback(
    async (write: (projectId: string, investigationId: string) => Promise<unknown>) => {
      if (!projectId || !investigationId) return false;
      const issuedFor = targetKeyRef.current;
      try {
        await write(projectId, investigationId);
        if (targetKeyRef.current === issuedFor) setError(null);
        return true;
      } catch (e) {
        if (targetKeyRef.current === issuedFor) setError(errorMessage(e));
        return false;
      }
    },
    [projectId, investigationId],
  );

  const updateNodeTitle = useCallback(
    async (nodeId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return false;
      return writeGraph((pid, iid) => sendJson('PATCH', workspacePaths.graphNode(pid, iid, nodeId), { title: trimmed }));
    },
    [writeGraph],
  );

  const clearNodeStale = useCallback(
    (nodeId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeClearStale(pid, iid, nodeId))),
    [writeGraph],
  );

  const resolveHuman = useCallback(
    (nodeId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeResolveHuman(pid, iid, nodeId))),
    [writeGraph],
  );

  const restoreHuman = useCallback(
    (nodeId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeRestoreHuman(pid, iid, nodeId))),
    [writeGraph],
  );

  const flagGateMiss = useCallback(
    (nodeId: string, text: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeFlagGateMiss(pid, iid, nodeId), { text })),
    [writeGraph],
  );

  const keepProxy = useCallback(
    (nodeId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeKeepProxy(pid, iid, nodeId))),
    [writeGraph],
  );

  const overturnProxy = useCallback(
    (nodeId: string, answer: HumanAnswer, draft: boolean) =>
      writeGraph((pid, iid) => postJson(workspacePaths.graphNodeOverturnProxy(pid, iid, nodeId), { ...answer, draft })),
    [writeGraph],
  );

  const respondHuman = useCallback(
    (nodeId: string, answer: HumanAnswer, draft: boolean) =>
      writeGraph((pid, iid) => postJson(workspacePaths.graphNodeRespondHuman(pid, iid, nodeId), { ...answer, draft })),
    [writeGraph],
  );

  const discardResponse = useCallback(
    (nodeId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeDiscardResponse(pid, iid, nodeId))),
    [writeGraph],
  );

  // Once the node is written, a failed request to the agent is only shown as an error.
  // Reporting the save as failed would keep the form open, and a resend would write the objective twice.
  const addObjective = useCallback(
    async (draft: ObjectiveDraft, ask: string) => {
      let saved = false;
      await writeGraph(async (pid, iid) => {
        const { node } = await postJson<{ node: GraphNode }>(workspacePaths.graph(pid, iid, '/objectives'), objectiveFields(draft));
        saved = true;
        await postJson(workspacePaths.graphNodeRequestAgent(pid, iid, node.id), { ask, draft: true });
      });
      return saved;
    },
    [writeGraph],
  );

  const updateObjective = useCallback(
    async (nodeId: string, patch: Partial<ObjectiveDraft>, ask: string) => {
      if (Object.keys(patch).length === 0) return true;
      let saved = false;
      await writeGraph(async (pid, iid) => {
        await sendJson('PATCH', workspacePaths.graphNode(pid, iid, nodeId), patch);
        saved = true;
        await postJson(workspacePaths.graphNodeRequestAgent(pid, iid, nodeId), { ask, draft: true });
      });
      return saved;
    },
    [writeGraph],
  );

  const requestAgent = useCallback(
    (nodeId: string, ask: string, origin?: 'human') =>
      writeGraph((pid, iid) => postJson(workspacePaths.graphNodeRequestAgent(pid, iid, nodeId), { ask, draft: true, ...(origin ? { origin } : {}) })),
    [writeGraph],
  );

  const settleRequest = useCallback(
    (nodeId: string, answeredAt: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeSettleRequest(pid, iid, nodeId), { answeredAt })),
    [writeGraph],
  );

  const sendBackRequest = useCallback(
    (nodeId: string, answeredAt: string, reason: string) =>
      writeGraph((pid, iid) => postJson(workspacePaths.graphNodeSendBackRequest(pid, iid, nodeId), { answeredAt, reason })),
    [writeGraph],
  );

  const resolveAgent = useCallback(
    (nodeId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphNodeWithdrawRequest(pid, iid, nodeId))),
    [writeGraph],
  );

  const addMemo = useCallback(
    (text: string, draft: boolean) => writeGraph((pid, iid) => postJson(workspacePaths.graph(pid, iid, '/memos'), { text, draft })),
    [writeGraph],
  );

  const sendDrafts = useCallback(
    () => writeGraph((pid, iid) => postJson(workspacePaths.graphSendDrafts(pid, iid))),
    [writeGraph],
  );

  const withdrawMemo = useCallback(
    (memoId: string) => writeGraph((pid, iid) => postJson(workspacePaths.graphMemoWithdraw(pid, iid, memoId))),
    [writeGraph],
  );

  return {
    graph: state.stream.graph,
    stream: state.stream,
    received: state.received,
    ignored: state.ignored,
    connection,
    status,
    error,
    busy,
    controls,
    scenarioAvailable: hasScenario,
    updateNodeTitle,
    clearNodeStale,
    resolveHuman,
    restoreHuman,
    keepProxy,
    flagGateMiss,
    overturnProxy,
    backlog,
    flushBacklog,
    respondHuman,
    discardResponse,
    addObjective,
    updateObjective,
    requestAgent,
    resolveAgent,
    settleRequest,
    sendBackRequest,
    addMemo,
    withdrawMemo,
    sendDrafts,
  };
}
