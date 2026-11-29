import { isEvidentialRelation, type EdgeRelation, type GraphEdge } from '../domain/types';

export type LayoutDirection = 'RIGHT' | 'DOWN';

/**
 * Evidence edges are stored semantically as `evidence -> hypothesis`, but the
 * investigation flows symptom -> hypothesis -> evidence. For layout and
 * rendering we draw evidential edges from the hypothesis to the evidence so
 * evidence sits downstream, and put the arrowhead back on the hypothesis end.
 */
export function isEvidential(relation: EdgeRelation): boolean {
  return isEvidentialRelation(relation);
}

export interface FlowEndpoints {
  /** Node drawn upstream. */
  from: string;
  /** Node drawn downstream. */
  to: string;
  /** True when the arrowhead should sit at `from` rather than `to`. */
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
