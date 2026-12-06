import type { Timestamp } from './types.ts';

/**
 * What a daily audit found about decisions agents made on their own: one
 * that looks wrong against the presets, or one the user later overturned.
 * Decisions judged fine are only counted, never kept.
 */
export type AuditFindingKind = 'doubtful' | 'violation' | 'overturned';

export const AUDIT_FINDING_KINDS: readonly AuditFindingKind[] = ['doubtful', 'violation', 'overturned'];

/** The kind of decision an agent made without asking the user. */
export type AgentDecisionKind = 'status' | 'conclusion' | 'action' | 'memo';

export const AGENT_DECISION_KINDS: readonly AgentDecisionKind[] = ['status', 'conclusion', 'action', 'memo'];

export interface AuditFinding {
  /** `F1`, `F2`, ...; never reused. */
  id: string;
  projectId: string;
  investigationId: string;
  nodeId?: string;
  kind: AuditFindingKind;
  decisionKind: AgentDecisionKind;
  /** What the agent decided, as the judge saw it. */
  decision: string;
  /** The agent session that decided, by its label. */
  agent?: string;
  decidedAt: Timestamp;
  /** The presets the verdict rests on. */
  presetIds: string[];
  reason: string;
  /** How sure the judge is, from 0 to 1, when it says. */
  confidence?: number;
  createdAt: Timestamp;
}

/** The last audit run in a project. */
export interface DecisionAudit {
  ranAt: Timestamp;
  /** How many decisions the judge saw. */
  judged: number;
  /** How many findings the run added. */
  found: number;
  error?: string;
  /** When the newest decision or overturn read was made; the next run reads only later ones. */
  until?: Timestamp;
}
