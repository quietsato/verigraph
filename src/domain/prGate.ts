import type { GraphNode, Timestamp } from './types.ts';
import type { ActorMeta } from './workspace.ts';

/**
 * The PR gate: a project's list of checks an agent must show before it opens
 * a pull request without asking. The agent reports each check with the node
 * that holds its proof; the server only checks that the report is complete
 * and well-formed, never that a check really passed. What a wrong report
 * costs is bounded by the PR's own CI and by the question before merging.
 */

export interface PrGateCheck {
  /** Stable key agents report against. */
  id: string;
  title: string;
  /** When it applies, in the user's words; absent means always. */
  when?: string;
  /** May be reported as not applicable, with a reason and the changed files. */
  optional?: true;
  /** Its proof must be a node whose detail embeds an image. */
  needsImage?: true;
}

export interface PrGateConfig {
  /** Off until the user turns it on: with it off the gate always says to ask. */
  enabled: boolean;
  checks: PrGateCheck[];
  /**
   * The server's mark over the settings as the user confirmed them. Settings whose mark no longer
   * fits were changed some other way, such as by editing the data file, and the gate stays shut.
   */
  seal?: string;
}

/** The text a seal covers: the settings in a fixed order, without the seal itself. */
export const prGateSealText = (config: PrGateConfig): string =>
  JSON.stringify({ enabled: config.enabled, checks: config.checks.map((c) => [c.id, c.title, c.when ?? '', c.optional === true, c.needsImage === true]) });

/** One check as the agent reports it. */
export interface PrGateClaim {
  check: string;
  /** `na`: the check does not apply to this change. */
  result: 'pass' | 'na';
  /** Node holding the proof; required for `pass`. */
  evidence?: string;
  /** Why it does not apply; required for `na`. */
  reason?: string;
  /** Files the change touches; required for `na`, so an odd skip can be spotted later. */
  files?: readonly string[];
}

/** What the gate decided for one commit, kept on the node the work hangs from. */
export interface PrGateRecord {
  /** The commit the report is about: a later commit needs a new report. */
  commit: string;
  /** `pass`: open the PR without asking. `stop`: ask the user first. */
  decision: 'pass' | 'stop';
  claims: readonly PrGateClaim[];
  /** What was missing or malformed, per check; only on `stop`. */
  missing?: readonly string[];
  /** What the user later found the checks had let through; only on `pass`. */
  misses?: readonly { text: string; at: Timestamp }[];
  at: Timestamp;
  by?: ActorMeta;
}

export const DEFAULT_PR_GATE_CHECKS: readonly PrGateCheck[] = [
  { id: 'typecheck', title: 'Type check passes' },
  { id: 'tests', title: 'Tests pass' },
  { id: 'rebased', title: 'Up to date with latest main, without conflicts' },
  { id: 'demo', title: 'Demo screenshots are in the evidence node', when: 'The change alters the UI', optional: true, needsImage: true },
  { id: 'review', title: 'Reviewed by a second reviewer and verdicts are recorded', when: 'The change alters the UI or wording', optional: true },
];

export const DEFAULT_PR_GATE: PrGateConfig = { enabled: false, checks: DEFAULT_PR_GATE_CHECKS.map((c) => ({ ...c })) };

/** What the agent is asked to do about a miss the user flagged; English, since agents read it. */
export const prGateMissAsk = (commit: string, text: string): string =>
  `PR gate miss on commit ${commit.slice(0, 7)}:\n\n${text}\n\nFix if it still applies, propose a gate check or preset to catch it (verigraph_suggest_preset), then clear this request (verigraph_resolve_agent).`;

const IMAGE = /!\[[^\]]*\]\([^)]+\)/;

/** What keeps `claims` from passing `checks`, one line per check; empty when the report is complete. */
export function prGateProblems(checks: readonly PrGateCheck[], claims: readonly PrGateClaim[], nodes: Readonly<Record<string, GraphNode>>): string[] {
  const problems: string[] = [];
  const known = new Set(checks.map((c) => c.id));
  for (const claim of claims) if (!known.has(claim.check)) problems.push(`${claim.check}: not one of this project's checks`);
  for (const check of checks) {
    const claim = claims.find((c) => c.check === check.id);
    if (!claim) {
      problems.push(`${check.id}: not reported`);
    } else if (claim.result === 'na') {
      if (!check.optional) problems.push(`${check.id}: required check cannot be marked "na"`);
      else if (!claim.reason?.trim() || !claim.files?.length) problems.push(`${check.id}: "na" requires a reason and the changed files`);
    } else {
      const proof = claim.evidence ? nodes[claim.evidence] : undefined;
      if (!proof) problems.push(`${check.id}: evidence must be an existing node ID`);
      else if (check.needsImage && !IMAGE.test(proof.detail ?? '')) problems.push(`${check.id}: evidence node ${proof.id} has no image in its detail`);
    }
  }
  return problems;
}

/** A config as a client sent it, or the reason it is malformed. */
export function parsePrGateConfig(value: unknown): PrGateConfig | string {
  const { enabled, checks } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  if (typeof enabled !== 'boolean' || !Array.isArray(checks) || checks.length === 0) return 'prGate must have enabled (boolean) and at least one check';
  const out: PrGateCheck[] = [];
  for (const raw of checks) {
    const { id, title, when, optional, needsImage } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || out.some((c) => c.id === id)) return 'Each check needs a unique id using only lowercase letters, digits, and hyphens';
    if (typeof title !== 'string' || !title.trim() || title.length > 200) return `check ${id} needs a title of at most 200 characters`;
    if (when !== undefined && (typeof when !== 'string' || when.length > 200)) return `check ${id}: when must be a string of at most 200 characters`;
    out.push({ id, title: title.trim(), ...(typeof when === 'string' && when.trim() ? { when: when.trim() } : {}), ...(optional === true ? { optional: true as const } : {}), ...(needsImage === true ? { needsImage: true as const } : {}) });
  }
  return { enabled, checks: out };
}
