import type { InvestigationPhase, ScenarioProgress } from '../agent/scenarioRunner';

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

export interface ScenarioStatus {
  playing: boolean;
  intervalMs: number;
  /** Connected SSE clients (always 0 in mock mode). */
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
