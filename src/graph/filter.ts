import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisStatus,
  type NodeKind,
} from '../domain/types.ts';
import type { ActorMeta } from '../domain/workspace.ts';
import { flowEndpoints } from './direction.ts';
import { matchesSearchTerms, normalizeSearchText } from './search.ts';

export interface GraphFilter {
  statuses: Record<HypothesisStatus, boolean>;
  kinds: Record<NodeKind, boolean>;
  search: string;
  /** Only nodes created or last updated by this session; `null` shows every session. */
  sessionId: string | null;
}

export function createDefaultFilter(): GraphFilter {
  return {
    statuses: Object.fromEntries(HYPOTHESIS_STATUSES.map((s) => [s, true])) as Record<
      HypothesisStatus,
      boolean
    >,
    kinds: Object.fromEntries(NODE_KINDS.map((k) => [k, true])) as Record<NodeKind, boolean>,
    search: '',
    sessionId: null,
  };
}

export function isDefaultFilter(filter: GraphFilter): boolean {
  return (
    filter.search.trim() === '' &&
    filter.sessionId === null &&
    HYPOTHESIS_STATUSES.every((s) => filter.statuses[s]) &&
    NODE_KINDS.every((k) => filter.kinds[k])
  );
}

/**
 * Next on/off state of a filter chip group after clicking `key`.
 *
 * A plain click shows only `key`, and clicking the chip that is already shown
 * alone shows everything again. An additive click (a modifier key) toggles
 * `key` alone, so several options can be combined. A group never ends up with
 * every option off, because that would show nothing.
 */
export function selectFilterOption<K extends string>(
  current: Record<K, boolean>,
  key: NoInfer<K>,
  additive: boolean,
): Record<K, boolean> {
  const keys = Object.keys(current) as K[];
  const all = (on: boolean) => Object.fromEntries(keys.map((k) => [k, on])) as Record<K, boolean>;
  if (additive) {
    const next = { ...current, [key]: !current[key] };
    return keys.some((k) => next[k]) ? next : all(true);
  }
  const shownAlone = keys.every((k) => current[k] === (k === key));
  return shownAlone ? all(true) : { ...all(false), [key]: true };
}

/** One restriction set in the filter popover (search is shown in its own box). */
export type ActiveFilter =
  | { type: 'kind'; kind: NodeKind }
  | { type: 'status'; status: HypothesisStatus }
  | { type: 'session'; sessionId: string };

/** Hidden kinds, hidden hypothesis statuses, then the session restriction, in display order. */
export function listActiveFilters(filter: GraphFilter): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  for (const kind of NODE_KINDS) if (!filter.kinds[kind]) active.push({ type: 'kind', kind });
  for (const status of HYPOTHESIS_STATUSES) if (!filter.statuses[status]) active.push({ type: 'status', status });
  if (filter.sessionId !== null) active.push({ type: 'session', sessionId: filter.sessionId });
  return active;
}

/** Number of popover restrictions in effect, shown as a badge on the filters button. */
export function countActiveFilters(filter: GraphFilter): number {
  return listActiveFilters(filter).length;
}

/** Lifts one restriction, leaving the rest of the filter untouched. */
export function clearActiveFilter(filter: GraphFilter, active: ActiveFilter): GraphFilter {
  switch (active.type) {
    case 'kind':
      return { ...filter, kinds: { ...filter.kinds, [active.kind]: true } };
    case 'status':
      return { ...filter, statuses: { ...filter.statuses, [active.status]: true } };
    case 'session':
      return { ...filter, sessionId: null };
  }
}

/**
 * Supplies additional searchable text per node, e.g. a localized title, so the
 * filter stays independent of how the UI renders a node.
 */
export type SearchTextProvider = (node: GraphNode) => readonly string[];

/** Normalized like the search across investigations, but the whole input is one phrase, as the canvas filter always took it. */
export function matchesSearch(node: GraphNode, search: string, extraText?: SearchTextProvider): boolean {
  const needle = normalizeSearchText(search.trim());
  return matchesSearchTerms([node.id, node.title, node.summary, node.detail, ...(extraText?.(node) ?? [])], needle ? [needle] : []);
}

export function isNodeVisible(node: GraphNode, filter: GraphFilter, extraText?: SearchTextProvider): boolean {
  if (!filter.kinds[node.kind]) return false;
  if (node.kind === 'hypothesis' && !filter.statuses[node.status]) return false;
  if (filter.sessionId !== null && !touchedBySession(node, filter.sessionId)) return false;
  return matchesSearch(node, filter.search, extraText);
}

/** True when the session created the node or made its latest change. */
export function touchedBySession(node: GraphNode, sessionId: string): boolean {
  return node.createdBy?.sessionId === sessionId || node.updatedBy?.sessionId === sessionId;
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

/** A layout-only ordering constraint in drawn flow direction: `from` sits upstream of `to`. */
export interface LayoutLink {
  from: string;
  to: string;
}

/**
 * Bridges flow across hidden nodes so filtering never reshuffles layers.
 *
 * When a filter hides a node in the middle of a chain (e.g. `Hide invalidated`
 * hiding `H2` in `S1 -> H2 -> H3`), the visible downstream nodes lose every
 * incoming edge and the layout would lift them to the top row beside `S1`.
 * For each visible `u` that reaches a visible `v` only through one or more
 * hidden nodes, this returns `u -> v`, unless `v` is already reachable from
 * `u` over visible edges. The links follow `flowEndpoints`, so evidence is
 * treated as downstream of what it bears on. They are meant for layout only
 * and are never drawn.
 */
export function computeTransitiveLayoutEdges(graph: HypothesisGraph, visibleIds: ReadonlySet<string>): LayoutLink[] {
  const out = new Map<string, string[]>();
  for (const edge of Object.values(graph.edges)) {
    if (!graph.nodes[edge.source] || !graph.nodes[edge.target]) continue;
    const { from, to } = flowEndpoints(edge);
    const list = out.get(from);
    if (list) list.push(to);
    else out.set(from, [to]);
  }

  const links: LayoutLink[] = [];
  const visibleIdsInOrder = Object.keys(graph.nodes).filter((id) => visibleIds.has(id));
  for (const u of visibleIdsInOrder) {
    // Walk only through hidden nodes and collect the first visible nodes beyond them.
    const bridged = new Set<string>();
    const seenHidden = new Set<string>();
    const stack = (out.get(u) ?? []).filter((w) => !visibleIds.has(w));
    for (const w of stack) seenHidden.add(w);
    while (stack.length > 0) {
      const h = stack.pop()!;
      for (const next of out.get(h) ?? []) {
        if (visibleIds.has(next)) {
          if (next !== u) bridged.add(next);
        } else if (!seenHidden.has(next)) {
          seenHidden.add(next);
          stack.push(next);
        }
      }
    }
    if (bridged.size === 0) continue;

    // A visible path already orders `u` above `v`, so a bridge would only add noise.
    const reachable = new Set<string>();
    const queue = [u];
    while (queue.length > 0) {
      const id = queue.pop()!;
      for (const next of out.get(id) ?? []) {
        if (!visibleIds.has(next) || reachable.has(next)) continue;
        reachable.add(next);
        queue.push(next);
      }
    }
    const targets = [...bridged].filter((v) => !reachable.has(v));
    targets.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const v of targets) links.push({ from: u, to: v });
  }
  return links;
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

// ── Grounded evidence counts ────────────────────────────────────────────

export interface EvidenceCounts {
  supports: number;
  refutes: number;
}

const NO_EVIDENCE: EvidenceCounts = Object.freeze({ supports: 0, refutes: 0 });

/**
 * Counts the `supports` and `refutes` edges that target a hypothesis. These
 * are facts recorded in the DAG, unlike a model-reported confidence score.
 */
export function countHypothesisEvidence(graph: HypothesisGraph, hypothesisId: string): EvidenceCounts {
  return computeEvidenceCounts(graph)[hypothesisId] ?? NO_EVIDENCE;
}

/**
 * Evidence counts for every node that is the target of a `supports` or `refutes` edge.
 * Retracted evidence is left out, as the graph invariants leave it out.
 */
export function computeEvidenceCounts(graph: HypothesisGraph): Record<string, EvidenceCounts> {
  const counts: Record<string, EvidenceCounts> = {};
  for (const edge of Object.values(graph.edges)) {
    if (edge.relation !== 'supports' && edge.relation !== 'refutes') continue;
    const source = graph.nodes[edge.source];
    if (source?.kind === 'evidence' && source.retracted === true) continue;
    const entry = (counts[edge.target] ??= { supports: 0, refutes: 0 });
    entry[edge.relation] += 1;
  }
  return counts;
}

export function evidenceCountsOf(counts: Record<string, EvidenceCounts>, id: string): EvidenceCounts {
  return counts[id] ?? NO_EVIDENCE;
}

// ── Contributing sessions ───────────────────────────────────────────────

/**
 * Distinct sessions that created or last updated a node, ordered by first
 * appearance. The label comes from the most recent attribution that has one.
 */
export function collectSessionActors(graph: HypothesisGraph): ActorMeta[] {
  const actors = new Map<string, ActorMeta>();
  const nodes = Object.values(graph.nodes).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  for (const node of nodes) {
    for (const actor of [node.createdBy, node.updatedBy]) {
      if (!actor) continue;
      const known = actors.get(actor.sessionId);
      if (!known) actors.set(actor.sessionId, { ...actor });
      else if (actor.label) known.label = actor.label;
    }
  }
  return [...actors.values()];
}

export function actorLabel(actor: ActorMeta): string {
  return actor.label?.trim() || actor.sessionId;
}
