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
  /** Set while archived: never delivered, and only then can it be deleted. */
  archivedAt?: Timestamp;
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
  /** Archives or restores; restoring keeps whether it was enabled. */
  archived?: boolean;
}

/** Presets that are not archived and are on. */
export const isActivePreset = (p: Preset): boolean => p.enabled && !p.archivedAt;

/** Enabled presets that apply to investigations in `projectId`, in list order. */
export function presetsForProject(presets: readonly Preset[], projectId: string): DeliveredPreset[] {
  return presets
    .filter((p) => isActivePreset(p) && (p.projects.length === 0 || p.projects.includes(projectId)))
    .map((p) => ({ id: p.id, text: p.text, ...(p.when ? { when: p.when } : {}) }));
}

/** Next unused `P<n>` id, counting from the highest one ever handed out. */
export function nextPresetId(lastNumber: number): { id: string; number: number } {
  const number = lastNumber + 1;
  return { id: `P${number}`, number };
}

export const PRESETS_GUIDANCE =
  "The user's standing preferences for agents in this project (presets[]). Follow each one whenever its `when` applies (always when absent), alongside the objective's constraints; the user edits them in the UI, so do not copy them into nodes.";

/** A suggestion or review waits for the user until accepted, which removes it, or rejected. */
export type ProposalStatus = 'pending' | 'rejected';

export const PROPOSAL_STATUSES: readonly ProposalStatus[] = ['pending', 'rejected'];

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
  status: ProposalStatus;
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

/**
 * What a review of a project's presets can propose. `merge` replaces its
 * presets with one new preset; `conflict` and `narrow` rewrite the first of
 * `presetIds`; `disable` turns its presets off.
 */
export type PresetReviewKind = 'merge' | 'conflict' | 'narrow' | 'disable';

export const PRESET_REVIEW_KINDS: readonly PresetReviewKind[] = ['merge', 'conflict', 'narrow', 'disable'];

/**
 * A change to presets the user already has, proposed by reviewing a
 * project's presets with `claude -p`. Unlike a suggestion it alters existing
 * presets, so nothing changes until the user adopts it. Adopting never
 * deletes: merged and redundant presets are only turned off. A rejected
 * one is kept so the same change is not proposed again.
 */
export interface PresetReview {
  /** `R1`, `R2`, ...; never reused. */
  id: string;
  projectId: string;
  kind: PresetReviewKind;
  /** The presets it changes, in the order the review gave them. */
  presetIds: string[];
  /** The new wording; empty for `disable`. */
  text: string;
  when: string;
  rationale: string;
  status: ProposalStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PresetReviewProposal {
  kind: PresetReviewKind;
  presetIds: string[];
  text?: string;
  when?: string;
  rationale?: string;
}

/** One review run, returned to the user who asked for it. */
export interface PresetReviewRun {
  ranAt: Timestamp;
  /** How many presets were read. */
  reviewed: number;
  proposed: number;
  error?: string;
}

/** True when both proposals make the same kind of change to the same presets. */
export const sameReview = (a: Pick<PresetReview, 'kind' | 'presetIds'>, b: Pick<PresetReview, 'kind' | 'presetIds'>): boolean =>
  a.kind === b.kind && a.presetIds.length === b.presetIds.length && a.presetIds.every((id) => b.presetIds.includes(id));
