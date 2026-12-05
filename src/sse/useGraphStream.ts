import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ScenarioController } from '../agent/scenarioRunner.ts';
import { sampleGraph } from '../data/sampleGraph.ts';
import { GRAPH_EVENT_TYPES, type GraphEvent } from '../domain/events.ts';
import { applyGraphEvent, createInitialStreamState, type GraphStreamState } from '../domain/graphReducer.ts';
import type { GraphNode, HypothesisGraph } from '../domain/types.ts';
import type { HumanAnswer, ObjectiveDraft } from '../domain/graphStore.ts';
import type { InvestigationAgent } from '../agent/investigationAgent.ts';
import { HUMAN_ACTOR } from '../domain/workspace.ts';

type MockAgent = InvestigationAgent;
import {
  DEFAULT_PLAYBACK_INTERVAL_MS,
  workspacePaths,
  type ScenarioAction,
  type ScenarioStatus,
  type StartRequest,
} from './protocol.ts';
import type { StreamMode } from './streamMode.ts';
import { postJson, requestJson, sendJson } from './http.ts';

/**
 * Feeds the graph UI from one of three sources, always through the same
 * idempotent `applyGraphEvent` reducer:
 *
 * - `live`: `EventSource` on the selected investigation's SSE endpoint
 *   (`/api/projects/:pid/investigations/:iid/events`). Demo investigations
 *   are driven through their `.../scenario/*` HTTP API; agent-driven ones
 *   have no scenario, so playback stays unavailable.
 * - `mock`: an in-browser `ScenarioController` (no server needed).
 * - `static`: the Phase 1 sample graph, no events.
 *
 * The browser never edits verification details: AI agents author `detail`
 * and upload images through MCP, the CLI or the REST API.
 */

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export type StreamConnection = ConnectionStatus | 'local' | 'static';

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
  /** Events delivered since the mode started, including ignored duplicates. */
  received: number;
  /** Delivered events the reducer ignored as duplicate or stale. */
  ignored: number;
  connection: StreamConnection;
  /** Scenario playback status; null in static mode or before the first fetch. */
  status: ScenarioStatus | null;
  /** Last control or status error, cleared on the next success. */
  error: string | null;
  busy: boolean;
  controls: PlaybackControls;
  /** False for agent-driven live investigations, which have no scripted scenario to play. */
  scenarioAvailable: boolean;
  /**
   * Renames a node of the shown graph. Live mode patches the server (which
   * persists and broadcasts `node_updated`), mock mode goes through the
   * in-browser agent, static mode edits the local sample copy. Resolves to
   * false and sets `error` when the rename fails.
   */
  updateNodeTitle: (nodeId: string, title: string) => Promise<boolean>;
  /**
   * Marks a stale node as reviewed: its premise still holds after an
   * upstream change. Same per-mode routing as `updateNodeTitle`. Resolves to
   * false and sets `error` when it fails.
   */
  clearNodeStale: (nodeId: string) => Promise<boolean>;
  /**
   * Records that the human did what the node was waiting for: clears its
   * `awaitingHuman` flag. Same per-mode routing as `clearNodeStale`.
   */
  resolveHuman: (nodeId: string) => Promise<boolean>;
  /** Writes received but not shown yet; always 0 unless slow mode is on. */
  backlog: number;
  /** Shows every held-back write at once. */
  flushBacklog: () => void;
  /** Sends the user's answer to a node's request. Same per-mode routing as `clearNodeStale`. */
  respondHuman: (nodeId: string, answer: HumanAnswer) => Promise<boolean>;
  /**
   * Adds an objective the user wrote and asks an agent to act on it with
   * `ask`. Live and mock modes only; the static sample is read-only here.
   */
  addObjective: (draft: ObjectiveDraft, ask: string) => Promise<boolean>;
  /** Saves the user's edit of an objective and asks an agent to act on it with `ask`. Live and mock modes only. */
  updateObjective: (nodeId: string, draft: ObjectiveDraft, ask: string) => Promise<boolean>;
  /** Asks an agent to act on a node, e.g. to re-check a verdict. Live and mock modes only. */
  requestAgent: (nodeId: string, ask: string) => Promise<boolean>;
  /** Withdraws the user's request on a node. Live and mock modes only. */
  resolveAgent: (nodeId: string) => Promise<boolean>;
  /** Drops a memo in the inbox for an agent to place. Live and mock modes only. */
  addMemo: (text: string) => Promise<boolean>;
  /** Takes back a memo no agent has handled yet. Live and mock modes only. */
  withdrawMemo: (memoId: string) => Promise<boolean>;
}

// ── Reducer wrapper ─────────────────────────────────────────────────────

interface HookState {
  stream: GraphStreamState;
  received: number;
  ignored: number;
}

type HookAction =
  | { type: 'event'; event: GraphEvent }
  | { type: 'reset'; graph?: HypothesisGraph }
  /** Static mode only: there is no event source, so the local copy is edited in place. */
  | { type: 'renameLocalNode'; nodeId: string; title: string; updatedAt: string }
  | { type: 'clearLocalStale'; nodeId: string }
  | { type: 'resolveLocalHuman'; nodeId: string }
  | { type: 'respondLocalHuman'; nodeId: string; answer: HumanAnswer; respondedAt: string };

/** Static mode only: replaces one node of the local copy and bumps its version. */
function replaceLocalNode(state: HookState, node: GraphNode): HookState {
  const { graph } = state.stream;
  return {
    ...state,
    stream: {
      ...state.stream,
      graph: { ...graph, nodes: { ...graph.nodes, [node.id]: node }, version: graph.version + 1 },
    },
  };
}

function hookReducer(state: HookState, action: HookAction): HookState {
  if (action.type === 'reset') return initHookState(action.graph);
  if (action.type === 'renameLocalNode') {
    const node = state.stream.graph.nodes[action.nodeId];
    if (!node) return state;
    return replaceLocalNode(state, { ...node, title: action.title, updatedAt: action.updatedAt });
  }
  if (action.type === 'clearLocalStale') {
    const node = state.stream.graph.nodes[action.nodeId];
    if (!node?.stale) return state;
    const { stale: _cleared, ...rest } = node;
    return replaceLocalNode(state, rest as GraphNode);
  }
  if (action.type === 'resolveLocalHuman') {
    const node = state.stream.graph.nodes[action.nodeId];
    if (!node?.awaitingHuman) return state;
    const { awaitingHuman: _resolved, ...rest } = node;
    return replaceLocalNode(state, rest as GraphNode);
  }
  if (action.type === 'respondLocalHuman') {
    const node = state.stream.graph.nodes[action.nodeId];
    if (!node?.awaitingHuman) return state;
    const { outcome, text, option } = action.answer;
    const response = { outcome, ...(text ? { text } : {}), ...(option ? { option } : {}), respondedAt: action.respondedAt };
    return replaceLocalNode(state, { ...node, awaitingHuman: { ...node.awaitingHuman, response } } as GraphNode);
  }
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

function initHookState(graph?: HypothesisGraph): HookState {
  return { stream: createInitialStreamState(graph), received: 0, ignored: 0 };
}

const graphForMode = (mode: StreamMode): HypothesisGraph | undefined => (mode === 'static' ? sampleGraph : undefined);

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
  mode: StreamMode,
  target: StreamTarget | null = null,
  slowMode = false,
  slowModeStepMs = 1200,
): GraphStreamResult {
  const projectId = target?.projectId ?? null;
  const investigationId = target?.investigationId ?? null;
  const hasScenario = target?.hasScenario ?? false;
  /** Identity of the live target; everything live is rebuilt when it changes. */
  const targetKey = mode === 'live' && projectId && investigationId ? `${projectId}/${investigationId}` : null;
  const targetKeyRef = useRef(targetKey);
  targetKeyRef.current = targetKey;

  const [state, dispatch] = useReducer(hookReducer, graphForMode(mode), initHookState);
  const [connection, setConnection] = useState<StreamConnection>(mode === 'live' ? 'connecting' : mode === 'mock' ? 'local' : 'static');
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
  /** Every incoming event goes through here, from live and mock alike. */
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

  // Live mode
  const lastEventIdRef = useRef<string | null>(null);
  const refreshStatusRef = useRef<() => void>(() => {});

  // Mock mode
  const mockRef = useRef<{ controller: ScenarioController; timer: ReturnType<typeof setInterval> | null } | null>(null);

  // Reset everything when the mode or the live target changes.
  useEffect(() => {
    dispatch({ type: 'reset', graph: graphForMode(mode) });
    setStatus(null);
    setError(null);
    setBusy(false);
    setConnection(mode === 'live' ? 'connecting' : mode === 'mock' ? 'local' : 'static');
    lastEventIdRef.current = null;
    queueRef.current = [];
    setBacklog(0);
  }, [mode, targetKey]);

  // ── Live: EventSource + status polling ──────────────────────────────
  useEffect(() => {
    if (mode !== 'live' || !projectId || !investigationId) return;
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
          const delay = Math.min(1000 * 2 ** attempt, MAX_RECONNECT_DELAY_MS);
          attempt += 1;
          retryTimer = setTimeout(open, delay);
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
  }, [mode, projectId, investigationId, hasScenario, deliver]);

  // ── Mock: in-browser ScenarioController ─────────────────────────────
  const mockStatus = useCallback((): ScenarioStatus | null => {
    const mock = mockRef.current;
    if (!mock) return null;
    const { controller } = mock;
    return {
      playing: mock.timer !== null,
      intervalMs: DEFAULT_PLAYBACK_INTERVAL_MS,
      clients: 0,
      progress: controller.getProgress(),
      complete: controller.isComplete(),
      graphVersion: controller.store.version,
      seq: controller.store.seq,
    };
  }, []);

  useEffect(() => {
    if (mode !== 'mock') return;
    const controller = new ScenarioController();
    const mock = { controller, timer: null as ReturnType<typeof setInterval> | null };
    mockRef.current = mock;
    // Same path as live: store events -> reducer.
    const unsubscribe = controller.subscribe(deliver);
    dispatch({ type: 'event', event: controller.store.createSnapshotEvent() });
    setStatus(mockStatus());
    return () => {
      unsubscribe();
      if (mock.timer) clearInterval(mock.timer);
      if (mockRef.current === mock) mockRef.current = null;
    };
  }, [mode, mockStatus, deliver]);

  const mockAction = useCallback(
    (action: (mock: NonNullable<typeof mockRef.current>) => void) => {
      const mock = mockRef.current;
      if (!mock) return;
      try {
        action(mock);
        setError(null);
      } catch (e) {
        setError(errorMessage(e));
      }
      setStatus(mockStatus());
    },
    [mockStatus],
  );

  const mockPause = useCallback((mock: NonNullable<typeof mockRef.current>) => {
    if (mock.timer) clearInterval(mock.timer);
    mock.timer = null;
  }, []);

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
    if (mode === 'live') {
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
    }
    if (mode === 'mock') {
      return {
        play: () =>
          mockAction((mock) => {
            if (mock.controller.isComplete()) {
              mockPause(mock);
              mock.controller.reset();
            }
            if (mock.timer) return;
            mock.timer = setInterval(() => {
              try {
                mock.controller.step();
              } catch (e) {
                setError(errorMessage(e));
                mockPause(mock);
              }
              if (mock.controller.isComplete()) mockPause(mock);
              setStatus(mockStatus());
            }, DEFAULT_PLAYBACK_INTERVAL_MS);
          }),
        pause: () => mockAction(mockPause),
        step: () =>
          mockAction((mock) => {
            mock.controller.step();
            if (mock.controller.isComplete()) mockPause(mock);
          }),
        runAll: () =>
          mockAction((mock) => {
            mockPause(mock);
            mock.controller.runAll();
          }),
        reset: () =>
          mockAction((mock) => {
            mockPause(mock);
            mock.controller.reset();
          }),
      };
    }
    const noop = () => {};
    return { play: noop, pause: noop, step: noop, runAll: noop, reset: noop };
  }, [mode, projectId, investigationId, hasScenario, live, mockAction, mockPause, mockStatus]);

  const updateNodeTitle = useCallback(
    async (nodeId: string, title: string): Promise<boolean> => {
      const trimmed = title.trim();
      if (!trimmed) return false;
      if (mode === 'live') {
        if (!projectId || !investigationId) return false;
        const issuedFor = targetKeyRef.current;
        try {
          await sendJson('PATCH', workspacePaths.graphNode(projectId, investigationId, nodeId), { title: trimmed });
          if (targetKeyRef.current === issuedFor) setError(null);
          return true;
        } catch (e) {
          if (targetKeyRef.current === issuedFor) setError(errorMessage(e));
          return false;
        }
      }
      if (mode === 'mock') {
        const mock = mockRef.current;
        if (!mock) return false;
        try {
          // The store emits `node_updated`, which reaches the reducer and the event log.
          mock.controller.agent.updateNode(nodeId, { title: trimmed });
          setError(null);
          return true;
        } catch (e) {
          setError(errorMessage(e));
          return false;
        }
      }
      dispatch({ type: 'renameLocalNode', nodeId, title: trimmed, updatedAt: new Date().toISOString() });
      return true;
    },
    [mode, projectId, investigationId],
  );

  const clearNodeStale = useCallback(
    async (nodeId: string): Promise<boolean> => {
      if (mode === 'live') {
        if (!projectId || !investigationId) return false;
        const issuedFor = targetKeyRef.current;
        try {
          await postJson(workspacePaths.graphNodeClearStale(projectId, investigationId, nodeId));
          if (targetKeyRef.current === issuedFor) setError(null);
          return true;
        } catch (e) {
          if (targetKeyRef.current === issuedFor) setError(errorMessage(e));
          return false;
        }
      }
      if (mode === 'mock') {
        const mock = mockRef.current;
        if (!mock) return false;
        try {
          mock.controller.agent.clearNodeStale(nodeId);
          setError(null);
          return true;
        } catch (e) {
          setError(errorMessage(e));
          return false;
        }
      }
      dispatch({ type: 'clearLocalStale', nodeId });
      return true;
    },
    [mode, projectId, investigationId],
  );

  const resolveHuman = useCallback(
    async (nodeId: string): Promise<boolean> => {
      if (mode === 'live') {
        if (!projectId || !investigationId) return false;
        const issuedFor = targetKeyRef.current;
        try {
          await postJson(workspacePaths.graphNodeResolveHuman(projectId, investigationId, nodeId));
          if (targetKeyRef.current === issuedFor) setError(null);
          return true;
        } catch (e) {
          if (targetKeyRef.current === issuedFor) setError(errorMessage(e));
          return false;
        }
      }
      if (mode === 'mock') {
        const mock = mockRef.current;
        if (!mock) return false;
        try {
          mock.controller.agent.resolveHuman(nodeId);
          setError(null);
          return true;
        } catch (e) {
          setError(errorMessage(e));
          return false;
        }
      }
      dispatch({ type: 'resolveLocalHuman', nodeId });
      return true;
    },
    [mode, projectId, investigationId],
  );

  /** Runs one user write against the server (live) or the in-browser agent (mock). */
  const writeGraph = useCallback(
    async (live: (projectId: string, investigationId: string) => Promise<unknown>, mock: (m: MockAgent) => unknown) => {
      if (mode === 'live') {
        if (!projectId || !investigationId) return false;
        const issuedFor = targetKeyRef.current;
        try {
          await live(projectId, investigationId);
          if (targetKeyRef.current === issuedFor) setError(null);
          return true;
        } catch (e) {
          if (targetKeyRef.current === issuedFor) setError(errorMessage(e));
          return false;
        }
      }
      if (mode === 'mock') {
        // The in-browser agent writes as the human, as the server does for UI writes.
        const agent = mockRef.current?.controller.agent.withActor(HUMAN_ACTOR);
        if (!agent) return false;
        try {
          mock(agent);
          setError(null);
          return true;
        } catch (e) {
          setError(errorMessage(e));
          return false;
        }
      }
      return false;
    },
    [mode, projectId, investigationId],
  );

  const addObjective = useCallback(
    (draft: ObjectiveDraft, ask: string) => {
      const body = objectiveFields(draft);
      return writeGraph(
        async (pid, iid) => {
          const { node } = await postJson<{ node: GraphNode }>(workspacePaths.graph(pid, iid, '/objectives'), body);
          await postJson(workspacePaths.graphNodeRequestAgent(pid, iid, node.id), { ask });
        },
        (agent) => agent.requestAgent(agent.addObjective(body).id, ask),
      );
    },
    [writeGraph],
  );

  const updateObjective = useCallback(
    (nodeId: string, draft: ObjectiveDraft, ask: string) => {
      // Edits send every field so a cleared field is cleared on the server too.
      const patch = { title: draft.title, summary: draft.summary, doneWhen: draft.doneWhen, constraints: draft.constraints };
      return writeGraph(
        async (pid, iid) => {
          await sendJson('PATCH', workspacePaths.graphNode(pid, iid, nodeId), patch);
          await postJson(workspacePaths.graphNodeRequestAgent(pid, iid, nodeId), { ask });
        },
        (agent) => {
          agent.updateNode(nodeId, patch);
          agent.requestAgent(nodeId, ask);
        },
      );
    },
    [writeGraph],
  );

  const requestAgent = useCallback(
    (nodeId: string, ask: string) =>
      writeGraph(
        (pid, iid) => postJson(workspacePaths.graphNodeRequestAgent(pid, iid, nodeId), { ask }),
        (agent) => agent.requestAgent(nodeId, ask),
      ),
    [writeGraph],
  );

  const resolveAgent = useCallback(
    (nodeId: string) =>
      writeGraph(
        (pid, iid) => postJson(workspacePaths.graphNodeResolveAgent(pid, iid, nodeId)),
        (agent) => agent.resolveAgent(nodeId),
      ),
    [writeGraph],
  );

  const addMemo = useCallback(
    (text: string) =>
      writeGraph(
        (pid, iid) => postJson(workspacePaths.graph(pid, iid, '/memos'), { text }),
        (agent) => agent.addMemo(text),
      ),
    [writeGraph],
  );

  const withdrawMemo = useCallback(
    (memoId: string) =>
      writeGraph(
        (pid, iid) => postJson(workspacePaths.graphMemoWithdraw(pid, iid, memoId)),
        (agent) => agent.resolveMemo(memoId, { withdrawn: true }),
      ),
    [writeGraph],
  );

  const respondHuman = useCallback(
    async (nodeId: string, answer: HumanAnswer): Promise<boolean> => {
      if (mode === 'live') {
        if (!projectId || !investigationId) return false;
        const issuedFor = targetKeyRef.current;
        try {
          await postJson(workspacePaths.graphNodeRespondHuman(projectId, investigationId, nodeId), answer);
          if (targetKeyRef.current === issuedFor) setError(null);
          return true;
        } catch (e) {
          if (targetKeyRef.current === issuedFor) setError(errorMessage(e));
          return false;
        }
      }
      if (mode === 'mock') {
        const mock = mockRef.current;
        if (!mock) return false;
        try {
          mock.controller.agent.respondHuman(nodeId, answer);
          setError(null);
          return true;
        } catch (e) {
          setError(errorMessage(e));
          return false;
        }
      }
      dispatch({ type: 'respondLocalHuman', nodeId, answer, respondedAt: new Date().toISOString() });
      return true;
    },
    [mode, projectId, investigationId],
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
    scenarioAvailable: mode === 'mock' || (mode === 'live' && hasScenario),
    updateNodeTitle,
    clearNodeStale,
    resolveHuman,
    backlog,
    flushBacklog,
    respondHuman,
    addObjective,
    updateObjective,
    requestAgent,
    resolveAgent,
    addMemo,
    withdrawMemo,
  };
}
