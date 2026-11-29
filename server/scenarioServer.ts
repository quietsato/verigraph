import type { IncomingMessage, ServerResponse } from 'node:http';
import { ScenarioController } from '../src/agent/scenarioRunner';
import {
  API_PATHS,
  DEFAULT_PLAYBACK_INTERVAL_MS,
  type RunAllResponse,
  type ScenarioStatus,
  type StartRequest,
  type StepResponse,
} from '../src/sse/protocol';
import { SseBroker, type SseBrokerOptions } from './sseBroker';

/**
 * Localhost scenario runtime: owns the `ScenarioController` (and through it
 * the `InvestigationAgent` and `GraphStore`), a playback timer, and the
 * `SseBroker` that streams the store's events. Exposed as a connect-style
 * middleware so it can be mounted on Vite's dev and preview servers.
 *
 * Data flow is strictly one-way:
 * ScenarioController -> InvestigationAgent -> GraphStore -> SseBroker -> HTTP.
 */

export interface ScenarioServerOptions {
  /** Delay between playback steps. */
  intervalMs?: number;
  broker?: SseBrokerOptions;
  /** Injected for tests; defaults to the INC-4127 scenario. */
  controller?: ScenarioController;
  log?: (message: string) => void;
}

export type NextFunction = (error?: unknown) => void;

export interface ScenarioServer {
  readonly controller: ScenarioController;
  readonly broker: SseBroker;
  /** Handles `/api/*` routes; calls `next()` for everything else. */
  middleware: (req: IncomingMessage, res: ServerResponse, next: NextFunction) => void;
  getStatus: () => ScenarioStatus;
  dispose: () => void;
}

const MIN_INTERVAL_MS = 100;
const MAX_INTERVAL_MS = 10_000;
const MAX_BODY_BYTES = 16 * 1024;

const clampInterval = (ms: number): number => Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.round(ms)));

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'JSON body must be an object');
  }
  return parsed as Record<string, unknown>;
}

export function createScenarioServer(options: ScenarioServerOptions = {}): ScenarioServer {
  const controller = options.controller ?? new ScenarioController();
  const store = controller.store;
  const broker = new SseBroker(store, options.broker);
  const log = options.log ?? (() => {});
  let intervalMs = clampInterval(options.intervalMs ?? DEFAULT_PLAYBACK_INTERVAL_MS);
  let timer: ReturnType<typeof setInterval> | null = null;

  const getStatus = (): ScenarioStatus => ({
    playing: timer !== null,
    intervalMs,
    clients: broker.getClientCount(),
    progress: controller.getProgress(),
    complete: controller.isComplete(),
    graphVersion: store.version,
    seq: store.seq,
  });

  const pause = (): void => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  };

  const tick = (): void => {
    try {
      controller.step();
    } catch (error) {
      pause();
      log(`scenario step failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (controller.isComplete()) pause();
  };

  const start = (request: StartRequest): void => {
    if (request.intervalMs !== undefined) intervalMs = clampInterval(request.intervalMs);
    if (request.restart || controller.isComplete()) {
      pause();
      controller.reset();
    }
    if (timer) return;
    timer = setInterval(tick, intervalMs);
    timer.unref();
  };

  const routes: Record<string, { method: 'GET' | 'POST'; handle: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void }> = {
    [API_PATHS.events]: { method: 'GET', handle: (req, res) => broker.handleStreamRequest(req, res) },
    [API_PATHS.status]: { method: 'GET', handle: (_req, res) => sendJson(res, 200, getStatus()) },
    [API_PATHS.start]: {
      method: 'POST',
      handle: async (req, res) => {
        const body = await readJsonBody(req);
        const request: StartRequest = {
          restart: body.restart === true,
          ...(typeof body.intervalMs === 'number' && Number.isFinite(body.intervalMs) ? { intervalMs: body.intervalMs } : {}),
        };
        start(request);
        sendJson(res, 200, getStatus());
      },
    },
    [API_PATHS.pause]: {
      method: 'POST',
      handle: (_req, res) => {
        pause();
        sendJson(res, 200, getStatus());
      },
    },
    [API_PATHS.step]: {
      method: 'POST',
      handle: (_req, res) => {
        const result = controller.step();
        if (controller.isComplete()) pause();
        const body: StepResponse = {
          status: getStatus(),
          step: result
            ? {
                index: result.index,
                id: result.step.id,
                title: result.step.title,
                phase: result.step.phase,
                eventCount: result.events.length,
              }
            : null,
        };
        sendJson(res, 200, body);
      },
    },
    [API_PATHS.runAll]: {
      method: 'POST',
      handle: (_req, res) => {
        pause();
        const results = controller.runAll();
        const body: RunAllResponse = { status: getStatus(), stepsRun: results.length };
        sendJson(res, 200, body);
      },
    },
    [API_PATHS.reset]: {
      method: 'POST',
      handle: (_req, res) => {
        pause();
        controller.reset();
        sendJson(res, 200, getStatus());
      },
    },
  };

  const middleware: ScenarioServer['middleware'] = (req, res, next) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    const route = Object.hasOwn(routes, pathname) ? routes[pathname] : undefined;
    if (!route) {
      next();
      return;
    }
    if (req.method !== route.method) {
      res.setHeader('Allow', route.method);
      sendJson(res, 405, { error: `Method ${req.method ?? '?'} not allowed` });
      return;
    }
    Promise.resolve()
      .then(() => route.handle(req, res))
      .catch((error: unknown) => {
        const status = error instanceof HttpError ? error.status : 500;
        const message = error instanceof Error ? error.message : String(error);
        if (status === 500) log(`${req.method} ${pathname} failed: ${message}`);
        if (!res.headersSent) sendJson(res, status, { error: message });
        else if (!res.writableEnded) res.end();
      });
  };

  return {
    controller,
    broker,
    middleware,
    getStatus,
    dispose: () => {
      pause();
      broker.dispose();
    },
  };
}
