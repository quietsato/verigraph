import { z } from 'zod';
import type { BehaviorSettings } from '../src/sse/protocol.ts';
import { INVARIANTS_MODES, parseInvariantsMode } from './graphInvariants.ts';

export const BEHAVIOR_DEFAULTS: BehaviorSettings = { autoPokeMinutes: 0, nextStepAskMinutes: 15, presetExtractHours: 24, invariantsMode: 'warn', resourceKpiProject: '' };

/** The variable that fixes each setting; while it is set the settings cannot change it. */
export const BEHAVIOR_ENV: Record<keyof BehaviorSettings, string> = {
  autoPokeMinutes: 'VERIGRAPH_HERDR_AUTO_POKE_MINUTES',
  nextStepAskMinutes: 'VERIGRAPH_HERDR_NEXT_STEP_ASK_MINUTES',
  presetExtractHours: 'VERIGRAPH_PRESET_EXTRACT_HOURS',
  invariantsMode: 'VERIGRAPH_INVARIANTS_MODE',
  resourceKpiProject: 'VERIGRAPH_RESOURCE_KPI_PROJECT',
};

const count = (raw: string, fallback: number): number => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** The settings fixed by the environment variables that are set. */
export function behaviorFromEnv(env: NodeJS.ProcessEnv): Partial<BehaviorSettings> {
  const raw = (key: keyof BehaviorSettings) => env[BEHAVIOR_ENV[key]]?.trim() || undefined;
  const out: Partial<BehaviorSettings> = {};
  for (const key of ['autoPokeMinutes', 'nextStepAskMinutes', 'presetExtractHours'] as const) {
    const value = raw(key);
    if (value !== undefined) out[key] = count(value, BEHAVIOR_DEFAULTS[key]);
  }
  const mode = raw('invariantsMode');
  if (mode !== undefined) out.invariantsMode = parseInvariantsMode(mode);
  const project = raw('resourceKpiProject');
  if (project !== undefined) out.resourceKpiProject = project;
  return out;
}

/** What the settings accept: whole minutes up to a week, whole hours up to 30 days. */
export const BehaviorPatchSchema = z
  .object({
    autoPokeMinutes: z.number().int().min(0).max(10_080),
    nextStepAskMinutes: z.number().int().min(0).max(10_080),
    presetExtractHours: z.number().int().min(0).max(720),
    invariantsMode: z.enum(INVARIANTS_MODES),
    resourceKpiProject: z.string().regex(/^[a-z0-9_-]{0,64}$/),
  })
  .partial()
  .strict();

/** Keeps each saved setting that is still valid, so one bad or unknown value drops only itself, never the rest of state.json. */
export function savedBehavior(raw: Record<string, unknown>): Partial<BehaviorSettings> {
  const shape = BehaviorPatchSchema.shape;
  return Object.fromEntries(
    Object.entries(raw).filter(([key, value]) => key in shape && shape[key as keyof typeof shape].safeParse(value).success),
  ) as Partial<BehaviorSettings>;
}
