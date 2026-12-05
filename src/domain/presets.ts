import type { Timestamp } from './types.ts';

/**
 * The user's standing instructions to every agent that works in an
 * investigation, such as "have Gemini review UI copy". They are one list per
 * user, kept with the workspace on the server instead of in a repository,
 * because they are one person's preferences rather than rules for everyone.
 * Only the user writes them; agents receive the ones that apply to their
 * project and judge `when` themselves.
 */
export interface Preset {
  /** `P1`, `P2`, ...; never reused. */
  id: string;
  /** The instruction itself. */
  text: string;
  /** When it applies, in the user's words; empty means always. */
  when: string;
  /** Project ids it is limited to; empty means every project. */
  projects: string[];
  enabled: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** What an agent receives: only what it needs to follow the preset. */
export interface DeliveredPreset {
  id: string;
  text: string;
  when?: string;
}

export interface PresetInput {
  text?: string;
  when?: string;
  projects?: string[];
  enabled?: boolean;
}

/** Enabled presets that apply to investigations in `projectId`, in list order. */
export function presetsForProject(presets: readonly Preset[], projectId: string): DeliveredPreset[] {
  return presets
    .filter((p) => p.enabled && (p.projects.length === 0 || p.projects.includes(projectId)))
    .map((p) => ({ id: p.id, text: p.text, ...(p.when ? { when: p.when } : {}) }));
}

/** Next unused `P<n>` id, counting from the highest one ever handed out. */
export function nextPresetId(lastNumber: number): { id: string; number: number } {
  const number = lastNumber + 1;
  return { id: `P${number}`, number };
}

export const PRESETS_GUIDANCE =
  "The user's standing preferences for agents in this project (presets[]). Follow each one whenever its `when` applies (always when absent), alongside the objective's constraints; the user edits them in the UI, so do not copy them into nodes.";
