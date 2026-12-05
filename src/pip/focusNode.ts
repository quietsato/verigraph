import {
  isAwaitingHuman,
  isNegativeConclusion,
  isNodeStale,
  isValidatedRisk,
  nextActionStatus,
  type GraphNode,
  type HypothesisGraph,
} from '../domain/types.ts';

/**
 * Why the PiP card shows a node: `human` waits on the user's answer, `alert`
 * needs a look, `milestone` is progress, `latest` is the newest write.
 */
export type FocusReason = 'human' | 'alert' | 'milestone' | 'latest';

export interface FocusNode {
  node: GraphNode;
  reason: FocusReason;
}

const RANK: Record<FocusReason, number> = { human: 3, alert: 2, milestone: 1, latest: 0 };

/** Nodes something was decided on: a countermeasure or verdict leaves them as `proposes` or `concludes`. */
function decidedNodeIds(graph: HypothesisGraph): Set<string> {
  const ids = new Set<string>();
  for (const e of Object.values(graph.edges)) if (e.relation === 'proposes' || e.relation === 'concludes') ids.add(e.source);
  return ids;
}

function reasonOf(node: GraphNode, decided: Set<string>, agentActive: boolean): FocusReason {
  // Work stops on these until the user acts, whether or not an agent is around.
  if (isAwaitingHuman(node)) return 'human';
  // A risk or negative conclusion with a decided response no longer needs a human.
  if ((isValidatedRisk(node) || isNegativeConclusion(node)) && !decided.has(node.id)) return 'alert';
  // Re-verifying is the agent's next job while it works; left over after it stops, it is unfinished.
  if (isNodeStale(node) && !agentActive) return 'alert';
  if (node.kind === 'conclusion') return 'milestone';
  if (node.kind === 'next_action') {
    const status = nextActionStatus(node);
    if (status === 'pending' || status === 'in_progress') return 'milestone';
  }
  return 'latest';
}

/**
 * The one node the PiP card features: the highest reason first, then the
 * newest `updatedAt`, except that among requests waiting on the user the
 * oldest request wins. Ties go to the node inserted later, like follow-latest.
 * `agentActive` is true while a session is writing to the investigation.
 */
export function pickFocusNode(graph: HypothesisGraph, agentActive: boolean): FocusNode | null {
  const decided = decidedNodeIds(graph);
  let best: FocusNode | null = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  for (const node of Object.values(graph.nodes)) {
    const reason = reasonOf(node, decided, agentActive);
    // Requests are answered first come, first served, like the inspector's list: the oldest one wins.
    const time =
      reason === 'human' ? -(Date.parse(node.awaitingHuman!.requestedAt) || 0) : Date.parse(node.updatedAt) || 0;
    const better =
      best === null || RANK[reason] > RANK[best.reason] || (RANK[reason] === RANK[best.reason] && time >= bestTime);
    if (better) {
      best = { node, reason };
      bestTime = time;
    }
  }
  return best;
}
