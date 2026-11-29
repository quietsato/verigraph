import { DagValidationError } from '../domain/dagValidator';
import type { GraphMutation, GraphStore, NodePatch } from '../domain/graphStore';
import type {
  EdgeRelation,
  EvidenceNode,
  GraphEdge,
  GraphNode,
  HypothesisGraph,
  HypothesisNode,
  HypothesisStatus,
  NodeReference,
  Severity,
  SymptomNode,
} from '../domain/types';

/**
 * Investigation-facing API over `GraphStore`.
 *
 * It speaks only in investigation terms (symptoms, hypotheses, evidence and
 * the links between them). Validation, atomicity and event emission are the
 * store's job; this class just turns intent into store mutations.
 */

interface NodeContentInput {
  /** Explicit id. Generated as `S1`, `H1`, `E1`, ... when omitted. */
  id?: string;
  title: string;
  summary?: string;
  query?: string;
  snippet?: string;
  /** Primary sources (docs, dashboards, PRs, runbooks, ...) backing this node. */
  references?: readonly NodeReference[];
}

export interface AddSymptomInput extends NodeContentInput {
  severity?: Severity;
  source?: string;
}

export interface HypothesisLinkInput {
  /** Symptom (`suggests`) or parent hypothesis (`derives`). */
  fromNodeId: string;
  relation: 'suggests' | 'derives';
  label?: string;
}

export interface AddHypothesisInput extends NodeContentInput {
  /** Defaults to `pending`. */
  status?: HypothesisStatus;
  /** Defaults to 50, a neutral prior. */
  confidence?: number;
  /** Upstream nodes this hypothesis comes from; several links make it converge. */
  links?: HypothesisLinkInput[];
}

export interface EvidenceEvaluationInput {
  hypothesisId: string;
  relation: 'supports' | 'refutes';
  label?: string;
}

export interface AddEvidenceInput extends NodeContentInput {
  source?: string;
  /** Hypotheses this evidence bears on; may support some and refute others. */
  evaluations?: EvidenceEvaluationInput[];
}

export interface HypothesisStatusOptions {
  confidence?: number;
  summary?: string;
  /** Replaces the references in the same event; omit to keep them. */
  references?: readonly NodeReference[];
}

export interface HypothesisAssessmentInput {
  confidence?: number;
  summary?: string;
  query?: string;
  snippet?: string;
  /** Replaces the references; omit to keep them. */
  references?: readonly NodeReference[];
}

export interface LinkNodesInput {
  id?: string;
  source: string;
  target: string;
  relation: EdgeRelation;
  label?: string;
}

export const DEFAULT_HYPOTHESIS_CONFIDENCE = 50;

const NODE_ID_PREFIX = { symptom: 'S', hypothesis: 'H', evidence: 'E' } as const;

/** Drops keys whose value is `undefined` so optional fields stay absent. */
function defined<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

export class InvestigationAgent {
  readonly #store: GraphStore;

  constructor(store: GraphStore) {
    this.#store = store;
  }

  addSymptom(input: AddSymptomInput): SymptomNode {
    const now = this.#store.now();
    const node: SymptomNode = {
      id: input.id ?? this.#nextNodeId('symptom'),
      kind: 'symptom',
      title: input.title,
      ...defined({
        summary: input.summary,
        query: input.query,
        snippet: input.snippet,
        severity: input.severity,
        source: input.source,
        references: input.references,
      }),
      createdAt: now,
      updatedAt: now,
    };
    this.#store.commit([{ type: 'addNode', node }]);
    return this.#store.getNode(node.id) as SymptomNode;
  }

  /** Adds the hypothesis and all its incoming links in one atomic commit. */
  addHypothesis(input: AddHypothesisInput): HypothesisNode {
    const now = this.#store.now();
    const node: HypothesisNode = {
      id: input.id ?? this.#nextNodeId('hypothesis'),
      kind: 'hypothesis',
      title: input.title,
      status: input.status ?? 'pending',
      confidence: input.confidence ?? DEFAULT_HYPOTHESIS_CONFIDENCE,
      ...defined({ summary: input.summary, query: input.query, snippet: input.snippet, references: input.references }),
      createdAt: now,
      updatedAt: now,
    };
    const links = input.links ?? [];
    for (const link of links) assertRelation(link.relation, ['suggests', 'derives']);
    this.#commitWithEdges(
      { type: 'addNode', node },
      links.map((l) => ({ source: l.fromNodeId, target: node.id, relation: l.relation, label: l.label })),
    );
    return this.#store.getNode(node.id) as HypothesisNode;
  }

  /** Adds the evidence and all its evaluations in one atomic commit. */
  addEvidence(input: AddEvidenceInput): EvidenceNode {
    const now = this.#store.now();
    const node: EvidenceNode = {
      id: input.id ?? this.#nextNodeId('evidence'),
      kind: 'evidence',
      title: input.title,
      ...defined({
        summary: input.summary,
        query: input.query,
        snippet: input.snippet,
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
      evaluations.map((e) => ({ source: node.id, target: e.hypothesisId, relation: e.relation, label: e.label })),
    );
    return this.#store.getNode(node.id) as EvidenceNode;
  }

  updateHypothesisStatus(id: string, status: HypothesisStatus, options: HypothesisStatusOptions = {}): HypothesisNode {
    this.#requireHypothesis(id);
    return this.#store.changeHypothesisStatus(id, { status, ...defined(options) });
  }

  /** Revises confidence/summary/query/snippet/references without changing status. */
  updateHypothesisAssessment(id: string, options: HypothesisAssessmentInput): HypothesisNode {
    this.#requireHypothesis(id);
    const patch: NodePatch = defined({
      confidence: options.confidence,
      summary: options.summary,
      query: options.query,
      snippet: options.snippet,
      references: options.references,
    });
    return this.#store.updateNode(id, patch) as HypothesisNode;
  }

  /**
   * Edits content fields of any node without touching hypothesis status.
   * Which keys are allowed depends on the node kind (see `NodePatch`).
   */
  updateNode(id: string, patch: NodePatch): GraphNode {
    return this.#store.updateNode(id, defined(patch));
  }

  linkNodes(input: LinkNodesInput): GraphEdge {
    const edge = this.#buildEdge(input, new Set());
    return this.#store.addEdge(edge);
  }

  unlinkNodes(edgeId: string): void {
    this.#store.removeEdge(edgeId);
  }

  /** Detached, mutable copy of the current graph. */
  getSnapshot(): HypothesisGraph {
    return structuredClone(this.#store.getGraph());
  }

  // ── Internals ──────────────────────────────────────────────────────────

  #commitWithEdges(nodeMutation: GraphMutation, edges: LinkNodesInput[]): void {
    const reserved = new Set<string>();
    const mutations: GraphMutation[] = [nodeMutation];
    for (const input of edges) {
      const edge = this.#buildEdge(input, reserved);
      reserved.add(edge.id);
      mutations.push({ type: 'addEdge', edge });
    }
    this.#store.commit(mutations);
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
