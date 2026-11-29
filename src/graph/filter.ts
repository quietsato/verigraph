import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisStatus,
  type NodeKind,
} from '../domain/types';

export interface GraphFilter {
  statuses: Record<HypothesisStatus, boolean>;
  kinds: Record<NodeKind, boolean>;
  search: string;
}

export function createDefaultFilter(): GraphFilter {
  return {
    statuses: Object.fromEntries(HYPOTHESIS_STATUSES.map((s) => [s, true])) as Record<
      HypothesisStatus,
      boolean
    >,
    kinds: Object.fromEntries(NODE_KINDS.map((k) => [k, true])) as Record<NodeKind, boolean>,
    search: '',
  };
}

export function isDefaultFilter(filter: GraphFilter): boolean {
  return (
    filter.search.trim() === '' &&
    HYPOTHESIS_STATUSES.every((s) => filter.statuses[s]) &&
    NODE_KINDS.every((k) => filter.kinds[k])
  );
}

/**
 * Supplies additional searchable text per node, e.g. a localized title, so the
 * filter stays independent of how the UI renders a node.
 */
export type SearchTextProvider = (node: GraphNode) => readonly string[];

export function matchesSearch(node: GraphNode, search: string, extraText?: SearchTextProvider): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  const fields = [node.id, node.title, node.summary, node.query, ...(extraText?.(node) ?? [])];
  return fields.some((field) => field !== undefined && field.toLowerCase().includes(needle));
}

export function isNodeVisible(node: GraphNode, filter: GraphFilter, extraText?: SearchTextProvider): boolean {
  if (!filter.kinds[node.kind]) return false;
  if (node.kind === 'hypothesis' && !filter.statuses[node.status]) return false;
  return matchesSearch(node, filter.search, extraText);
}

export interface VisibleGraph {
  nodes: GraphNode[];
  /** Only edges whose endpoints are both visible. */
  edges: GraphEdge[];
}

export function applyFilter(
  graph: HypothesisGraph,
  filter: GraphFilter,
  extraText?: SearchTextProvider,
): VisibleGraph {
  let nodes = Object.values(graph.nodes).filter((n) => isNodeVisible(n, filter, extraText));
  let visibleIds = new Set(nodes.map((n) => n.id));

  // Evidence exists to support or refute hypotheses. When a status filter hides
  // every hypothesis an evidence node bears on, that node would float alone on
  // the canvas, so it is hidden too. Turning the hypothesis kind off is an
  // explicit request to look at evidence by itself, so pruning is skipped then.
  const statusFiltered = HYPOTHESIS_STATUSES.some((s) => !filter.statuses[s]);
  if (filter.kinds.hypothesis && statusFiltered) {
    const linkedTargets = new Map<string, string[]>();
    for (const e of Object.values(graph.edges)) {
      if (e.relation !== 'supports' && e.relation !== 'refutes') continue;
      if (graph.nodes[e.source]?.kind !== 'evidence') continue;
      const targets = linkedTargets.get(e.source) ?? [];
      targets.push(e.target);
      linkedTargets.set(e.source, targets);
    }
    const orphaned = (n: GraphNode) => {
      if (n.kind !== 'evidence') return false;
      const targets = linkedTargets.get(n.id);
      return targets !== undefined && !targets.some((id) => visibleIds.has(id));
    };
    if (nodes.some(orphaned)) {
      nodes = nodes.filter((n) => !orphaned(n));
      visibleIds = new Set(nodes.map((n) => n.id));
    }
  }

  const edges = Object.values(graph.edges).filter(
    (e) => visibleIds.has(e.source) && visibleIds.has(e.target),
  );
  return { nodes, edges };
}

export interface GraphStats {
  kinds: Record<NodeKind, number>;
  statuses: Record<HypothesisStatus, number>;
  edges: number;
}

export function computeStats(graph: HypothesisGraph): GraphStats {
  const kinds = Object.fromEntries(NODE_KINDS.map((k) => [k, 0])) as Record<NodeKind, number>;
  const statuses = Object.fromEntries(HYPOTHESIS_STATUSES.map((s) => [s, 0])) as Record<
    HypothesisStatus,
    number
  >;
  for (const node of Object.values(graph.nodes)) {
    kinds[node.kind] += 1;
    if (node.kind === 'hypothesis') statuses[node.status] += 1;
  }
  return { kinds, statuses, edges: Object.keys(graph.edges).length };
}
