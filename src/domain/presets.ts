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

/**
 * A preset an agent proposed from what the user said while it worked. It
 * reaches no agent until the user adopts it, which turns it into a `Preset`
 * with a fresh `P<n>` id. A rejected one is kept so the same text is not
 * proposed again.
 */
export interface PresetSuggestion {
  /** `S1`, `S2`, ...; never reused. */
  id: string;
  text: string;
  when: string;
  /** The project it came from, so the user can decide per project first. */
  projects: string[];
  /** Why the agent thinks this is a standing preference. */
  rationale: string;
  /** Where the user said it: the investigation and, when there are any, its nodes. */
  source: { projectId: string; investigationId: string; nodeIds: string[] };
  status: 'pending' | 'rejected';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PresetSuggestionInput {
  projectId: string;
  investigationId: string;
  text: string;
  when?: string;
  rationale?: string;
  nodeIds?: string[];
}

/** The last time presets were extracted from a project's investigations by the server. */
export interface PresetExtraction {
  ranAt: Timestamp;
  /** How many things the user wrote were read. */
  read: number;
  suggested: number;
  error?: string;
  /** When the newest input read was written; the next run reads only later ones. */
  until?: Timestamp;
}

/** Compares instructions loosely, so case and spacing alone never make a new suggestion. */
export const sameInstruction = (a: string, b: string): boolean =>
  a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

export const SUGGEST_PRESET_GUIDANCE =
  'When the user states or corrects something that should hold beyond this task (a way of writing, reviewing, testing, reporting or asking), ' +
  'propose it with verigraph_suggest_preset; the user decides in the UI whether it becomes a preset. Propose only standing, reusable preferences, ' +
  'not one-off decisions for this investigation, and skip ones already in presets.';
