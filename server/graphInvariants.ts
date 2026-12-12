import {
  EDGE_RELATIONS,
  sentResponse,
  type EdgeRelation,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type NodeKind,
} from '../src/domain/types.ts';

/**
 * Deterministic graph invariant validation using a unidirectional 3-layer pipeline:
 *
 *   Layer 1: extractFacts(graph)           -> GraphFacts
 *   Layer 2: deriveFacts(facts)            -> DerivedFacts
 *   Layer 3: evaluateViolations(f, d, opt) -> InvariantReport
 *
 * Pure TypeScript with zero external dependencies and O(V + E) typical complexity.
 * Layer 2 isolates reachability and active-edge derivation so rules can later be
 * swapped for a Datalog engine without changing Layer 1 or Layer 3 contracts.
 */

export const INVARIANTS_MODES = ['off', 'warn', 'enforce'] as const;
export type InvariantsMode = (typeof INVARIANTS_MODES)[number];

/** Parses `VERIGRAPH_INVARIANTS_MODE`; defaults to `'warn'` when unset or unknown. */
export function parseInvariantsMode(raw: string | undefined): InvariantsMode {
  const value = raw?.trim().toLowerCase();
  if (value === 'off' || value === 'warn' || value === 'enforce') return value;
  return 'warn';
}

/**
 * Codes the "Graph invariants (Beta)" setting blocks while the mode is `warn`
 * and `VERIGRAPH_INVARIANTS_ENFORCE_CODES` is unset: the first step of the
 * order below, which rarely fires on a sound graph.
 */
export const BETA_ENFORCE_CODES: ReadonlySet<InvariantCode> = new Set<InvariantCode>([
  'DANGLING_EDGE_ENDPOINT',
  'DAG_CYCLE_DETECTED',
  'EDGE_TYPE_MISMATCH',
  'CONCLUDED_FROM_INVALIDATED',
  'BYPASSED_AWAITING_HUMAN',
]);

/** Codes reported as warnings only; they never block, so they cannot be enforced. */
const WARNING_ONLY_CODES: ReadonlySet<string> = new Set(['EVIDENCE_MISSING_PROVENANCE', 'UNADDRESSED_RISK']);

/**
 * Parses `VERIGRAPH_INVARIANTS_ENFORCE_CODES`, a comma-separated list of error
 * codes that block writes even while the mode is `warn`. Unknown and
 * warning-only codes are reported through `warn` and skipped.
 *
 * Suggested order for raising codes:
 *   1. DANGLING_EDGE_ENDPOINT, DAG_CYCLE_DETECTED, EDGE_TYPE_MISMATCH,
 *      CONCLUDED_FROM_INVALIDATED, BYPASSED_AWAITING_HUMAN
 *   2. + VALIDATED_WITHOUT_SUPPORT, UNRESOLVED_REFUTATION
 *   3. + CONCLUDED_FROM_STALE_UPSTREAM, or switch the mode to `enforce`
 */
export function parseEnforceCodes(
  raw: string | undefined,
  warn: (message: string) => void = (message) => console.warn(message),
): ReadonlySet<InvariantCode> {
  const codes = new Set<InvariantCode>();
  for (const part of (raw ?? '').split(',')) {
    const code = part.trim();
    if (code === '') continue;
    if (!isInvariantCode(code)) {
      warn(`[graphInvariants] Ignoring unknown code in VERIGRAPH_INVARIANTS_ENFORCE_CODES: ${code}`);
    } else if (WARNING_ONLY_CODES.has(code)) {
      warn(`[graphInvariants] Warning-only code cannot be enforced: ${code}`);
    } else {
      codes.add(code);
    }
  }
  return codes;
}

export const INVARIANT_CODES = [
  'DANGLING_EDGE_ENDPOINT',
  'DAG_CYCLE_DETECTED',
  'EDGE_TYPE_MISMATCH',
  'VALIDATED_WITHOUT_SUPPORT',
  'UNRESOLVED_REFUTATION',
  'CONCLUDED_FROM_INVALIDATED',
  'CONCLUDED_FROM_STALE_UPSTREAM',
  'BYPASSED_AWAITING_HUMAN',
  'EVIDENCE_MISSING_PROVENANCE',
  'UNADDRESSED_RISK',
] as const;

export type InvariantCode = (typeof INVARIANT_CODES)[number];
export type InvariantSeverity = 'error' | 'warning';

const INVARIANT_CODE_SET: ReadonlySet<string> = new Set(INVARIANT_CODES);

export function isInvariantCode(value: unknown): value is InvariantCode {
  return typeof value === 'string' && INVARIANT_CODE_SET.has(value);
}

export interface InvariantViolation {
  code: InvariantCode;
  severity: InvariantSeverity;
  message: string;
  nodeIds: string[];
  edgeIds: string[];
  overridableByHuman: boolean;
  /** True when an error violation was downgraded to a warning via Human Override. */
  overridden?: boolean;
  suggestion: string;
}

export interface InvariantReport {
  ok: boolean;
  errors: InvariantViolation[];
  warnings: InvariantViolation[];
}

export interface ValidationOptions {
  isHuman?: boolean;
  overrideCodes?: readonly InvariantCode[];
  overrideReason?: string;
}

export class GraphInvariantError extends Error {
  readonly code = 'GRAPH_INVARIANT_VIOLATION' as const;
  readonly report: InvariantReport;

  constructor(report: InvariantReport) {
    const summary = report.errors.map((v) => `${v.code}: ${v.message}`).join('; ');
    super(`Graph invariant violation (${report.errors.length}): ${summary}`);
    this.name = 'GraphInvariantError';
    this.report = report;
  }
}

/** Stable identity key for a violation, used to distinguish newly introduced errors from pre-existing ones. */
export function violationKey(v: Pick<InvariantViolation, 'code' | 'nodeIds' | 'edgeIds'>): string {
  return `${v.code}\u0000${[...v.nodeIds].sort().join(',')}\u0000${[...v.edgeIds].sort().join(',')}`;
}

/**
 * Allowed `(source.kind, target.kind)` pairs per relation.
 * Includes `evidence -> next_action` on `supports` / `refutes` for compatibility
 * with existing next-action verification evidence edges.
 */
export const ALLOWED_EDGE_ENDPOINTS: Readonly<Record<EdgeRelation, ReadonlyArray<readonly [NodeKind, NodeKind]>>> = {
  suggests: [
    ['objective', 'hypothesis'],
    ['symptom', 'hypothesis'],
    ['hypothesis', 'hypothesis'],
  ],
  derives: [
    ['symptom', 'hypothesis'],
    ['hypothesis', 'hypothesis'],
    ['evidence', 'hypothesis'],
    ['evidence', 'evidence'],
  ],
  supports: [
    ['evidence', 'hypothesis'],
    ['evidence', 'conclusion'],
    ['hypothesis', 'hypothesis'],
    ['evidence', 'next_action'],
  ],
  refutes: [
    ['evidence', 'hypothesis'],
    ['evidence', 'conclusion'],
    ['hypothesis', 'hypothesis'],
    ['evidence', 'next_action'],
  ],
  concludes: [
    ['hypothesis', 'conclusion'],
    ['evidence', 'conclusion'],
  ],
  informs: [['conclusion', 'decision']],
  proposes: [
    ['decision', 'next_action'],
    ['conclusion', 'next_action'],
    ['hypothesis', 'next_action'],
    ['objective', 'next_action'],
  ],
};

// ── Layer 1: Facts ───────────────────────────────────────────────────────

export interface GraphFacts {
  nodes: ReadonlyMap<string, GraphNode>;
  edges: readonly GraphEdge[];
  /** Incoming edges keyed by target node id (only edges whose source and target both exist). */
  incoming: ReadonlyMap<string, GraphEdge[]>;
  /** Nodes currently marked stale. */
  staleIds: ReadonlySet<string>;
  /** Nodes with an unanswered awaitingHuman request (including unsent draft answers). */
  pendingHumanIds: ReadonlySet<string>;
  /** Risk hypotheses that are still pending or investigating. */
  unaddressedRiskIds: readonly string[];
  /** Evidence nodes withdrawn with `retracted: true`; they neither support nor refute. */
  retractedEvidenceIds: ReadonlySet<string>;
}

export function extractFacts(graph: HypothesisGraph): GraphFacts {
  const nodes = new Map<string, GraphNode>();
  const staleIds = new Set<string>();
  const pendingHumanIds = new Set<string>();
  const unaddressedRiskIds: string[] = [];
  const retractedEvidenceIds = new Set<string>();

  for (const node of Object.values(graph.nodes)) {
    nodes.set(node.id, node);
    if (node.kind === 'evidence' && node.retracted === true) retractedEvidenceIds.add(node.id);
    if (node.stale != null) staleIds.add(node.id);
    if (node.awaitingHuman != null && !sentResponse(node)) pendingHumanIds.add(node.id);
    if (node.kind === 'hypothesis' && node.risk === true && (node.status === 'pending' || node.status === 'investigating')) {
      unaddressedRiskIds.push(node.id);
    }
  }

  const edges = Object.values(graph.edges);
  const incoming = new Map<string, GraphEdge[]>();

  for (const edge of edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    const list = incoming.get(edge.target);
    if (list) list.push(edge);
    else incoming.set(edge.target, [edge]);
  }

  return {
    nodes,
    edges,
    incoming,
    staleIds,
    pendingHumanIds,
    unaddressedRiskIds,
    retractedEvidenceIds,
  };
}

// ── Layer 2: Derived Facts ───────────────────────────────────────────────

export interface DerivedFacts {
  danglingEdges: readonly GraphEdge[];
  typeMismatchEdges: readonly GraphEdge[];
  /** Closed cycle node sequence (e.g. `['A', 'B', 'C', 'A']`), or null when acyclic. */
  cycleNodeIds: readonly string[] | null;
  /** Incoming `supports` edges whose source is neither stale nor invalidated. */
  activeSupportsByNode: ReadonlyMap<string, GraphEdge[]>;
  /** Incoming `refutes` edges whose source is neither stale nor invalidated. */
  activeRefutesByNode: ReadonlyMap<string, GraphEdge[]>;
  /**
   * Hypotheses with an active `supports` edge, plus parents reached through
   * `derives` from a non-stale validated hypothesis that is itself supported.
   */
  effectivelySupportedHypothesisIds: ReadonlySet<string>;
  /** Transitive upstream stale ancestor ids keyed by descendant node id. */
  staleAncestorsByNode: ReadonlyMap<string, string[]>;
  /** Transitive upstream pending-human ancestor ids keyed by descendant node id. */
  pendingHumanAncestorsByNode: ReadonlyMap<string, string[]>;
}

function isAllowedEdgeEndpoints(relation: EdgeRelation, sourceKind: NodeKind, targetKind: NodeKind): boolean {
  const allowed = ALLOWED_EDGE_ENDPOINTS[relation];
  if (!allowed) return false;
  for (const [src, dst] of allowed) {
    if (src === sourceKind && dst === targetKind) return true;
  }
  return false;
}

function validRelationsForPair(sourceKind: NodeKind, targetKind: NodeKind): EdgeRelation[] {
  return EDGE_RELATIONS.filter((rel) => isAllowedEdgeEndpoints(rel, sourceKind, targetKind));
}

function isActiveSource(node: GraphNode, facts: GraphFacts): boolean {
  if (facts.staleIds.has(node.id)) return false;
  if (facts.retractedEvidenceIds.has(node.id)) return false;
  if (node.kind === 'hypothesis' && node.status === 'invalidated') return false;
  if (node.kind === 'next_action' && node.status === 'obsolete') return false;
  return true;
}

/** 3-color DFS (0=unvisited, 1=visiting, 2=visited) returning the first closed cycle, or null. */
function detectCycle(nodes: ReadonlyMap<string, GraphNode>, outgoing: ReadonlyMap<string, GraphEdge[]>): readonly string[] | null {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const stackIndex = new Map<string, number>();

  const dfs = (id: string): readonly string[] | null => {
    color.set(id, 1);
    stackIndex.set(id, stack.length);
    stack.push(id);

    for (const edge of outgoing.get(id) ?? []) {
      const next = edge.target;
      const nextColor = color.get(next) ?? 0;
      if (nextColor === 1) {
        const start = stackIndex.get(next)!;
        return [...stack.slice(start), next];
      }
      if (nextColor === 0) {
        const found = dfs(next);
        if (found) return found;
      }
    }

    stack.pop();
    stackIndex.delete(id);
    color.set(id, 2);
    return null;
  };

  for (const id of nodes.keys()) {
    if ((color.get(id) ?? 0) !== 0) continue;
    const found = dfs(id);
    if (found) return found;
  }
  return null;
}

const FULL_PROPAGATION_FLAG_LIMIT = 32;

/**
 * Forward reachability from flagged nodes to every strict descendant.
 * Runs in O(1) when `flaggedIds` is empty. When many nodes are flagged (e.g. a
 * root edit marked a whole subgraph stale), propagates from root flagged nodes
 * (flagged nodes without a flagged parent) so runtime stays near O(V + E).
 */
function propagateFlaggedAncestors(
  flaggedIds: ReadonlySet<string>,
  incoming: ReadonlyMap<string, GraphEdge[]>,
  outgoing: ReadonlyMap<string, GraphEdge[]>,
): Map<string, string[]> {
  const ancestorsByNode = new Map<string, string[]>();
  if (flaggedIds.size === 0) return ancestorsByNode;

  let origins: Iterable<string> = flaggedIds;
  if (flaggedIds.size > FULL_PROPAGATION_FLAG_LIMIT) {
    const roots: string[] = [];
    for (const id of flaggedIds) {
      const hasFlaggedParent = (incoming.get(id) ?? []).some((e) => e.source !== id && flaggedIds.has(e.source));
      if (!hasFlaggedParent) roots.push(id);
    }
    // If all flagged nodes sit inside a flagged cycle, keep one fallback origin.
    origins = roots.length > 0 ? roots : [flaggedIds.values().next().value!];
  }

  for (const origin of origins) {
    const visited = new Set<string>();
    const queue: string[] = [];
    for (const edge of outgoing.get(origin) ?? []) {
      if (edge.target === origin || visited.has(edge.target)) continue;
      visited.add(edge.target);
      queue.push(edge.target);
    }

    for (let i = 0; i < queue.length; i += 1) {
      const current = queue[i]!;
      const list = ancestorsByNode.get(current);
      if (list) list.push(origin);
      else ancestorsByNode.set(current, [origin]);

      for (const edge of outgoing.get(current) ?? []) {
        if (edge.target === origin || visited.has(edge.target)) continue;
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  return ancestorsByNode;
}

export function deriveFacts(facts: GraphFacts): DerivedFacts {
  const danglingEdges: GraphEdge[] = [];
  const typeMismatchEdges: GraphEdge[] = [];
  const outgoing = new Map<string, GraphEdge[]>();
  const activeSupportsByNode = new Map<string, GraphEdge[]>();
  const activeRefutesByNode = new Map<string, GraphEdge[]>();

  for (const edge of facts.edges) {
    const sourceNode = facts.nodes.get(edge.source);
    const targetNode = facts.nodes.get(edge.target);
    if (!sourceNode || !targetNode) {
      danglingEdges.push(edge);
      continue;
    }

    const out = outgoing.get(edge.source);
    if (out) out.push(edge);
    else outgoing.set(edge.source, [edge]);

    if (!isAllowedEdgeEndpoints(edge.relation, sourceNode.kind, targetNode.kind)) {
      typeMismatchEdges.push(edge);
    }

    if (edge.relation === 'supports' && isActiveSource(sourceNode, facts)) {
      const list = activeSupportsByNode.get(edge.target);
      if (list) list.push(edge);
      else activeSupportsByNode.set(edge.target, [edge]);
    } else if (edge.relation === 'refutes' && isActiveSource(sourceNode, facts)) {
      const list = activeRefutesByNode.get(edge.target);
      if (list) list.push(edge);
      else activeRefutesByNode.set(edge.target, [edge]);
    }
  }

  const effectivelySupportedHypothesisIds = deriveEffectiveSupport(facts, activeSupportsByNode);
  const cycleNodeIds = detectCycle(facts.nodes, outgoing);
  const staleAncestorsByNode = propagateFlaggedAncestors(facts.staleIds, facts.incoming, outgoing);
  const pendingHumanAncestorsByNode = propagateFlaggedAncestors(facts.pendingHumanIds, facts.incoming, outgoing);

  return {
    danglingEdges,
    typeMismatchEdges,
    cycleNodeIds,
    activeSupportsByNode,
    activeRefutesByNode,
    effectivelySupportedHypothesisIds,
    staleAncestorsByNode,
    pendingHumanAncestorsByNode,
  };
}

function isSettledValidated(node: GraphNode | undefined, staleIds: ReadonlySet<string>): boolean {
  return node?.kind === 'hypothesis' && node.status === 'validated' && !staleIds.has(node.id);
}

/**
 * Worklist closure in O(V + E): a hypothesis is supported when it has an active
 * `supports` edge, or when a `derives` child of it is supported and validated
 * (not stale). A validated child without support of its own never lends it, and
 * each node is queued at most once, so `derives` cycles still terminate.
 */
function deriveEffectiveSupport(
  facts: GraphFacts,
  activeSupportsByNode: ReadonlyMap<string, GraphEdge[]>,
): Set<string> {
  const parentsByChild = new Map<string, string[]>();
  for (const edge of facts.edges) {
    if (edge.relation !== 'derives') continue;
    if (facts.nodes.get(edge.source)?.kind !== 'hypothesis' || facts.nodes.get(edge.target)?.kind !== 'hypothesis') continue;
    const list = parentsByChild.get(edge.target);
    if (list) list.push(edge.source);
    else parentsByChild.set(edge.target, [edge.source]);
  }

  const supported = new Set<string>();
  const queue: string[] = [];
  for (const node of facts.nodes.values()) {
    if (node.kind !== 'hypothesis' || (activeSupportsByNode.get(node.id) ?? []).length === 0) continue;
    supported.add(node.id);
    if (isSettledValidated(node, facts.staleIds)) queue.push(node.id);
  }
  for (let head = 0; head < queue.length; head += 1) {
    for (const parentId of parentsByChild.get(queue[head]!) ?? []) {
      if (supported.has(parentId)) continue;
      supported.add(parentId);
      if (isSettledValidated(facts.nodes.get(parentId), facts.staleIds)) queue.push(parentId);
    }
  }
  return supported;
}

// ── Layer 3: Violations ──────────────────────────────────────────────────

function findCycleEdgeIds(cycleNodeIds: readonly string[], edges: readonly GraphEdge[]): string[] {
  const pairSet = new Set<string>();
  for (let i = 0; i < cycleNodeIds.length - 1; i += 1) {
    pairSet.add(`${cycleNodeIds[i]!}\u0000${cycleNodeIds[i + 1]!}`);
  }
  const edgeIds: string[] = [];
  for (const edge of edges) {
    if (pairSet.has(`${edge.source}\u0000${edge.target}`)) edgeIds.push(edge.id);
  }
  return edgeIds;
}

export function evaluateViolations(
  facts: GraphFacts,
  derived: DerivedFacts,
  options: ValidationOptions = {},
): InvariantReport {
  const rawErrors: InvariantViolation[] = [];
  const warnings: InvariantViolation[] = [];

  // 1. DANGLING_EDGE_ENDPOINT
  for (const edge of derived.danglingEdges) {
    const missing: string[] = [];
    if (!facts.nodes.has(edge.source)) missing.push(edge.source);
    if (!facts.nodes.has(edge.target) && edge.target !== edge.source) missing.push(edge.target);
    rawErrors.push({
      code: 'DANGLING_EDGE_ENDPOINT',
      severity: 'error',
      message: `Edge ${edge.id} (${edge.source} --${edge.relation}--> ${edge.target}) references missing node(s): ${missing.join(', ')}.`,
      nodeIds: missing,
      edgeIds: [edge.id],
      overridableByHuman: false,
      suggestion: `Create the missing node(s) (${missing.join(', ')}) first, or remove edge ${edge.id} with verigraph_unlink_nodes.`,
    });
  }

  // 2. DAG_CYCLE_DETECTED
  if (derived.cycleNodeIds !== null) {
    const cycleEdgeIds = findCycleEdgeIds(derived.cycleNodeIds, facts.edges);
    rawErrors.push({
      code: 'DAG_CYCLE_DETECTED',
      severity: 'error',
      message: `Directed cycle detected: ${derived.cycleNodeIds.join(' -> ')}.`,
      nodeIds: [...derived.cycleNodeIds],
      edgeIds: cycleEdgeIds,
      overridableByHuman: false,
      suggestion: `Remove one edge in the cycle (${cycleEdgeIds.join(', ') || derived.cycleNodeIds.join(' -> ')}) with verigraph_unlink_nodes so the graph stays acyclic.`,
    });
  }

  // 3. EDGE_TYPE_MISMATCH
  for (const edge of derived.typeMismatchEdges) {
    const sourceNode = facts.nodes.get(edge.source)!;
    const targetNode = facts.nodes.get(edge.target)!;
    const allowedText = (ALLOWED_EDGE_ENDPOINTS[edge.relation] ?? [])
      .map(([src, dst]) => `${src} -> ${dst}`)
      .join(', ');
    const validForPair = validRelationsForPair(sourceNode.kind, targetNode.kind);
    const pairHint =
      validForPair.length > 0
        ? ` Valid relation(s) for ${sourceNode.kind} -> ${targetNode.kind}: ${validForPair.join(', ')}.`
        : '';
    rawErrors.push({
      code: 'EDGE_TYPE_MISMATCH',
      severity: 'error',
      message: `Relation "${edge.relation}" on edge ${edge.id} does not allow ${sourceNode.kind} (${edge.source}) -> ${targetNode.kind} (${edge.target}).`,
      nodeIds: [edge.source, edge.target],
      edgeIds: [edge.id],
      overridableByHuman: false,
      suggestion: `Remove edge ${edge.id} with verigraph_unlink_nodes and relink with verigraph_link_nodes.${pairHint} Allowed pairs for "${edge.relation}": ${allowedText}.`,
    });
  }

  const positiveConclusionIds: string[] = [];

  for (const node of facts.nodes.values()) {
    // 4. VALIDATED_WITHOUT_SUPPORT
    if (node.kind === 'hypothesis' && node.status === 'validated') {
      if (!derived.effectivelySupportedHypothesisIds.has(node.id)) {
        const derivedChildren = facts.edges
          .filter((e) => e.relation === 'derives' && e.source === node.id && facts.nodes.get(e.target)?.kind === 'hypothesis')
          .map((e) => e.target);
        const childHint =
          derivedChildren.length > 0
            ? ` Alternatively, validate a derived child hypothesis (${derivedChildren.join(', ')}) with its own supporting evidence.`
            : ' Alternatively, link a child hypothesis with relation "derives" and validate it with its own supporting evidence.';
        const inactiveSupportSources = [
          ...new Set(
            (facts.incoming.get(node.id) ?? [])
              .filter((e) => e.relation === 'supports')
              .map((e) => e.source),
          ),
        ];
        const inactiveHint =
          inactiveSupportSources.length > 0
            ? ` Existing supporting node(s) (${inactiveSupportSources.join(', ')}) are stale, invalidated or retracted—re-verify them with verigraph_clear_stale or replace them.`
            : '';
        rawErrors.push({
          code: 'VALIDATED_WITHOUT_SUPPORT',
          severity: 'error',
          message: `Hypothesis ${node.id} is marked validated without an active supporting edge or a supported, validated child hypothesis.`,
          nodeIds: [node.id],
          edgeIds: [],
          overridableByHuman: true,
          suggestion: `Add supporting evidence via verigraph_add_evidence (with evaluations: [{ targetId: "${node.id}", relation: "supports" }]) or link existing evidence with verigraph_link_nodes before calling verigraph_update_hypothesis_status (status: "validated"), or keep status "investigating".${childHint}${inactiveHint}`,
        });
      }
    }

    // 5. UNRESOLVED_REFUTATION
    if (
      (node.kind === 'hypothesis' && node.status === 'validated') ||
      (node.kind === 'conclusion' && node.polarity !== 'negative')
    ) {
      const refutes = derived.activeRefutesByNode.get(node.id) ?? [];
      if (refutes.length > 0) {
        const refutingSources = [...new Set(refutes.map((e) => e.source))];
        const statusHint =
          node.kind === 'hypothesis'
            ? `update ${node.id} with verigraph_update_hypothesis_status (status: "inconclusive" or "invalidated")`
            : `update ${node.id} with verigraph_update_node (polarity: "negative")`;
        rawErrors.push({
          code: 'UNRESOLVED_REFUTATION',
          severity: 'error',
          message: `${node.kind === 'hypothesis' ? 'Validated hypothesis' : 'Positive conclusion'} ${node.id} still has active refuting edge(s) from ${refutingSources.join(', ')}.`,
          nodeIds: [node.id, ...refutingSources],
          edgeIds: refutes.map((e) => e.id),
          overridableByHuman: true,
          suggestion: `Unlink the refuting edge(s) (${refutes.map((e) => e.id).join(', ')}) with verigraph_unlink_nodes once resolved, ${statusHint}, or have a human override with a reason. To keep the history when a refutation turned out wrong or its premise changed, set retracted: true and a retractedReason on the refuting evidence (${refutingSources.filter((id) => facts.nodes.get(id)?.kind === 'evidence').join(', ') || 'none'}) with verigraph_update_node.`,
        });
      }
    }

    if (node.kind === 'conclusion') {
      const isNegative = node.polarity === 'negative';
      if (!isNegative) positiveConclusionIds.push(node.id);

      // 6. CONCLUDED_FROM_INVALIDATED
      if (!isNegative) {
        const invalidatedEdges = (facts.incoming.get(node.id) ?? []).filter((edge) => {
          if (edge.relation !== 'concludes') return false;
          const src = facts.nodes.get(edge.source);
          return src?.kind === 'hypothesis' && src.status === 'invalidated';
        });
        if (invalidatedEdges.length > 0) {
          const sources = [...new Set(invalidatedEdges.map((e) => e.source))];
          rawErrors.push({
            code: 'CONCLUDED_FROM_INVALIDATED',
            severity: 'error',
            message: `Conclusion ${node.id} concludes from invalidated hypothesis node(s): ${sources.join(', ')}.`,
            nodeIds: [node.id, ...sources],
            edgeIds: invalidatedEdges.map((e) => e.id),
            overridableByHuman: false,
            suggestion: `Remove edge(s) (${invalidatedEdges.map((e) => e.id).join(', ')}) with verigraph_unlink_nodes and link a validated hypothesis with verigraph_link_nodes, or update ${node.id} via verigraph_update_node (polarity: "negative").`,
          });
        }
      }

      // 8. BYPASSED_AWAITING_HUMAN
      const pendingAncestors = derived.pendingHumanAncestorsByNode.get(node.id) ?? [];
      if (pendingAncestors.length > 0) {
        rawErrors.push({
          code: 'BYPASSED_AWAITING_HUMAN',
          severity: 'error',
          message: `Conclusion ${node.id} has unanswered awaitingHuman ancestor node(s): ${pendingAncestors.join(', ')}.`,
          nodeIds: [node.id, ...pendingAncestors],
          edgeIds: [],
          overridableByHuman: false,
          suggestion: `Wait for the human to answer the open request on ${pendingAncestors.join(', ')} (and clear it with verigraph_resolve_human once acted on) before concluding ${node.id}.`,
        });
      }
    }

    // 7. CONCLUDED_FROM_STALE_UPSTREAM
    if (node.kind === 'conclusion' || (node.kind === 'next_action' && node.status === 'finished')) {
      const staleAncestors = derived.staleAncestorsByNode.get(node.id) ?? [];
      if (staleAncestors.length > 0) {
        rawErrors.push({
          code: 'CONCLUDED_FROM_STALE_UPSTREAM',
          severity: 'error',
          message: `${node.kind === 'conclusion' ? 'Conclusion' : 'Finished next action'} ${node.id} depends on stale upstream node(s): ${staleAncestors.join(', ')}.`,
          nodeIds: [node.id, ...staleAncestors],
          edgeIds: [],
          overridableByHuman: true,
          suggestion: `Re-verify ${staleAncestors.join(', ')} and clear stale with verigraph_clear_stale (or update them with verigraph_update_node) before finalizing ${node.id}.`,
        });
      }
    }

    // 9. EVIDENCE_MISSING_PROVENANCE
    if (node.kind === 'evidence' && !facts.retractedEvidenceIds.has(node.id)) {
      const hasSource = typeof node.source === 'string' && node.source.trim().length > 0;
      const hasReferences = Array.isArray(node.references) && node.references.length > 0;
      if (!hasSource && !hasReferences) {
        warnings.push({
          code: 'EVIDENCE_MISSING_PROVENANCE',
          severity: 'warning',
          message: `Evidence ${node.id} has neither source nor references.`,
          nodeIds: [node.id],
          edgeIds: [],
          overridableByHuman: false,
          suggestion: `Update ${node.id} with verigraph_update_node to set source (e.g. log, query, test output) or verified http(s) references.`,
        });
      }
    }
  }

  // 10. UNADDRESSED_RISK
  if (facts.unaddressedRiskIds.length > 0 && positiveConclusionIds.length > 0) {
    warnings.push({
      code: 'UNADDRESSED_RISK',
      severity: 'warning',
      message: `Positive conclusion(s) (${positiveConclusionIds.join(', ')}) exist while risk hypothesis node(s) remain unsettled: ${facts.unaddressedRiskIds.join(', ')}.`,
      nodeIds: [...positiveConclusionIds, ...facts.unaddressedRiskIds],
      edgeIds: [],
      overridableByHuman: false,
      suggestion: `Evaluate and settle each risk hypothesis (${facts.unaddressedRiskIds.join(', ')}) with verigraph_update_hypothesis_status (validated, invalidated, or inconclusive) before relying on ${positiveConclusionIds.join(', ')}.`,
    });
  }

  // Apply Human Override
  const overrideReason = options.overrideReason?.trim();
  const canOverride = options.isHuman === true && Boolean(overrideReason);
  const overrideSet = new Set<InvariantCode>(options.overrideCodes ?? []);

  const errors: InvariantViolation[] = [];
  for (const violation of rawErrors) {
    if (canOverride && violation.overridableByHuman && overrideSet.has(violation.code)) {
      warnings.push({
        ...violation,
        severity: 'warning',
        overridden: true,
        message: `${violation.message} [Human Override: ${overrideReason}]`,
      });
    } else {
      errors.push(violation);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

/** Runs the full 3-layer deterministic invariant validation pipeline. */
export function validateGraphInvariants(graph: HypothesisGraph, options?: ValidationOptions): InvariantReport {
  const facts = extractFacts(graph);
  const derived = deriveFacts(facts);
  return evaluateViolations(facts, derived, options);
}
