import type { GraphEvent } from './events.ts';
import { graphAtVersion } from './graphReducer.ts';
import type { DecisionNode, GraphNode, HypothesisGraph } from './types.ts';

export function decisions(graph: HypothesisGraph): DecisionNode[] {
  return Object.values(graph.nodes).filter((n): n is DecisionNode => n.kind === 'decision');
}

export function decisionsFor(graph: HypothesisGraph, conclusionId: string) {
  const all = decisions(graph);
  const replaced = new Set(all.map(d => d.replaces));
  return all.filter(d => !replaced.has(d.id) && d.basis.some(b => b.id === conclusionId));
}

export function decisionFields(d: DecisionNode, locale: 'ja' | 'en'): [string, string][] {
  const ja = locale === 'ja';
  const actor = d.decider === 'human' ? (ja ? '人間' : 'Human') : d.decider === 'ai' ? 'AI' : (ja ? '不明' : 'Unknown');
  const by = d.createdBy;
  const fields: [string, string | undefined][] = [
    [ja ? '決定者' : 'Decided by', [actor, d.deciderName].filter(Boolean).join(' · ')],
    [ja ? '判断日時' : 'Decided at', d.decidedAt],
    [ja ? '記録者' : 'Recorded by', by?.label || by?.sessionId || (ja ? '記録なし' : 'Not recorded')],
    [ja ? '委譲の範囲' : 'Delegation', d.delegation],
    [ja ? '優先した条件' : 'Priority', d.priority],
    [ja ? '受け入れた欠点' : 'Tradeoff', d.tradeoff],
    [ja ? '見送った案と理由' : 'Rejected options and reasons', d.alternatives],
    [ja ? '判断を保留した案' : 'Deferred options', d.deferred],
    [ja ? '見直し条件' : 'Revisit when', d.revisit],
  ];
  return fields.filter((field): field is [string, string] => !!field[1]);
}

/** Inspector events arrive newest first. A partial log cannot stand in for the recorded inputs. */
export function recordedGraph(d: DecisionNode, newest: readonly GraphEvent[]): HypothesisGraph | undefined {
  const events = newest.filter(e => e.version <= d.basisVersion).reverse();
  if (events.at(-1)?.version !== d.basisVersion) return;
  const snapshot = events.map(e => e.type).lastIndexOf('snapshot');
  const history = snapshot < 0 ? events : events.slice(snapshot);
  if (history.some((e, i) => i > 0 && e.seq !== history[i - 1]!.seq + 1)) return;
  const historical = graphAtVersion(history, d.basisVersion);
  if (!historical || !d.basis.every(b => {
    const n = historical.nodes[b.id];
    return n?.kind === 'conclusion' && n.title === b.title && n.summary === b.summary && n.updatedAt === b.updatedAt;
  })) return;
  return historical;
}

/** Trace one recorded action through an observation. Association alone cannot establish causation. */
export function actionDecisions(graph: HypothesisGraph, node: GraphNode) {
  if (node.kind !== 'evidence' && node.kind !== 'next_action') return [];
  const edges = Object.values(graph.edges);
  const actions = node.kind === 'next_action' ? [node.id] :
    edges.filter(e => e.source === node.id && graph.nodes[e.target]?.kind === 'next_action').map(e => e.target);
  return edges.filter(e => actions.includes(e.target) && e.relation === 'proposes' && graph.nodes[e.source]?.kind === 'decision');
}
