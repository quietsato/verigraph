import { isSettledStatus, type GraphNode, type WaitTarget } from './types.ts';
import type { InvestigationStatus } from './workspace.ts';

/** `open` keeps the wait; `settled` and `gone` end it. */
export type WaitTargetState = 'open' | 'settled' | 'gone';

/**
 * Whether a wait on `target` still holds. The kind of the target decides when
 * it counts as settled, so nobody has to pick a condition:
 *
 * - investigation: `resolved` or `archived`
 * - next action: `finished` or `obsolete`
 * - hypothesis: a settled verdict
 * - any other node: nothing on it waits on a human, an agent or another investigation
 *
 * An answer alone does not settle a node: it stays open until the agent resolves the request,
 * since the answer may be a question back.
 */
export function waitTargetState(
  target: WaitTarget,
  investigation: { status: InvestigationStatus; nodes: Readonly<Record<string, GraphNode>> } | undefined,
): WaitTargetState {
  if (!investigation) return 'gone';
  if (investigation.status !== 'active') return 'settled';
  if (target.nodeId === undefined) return 'open';
  const node = investigation.nodes[target.nodeId];
  if (!node) return 'gone';
  if (node.kind === 'next_action') return node.status === 'finished' || node.status === 'obsolete' ? 'settled' : 'open';
  if (node.kind === 'hypothesis') return isSettledStatus(node.status) ? 'settled' : 'open';
  return node.awaitingHuman || node.awaitingAgent || node.awaitingNode ? 'open' : 'settled';
}
