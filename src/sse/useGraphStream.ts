import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ScenarioController } from '../agent/scenarioRunner';
import { sampleGraph } from '../data/sampleGraph';
import { GRAPH_EVENT_TYPES, type GraphEvent } from '../domain/events';
import { applyGraphEvent, createInitialStreamState, type GraphStreamState } from '../domain/graphReducer';
import type { HypothesisGraph } from '../domain/types';
import { API_PATHS, DEFAULT_PLAYBACK_INTERVAL_MS, type ScenarioStatus, type StartRequest } from './protocol';
import type { StreamMode } from './streamMode';

/**
 * Feeds the graph UI from one of three sources, always through the same
 * idempotent `applyGraphEvent` reducer:
 *
 * - `live`: `EventSource` on the localhost SSE endpoint, with playback driven
 *   through the `/api/scenario/*` HTTP API.
 * - `mock`: an in-browser `ScenarioController` (no server needed).
 * - `static`: the Phase 1 sample graph, no events.
 */

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export type StreamConnection = ConnectionStatus | 'local' | 'static';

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
}

// ── Reducer wrapper ─────────────────────────────────────────────────────

interface HookState {
  stream: GraphStreamState;
  received: number;
  ignored: number;
}

type HookAction = { type: 'event'; event: GraphEvent } | { type: 'reset'; graph?: HypothesisGraph };

function hookReducer(state: HookState, action: HookAction): HookState {
  if (action.type === 'reset') return initHookState(action.graph);
  const stream = applyGraphEvent(state.stream, action.event);
  return {
    stream,
    received: state.received + 1,
    ignored: state.ignored + (stream === state.stream ? 1 : 0),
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

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-store', ...init });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep status text
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function postJson<T>(path: string, body?: unknown): Promise<T> {
  return requestJson<T>(path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

/** Responses either are a status or wrap one as `{ status }`. */
function extractStatus(body: ScenarioStatus | { status: ScenarioStatus }): ScenarioStatus {
  return 'progress' in body ? body : body.status;
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const STATUS_DEBOUNCE_MS = 150;
const STATUS_POLL_MS = 4000;
const MAX_RECONNECT_DELAY_MS = 10_000;

// ── Hook ────────────────────────────────────────────────────────────────

export function useGraphStream(mode: StreamMode): GraphStreamResult {
  const [state, dispatch] = useReducer(hookReducer, graphForMode(mode), initHookState);
  const [connection, setConnection] = useState<StreamConnection>(mode === 'live' ? 'connecting' : mode === 'mock' ? 'local' : 'static');
  const [status, setStatus] = useState<ScenarioStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Live mode
  const lastEventIdRef = useRef<string | null>(null);
  const refreshStatusRef = useRef<() => void>(() => {});

  // Mock mode
  const mockRef = useRef<{ controller: ScenarioController; timer: ReturnType<typeof setInterval> | null } | null>(null);

  // Reset everything when the mode changes.
  useEffect(() => {
    dispatch({ type: 'reset', graph: graphForMode(mode) });
    setStatus(null);
    setError(null);
    setBusy(false);
    setConnection(mode === 'live' ? 'connecting' : mode === 'mock' ? 'local' : 'static');
    lastEventIdRef.current = null;
  }, [mode]);

  // ── Live: EventSource + status polling ──────────────────────────────
  useEffect(() => {
    if (mode !== 'live') return;
    let disposed = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let statusTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const fetchStatus = () => {
      requestJson<ScenarioStatus>(API_PATHS.status)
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
      dispatch({ type: 'event', event });
      scheduleStatus();
    };

    const open = () => {
      if (disposed) return;
      const lastId = lastEventIdRef.current;
      const url = lastId ? `${API_PATHS.events}?lastEventId=${encodeURIComponent(lastId)}` : API_PATHS.events;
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
    const poll = setInterval(fetchStatus, STATUS_POLL_MS);

    return () => {
      disposed = true;
      source?.close();
      source = null;
      if (retryTimer) clearTimeout(retryTimer);
      if (statusTimer) clearTimeout(statusTimer);
      clearInterval(poll);
      refreshStatusRef.current = () => {};
    };
  }, [mode]);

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
    const unsubscribe = controller.subscribe((event) => dispatch({ type: 'event', event }));
    dispatch({ type: 'event', event: controller.store.createSnapshotEvent() });
    setStatus(mockStatus());
    return () => {
      unsubscribe();
      if (mock.timer) clearInterval(mock.timer);
      if (mockRef.current === mock) mockRef.current = null;
    };
  }, [mode, mockStatus]);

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
  const live = useCallback(
    (path: string, body?: StartRequest) => {
      setBusy(true);
      postJson<ScenarioStatus | { status: ScenarioStatus }>(path, body)
        .then((res) => {
          setStatus(extractStatus(res));
          setError(null);
        })
        .catch((e: unknown) => setError(errorMessage(e)))
        .finally(() => {
          setBusy(false);
          refreshStatusRef.current();
        });
    },
    [],
  );

  const controls = useMemo<PlaybackControls>(() => {
    if (mode === 'live') {
      return {
        play: () => live(API_PATHS.start),
        pause: () => live(API_PATHS.pause),
        step: () => live(API_PATHS.step),
        runAll: () => live(API_PATHS.runAll),
        reset: () => live(API_PATHS.reset),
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
  }, [mode, live, mockAction, mockPause, mockStatus]);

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
  };
}
