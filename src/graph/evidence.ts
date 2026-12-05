import type { EvidenceNode, GraphEdge, GraphNode } from '../domain/types.ts';

/**
 * Attached-evidence view of a (filtered) graph.
 *
 * Evidence is stored as `evidence --supports|refutes--> hypothesis`. Drawn as
 * separate canvas nodes these edges either point backwards or need reversed
 * arrowheads, so by default evidence that bears on a visible hypothesis is
 * folded into that hypothesis card as a child row instead. The main DAG then
 * only carries the forward causal flow symptom -> hypothesis -> sub-hypothesis.
 */

export type EvidenceRelation = 'supports' | 'refutes';

export interface AttachedEvidence {
  evidence: EvidenceNode;
  relation: EvidenceRelation;
  edgeId: string;
  /** Number of visible hypotheses this evidence is attached to. */
  hostCount: number;
}

export interface EvidencePartition {
  /** Nodes that keep their own canvas card. */
  nodes: GraphNode[];
  /** Edges between those nodes. */
  edges: GraphEdge[];
  /** Attached evidence rows per hypothesis id, supports first. */
  attachments: Record<string, AttachedEvidence[]>;
  /** Host hypothesis ids per attached evidence id, in canvas order. */
  hostsByEvidence: Record<string, string[]>;
}

const isEvidenceRelation = (relation: GraphEdge['relation']): relation is EvidenceRelation =>
  relation === 'supports' || relation === 'refutes';

export function partitionEvidence(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): EvidencePartition {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links: Array<{ evidence: EvidenceNode; hostId: string; relation: EvidenceRelation; edgeId: string }> = [];
  for (const edge of edges) {
    if (!isEvidenceRelation(edge.relation)) continue;
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (source?.kind !== 'evidence' || (target?.kind !== 'hypothesis' && target?.kind !== 'next_action')) continue;
    links.push({ evidence: source, hostId: target.id, relation: edge.relation, edgeId: edge.id });
  }

  const hostsByEvidence: Record<string, string[]> = {};
  for (const link of links) {
    const hosts = (hostsByEvidence[link.evidence.id] ??= []);
    if (!hosts.includes(link.hostId)) hosts.push(link.hostId);
  }
  // Canvas order: the order hypotheses appear in the node list.
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  for (const hosts of Object.values(hostsByEvidence)) hosts.sort((a, b) => order.get(a)! - order.get(b)!);

  const attachments: Record<string, AttachedEvidence[]> = {};
  for (const link of links) {
    (attachments[link.hostId] ??= []).push({
      evidence: link.evidence,
      relation: link.relation,
      edgeId: link.edgeId,
      hostCount: hostsByEvidence[link.evidence.id]!.length,
    });
  }
  for (const rows of Object.values(attachments)) {
    rows.sort(
      (a, b) =>
        (a.relation === b.relation ? 0 : a.relation === 'supports' ? -1 : 1) ||
        a.evidence.id.localeCompare(b.evidence.id, undefined, { numeric: true }),
    );
  }

  const attached = new Set(Object.keys(hostsByEvidence));
  return {
    nodes: nodes.filter((n) => !attached.has(n.id)),
    edges: edges.filter((e) => !attached.has(e.source) && !attached.has(e.target)),
    attachments,
    hostsByEvidence,
  };
}
