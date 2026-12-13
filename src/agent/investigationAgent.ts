import { DagValidationError } from '../domain/dagValidator.ts';
import type { RequestResolution } from '../domain/events.ts';
import type { GraphMutation, GraphStore, HumanAnswer, MemoResolution, MutationOptions, NodePatch } from '../domain/graphStore.ts';
import type {
  AwaitingHumanInfo,
  ConclusionNode,
  DecisionNode,
  ConclusionPolarity,
  EdgeRelation,
  EvidenceNode,
  GraphEdge,
  GraphNode,
  HypothesisGraph,
  HypothesisNode,
  HypothesisStatus,
  NextActionNode,
  NextActionStatus,
  NodeReference,
  Severity,
  ObjectiveNode,
  SymptomNode,
  Memo,
  WaitTarget,
} from '../domain/types.ts';
import type { PrGateRecord } from '../domain/prGate.ts';
import type { ActorMeta } from '../domain/workspace.ts';

/**
 * Investigation-facing API over `GraphStore`.
 *
 * It speaks only in investigation terms (symptoms, hypotheses, evidence and
 * the links between them). Validation, atomicity and event emission are the
 * store's job; this class just turns intent into store mutations.
 *
 * Every write method takes an optional trailing `AgentCallOptions` to
 * attribute the write to a session (`actor`) and/or guard it with an
 * `expectedVersion`. `withActor()` returns a handle that attributes all of
 * its writes to one session.
 */

/** Per-call write options; see `MutationOptions`. */
export type AgentCallOptions = MutationOptions;

interface NodeContentInput {
  /** Explicit id. Generated as `S1`, `H1`, `E1`, `C1`, `A1`, ... when omitted. */
  id?: string;
  title: string;
  summary?: string;
  /** Markdown verification details: fenced queries/logs, tables, `![alt](url)` images. */
  detail?: string;
  /** Primary sources (docs, dashboards, PRs, runbooks, ...) backing this node. */
  references?: readonly NodeReference[];
}

export interface AddObjectiveInput extends NodeContentInput {
  /** When the objective counts as met, as Markdown. */
  doneWhen?: string;
  /** Conditions every proposal must keep, one per item. */
  constraints?: readonly string[];
}

export interface AddSymptomInput extends NodeContentInput {
  severity?: Severity;
  source?: string;
}

export interface HypothesisLinkInput {
  /** Objective or symptom (`suggests`), or parent hypothesis (`derives`). */
  fromNodeId: string;
  relation: 'suggests' | 'derives';
  label?: string;
}

export interface AddHypothesisInput extends NodeContentInput {
  /** Defaults to `pending`. */
  status?: HypothesisStatus;
  /** Frames the hypothesis as an adverse risk (rendered as `RISK`, red once validated). */
  risk?: boolean;
  /** Upstream nodes this hypothesis comes from; several links make it converge. */
  links?: HypothesisLinkInput[];
}

export interface EvidenceEvaluationInput {
  /** Target hypothesis or next action id. */
  targetId: string;
  relation: 'supports' | 'refutes';
  label?: string;
}

export interface AddEvidenceInput extends NodeContentInput {
  source?: string;
  /** Hypotheses or next actions this evidence bears on; may support some and refute others. */
  evaluations?: EvidenceEvaluationInput[];
}

export interface ConclusionLinkInput {
  /** Hypothesis this conclusion is drawn from (`concludes`). */
  fromNodeId: string;
  label?: string;
}

export interface AddConclusionInput {
  id?: string;
  title: string;
  summary?: string;
  detail?: string;
  references?: readonly NodeReference[];
  /** Hypotheses the conclusion is drawn from; several links make them converge. */
  links?: readonly ConclusionLinkInput[];
  /** Omit for the default positive tone; `'negative'` renders the conclusion in rose/red. */
  polarity?: ConclusionPolarity;
}

export interface AddDecisionInput extends NodeContentInput {
  summary: string;
  links: readonly { fromNodeId: string }[];
  decidedAt?: string;
  comparison?: DecisionNode['comparison'];
  decider?: DecisionNode['decider'];
  deciderName?: string;
  delegation?: string;
  priority: string;
  tradeoff?: string;
  alternatives?: string;
  deferred?: string;
  revisit?: string;
  replaces?: string;
}

export interface NextActionLinkInput {
  /** Conclusion or hypothesis that proposes this next action (`proposes`). */
  fromNodeId: string;
  label?: string;
}

export interface AddNextActionInput {
  id?: string;
  title: string;
  summary?: string;
  detail?: string;
  references?: readonly NodeReference[];
  /** Execution state; defaults to `'pending'` when omitted. */
  status?: NextActionStatus;
  /** Conclusions or hypotheses proposing the action; each becomes a `proposes` edge. */
  links?: readonly NextActionLinkInput[];
}

export interface HypothesisStatusOptions {
  summary?: string;
  /** Replaces the verification details in the same event; omit to keep them. */
  detail?: string;
  /** Replaces the references in the same event; omit to keep them. */
  references?: readonly NodeReference[];
}

export interface LinkNodesInput {
  id?: string;
  source: string;
  target: string;
  relation: EdgeRelation;
  label?: string;
}

const NODE_ID_PREFIX = { objective: 'O', symptom: 'S', hypothesis: 'H', evidence: 'E', conclusion: 'C', decision: 'D', next_action: 'A' } as const;

/** Drops keys whose value is `undefined` so optional fields stay absent. */
function defined<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

export class InvestigationAgent {
  readonly #store: GraphStore;
  readonly #defaults: AgentCallOptions;

  /** `defaults` apply to every write; per-call options override them. */
  constructor(store: GraphStore, defaults: AgentCallOptions = {}) {
    this.#store = store;
    this.#defaults = defined(defaults);
  }

  /** Actor this handle attributes writes to by default, if any. */
  get actor(): ActorMeta | undefined {
    return this.#defaults.actor;
  }

  /** Agent over the same store whose writes are attributed to `actor`. */
  withActor(actor: ActorMeta): InvestigationAgent {
    return new InvestigationAgent(this.#store, { ...this.#defaults, actor });
  }

  addObjective(input: AddObjectiveInput, options?: AgentCallOptions): ObjectiveNode {
    const now = this.#store.now();
    const node: ObjectiveNode = {
      id: input.id ?? this.#nextNodeId('objective'),
      kind: 'objective',
      title: input.title,
      ...defined({
        summary: input.summary,
        detail: input.detail,
        doneWhen: input.doneWhen,
        constraints: input.constraints,
        references: input.references,
      }),
      createdAt: now,
      updatedAt: now,
    };
    this.#store.commit([{ type: 'addNode', node }], this.#options(options));
    return this.#store.getNode(node.id) as ObjectiveNode;
  }

  addSymptom(input: AddSymptomInput, options?: AgentCallOptions): SymptomNode {
    const now = this.#store.now();
    const node: SymptomNode = {
      id: input.id ?? this.#nextNodeId('symptom'),
      kind: 'symptom',
      title: input.title,
      ...defined({
        summary: input.summary,
        detail: input.detail,
        severity: input.severity,
        source: input.source,
        references: input.references,
      }),
      createdAt: now,
      updatedAt: now,
    };
    this.#store.commit([{ type: 'addNode', node }], this.#options(options));
    return this.#store.getNode(node.id) as SymptomNode;
  }

  /** Adds the hypothesis and all its incoming links in one atomic commit. */
  addHypothesis(input: AddHypothesisInput, options?: AgentCallOptions): HypothesisNode {
    const now = this.#store.now();
    const node: HypothesisNode = {
      id: input.id ?? this.#nextNodeId('hypothesis'),
      kind: 'hypothesis',
      title: input.title,
      status: input.status ?? 'pending',
      ...(input.risk !== undefined ? { risk: input.risk } : {}),
      ...defined({
        summary: input.summary,
        detail: input.detail,
        references: input.references,
      }),
      createdAt: now,
      updatedAt: now,
    };
    const links = input.links ?? [];
    for (const link of links) assertRelation(link.relation, ['suggests', 'derives']);
    this.#commitWithEdges(
      { type: 'addNode', node },
      links.map((l) => ({ source: l.fromNodeId, target: node.id, relation: l.relation, label: l.label })),
      options,
    );
    return this.#store.getNode(node.id) as HypothesisNode;
  }

  /** Adds the evidence and all its evaluations in one atomic commit. */
  addEvidence(input: AddEvidenceInput, options?: AgentCallOptions): EvidenceNode {
    const now = this.#store.now();
    const node: EvidenceNode = {
      id: input.id ?? this.#nextNodeId('evidence'),
      kind: 'evidence',
      title: input.title,
      ...defined({
        summary: input.summary,
        detail: input.detail,
        source: input.source,
        references: input.references,
      }),
      createdAt: now,
      updatedAt: now,
    };
    const evaluations = input.evaluations ?? [];
    for (const e of evaluations) assertRelation(e.relation, ['supports', 'refutes']);
    this.#commitWithEdges(
      { type: 'addNode', node },
      evaluations.map((e) => {
        if (!e.targetId) {
          throw new DagValidationError('DANGLING_REFERENCE', 'Evidence evaluation requires targetId', {
            source: node.id,
            relation: e.relation,
          });
        }
        return { source: node.id, target: e.targetId, relation: e.relation, label: e.label };
      }),
      options,
    );
    return this.#store.getNode(node.id) as EvidenceNode;
  }

  /**
   * Adds the conclusion and its incoming `concludes` edges (hypothesis ->
   * conclusion) in one atomic commit. Returns the node and the created edges.
   */
  addConclusion(input: AddConclusionInput, options?: AgentCallOptions): { node: ConclusionNode; edges: GraphEdge[] } {
    const now = this.#store.now();
    const node: ConclusionNode = {
      id: input.id ?? this.#nextNodeId('conclusion'),
      kind: 'conclusion',
      title: input.title,
      ...defined({ summary: input.summary, detail: input.detail, references: input.references }),
      ...(input.polarity !== undefined ? { polarity: input.polarity } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const edgeIds = this.#commitWithEdges(
      { type: 'addNode', node },
      (input.links ?? []).map((l) => ({ source: l.fromNodeId, target: node.id, relation: 'concludes', label: l.label })),
      options,
    );
    return {
      node: this.#store.getNode(node.id) as ConclusionNode,
      edges: edgeIds.map((id) => this.#store.getEdge(id)!),
    };
  }

  addDecision(input: AddDecisionInput, options?: AgentCallOptions): { node: DecisionNode; edges: GraphEdge[] } {
    const now = this.#store.now();
    const graph = this.#store.getGraph();
    if (input.comparison && 'caveat' in input.comparison) {
      throw new DagValidationError('INVALID_PATCH', 'Link the affected assessments to a conclusion instead of using comparison.caveat.');
    }
    const basis = input.links.map(({ fromNodeId }) => {
      const source = graph.nodes[fromNodeId];
      if (source?.kind !== 'conclusion') {
        throw new DagValidationError('INVALID_PATCH', 'Expected a conclusion: ' + fromNodeId, { nodeId: fromNodeId });
      }
      return Object.freeze({ id: source.id, title: source.title, updatedAt: source.updatedAt, ...defined({ summary: source.summary }) });
    });
    const node: DecisionNode = {
      kind: 'decision', id: input.id ?? this.#nextNodeId('decision'),
      title: input.title, summary: input.summary, ...defined({
        comparison: input.comparison, decider: input.decider, tradeoff: input.tradeoff,
        decidedAt: input.decidedAt,
      }),
      priority: input.priority, basis: Object.freeze(basis), basisVersion: graph.version,
      ...defined({ deciderName: input.deciderName, delegation: input.delegation, alternatives: input.alternatives,
        deferred: input.deferred, revisit: input.revisit, replaces: input.replaces, references: input.references, detail: input.detail }),
      createdAt: now, updatedAt: now,
    };
    const ids = this.#commitWithEdges({ type: 'addNode', node },
      basis.map(b => ({ source: b.id, target: node.id, relation: 'informs' })), options);
    return { node: this.#store.getNode(node.id) as DecisionNode, edges: ids.map(id => this.#store.getEdge(id)!) };
  }

  /**
   * Adds the next action and its incoming `proposes` edges (conclusion or
   * hypothesis -> next action) in one atomic commit. Returns the node and the
   * created edges.
   */
  addNextAction(input: AddNextActionInput, options?: AgentCallOptions): { node: NextActionNode; edges: GraphEdge[] } {
    const now = this.#store.now();
    const node: NextActionNode = {
      id: input.id ?? this.#nextNodeId('next_action'),
      kind: 'next_action',
      title: input.title,
      ...defined({ summary: input.summary, detail: input.detail, references: input.references }),
      ...(input.status !== undefined ? { status: input.status } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const edgeIds = this.#commitWithEdges(
      { type: 'addNode', node },
      (input.links ?? []).map((l) => ({ source: l.fromNodeId, target: node.id, relation: 'proposes', label: l.label })),
      options,
    );
    return {
      node: this.#store.getNode(node.id) as NextActionNode,
      edges: edgeIds.map((id) => this.#store.getEdge(id)!),
    };
  }

  updateHypothesisStatus(
    id: string,
    status: HypothesisStatus,
    options: HypothesisStatusOptions = {},
    callOptions?: AgentCallOptions,
  ): HypothesisNode {
    this.#requireHypothesis(id);
    return this.#store.changeHypothesisStatus(id, { status, ...defined(options) }, this.#options(callOptions));
  }

  /**
   * Edits content fields of any node without touching hypothesis status.
   * Which keys are allowed depends on the node kind (see `NodePatch`).
   */
  updateNode(id: string, patch: NodePatch, options?: AgentCallOptions): GraphNode {
    return this.#store.updateNode(id, defined(patch), this.#options(options));
  }

  linkNodes(input: LinkNodesInput, options?: AgentCallOptions): GraphEdge {
    const edge = this.#buildEdge(input, new Set());
    return this.#store.addEdge(edge, this.#options(options));
  }

  unlinkNodes(edgeId: string, options?: AgentCallOptions): void {
    this.#store.removeEdge(edgeId, this.#options(options));
  }

  /**
   * Acknowledges that a stale node was re-verified after an upstream premise
   * change and still holds unchanged. Clears only its own flag; nothing
   * downstream is marked. Returns the node, which may already have been fresh.
   */
  clearNodeStale(nodeId: string, options?: AgentCallOptions): GraphNode {
    return this.#store.clearNodeStale(nodeId, this.#options(options)) ?? this.#store.getNode(nodeId)!;
  }

  requestHuman(nodeId: string, ask: string, choices?: readonly string[], options?: AgentCallOptions, multiSelect = false): GraphNode {
    return this.#store.requestHuman(nodeId, ask, choices, { ...this.#options(options), multiSelect });
  }

  /** `draft`: keep the answer from agents until `sendDrafts`. */
  respondHuman(nodeId: string, answer: HumanAnswer, options?: AgentCallOptions, draft = false): GraphNode {
    return this.#store.respondHuman(nodeId, answer, { ...this.#options(options), draft });
  }

  /** Takes back an answer that was not sent yet. */
  discardResponse(nodeId: string, options?: AgentCallOptions): GraphNode {
    return this.#store.discardResponse(nodeId, this.#options(options)) ?? this.#store.getNode(nodeId)!;
  }

  resolveHuman(nodeId: string, options?: AgentCallOptions): GraphNode {
    return this.#store.resolveHuman(nodeId, this.#options(options)) ?? this.#store.getNode(nodeId)!;
  }

  /** Puts back a request the human dismissed, as it was. */
  restoreHuman(nodeId: string, request: AwaitingHumanInfo, options?: AgentCallOptions): GraphNode {
    return this.#store.restoreHuman(nodeId, request, this.#options(options));
  }

  /**
   * The user lets a proxy answer stand. `ended` is the request when the agent
   * already cleared it: it comes back for the mark and is cleared again.
   */
  keepProxyAnswer(nodeId: string, ended?: AwaitingHumanInfo, options?: AgentCallOptions): GraphNode {
    this.#store.commit(
      ended
        ? [{ type: 'restoreHuman', nodeId, request: ended }, { type: 'keepProxyAnswer', nodeId }, { type: 'resolveHuman', nodeId }]
        : [{ type: 'keepProxyAnswer', nodeId }],
      this.#options(options),
    );
    return this.#store.getNode(nodeId)!;
  }

  /**
   * The user answers over a proxy answer. `ended` is the request when the
   * agent already cleared it: it comes back with the user's answer, so the
   * turn returns to the agent.
   */
  overturnProxyAnswer(nodeId: string, answer: HumanAnswer, ended?: AwaitingHumanInfo, options?: AgentCallOptions, draft = false): GraphNode {
    this.#store.commit(
      [...(ended ? [{ type: 'restoreHuman' as const, nodeId, request: ended }] : []), { type: 'respondHuman', nodeId, answer, ...(draft ? { draft } : {}) }],
      this.#options(options),
    );
    return this.#store.getNode(nodeId)!;
  }

  /** Keeps the PR gate's decision for one commit on the node the work hangs from. */
  recordPrGate(nodeId: string, record: Omit<PrGateRecord, 'at' | 'by'>, options?: AgentCallOptions): GraphNode {
    this.#store.commit([{ type: 'recordPrGate', nodeId, record }], this.#options(options));
    return this.#store.getNode(nodeId)!;
  }

  /** The user records what a passed PR gate let through, which also asks the agent to act on it. */
  flagPrGateMiss(nodeId: string, text: string, options?: AgentCallOptions): GraphNode {
    this.#store.commit([{ type: 'flagPrGateMiss', nodeId, text }], this.#options(options));
    return this.#store.getNode(nodeId)!;
  }

  /** `draft`: keep it from agents until `sendDrafts`. `origin: 'human'`: a question the user settles. */
  requestAgent(nodeId: string, ask: string, options?: AgentCallOptions, draft = false, origin?: 'human'): GraphNode {
    return this.#store.requestAgent(nodeId, ask, { ...this.#options(options), draft, ...(origin ? { origin } : {}) });
  }

  answerAgent(nodeId: string, summary: string, nodeIds: readonly string[], options?: AgentCallOptions, withWrite = false): GraphNode {
    return this.#store.answerAgent(nodeId, summary, nodeIds, this.#options(options), withWrite);
  }

  settleRequest(nodeId: string, answeredAt: string, options?: AgentCallOptions): GraphNode {
    return this.#store.settleRequest(nodeId, answeredAt, this.#options(options));
  }

  sendBackRequest(nodeId: string, answeredAt: string, reason: string, options?: AgentCallOptions): GraphNode {
    return this.#store.sendBackRequest(nodeId, answeredAt, reason, this.#options(options));
  }

  resolveAgent(nodeId: string, options?: AgentCallOptions, resolution?: RequestResolution): GraphNode {
    return this.#store.resolveAgent(nodeId, this.#options(options), resolution) ?? this.#store.getNode(nodeId)!;
  }

  waitOn(nodeId: string, target: WaitTarget, reason: string, options?: AgentCallOptions): GraphNode {
    return this.#store.waitOn(nodeId, target, reason, this.#options(options));
  }

  cancelWait(nodeId: string, options?: AgentCallOptions): GraphNode {
    return this.#store.cancelWait(nodeId, this.#options(options)) ?? this.#store.getNode(nodeId)!;
  }

  /** `draft`: keep it from agents until `sendDrafts`. */
  addMemo(text: string, options?: AgentCallOptions, draft = false): Memo {
    return this.#store.addMemo(text, { ...this.#options(options), draft });
  }

  /** Sends every draft request, answer and memo at once; returns how many were sent. */
  sendDrafts(options?: AgentCallOptions): number {
    return this.#store.sendDrafts(this.#options(options));
  }

  resolveMemo(memoId: string, resolution: MemoResolution, options?: AgentCallOptions): Memo {
    return this.#store.resolveMemo(memoId, resolution, this.#options(options));
  }

  /** Nodes awaiting re-verification after an upstream premise change, sorted by id. */
  getStaleNodes(): GraphNode[] {
    return Object.values(this.#store.getGraph().nodes)
      .filter((node) => node.stale !== undefined)
      .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  }

  /** Detached, mutable copy of the current graph. */
  getSnapshot(): HypothesisGraph {
    return structuredClone(this.#store.getGraph());
  }

  // ── Internals ──────────────────────────────────────────────────────────

  #options(options: AgentCallOptions | undefined): AgentCallOptions {
    return options ? { ...this.#defaults, ...defined(options) } : this.#defaults;
  }

  /** Commits the node and edges atomically; returns the created edge ids in order. */
  #commitWithEdges(nodeMutation: GraphMutation, edges: LinkNodesInput[], options: AgentCallOptions | undefined): string[] {
    const reserved = new Set<string>();
    const mutations: GraphMutation[] = [nodeMutation];
    for (const input of edges) {
      const edge = this.#buildEdge(input, reserved);
      reserved.add(edge.id);
      mutations.push({ type: 'addEdge', edge });
    }
    this.#store.commit(mutations, this.#options(options));
    return [...reserved];
  }

  #buildEdge(input: LinkNodesInput, reserved: ReadonlySet<string>): GraphEdge {
    return {
      id: input.id ?? this.#nextEdgeId(input, reserved),
      source: input.source,
      target: input.target,
      relation: input.relation,
      ...defined({ label: input.label }),
      createdAt: this.#store.now(),
    };
  }

  #nextNodeId(kind: keyof typeof NODE_ID_PREFIX): string {
    const prefix = NODE_ID_PREFIX[kind];
    let n = 1;
    while (this.#store.getNode(`${prefix}${n}`)) n += 1;
    return `${prefix}${n}`;
  }

  #nextEdgeId(input: LinkNodesInput, reserved: ReadonlySet<string>): string {
    const base = `${input.source}-${input.relation}-${input.target}`;
    const taken = (id: string) => reserved.has(id) || this.#store.getEdge(id) !== undefined;
    if (!taken(base)) return base;
    let n = 2;
    while (taken(`${base}~${n}`)) n += 1;
    return `${base}~${n}`;
  }

  #requireHypothesis(id: string): HypothesisNode {
    const node: GraphNode | undefined = this.#store.getNode(id);
    if (!node) throw new DagValidationError('NODE_NOT_FOUND', `Node ${id} does not exist`, { nodeId: id });
    if (node.kind !== 'hypothesis') {
      throw new DagValidationError('NOT_A_HYPOTHESIS', `${id} is a ${node.kind}, not a hypothesis`, { nodeId: id });
    }
    return node;
  }
}

function assertRelation(relation: EdgeRelation, allowed: readonly EdgeRelation[]): void {
  if (!allowed.includes(relation)) {
    throw new DagValidationError('INVALID_RELATION', `Expected one of ${allowed.join(', ')}, got "${String(relation)}"`, {
      relation,
    });
  }
}
