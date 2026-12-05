import { isEvidentialRelation, type EdgeRelation, type GraphEdge } from '../domain/types.ts';

export type LayoutDirection = 'RIGHT' | 'DOWN';

/**
 * Evidence edges are stored semantically as `evidence -> hypothesis`, but the
 * investigation flows symptom -> hypothesis -> evidence. When evidence is
 * expanded into its own nodes, layout and rendering draw evidential edges from
 * the hypothesis to the evidence so evidence sits downstream; the canvas ends
 * them in dots rather than an arrowhead, so no arrow ever points upstream.
 * By default evidence is folded into hypothesis cards instead (`evidence.ts`).
 *
 * `concludes` is forward flow (`hypothesis -> conclusion`) drawn in stored
 * direction, so conclusions sit at the downstream end of the DAG.
 * `proposes` (`conclusion | hypothesis -> next_action`) is forward flow too,
 * so next actions sit downstream of what proposes them.
 */
export function isEvidential(relation: EdgeRelation): boolean {
  return isEvidentialRelation(relation);
}

export interface FlowEndpoints {
  /** Node drawn upstream. */
  from: string;
  /** Node drawn downstream. */
  to: string;
  /** True when the drawn direction is the reverse of the stored `source -> target`. */
  reversed: boolean;
}

export function flowEndpoints(edge: GraphEdge): FlowEndpoints {
  return isEvidential(edge.relation)
    ? { from: edge.target, to: edge.source, reversed: true }
    : { from: edge.source, to: edge.target, reversed: false };
}

export const HANDLE_IDS = {
  RIGHT: { source: 'out-right', target: 'in-left' },
  DOWN: { source: 'out-bottom', target: 'in-top' },
} as const satisfies Record<LayoutDirection, { source: string; target: string }>;
