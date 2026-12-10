/** What the inspector panel lists, picked and ordered from the graph; pure, so tests need no rendering. */
import {
  answeredRequest,
  isAwaitingAgent,
  isAwaitingHuman,
  isConclusion,
  isHumanAnswered,
  isNextAction,
  type ConclusionNode,
  type EdgeRelation,
  type EvidenceNode,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisNode,
  type HypothesisStatus,
  type NextActionNode,
  type ObjectiveNode,
  type SymptomNode,
} from '../domain/types.ts';
import type { RequestRecord } from '../domain/requestHistory.ts';
import type { RelatedNodeSort } from '../layout/panelPrefs.ts';
import { computeEvidenceCounts, evidenceCountsOf, type EvidenceCounts } from './filter.ts';

const STATUS_PRIORITY: Record<HypothesisStatus, number> = {
  validated: 0,
  investigating: 1,
  inconclusive: 2,
  pending: 3,
  invalidated: 4,
};

const KEY_HYPOTHESES_LIMIT = 5;

export interface RankedHypothesis {
  node: HypothesisNode;
  evidence: EvidenceCounts;
}

/**
 * Visible, still-relevant hypotheses: concluded first, then active, then by
 * the net weight of recorded evidence (supports minus refutes), then by how
 * much support was recorded at all.
 */
export function rankKeyHypotheses(
  graph: HypothesisGraph,
  visibleIds: ReadonlySet<string>,
  limit = KEY_HYPOTHESES_LIMIT,
): RankedHypothesis[] {
  const counts = computeEvidenceCounts(graph);
  return Object.values(graph.nodes)
    .filter((n): n is HypothesisNode => n.kind === 'hypothesis' && n.status !== 'invalidated' && visibleIds.has(n.id))
    .map((node) => ({ node, evidence: evidenceCountsOf(counts, node.id) }))
    .sort(
      (a, b) =>
        STATUS_PRIORITY[a.node.status] - STATUS_PRIORITY[b.node.status] ||
        b.evidence.supports - b.evidence.refutes - (a.evidence.supports - a.evidence.refutes) ||
        b.evidence.supports - a.evidence.supports,
    )
    .slice(0, limit);
}

export const byNumericId = (a: GraphNode, b: GraphNode) => a.id.localeCompare(b.id, undefined, { numeric: true });

/** Conclusion nodes in id order (`C1`, `C2`, ...). */
export function listConclusions(graph: HypothesisGraph): ConclusionNode[] {
  return Object.values(graph.nodes).filter(isConclusion).sort(byNumericId);
}

const isSettledAction = (node: NextActionNode) => node.status === 'finished' || node.status === 'obsolete';

/** Next action nodes in id order (`A1`, `A2`, ...), finished and obsolete ones after the open ones. */
export function listNextActions(graph: HypothesisGraph): NextActionNode[] {
  return Object.values(graph.nodes)
    .filter(isNextAction)
    .sort((a, b) => Number(isSettledAction(a)) - Number(isSettledAction(b)) || byNumericId(a, b));
}

/** Nodes awaiting re-verification after an upstream premise change, in id order. */
export function listStaleNodes(graph: HypothesisGraph): GraphNode[] {
  return Object.values(graph.nodes)
    .filter((node) => node.stale !== undefined)
    .sort(byNumericId);
}

/** Nodes that cannot progress until the user acts, oldest request first. */
export function listAwaitingHumanNodes(graph: HypothesisGraph): GraphNode[] {
  return Object.values(graph.nodes)
    .filter(isAwaitingHuman)
    .sort((a, b) => a.awaitingHuman!.requestedAt.localeCompare(b.awaitingHuman!.requestedAt) || byNumericId(a, b));
}

/** Questions an agent answered that wait for the user to settle or send back, oldest answer first. */
export function listAnsweredQuestions(graph: HypothesisGraph): GraphNode[] {
  const at = (n: GraphNode) => answeredRequest(n)!.answer.answeredAt;
  return Object.values(graph.nodes)
    .filter((n) => answeredRequest(n) !== undefined)
    .sort((a, b) => at(a).localeCompare(at(b)) || byNumericId(a, b));
}

/** When the agent's turn on a node began: the human's answer, else the human's request. */
function agentTurnSince(node: GraphNode): string {
  return node.awaitingHuman?.response?.respondedAt ?? node.awaitingAgent!.requestedAt;
}

/**
 * Nodes the agent has yet to act on, oldest first: answers to its requests
 * and requests the user made in the UI.
 */
export function listAnsweredNodes(graph: HypothesisGraph): GraphNode[] {
  return Object.values(graph.nodes)
    .filter((n) => isHumanAnswered(n) || isAwaitingAgent(n))
    .sort((a, b) => agentTurnSince(a).localeCompare(agentTurnSince(b)) || byNumericId(a, b));
}

/** Closed requests, newest first, optionally only those on `nodeId`. */
export function pastRequests(requests: readonly RequestRecord[] | null, nodeId?: string): RequestRecord[] {
  return (requests ?? [])
    .filter((r) => r.endedAt !== undefined && (nodeId === undefined || r.nodeId === nodeId))
    .sort((a, b) => b.endedAt!.localeCompare(a.endedAt!));
}

/** Objective nodes in id order (`O1`, `O2`, ...). */
export function listObjectives(graph: HypothesisGraph): ObjectiveNode[] {
  return Object.values(graph.nodes)
    .filter((n): n is ObjectiveNode => n.kind === 'objective')
    .sort(byNumericId);
}

/** Symptom nodes in id order (`S1`, `S2`, ...). */
export function listSymptoms(graph: HypothesisGraph): SymptomNode[] {
  return Object.values(graph.nodes)
    .filter((n): n is SymptomNode => n.kind === 'symptom')
    .sort(byNumericId);
}

export interface AttachedEvidenceItem {
  edge: GraphEdge;
  evidence: EvidenceNode;
  relation: 'supports' | 'refutes';
}

/** True for an incoming `supports` / `refutes` edge from an evidence node onto a hypothesis or next action. */
function isAttachedEvidenceEdge(graph: HypothesisGraph, node: GraphNode, edge: GraphEdge): boolean {
  return (
    (node.kind === 'hypothesis' || node.kind === 'next_action') &&
    edge.target === node.id &&
    (edge.relation === 'supports' || edge.relation === 'refutes') &&
    graph.nodes[edge.source]?.kind === 'evidence'
  );
}

/**
 * Evidence bearing on a hypothesis or next action, supports first, then by
 * numeric id: the same order as the rows folded into its canvas card.
 */
export function listAttachedEvidence(graph: HypothesisGraph, node: GraphNode): AttachedEvidenceItem[] {
  return Object.values(graph.edges)
    .filter((edge) => isAttachedEvidenceEdge(graph, node, edge))
    .map((edge) => ({
      edge,
      evidence: graph.nodes[edge.source] as EvidenceNode,
      relation: edge.relation as 'supports' | 'refutes',
    }))
    .sort(
      (a, b) =>
        (a.relation === b.relation ? 0 : a.relation === 'supports' ? -1 : 1) ||
        a.evidence.id.localeCompare(b.evidence.id, undefined, { numeric: true }),
    );
}

const RELATION_ORDER: readonly EdgeRelation[] = ['supports', 'refutes', 'suggests', 'derives', 'concludes', 'proposes'];

export type RelatedDirection = 'in' | 'out';

export interface RelatedGroup {
  relation: EdgeRelation;
  direction: RelatedDirection;
  edges: GraphEdge[];
}

/**
 * The selected node's neighbours, grouped by relation and direction in a
 * fixed order. Edges listed above are left out: incoming `concludes` on a
 * conclusion, incoming `proposes` on a next action, and the evidence a
 * hypothesis or next action shows in full in its evidence section.
 * Within a group, neighbours follow `order`; ties and missing times fall back to the id.
 */
export function groupRelatedEdges(graph: HypothesisGraph, node: GraphNode, order: RelatedNodeSort = 'id'): RelatedGroup[] {
  const edges = Object.values(graph.edges);
  const groups: RelatedGroup[] = [];
  for (const relation of RELATION_ORDER) {
    for (const direction of ['in', 'out'] as const) {
      if (direction === 'in' && node.kind === 'conclusion' && relation === 'concludes') continue;
      if (direction === 'in' && node.kind === 'next_action' && relation === 'proposes') continue;
      const matched = edges.filter((e) =>
        e.relation !== relation
          ? false
          : direction === 'in'
            ? e.target === node.id && graph.nodes[e.source] !== undefined && !isAttachedEvidenceEdge(graph, node, e)
            : e.source === node.id && graph.nodes[e.target] !== undefined,
      );
      if (matched.length > 0) {
        groups.push({ relation, direction, edges: sortEdgesByNeighbour(graph, matched, direction === 'in' ? 'source' : 'target', order) });
      }
    }
  }
  return groups;
}

/**
 * Edges ordered by the node at their `side` end: numeric id, or the most recently updated first.
 * Ties and missing times fall back to the id. Every neighbour list in the panel goes through this.
 */
export function sortEdgesByNeighbour(
  graph: HypothesisGraph,
  edges: readonly GraphEdge[],
  side: 'source' | 'target',
  order: RelatedNodeSort,
): GraphEdge[] {
  const other = (e: GraphEdge) => graph.nodes[e[side]]!;
  const updatedMs = (e: GraphEdge) => Date.parse(other(e).updatedAt) || 0;
  return [...edges].sort((a, b) => (order === 'updated' ? updatedMs(b) - updatedMs(a) : 0) || byNumericId(other(a), other(b)));
}
