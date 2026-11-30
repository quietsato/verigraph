import type { ActorMeta } from './workspace';

/**
 * Core domain model for the Hypothesis DAG.
 *
 * These types are deliberately UI-agnostic: React Flow / ELK representations
 * are derived from them in `src/graph` and `src/layout`, so later phases
 * (validators, agent layer, SSE streaming) can operate on the same model.
 */

export type NodeKind = 'symptom' | 'hypothesis' | 'evidence' | 'conclusion';

export type HypothesisStatus =
  | 'pending'
  | 'investigating'
  | 'validated'
  | 'invalidated'
  | 'inconclusive';

export type EdgeRelation = 'suggests' | 'derives' | 'supports' | 'refutes' | 'concludes';

export type Severity = 'low' | 'medium' | 'high' | 'critical';

/** ISO-8601 timestamp string. */
export type Timestamp = string;

/**
 * A primary source backing a node: documentation, dashboard, PR, commit,
 * runbook, status page, issue tracker, ... Only `http:` / `https:` URLs are
 * accepted (see `validateReferences`).
 */
export interface NodeReference {
  title: string;
  url: string;
  /** Explicit favicon. The UI derives one from the URL host when omitted. */
  faviconUrl?: string;
}

export interface BaseNode {
  id: string;
  kind: NodeKind;
  title: string;
  summary?: string;
  /**
   * Verification details as Markdown: queries and log excerpts in fenced
   * code blocks, tables, and `![alt](url)` screenshots or diagrams.
   * Supersedes `query` / `snippet`, which remain for older nodes.
   */
  detail?: string;
  /** Legacy: query used to gather/verify this node (PromQL, SQL, LogQL, ...). Prefer `detail`. */
  query?: string;
  /** Legacy: raw output excerpt (log lines, metric samples, ...). Prefer `detail`. */
  snippet?: string;
  /** Primary sources a human can open to verify this node. */
  references?: readonly NodeReference[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** Session that added the node, when the write was attributed. */
  createdBy?: ActorMeta;
  /** Session behind the latest change; absent when that change was unattributed. */
  updatedBy?: ActorMeta;
}

export interface SymptomNode extends BaseNode {
  kind: 'symptom';
  severity?: Severity;
  source?: string;
}

export interface HypothesisNode extends BaseNode {
  kind: 'hypothesis';
  status: HypothesisStatus;
  /** Confidence in the range 0..100. */
  confidence: number;
}

export interface EvidenceNode extends BaseNode {
  kind: 'evidence';
  source?: string;
}

/**
 * Terminal synthesis of an investigation: the confirmed root cause and the
 * remediation, reached from one or more hypotheses via `concludes` edges.
 */
export interface ConclusionNode extends BaseNode {
  kind: 'conclusion';
}

export type GraphNode = SymptomNode | HypothesisNode | EvidenceNode | ConclusionNode;

export interface GraphEdge {
  id: string;
  /** Upstream node id. */
  source: string;
  /** Downstream node id. */
  target: string;
  relation: EdgeRelation;
  label?: string;
  createdAt: Timestamp;
  /** Session that added the edge, when the write was attributed. */
  createdBy?: ActorMeta;
}

export interface HypothesisGraph {
  nodes: Record<string, GraphNode>;
  edges: Record<string, GraphEdge>;
  /** Monotonic version, bumped on every mutation. */
  version: number;
}

export const NODE_KINDS: readonly NodeKind[] = ['symptom', 'hypothesis', 'evidence', 'conclusion'];

export const HYPOTHESIS_STATUSES: readonly HypothesisStatus[] = [
  'pending',
  'investigating',
  'validated',
  'invalidated',
  'inconclusive',
];

export const EDGE_RELATIONS: readonly EdgeRelation[] = ['suggests', 'derives', 'supports', 'refutes', 'concludes'];

/**
 * Evidential relations are stored as `evidence -> hypothesis` but rendered
 * downstream of the hypothesis (see `src/graph/direction.ts`). `concludes`
 * is not evidential: it is forward flow `hypothesis -> conclusion`.
 */
export function isEvidentialRelation(relation: EdgeRelation): boolean {
  return relation === 'supports' || relation === 'refutes';
}

export function isHypothesis(node: GraphNode): node is HypothesisNode {
  return node.kind === 'hypothesis';
}

export function isSymptom(node: GraphNode): node is SymptomNode {
  return node.kind === 'symptom';
}

export function isEvidence(node: GraphNode): node is EvidenceNode {
  return node.kind === 'evidence';
}

export function isConclusion(node: GraphNode): node is ConclusionNode {
  return node.kind === 'conclusion';
}
