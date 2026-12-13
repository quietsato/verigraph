import {
  DagValidationError,
  VersionConflictError,
  assertValidEdgeAddition,
  assertValidGraph,
  assertValidNodeAddition,
  getDownstreamNodeIds,
  validateActor,
  validateMemo,
  validateNode,
} from './dagValidator.ts';
import type {
  GraphEvent,
  GraphEventListener,
  GraphEventPayloadMap,
  GraphEventType,
  RequestResolution,
  SnapshotEvent,
} from './events.ts';
import {
  HYPOTHESIS_STATUSES,
  isEvidentialRelation,
  isSettledStatus,
  pickFields,
  type ConclusionPolarity,
  type EvidenceNode,
  type AwaitingAgentInfo,
  joinAsks,
  type AwaitingHumanInfo,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisNode,
  type HumanResponseOutcome,
  type HypothesisStatus,
  type Memo,
  type NextActionStatus,
  type NodeKind,
  type NodeReference,
  type ProxyBasis,
  type Severity,
  type StaleReason,
  type Timestamp,
  type WaitTarget,
} from './types.ts';
import { prGateMissAsk, type PrGateRecord } from './prGate.ts';
import { isHumanActor, type ActorMeta } from './workspace.ts';

/**
 * In-memory owner of the Hypothesis DAG.
 *
 * - Every mutation is validated against a draft first; on failure nothing is
 *   committed and no event is emitted.
 * - Committed graphs are frozen and replaced copy-on-write, so the object
 *   returned by `getGraph()` and carried in events never changes afterwards.
 * - Each applied mutation bumps `graph.version` and `seq` by one and emits a
 *   single `GraphEvent`, plus one `node_updated` per downstream node it marks
 *   stale (see `applyMutation`).
 * - A write may name its `actor` (stamped onto `createdBy` / `updatedBy` and
 *   the emitted events) and an `expectedVersion` for optimistic concurrency.
 */

/** Per-write options shared by every mutating method. */
export interface MutationOptions {
  /** Session making the change; recorded on nodes, edges and events. */
  actor?: ActorMeta;
  /**
   * Graph version the caller based this write on. When it differs from the
   * current version the write is rejected with `VersionConflictError`
   * before anything is changed or emitted.
   */
  expectedVersion?: number;
}

/** Editable node fields. Identity, kind, status and timestamps are not patchable. */
export interface NodePatch {
  title?: string;
  summary?: string;
  /** Markdown verification details (code blocks, tables, images). */
  detail?: string;
  /** Hypothesis only. */
  risk?: boolean;
  /** Symptom only. */
  severity?: Severity;
  /** Symptom and evidence only. */
  source?: string;
  /** Evidence only: withdraw it (keeps history; `false` clears the reason and time too). */
  retracted?: boolean;
  /** Evidence only: why it was withdrawn. Trimmed; empty clears it. */
  retractedReason?: string;
  /** Conclusion only. */
  polarity?: ConclusionPolarity;
  /** Next action only (hypotheses change status via `changeHypothesisStatus`). */
  status?: NextActionStatus;
  /** Objective only: when the objective counts as met. */
  doneWhen?: string;
  /** Objective only: replaces the whole list; `[]` clears it. */
  constraints?: readonly string[];
  /** Replaces the whole reference list; `[]` clears it. */
  references?: readonly NodeReference[];
}

const COMMON_PATCH_KEYS = ['title', 'summary', 'detail', 'references'] as const;
const PATCH_KEYS_BY_KIND: Record<NodeKind, ReadonlySet<string>> = {
  objective: new Set([...COMMON_PATCH_KEYS, 'doneWhen', 'constraints']),
  symptom: new Set([...COMMON_PATCH_KEYS, 'severity', 'source']),
  hypothesis: new Set([...COMMON_PATCH_KEYS, 'risk']),
  evidence: new Set([...COMMON_PATCH_KEYS, 'source', 'retracted', 'retractedReason']),
  decision: new Set(), // Recorded choices are immutable. A new decision can replace one.
  conclusion: new Set([...COMMON_PATCH_KEYS, 'polarity']),
  next_action: new Set([...COMMON_PATCH_KEYS, 'status']),
};

export interface HypothesisStatusChange {
  status: HypothesisStatus;
  /** Omit to keep the current summary. */
  summary?: string;
  /** Omit to keep the current verification details; otherwise replaces them. */
  detail?: string;
  /** Omit to keep the current references; otherwise replaces them. */
  references?: readonly NodeReference[];
}

export type GraphMutation =
  | { type: 'addNode'; node: GraphNode }
  | { type: 'updateNode'; nodeId: string; patch: NodePatch }
  | ({ type: 'changeHypothesisStatus'; hypothesisId: string } & HypothesisStatusChange)
  | { type: 'addEdge'; edge: GraphEdge }
  | { type: 'removeEdge'; edgeId: string }
  | { type: 'clearStale'; nodeId: string }
  | { type: 'requestHuman'; nodeId: string; ask: string; options?: readonly string[]; multiSelect?: true }
  | { type: 'respondHuman'; nodeId: string; answer: HumanAnswer; draft?: boolean }
  | { type: 'discardResponse'; nodeId: string }
  | { type: 'resolveHuman'; nodeId: string }
  | { type: 'restoreHuman'; nodeId: string; request: AwaitingHumanInfo }
  | { type: 'recordPrGate'; nodeId: string; record: Omit<PrGateRecord, 'at' | 'by'> }
  | { type: 'flagPrGateMiss'; nodeId: string; text: string }
  | { type: 'keepProxyAnswer'; nodeId: string }
  | { type: 'requestAgent'; nodeId: string; ask: string; draft?: boolean; origin?: 'human' }
  | { type: 'resolveAgent'; nodeId: string; resolution?: RequestResolution }
  | { type: 'answerAgent'; nodeId: string; summary: string; nodeIds: readonly string[]; withWrite?: true }
  | { type: 'settleRequest'; nodeId: string; answeredAt: Timestamp }
  | { type: 'sendBackRequest'; nodeId: string; answeredAt: Timestamp; reason: string }
  | { type: 'waitOn'; nodeId: string; target: WaitTarget; reason: string }
  | { type: 'cancelWait'; nodeId: string }
  | { type: 'releaseWait'; nodeId: string; ask: string; requestedBy?: ActorMeta }
  | { type: 'addMemo'; memo: Memo }
  | { type: 'resolveMemo'; memoId: string; resolution: MemoResolution }
  | { type: 'sendDrafts' };

/**
 * How a memo left the inbox: the nodes an agent made or updated from it and
 * a note, or `withdrawn` when the user took it back.
 */
export interface MemoResolution {
  nodeIds?: readonly string[];
  note?: string;
  withdrawn?: boolean;
}

/** What the human sends back; the store stamps `respondedAt` / `respondedBy`. */
export interface HumanAnswer {
  outcome: HumanResponseOutcome;
  text?: string;
  option?: string;
  /** Two or more picked choices; see `pickFields`. */
  options?: readonly string[];
  /** An agent answering in the user's place; see `proxyAnswerError` for who may. */
  proxy?: ProxyBasis;
}

/** An objective as the user writes it in the UI. Empty strings and `[]` clear a field on edit. */
export interface ObjectiveDraft {
  title: string;
  summary: string;
  doneWhen: string;
  constraints: string[];
}

export interface GraphStoreOptions {
  /** Graph restored by `reset()` without arguments. Defaults to an empty graph. */
  initialGraph?: HypothesisGraph;
  /**
   * Graph to resume from, e.g. one loaded from disk after a restart. The
   * store starts in this state while `reset()` still goes back to
   * `initialGraph`. Defaults to `initialGraph`.
   */
  restoredGraph?: HypothesisGraph;
  /**
   * Seq of the last event emitted before the restart, so seq stays
   * monotonic across restarts. Defaults to 0.
   */
  initialSeq?: number;
  /** Clock used for event timestamps and `updatedAt`. Inject for determinism. */
  now?: () => Timestamp;
  /**
   * Called when a subscriber throws. The store keeps notifying the remaining
   * subscribers either way. Defaults to rethrowing asynchronously so the
   * error is reported without undoing an already committed mutation.
   */
  onListenerError?: (error: unknown, event: GraphEvent) => void;
}

type PendingEvent = { [K in GraphEventType]: { type: K; payload: GraphEventPayloadMap[K]; version: number } }[GraphEventType];

/** Detached, frozen copy of an actor with a trimmed `sessionId`. */
function freezeActor(actor: ActorMeta): ActorMeta {
  return Object.freeze({
    sessionId: actor.sessionId.trim(),
    ...(actor.label !== undefined ? { label: actor.label } : {}),
    ...(actor.kind !== undefined ? { kind: actor.kind } : {}),
    ...(actor.resume !== undefined ? { resume: Object.freeze({ ...actor.resume }) } : {}),
  });
}

interface Draft {
  nodes: Record<string, GraphNode>;
  edges: Record<string, GraphEdge>;
  memos: Record<string, Memo>;
  version: number;
}

const defaultNow = (): Timestamp => new Date().toISOString();

const defaultListenerError = (error: unknown): void => {
  queueMicrotask(() => {
    throw error;
  });
};

function freezeGraph(draft: Draft): HypothesisGraph {
  return Object.freeze({
    nodes: Object.freeze(draft.nodes),
    edges: Object.freeze(draft.edges),
    memos: Object.freeze(draft.memos),
    version: draft.version,
  });
}

/** Deep-copies and freezes an externally supplied graph. */
function freezeComparison(value: import('./types.ts').DecisionComparison) {
  return Object.freeze({ ...value, criteria: Object.freeze([...value.criteria]),
    options: Object.freeze(value.options.map(o => Object.freeze({ ...o,
      assessments: Object.freeze(o.assessments.map(a => Object.freeze({ ...a,
        ...(a.basis && { basis: Object.freeze([...a.basis]) }),
      }))),
    }))),
  });
}

function importGraph(graph: HypothesisGraph, version: number): HypothesisGraph {
  const copy = structuredClone(graph);
  for (const node of Object.values(copy.nodes)) {
    if (node.kind === 'decision' && node.comparison) node.comparison = freezeComparison(node.comparison);
    if (node.kind === 'decision') node.basis = Object.freeze(node.basis.map(b => Object.freeze(b)));
  }
  return freezeGraph({
    nodes: Object.fromEntries(Object.entries(copy.nodes).map(([id, n]) => [id, Object.freeze(n)])),
    edges: Object.fromEntries(Object.entries(copy.edges).map(([id, e]) => [id, Object.freeze(e)])),
    memos: Object.fromEntries(Object.entries(copy.memos ?? {}).map(([id, m]) => [id, Object.freeze(m)])),
    version,
  });
}

const EMPTY_GRAPH: HypothesisGraph = { nodes: {}, edges: {}, memos: {}, version: 0 };

export class GraphStore {
  #graph: HypothesisGraph;
  #seq: number;
  #commitValidator?: (candidate: HypothesisGraph) => void;
  readonly #initialGraph: HypothesisGraph;
  readonly #listeners = new Set<GraphEventListener>();
  readonly #now: () => Timestamp;
  readonly #onListenerError: (error: unknown, event: GraphEvent) => void;

  constructor(options: GraphStoreOptions = {}) {
    const initial = options.initialGraph ?? EMPTY_GRAPH;
    assertValidGraph(initial);
    this.#initialGraph = importGraph(initial, initial.version);
    if (options.restoredGraph) {
      assertValidGraph(options.restoredGraph);
      this.#graph = importGraph(options.restoredGraph, options.restoredGraph.version);
    } else {
      this.#graph = this.#initialGraph;
    }
    const initialSeq = options.initialSeq ?? 0;
    if (!Number.isSafeInteger(initialSeq) || initialSeq < 0) {
      throw new RangeError(`initialSeq must be a non-negative integer (got ${String(initialSeq)})`);
    }
    this.#seq = initialSeq;
    this.#now = options.now ?? defaultNow;
    this.#onListenerError = options.onListenerError ?? defaultListenerError;
  }

  // ── Reads ──────────────────────────────────────────────────────────────

  /** Current frozen graph. Safe to hold on to; later mutations replace it. */
  getGraph(): HypothesisGraph {
    return this.#graph;
  }

  getNode(id: string): GraphNode | undefined {
    return Object.hasOwn(this.#graph.nodes, id) ? this.#graph.nodes[id] : undefined;
  }

  getMemo(id: string): Memo | undefined {
    const memos = this.#graph.memos!;
    return Object.hasOwn(memos, id) ? memos[id] : undefined;
  }

  getEdge(id: string): GraphEdge | undefined {
    return Object.hasOwn(this.#graph.edges, id) ? this.#graph.edges[id] : undefined;
  }

  get version(): number {
    return this.#graph.version;
  }

  /** Seq of the last emitted event (0 before any change). */
  get seq(): number {
    return this.#seq;
  }

  now(): Timestamp {
    return this.#now();
  }

  // ── Subscriptions ──────────────────────────────────────────────────────

  subscribe(listener: GraphEventListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Snapshot of the current state for a newly attached consumer. Does not
   * advance `seq` or `version` and is not broadcast to subscribers.
   */
  createSnapshotEvent(): SnapshotEvent {
    return {
      id: `snapshot@${this.#seq}`,
      seq: this.#seq,
      type: 'snapshot',
      timestamp: this.#now(),
      version: this.#graph.version,
      payload: { graph: this.#graph },
    };
  }

  // ── Mutations ──────────────────────────────────────────────────────────

  addNode(node: GraphNode, options: MutationOptions = {}): GraphNode {
    this.commit([{ type: 'addNode', node }], options);
    return this.#graph.nodes[node.id]!;
  }

  updateNode(nodeId: string, patch: NodePatch, options: MutationOptions = {}): GraphNode {
    this.commit([{ type: 'updateNode', nodeId, patch }], options);
    return this.#graph.nodes[nodeId]!;
  }

  changeHypothesisStatus(
    hypothesisId: string,
    change: HypothesisStatusChange,
    options: MutationOptions = {},
  ): HypothesisNode {
    this.commit([{ type: 'changeHypothesisStatus', hypothesisId, ...change }], options);
    return this.#graph.nodes[hypothesisId] as HypothesisNode;
  }

  addEdge(edge: GraphEdge, options: MutationOptions = {}): GraphEdge {
    this.commit([{ type: 'addEdge', edge }], options);
    return this.#graph.edges[edge.id]!;
  }

  /** Removes an edge and returns it. */
  removeEdge(edgeId: string, options: MutationOptions = {}): GraphEdge {
    const edge = this.getEdge(edgeId);
    this.commit([{ type: 'removeEdge', edgeId }], options);
    return edge!;
  }

  /**
   * Acknowledges that `nodeId` was re-verified after an upstream premise
   * change: removes its `stale` flag without touching `updatedAt` /
   * `updatedBy` or marking anything downstream. Returns the updated node, or
   * null (emitting nothing) when the node was not stale.
   */
  clearNodeStale(nodeId: string, options: MutationOptions = {}): GraphNode | null {
    const events = this.commit([{ type: 'clearStale', nodeId }], options);
    return events.length > 0 ? this.#graph.nodes[nodeId]! : null;
  }

  /**
   * Marks `nodeId` as waiting for a human to do `ask`, replacing any earlier
   * request. Like `stale`, this is a flag next to the content: it leaves
   * `status`, `updatedAt` / `updatedBy` and everything downstream alone.
   */
  requestHuman(nodeId: string, ask: string, choices?: readonly string[], options: MutationOptions & { multiSelect?: boolean } = {}): GraphNode {
    const { multiSelect, ...rest } = options;
    this.commit(
      [{ type: 'requestHuman', nodeId, ask, ...(choices !== undefined ? { options: choices } : {}), ...(multiSelect ? { multiSelect } : {}) }],
      rest,
    );
    return this.#graph.nodes[nodeId]!;
  }

  /**
   * Records the human's answer to the open request on `nodeId`, handing the
   * turn back to the agent. The flag stays until the agent resolves it, so
   * any later session can still read the answer. Answering again replaces
   * the earlier answer. Fails with `NOT_AWAITING_HUMAN` when nothing was asked.
   */
  respondHuman(nodeId: string, answer: HumanAnswer, options: MutationOptions & { draft?: boolean } = {}): GraphNode {
    const { draft, ...rest } = options;
    this.commit([{ type: 'respondHuman', nodeId, answer, ...(draft ? { draft } : {}) }], rest);
    return this.#graph.nodes[nodeId]!;
  }

  /** Takes back an answer that was not sent yet, so the request is open again. Null (emitting nothing) when there is no draft answer. */
  discardResponse(nodeId: string, options: MutationOptions = {}): GraphNode | null {
    const events = this.commit([{ type: 'discardResponse', nodeId }], options);
    return events.length > 0 ? this.#graph.nodes[nodeId]! : null;
  }

  /**
   * Records that the human did what `nodeId` was waiting for: removes its
   * `awaitingHuman` flag. Returns the updated node, or null (emitting
   * nothing) when the node was not waiting.
   */
  resolveHuman(nodeId: string, options: MutationOptions = {}): GraphNode | null {
    const events = this.commit([{ type: 'resolveHuman', nodeId }], options);
    return events.length > 0 ? this.#graph.nodes[nodeId]! : null;
  }

  /**
   * Puts back a request the human dismissed, as it was: the same ask, choices,
   * time and asker, so an answer goes back to the agent that asked. Fails with
   * `ALREADY_AWAITING_HUMAN` when the node has a request again.
   */
  restoreHuman(nodeId: string, request: AwaitingHumanInfo, options: MutationOptions = {}): GraphNode {
    this.commit([{ type: 'restoreHuman', nodeId, request }], options);
    return this.#graph.nodes[nodeId]!;
  }

  /**
   * Marks `nodeId` as waiting for an agent to do `ask`, replacing any earlier
   * request. The human's side of `requestHuman`: a flag next to the content
   * that leaves `status`, `updatedAt` / `updatedBy` and downstream alone.
   */
  requestAgent(nodeId: string, ask: string, options: MutationOptions & { draft?: boolean; origin?: 'human' } = {}): GraphNode {
    const { draft, origin, ...rest } = options;
    this.commit([{ type: 'requestAgent', nodeId, ask, ...(draft ? { draft } : {}), ...(origin ? { origin } : {}) }], rest);
    return this.#graph.nodes[nodeId]!;
  }

  /**
   * An agent answers a question the user asked (`origin: 'human'`): the
   * request stays, carrying the answer, until the user settles it or sends it
   * back. Answering again replaces the earlier answer.
   */
  answerAgent(nodeId: string, summary: string, nodeIds: readonly string[], options: MutationOptions = {}, withWrite = false): GraphNode {
    this.commit([{ type: 'answerAgent', nodeId, summary, nodeIds, ...(withWrite ? { withWrite } : {}) }], options);
    return this.#graph.nodes[nodeId]!;
  }

  /**
   * The user accepts the answer on `nodeId` and closes the question.
   * `answeredAt` names the answer they read; a newer one fails with `ANSWER_CHANGED`.
   */
  settleRequest(nodeId: string, answeredAt: Timestamp, options: MutationOptions = {}): GraphNode {
    this.commit([{ type: 'settleRequest', nodeId, answeredAt }], options);
    return this.#graph.nodes[nodeId]!;
  }

  /** The user rejects the answer on `nodeId`: `reason` joins the question and the turn goes back to the agent. */
  sendBackRequest(nodeId: string, answeredAt: Timestamp, reason: string, options: MutationOptions = {}): GraphNode {
    this.commit([{ type: 'sendBackRequest', nodeId, answeredAt, reason }], options);
    return this.#graph.nodes[nodeId]!;
  }

  /**
   * Records that an agent acted on the human's request: removes the
   * `awaitingAgent` flag. `resolution` names the nodes that hold what came
   * of it; it is kept on the event, since the node no longer has the request.
   * Returns the updated node, or null (emitting nothing) when nothing was
   * requested.
   */
  resolveAgent(nodeId: string, options: MutationOptions = {}, resolution?: RequestResolution): GraphNode | null {
    const events = this.commit([{ type: 'resolveAgent', nodeId, ...(resolution ? { resolution } : {}) }], options);
    return events.length > 0 ? this.#graph.nodes[nodeId]! : null;
  }

  /**
   * Marks `nodeId` as waiting on `target` in another investigation, replacing
   * any earlier wait. Whether the target exists and is still open is the
   * workspace's call; the store only records the flag.
   */
  waitOn(nodeId: string, target: WaitTarget, reason: string, options: MutationOptions = {}): GraphNode {
    this.commit([{ type: 'waitOn', nodeId, target, reason }], options);
    return this.#graph.nodes[nodeId]!;
  }

  /** Drops the wait on `nodeId`. Returns null (emitting nothing) when it was not waiting. */
  cancelWait(nodeId: string, options: MutationOptions = {}): GraphNode | null {
    const events = this.commit([{ type: 'cancelWait', nodeId }], options);
    return events.length > 0 ? this.#graph.nodes[nodeId]! : null;
  }

  /**
   * Ends the wait on `nodeId` because its target settled: swaps `awaitingNode`
   * for `awaitingAgent` with `ask`, in one event, so the turn goes to the agent.
   * `requestedBy` names the agent that waited, so the request goes back to it
   * rather than to whoever made the release.
   */
  releaseWait(nodeId: string, ask: string, options: MutationOptions = {}, requestedBy?: ActorMeta): GraphNode | null {
    const events = this.commit([{ type: 'releaseWait', nodeId, ask, ...(requestedBy ? { requestedBy } : {}) }], options);
    return events.length > 0 ? this.#graph.nodes[nodeId]! : null;
  }

  /**
   * Adds a memo the user wrote without choosing a node for it. Its id is
   * `M<seq>` of the `memo_added` event, so a resolved memo's id is never
   * handed out again.
   */
  addMemo(text: string, options: MutationOptions & { draft?: boolean } = {}): Memo {
    const { draft, ...rest } = options;
    const id = `M${this.#seq + 1}`;
    this.commit([{ type: 'addMemo', memo: { id, text, createdAt: this.#now(), ...(draft ? { draft: true as const } : {}) } }], rest);
    return this.getMemo(id)!;
  }

  /**
   * Sends every draft request, answer and memo at once: drops their `draft` mark and
   * stamps the send time, so the agent's turn starts now. Returns how many
   * were sent; emits nothing when there were none.
   */
  sendDrafts(options: MutationOptions = {}): number {
    const events = this.commit([{ type: 'sendDrafts' }], options);
    const sent = events.find((e) => e.type === 'drafts_sent');
    return sent ? sent.payload.nodes.length + sent.payload.memos.length : 0;
  }

  /**
   * Archives a memo once an agent turned it into nodes (`nodeIds`, `note`), or
   * deletes it when the user withdrew it. Fails with `MEMO_NOT_FOUND` when it
   * does not exist and `MEMO_ALREADY_RESOLVED` when it is already archived.
   * Returns the memo after the change.
   */
  resolveMemo(memoId: string, resolution: MemoResolution, options: MutationOptions = {}): Memo {
    const before = this.getMemo(memoId);
    this.commit([{ type: 'resolveMemo', memoId, resolution }], options);
    return this.getMemo(memoId) ?? before!;
  }

  /**
   * Replaces the whole graph (the constructor's `initialGraph` by default)
   * and emits a `snapshot`. `version` keeps increasing across resets.
   */
  reset(graph: HypothesisGraph = this.#initialGraph, options: MutationOptions = {}): SnapshotEvent {
    const actor = this.#checkPreconditions(options);
    assertValidGraph(graph);
    this.#graph = importGraph(graph, this.#graph.version + 1);
    const [event] = this.#emit(
      [{ type: 'snapshot', payload: { graph: this.#graph }, version: this.#graph.version }],
      this.#now(),
      actor,
    );
    return event as SnapshotEvent;
  }

  /**
   * Runs `fn` with a candidate-graph validator invoked right before each
   * `commit()` commits the draft and emits events. If the validator throws,
   * the commit is aborted with no state change or events.
   */
  runWithCommitValidator<T>(validator: (candidate: HypothesisGraph) => void, fn: () => T): T {
    const previous = this.#commitValidator;
    this.#commitValidator = validator;
    try {
      return fn();
    } finally {
      this.#commitValidator = previous;
    }
  }

  /**
   * Applies mutations atomically: all are validated in order against a
   * draft, and only if every one succeeds is the result committed and the
   * events emitted. Throws `VersionConflictError` when `expectedVersion` is
   * stale, or the first `DagValidationError` otherwise.
   */
  commit(mutations: readonly GraphMutation[], options: MutationOptions = {}): GraphEvent[] {
    const actor = this.#checkPreconditions(options);
    if (mutations.length === 0) return [];
    const timestamp = this.#now();
    const draft: Draft = {
      nodes: { ...this.#graph.nodes },
      edges: { ...this.#graph.edges },
      memos: { ...this.#graph.memos },
      version: this.#graph.version,
    };
    const pending = mutations.flatMap((m) => {
      // Only the atomic creation of a decision may declare its historical inputs.
      if ((m.type === 'addEdge' && m.edge.relation === 'informs' && Object.hasOwn(this.#graph.nodes, m.edge.target)) ||
          (m.type === 'removeEdge' && draft.edges[m.edgeId]?.relation === 'informs')) {
        throw new DagValidationError('INVALID_PATCH', 'Decision inputs are immutable. Record a replacement decision.');
      }
      return applyMutation(draft, m, timestamp, actor);
    });
    for (const m of mutations) {
      if (m.type !== 'addNode' || m.node.kind !== 'decision') continue;
      const node = m.node;
      const sources = new Set(Object.values(draft.edges).filter(e => e.target === node.id && e.relation === 'informs').map(e => e.source));
      if (sources.size !== node.basis.length || node.basis.some(b => !sources.has(b.id))) {
        throw new DagValidationError('INVALID_PATCH', 'Decision edges must match the recorded conclusions.');
      }
    }
    if (pending.length === 0) return [];
    const candidate = freezeGraph(draft);
    this.#commitValidator?.(candidate);
    this.#graph = candidate;
    return this.#emit(pending, timestamp, actor);
  }

  /** Validates write options; returns the normalised actor. Mutates nothing. */
  #checkPreconditions(options: MutationOptions): ActorMeta | undefined {
    const { actor, expectedVersion } = options;
    if (expectedVersion !== undefined && expectedVersion !== this.#graph.version) {
      throw new VersionConflictError(expectedVersion, this.#graph.version);
    }
    const actorError = validateActor(actor);
    if (actorError) throw actorError;
    return actor ? freezeActor(actor) : undefined;
  }

  #emit(pending: PendingEvent[], timestamp: Timestamp, actor?: ActorMeta): GraphEvent[] {
    const events = pending.map((p): GraphEvent => {
      this.#seq += 1;
      return { id: `evt-${this.#seq}`, seq: this.#seq, timestamp, ...(actor ? { actor } : {}), ...p } as GraphEvent;
    });
    for (const event of events) {
      for (const listener of [...this.#listeners]) {
        try {
          listener(event);
        } catch (error) {
          this.#onListenerError(error, event);
        }
      }
    }
    return events;
  }
}

// ── Mutation application (draft only) ────────────────────────────────────

/**
 * Why `actor` may not answer the request on `node` in the user's place, or
 * null when it may. A proxy answer needs a named agent other than the one
 * that asked, and never replaces an answer that is already there, the
 * user's unsent one included. A question with no recorded asker is one the
 * server raised itself, such as whether to discard a workspace's changes:
 * the server acts on that answer directly, so only the user may give it.
 */
function proxyAnswerError(node: GraphNode, actor: ActorMeta | undefined): DagValidationError | null {
  const request = node.awaitingHuman!;
  const refuse = (message: string) => new DagValidationError('PROXY_NOT_ALLOWED', message, { nodeId: node.id });
  if (!actor || isHumanActor(actor)) return refuse(`A proxy answer on ${node.id} must come from an agent session`);
  const asker = request.requestedBy;
  if (!asker) return refuse(`Only the user can answer the question on ${node.id}: no agent session asked it`);
  const sameSession = asker.sessionId === actor.sessionId || (asker.resume && asker.resume.sessionId === actor.resume?.sessionId);
  if (sameSession) return refuse(`The session that asked cannot answer its own question on ${node.id}`);
  if (request.response) {
    return new DagValidationError('ALREADY_ANSWERED', `The request on ${node.id} already has an answer`, { nodeId: node.id });
  }
  return null;
}

/**
 * The request a node holds after the app or an agent asks for something: a
 * sent question the user asked stays, with the request held behind it.
 */
function placeAppRequest(current: GraphNode, request: AwaitingAgentInfo): AwaitingAgentInfo {
  const question = current.awaitingAgent;
  if (question?.origin !== 'human') return request;
  // An unsent draft question gives way, but what it held goes with the new request.
  if (question.draft) return question.held ? Object.freeze({ ...request, ask: joinAsks(question.held.ask, request.ask) }) : request;
  const held = Object.freeze({
    ask: question.held ? joinAsks(question.held.ask, request.ask) : request.ask,
    requestedAt: request.requestedAt,
    ...(request.requestedBy ? { requestedBy: request.requestedBy } : {}),
  });
  return Object.freeze({ ...question, held });
}

/** The user's own request replaces the node's, and keeps what was held: behind a new question, or under a plain request's ask. */
function placeUserRequest(current: GraphNode, request: AwaitingAgentInfo): AwaitingAgentInfo {
  const held = current.awaitingAgent?.held;
  if (!held) return request;
  return Object.freeze(request.origin === 'human' ? { ...request, held } : { ...request, ask: joinAsks(request.ask, held.ask) });
}

/** The request held behind a question, sent now that the question is gone. */
function releaseHeld(question: AwaitingAgentInfo | undefined, timestamp: Timestamp): AwaitingAgentInfo | undefined {
  const held = question?.held;
  return held ? Object.freeze({ ask: held.ask, requestedAt: timestamp, ...(held.requestedBy ? { requestedBy: held.requestedBy } : {}) }) : undefined;
}

function requireNode(draft: Draft, nodeId: string): GraphNode {
  const node = Object.hasOwn(draft.nodes, nodeId) ? draft.nodes[nodeId] : undefined;
  if (!node) throw new DagValidationError('NODE_NOT_FOUND', `Node ${nodeId} does not exist`, { nodeId });
  return node;
}

function assertNodeFields(node: GraphNode): void {
  const [first] = validateNode(node);
  if (first) throw first;
}

/**
 * Detached, frozen copy of a reference list so a caller mutating its own
 * array afterwards cannot change committed state. Only known keys are kept.
 */
function freezeReferences(references: readonly NodeReference[]): readonly NodeReference[] {
  return Object.freeze(references.map((r) => Object.freeze({ title: r.title, url: r.url })));
}

/** Copies `references` (when present and well-formed) into frozen form. */
function withFrozenReferences<T extends { references?: readonly NodeReference[] }>(value: T): T {
  return Array.isArray(value.references) ? { ...value, references: freezeReferences(value.references) } : value;
}

/**
 * Copies stored actor metadata into frozen form. For attributed writes the
 * actor overrides whatever the caller put on the node or edge.
 */
function withActorFields<T extends { createdBy?: ActorMeta; updatedBy?: ActorMeta }>(
  value: T,
  actor: ActorMeta | undefined,
  fields: readonly ('createdBy' | 'updatedBy')[],
): T {
  const next = { ...value };
  for (const field of fields) {
    if (actor) next[field] = actor;
    else if (next[field] && typeof next[field] === 'object' && typeof next[field].sessionId === 'string') {
      next[field] = freezeActor(next[field]);
    }
  }
  return next;
}

/** Applies the change's attribution: `updatedBy` is the actor, or absent. */
function stampUpdatedBy<T extends GraphNode>(node: T, actor: ActorMeta | undefined): T {
  if (actor) return { ...node, updatedBy: actor };
  const { updatedBy: _previous, ...rest } = node;
  return rest as T;
}

/** The node without its `stale` flag (same object when it was not stale). */
function withoutStale<T extends GraphNode>(node: T): T {
  if (node.stale === undefined) return node;
  const { stale: _cleared, ...rest } = node;
  return rest as T;
}

/**
 * Marks each of `nodeIds` stale because `fromNodeId` changed. Merges into an
 * existing flag (upstream ids deduplicated in order, `reason` and `markedAt`
 * refreshed) and leaves `updatedAt` / `updatedBy` alone: being marked stale is
 * not a content edit of the downstream node. One `node_updated` per node.
 */
function markStale(
  draft: Draft,
  nodeIds: readonly string[],
  fromNodeId: string,
  reason: StaleReason,
  timestamp: Timestamp,
): PendingEvent[] {
  return nodeIds.map((nodeId) => {
    const current = requireNode(draft, nodeId);
    const fromNodeIds = [...new Set([...(current.stale?.fromNodeIds ?? []), fromNodeId])];
    const stale = Object.freeze({ fromNodeIds: Object.freeze(fromNodeIds), reason, markedAt: timestamp });
    const node = Object.freeze({ ...current, stale });
    draft.nodes[nodeId] = node;
    draft.version += 1;
    return { type: 'node_updated', payload: { nodeId, patch: { stale }, node }, version: draft.version };
  });
}

/** Marks everything downstream of `nodeId` stale because `nodeId` itself changed. */
/**
 * Keeps the retraction fields consistent: the reason is trimmed (empty drops
 * it), the time is set once when the evidence is first retracted, and
 * `retracted: false` drops all three.
 */
function normalizeRetraction(node: GraphNode, previous: GraphNode, timestamp: Timestamp): GraphNode {
  if (node.kind !== 'evidence') return node;
  const { retracted, retractedReason, retractedAt, ...rest } = node;
  // Leave values of the wrong type for validateNode to reject.
  if (retracted !== undefined && typeof retracted !== 'boolean') return node;
  if (retractedReason !== undefined && typeof retractedReason !== 'string') return node;
  if (retracted !== true) return rest;
  const reason = retractedReason?.trim();
  const wasRetracted = previous.kind === 'evidence' && previous.retracted === true;
  return {
    ...rest,
    retracted: true,
    ...(reason ? { retractedReason: reason } : {}),
    retractedAt: wasRetracted && retractedAt ? retractedAt : timestamp,
  };
}

/** The event's patch with the retraction fields as stored, so readers of the patch see the normalized values. */
function withNormalizedRetraction(patch: Partial<GraphNode>, node: GraphNode): Partial<GraphNode> {
  if (node.kind !== 'evidence' || !('retracted' in patch || 'retractedReason' in patch)) return patch;
  const { retracted: _r, retractedReason: _reason, ...rest } = patch as Partial<EvidenceNode>;
  return {
    ...rest,
    retracted: node.retracted === true,
    ...(node.retractedReason !== undefined ? { retractedReason: node.retractedReason } : {}),
    ...(node.retractedAt !== undefined ? { retractedAt: node.retractedAt } : {}),
  } as Partial<GraphNode>;
}

/**
 * A patch of only the retraction fields changes no premise unless it flips
 * `retracted`, and withdrawing evidence that only refutes changes none
 * either, so in those cases downstream nodes stay fresh.
 */
function keepsDownstreamFresh(draft: Draft, previous: GraphNode, node: GraphNode, patchKeys: readonly string[]): boolean {
  if (node.kind !== 'evidence' || !patchKeys.every((k) => k === 'retracted' || k === 'retractedReason')) return false;
  const wasRetracted = previous.kind === 'evidence' && previous.retracted === true;
  if (wasRetracted === (node.retracted === true)) return true;
  return Object.values(draft.edges).every((e) => e.source !== node.id || e.relation === 'refutes');
}

// A decision can rely on an open hypothesis or on counterevidence. Neither
// change necessarily invalidates a verdict, but the choice still needs review.
function markAffectedDecisions(draft: Draft, target: string, from: string, reason: StaleReason, timestamp: Timestamp): PendingEvent[] {
  if (!Object.values(draft.nodes).some(n => n.kind === 'decision')) return [];
  const ids = getDownstreamNodeIds(draft, [target]).filter(id => draft.nodes[id]?.kind === 'decision');
  return markStale(draft, ids, from, reason, timestamp);
}

// Observations point at actions, as do proposals. Follow just that shared action
// back to its decision, never to another choice that happens to cite the same finding.
function reviewChallengedActions(draft: Draft, evidenceId: string, timestamp: Timestamp, edge?: GraphEdge): PendingEvent[] {
  const edges = Object.values(draft.edges);
  const actions = new Set((edge ? [edge] : edges)
    .filter(e => e.source === evidenceId && e.relation === 'refutes' && draft.nodes[e.target]?.kind === 'next_action')
    .map(e => e.target));
  if (!actions.size) return [];
  const choices = new Set(edges.filter(e => actions.has(e.target) && e.relation === 'proposes' &&
    draft.nodes[e.source]?.kind === 'decision').map(e => e.source));
  return markStale(draft, [...choices], evidenceId, 'action_evidence_changed', timestamp);
}

function markDownstreamStale(draft: Draft, nodeId: string, reason: StaleReason, timestamp: Timestamp): PendingEvent[] {
  return markStale(draft, getDownstreamNodeIds(draft, [nodeId]), nodeId, reason, timestamp);
}

/**
 * Starting work on a hypothesis (`pending -> investigating`) without revising
 * its content does not change what downstream nodes were based on. Anything
 * else, such as a verdict or a revised summary, does.
 */
function changesPremise(current: HypothesisNode, mutation: HypothesisStatusChange): boolean {
  const startsInvestigation =
    mutation.status === 'investigating' && (current.status === 'pending' || current.status === 'investigating');
  const revisesContent =
    (mutation.summary !== undefined && mutation.summary !== current.summary) ||
    (mutation.detail !== undefined && mutation.detail !== current.detail) ||
    mutation.references !== undefined;
  return !startsInvestigation || revisesContent;
}

/**
 * Applies one mutation to the draft and returns its events: the mutation's
 * own event first, then one `node_updated` per node marked stale.
 *
 * Premise changes: updating a node or settling/revising a hypothesis marks
 * its transitive downstream stale and clears its own flag; new evidence on a
 * settled hypothesis and removing an edge mark the target and its downstream.
 */
function applyMutation(
  draft: Draft,
  mutation: GraphMutation,
  timestamp: Timestamp,
  actor: ActorMeta | undefined,
): PendingEvent[] {
  switch (mutation.type) {
    case 'addNode': {
      assertValidNodeAddition(draft, mutation.node);
      const copy = { ...mutation.node };
      if (copy.kind === 'decision' && copy.comparison) copy.comparison = freezeComparison(copy.comparison);
      if (copy.kind === 'decision') copy.basis = Object.freeze(copy.basis.map(b => Object.freeze({ ...b })));
      const node = Object.freeze(
        withActorFields(withFrozenReferences(copy), actor, ['createdBy', 'updatedBy']),
      );
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_added', payload: { node }, version: draft.version }];
    }

    case 'updateNode': {
      const current = requireNode(draft, mutation.nodeId);
      const keys = Object.keys(mutation.patch);
      const allowed = PATCH_KEYS_BY_KIND[current.kind];
      const rejected = keys.filter((k) => !allowed.has(k));
      if (keys.length === 0 || rejected.length > 0) {
        throw new DagValidationError(
          'INVALID_PATCH',
          keys.length === 0
            ? `Empty patch for ${current.id}`
            : `Cannot patch ${rejected.join(', ')} on ${current.kind} ${current.id}`,
          { nodeId: current.id, value: rejected },
        );
      }
      const requested = withFrozenReferences({ ...mutation.patch }) as Partial<GraphNode>;
      const node = normalizeRetraction(
        stampUpdatedBy({ ...withoutStale(current), ...requested, updatedAt: timestamp } as GraphNode, actor),
        current,
        timestamp,
      );
      assertNodeFields(node);
      if (mutation.patch.retractedReason !== undefined && node.kind === 'evidence' && node.retracted !== true) {
        throw new DagValidationError('INVALID_PATCH', `retractedReason needs retracted: true on ${current.id}`, {
          nodeId: current.id,
          value: mutation.patch.retractedReason,
        });
      }
      const patch = withNormalizedRetraction(requested, node);
      draft.nodes[node.id] = Object.freeze(node);
      draft.version += 1;
      return [
        { type: 'node_updated', payload: { nodeId: node.id, patch, node }, version: draft.version },
        ...(keepsDownstreamFresh(draft, current, node, keys)
          ? current.kind === 'evidence' && node.kind === 'evidence' && Boolean(current.retracted) !== Boolean(node.retracted)
            ? markAffectedDecisions(draft, node.id, node.id, 'node_updated', timestamp) : []
          : markDownstreamStale(draft, node.id, 'node_updated', timestamp)),
        ...(node.kind === 'evidence' ? reviewChallengedActions(draft, node.id, timestamp) : []),
      ];
    }

    case 'changeHypothesisStatus': {
      const current = requireNode(draft, mutation.hypothesisId);
      if (current.kind !== 'hypothesis') {
        throw new DagValidationError('NOT_A_HYPOTHESIS', `${current.id} is a ${current.kind}, not a hypothesis`, {
          nodeId: current.id,
        });
      }
      if (!(HYPOTHESIS_STATUSES as readonly string[]).includes(mutation.status)) {
        throw new DagValidationError('INVALID_STATUS', `Unknown hypothesis status "${String(mutation.status)}"`, {
          nodeId: current.id,
          value: mutation.status,
        });
      }
      const node: HypothesisNode = stampUpdatedBy(
        {
          ...withoutStale(current),
          status: mutation.status,
          ...(mutation.summary !== undefined ? { summary: mutation.summary } : {}),
          ...(mutation.detail !== undefined ? { detail: mutation.detail } : {}),
          updatedAt: timestamp,
        },
        actor,
      );
      if (mutation.references !== undefined) {
        assertNodeFields({ ...node, references: mutation.references });
        node.references = freezeReferences(mutation.references);
      } else {
        assertNodeFields(node);
      }
      draft.nodes[node.id] = Object.freeze(node);
      draft.version += 1;
      return [
        {
          type: 'status_changed',
          payload: {
            hypothesisId: node.id,
            previousStatus: current.status,
            status: node.status,
            ...(node.summary !== undefined ? { summary: node.summary } : {}),
            ...(mutation.detail !== undefined ? { detail: node.detail } : {}),
            ...(mutation.references !== undefined ? { references: node.references } : {}),
            updatedAt: node.updatedAt,
            ...(node.updatedBy ? { updatedBy: node.updatedBy } : {}),
          },
          version: draft.version,
        },
        ...(changesPremise(current, mutation) ? markDownstreamStale(draft, node.id, 'status_changed', timestamp) : []),
      ];
    }

    case 'addEdge': {
      assertValidEdgeAddition(draft, mutation.edge);
      const edge = Object.freeze(withActorFields({ ...mutation.edge }, actor, ['createdBy']));
      draft.edges[edge.id] = edge;
      draft.version += 1;
      const target = draft.nodes[edge.target]!;
      // New evidence reopens a settled verdict; on an open hypothesis it is ordinary progress.
      const reopensVerdict =
        isEvidentialRelation(edge.relation) && target.kind === 'hypothesis' && isSettledStatus(target.status);
      return [
        { type: 'edge_added', payload: { edge }, version: draft.version },
        ...(target.kind === 'next_action' && edge.relation === 'refutes'
          ? reviewChallengedActions(draft, edge.source, timestamp, edge) : []),
        ...(reopensVerdict
          ? markStale(draft, [edge.target, ...getDownstreamNodeIds(draft, [edge.target])], edge.source, 'evidence_added', timestamp)
          : edge.relation !== 'informs' && edge.relation !== 'proposes' && target.kind !== 'next_action'
            ? markAffectedDecisions(draft, edge.target, edge.source, 'edge_added', timestamp)
            : []),
      ];
    }

    case 'removeEdge': {
      if (!Object.hasOwn(draft.edges, mutation.edgeId)) {
        throw new DagValidationError('EDGE_NOT_FOUND', `Edge ${mutation.edgeId} does not exist`, {
          edgeId: mutation.edgeId,
        });
      }
      const removed = draft.edges[mutation.edgeId]!;
      delete draft.edges[mutation.edgeId];
      draft.version += 1;
      return [
        { type: 'edge_removed', payload: { edgeId: mutation.edgeId }, version: draft.version },
        ...(removed.relation === 'refutes' && draft.nodes[removed.target]?.kind === 'next_action'
          ? reviewChallengedActions(draft, removed.source, timestamp, removed) : []),
        ...markStale(
          draft,
          [removed.target, ...getDownstreamNodeIds(draft, [removed.target])],
          removed.source,
          'edge_removed',
          timestamp,
        ),
      ];
    }

    case 'clearStale': {
      const current = requireNode(draft, mutation.nodeId);
      if (current.stale === undefined) return [];
      const node = Object.freeze(withoutStale(current));
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: {}, node }, version: draft.version }];
    }

    case 'requestHuman': {
      const current = requireNode(draft, mutation.nodeId);
      // A new request starts over: any earlier answer belonged to the previous ask.
      const awaitingHuman = Object.freeze({
        ask: mutation.ask,
        ...(mutation.options !== undefined ? { options: Object.freeze([...mutation.options]) } : {}),
        ...(mutation.multiSelect ? { multiSelect: true as const } : {}),
        requestedAt: timestamp,
        ...(actor ? { requestedBy: actor } : {}),
      });
      const node = Object.freeze({ ...current, awaitingHuman });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingHuman }, node }, version: draft.version }];
    }

    case 'respondHuman': {
      const current = requireNode(draft, mutation.nodeId);
      if (current.awaitingHuman === undefined) {
        throw new DagValidationError('NOT_AWAITING_HUMAN', `${current.id} is not waiting on a human`, { nodeId: current.id });
      }
      const { outcome, text, option, options, proxy } = mutation.answer;
      const picked = [...new Set([...(option === undefined ? [] : [option]), ...(options ?? [])])];
      if (picked.length > 1 && !current.awaitingHuman.multiSelect) {
        throw new DagValidationError('INVALID_AWAITING_HUMAN', `${current.id} asks for at most one choice`, { nodeId: current.id, value: picked });
      }
      if (proxy) {
        const refused = proxyAnswerError(current, actor);
        if (refused) throw refused;
        for (const id of proxy.basis) requireNode(draft, id);
      }
      // The user answering over a proxy answer overturns it; editing that unsent answer keeps the link.
      const previous = current.awaitingHuman.response;
      const overturned = proxy || !isHumanActor(actor) ? undefined : previous?.proxy ? previous : previous?.draft ? previous.overturns : undefined;
      const response = Object.freeze({
        outcome,
        ...(text !== undefined && text.trim().length > 0 ? { text } : {}),
        // One pick is stored as `option`, so readers that compare a single choice keep working.
        ...pickFields(picked),
        respondedAt: timestamp,
        ...(actor ? { respondedBy: actor } : {}),
        ...(proxy ? { proxy: Object.freeze({ basis: Object.freeze([...proxy.basis]), reason: proxy.reason }) } : {}),
        ...(overturned ? { overturns: overturned } : {}),
        ...(mutation.draft ? { draft: true as const } : {}),
      });
      const awaitingHuman = Object.freeze({ ...current.awaitingHuman, response });
      const node = Object.freeze({ ...current, awaitingHuman });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      const answered: PendingEvent = { type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingHuman }, node }, version: draft.version };
      // Work that followed the proxy answer rests on a premise the user just changed.
      return overturned && !mutation.draft ? [answered, ...markDownstreamStale(draft, node.id, 'node_updated', timestamp)] : [answered];
    }

    case 'keepProxyAnswer': {
      const current = requireNode(draft, mutation.nodeId);
      const response = current.awaitingHuman?.response;
      if (!response?.proxy) {
        throw new DagValidationError('NO_PROXY_ANSWER', `${current.id} has no proxy answer to keep`, { nodeId: current.id });
      }
      if (!isHumanActor(actor)) {
        throw new DagValidationError('PROXY_NOT_ALLOWED', `Only the user can keep the proxy answer on ${current.id}`, { nodeId: current.id });
      }
      const kept = Object.freeze({ ...response, proxy: Object.freeze({ ...response.proxy, kept: Object.freeze({ at: timestamp }) }) });
      const awaitingHuman = Object.freeze({ ...current.awaitingHuman!, response: kept });
      const node = Object.freeze({ ...current, awaitingHuman });
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingHuman }, node }, version: draft.version }];
    }

    case 'discardResponse': {
      const current = requireNode(draft, mutation.nodeId);
      if (!current.awaitingHuman?.response?.draft) return [];
      const { response: discarded, ...request } = current.awaitingHuman;
      // An unsent answer over a proxy answer gives the proxy answer back.
      const awaitingHuman = discarded.overturns ? { ...request, response: discarded.overturns } : request;
      const node = Object.freeze({ ...current, awaitingHuman: Object.freeze(awaitingHuman) }) as GraphNode;
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingHuman: node.awaitingHuman }, node }, version: draft.version }];
    }

    case 'resolveHuman': {
      const current = requireNode(draft, mutation.nodeId);
      if (current.awaitingHuman === undefined) return [];
      const { awaitingHuman: _resolved, ...rest } = current;
      const node = Object.freeze(rest as GraphNode);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: {}, node }, version: draft.version }];
    }

    case 'restoreHuman': {
      const current = requireNode(draft, mutation.nodeId);
      if (current.awaitingHuman !== undefined) {
        throw new DagValidationError('ALREADY_AWAITING_HUMAN', `${current.id} already waits on a human`, { nodeId: current.id });
      }
      const { ask, options, requestedAt, requestedBy, response } = mutation.request;
      const awaitingHuman = Object.freeze({
        ask,
        ...(options !== undefined ? { options: Object.freeze([...options]) } : {}),
        requestedAt,
        ...(requestedBy ? { requestedBy } : {}),
        // Only a proxy answer comes back with its question, for the user to keep or overturn.
        ...(response?.proxy ? { response } : {}),
      });
      const node = Object.freeze({ ...current, awaitingHuman });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingHuman }, node }, version: draft.version }];
    }

    case 'requestAgent': {
      const current = requireNode(draft, mutation.nodeId);
      const request = Object.freeze({
        ask: mutation.ask,
        requestedAt: timestamp,
        ...(actor ? { requestedBy: actor } : {}),
        ...(mutation.draft ? { draft: true as const } : {}),
        ...(mutation.origin ? { origin: mutation.origin } : {}),
      });
      // The user may replace their own question; an agent's request may not.
      const awaitingAgent = isHumanActor(actor) ? placeUserRequest(current, request) : placeAppRequest(current, request);
      const node = Object.freeze({ ...current, awaitingAgent });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingAgent }, node }, version: draft.version }];
    }

    case 'resolveAgent': {
      const current = requireNode(draft, mutation.nodeId);
      if (current.awaitingAgent === undefined) return [];
      const { awaitingAgent: _resolved, ...rest } = current;
      const released = releaseHeld(current.awaitingAgent, timestamp);
      const node = Object.freeze((released ? { ...rest, awaitingAgent: released } : rest) as GraphNode);
      const nodeIds = [...new Set(mutation.resolution?.nodeIds ?? [])];
      for (const id of nodeIds) requireNode(draft, id);
      const note = mutation.resolution?.note?.trim();
      const resolution = nodeIds.length > 0 || note ? Object.freeze({ nodeIds: Object.freeze(nodeIds), ...(note ? { note } : {}) }) : undefined;
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [
        {
          type: 'node_updated',
          payload: { nodeId: node.id, patch: released ? { awaitingAgent: released } : {}, node, ...(resolution ? { resolution } : {}), ...(released ? { heldReleased: true as const } : {}) },
          version: draft.version,
        },
      ];
    }

    case 'answerAgent': {
      const current = requireNode(draft, mutation.nodeId);
      const request = current.awaitingAgent;
      if (request?.origin !== 'human' || request.draft) {
        throw new DagValidationError('INVALID_AWAITING_AGENT', `${current.id} has no question from the user to answer`, { nodeId: current.id });
      }
      const nodeIds = [...new Set(mutation.nodeIds)];
      for (const id of nodeIds) requireNode(draft, id);
      const answer = Object.freeze({
        summary: mutation.summary.trim(),
        nodeIds: Object.freeze(nodeIds),
        answeredAt: timestamp,
        ...(actor ? { answeredBy: actor } : {}),
        ...(mutation.withWrite ? { withWrite: true as const } : {}),
      });
      const awaitingAgent = Object.freeze({ ...request, answer });
      const node = Object.freeze({ ...current, awaitingAgent });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingAgent }, node }, version: draft.version }];
    }

    case 'settleRequest':
    case 'sendBackRequest': {
      const current = requireNode(draft, mutation.nodeId);
      const answer = current.awaitingAgent?.answer;
      if (!answer) throw new DagValidationError('NOT_ANSWERED', `${current.id} has no answer to settle or send back`, { nodeId: current.id });
      if (answer.answeredAt !== mutation.answeredAt) {
        throw new DagValidationError('ANSWER_CHANGED', `The answer on ${current.id} changed; read it again`, { nodeId: current.id, value: answer.answeredAt });
      }
      if (!isHumanActor(actor)) {
        throw new DagValidationError('SETTLE_NOT_ALLOWED', `Only the user can settle or send back the answer on ${current.id}`, { nodeId: current.id });
      }
      if (mutation.type === 'settleRequest') {
        const { awaitingAgent: _settled, ...rest } = current;
        const released = releaseHeld(current.awaitingAgent, timestamp);
        const node = Object.freeze((released ? { ...rest, awaitingAgent: released } : rest) as GraphNode);
        draft.nodes[node.id] = node;
        draft.version += 1;
        return [{ type: 'node_updated', payload: { nodeId: node.id, patch: released ? { awaitingAgent: released } : {}, node, settled: answer }, version: draft.version }];
      }
      const reason = mutation.reason.trim();
      if (!reason) throw new DagValidationError('INVALID_PATCH', 'reason must not be blank', { nodeId: current.id });
      const { answer: _rejected, held, ...request } = current.awaitingAgent!;
      const awaitingAgent = Object.freeze({ ...request, ask: joinAsks(request.ask, reason, ...(held ? [held.ask] : [])), requestedAt: timestamp, requestedBy: actor! });
      const node = Object.freeze({ ...current, awaitingAgent });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingAgent }, node, sentBack: answer }, version: draft.version }];
    }

    case 'recordPrGate': {
      const current = requireNode(draft, mutation.nodeId);
      const { commit, decision, claims, missing } = mutation.record;
      const prGate: PrGateRecord = Object.freeze({
        commit,
        decision,
        claims: Object.freeze(claims.map((c) => Object.freeze({ ...c, ...(c.files ? { files: Object.freeze([...c.files]) } : {}) }))),
        ...(missing?.length ? { missing: Object.freeze([...missing]) } : {}),
        at: timestamp,
        ...(actor ? { by: actor } : {}),
      });
      const node = Object.freeze({ ...current, prGate });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { prGate }, node }, version: draft.version }];
    }

    case 'flagPrGateMiss': {
      const current = requireNode(draft, mutation.nodeId);
      const text = mutation.text.trim();
      if (current.prGate?.decision !== 'pass' || !text) {
        throw new DagValidationError('INVALID_PATCH', `${current.id} has no passed PR gate to flag a miss on, or the miss is blank`, { nodeId: current.id });
      }
      if (!isHumanActor(actor)) {
        throw new DagValidationError('INVALID_ACTOR', `Only the user can flag a miss on ${current.id}`, { nodeId: current.id });
      }
      const prGate: PrGateRecord = Object.freeze({ ...current.prGate, misses: Object.freeze([...(current.prGate.misses ?? []), Object.freeze({ text, at: timestamp })]) });
      // The agent that passed the gate is told at once, so the miss turns into a fix and a proposed check; behind the user's question if one is on the node.
      const awaitingAgent = placeAppRequest(current, Object.freeze({ ask: prGateMissAsk(prGate.commit, text), requestedAt: timestamp, requestedBy: actor! }));
      const node = Object.freeze({ ...current, prGate, awaitingAgent });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { prGate, awaitingAgent }, node }, version: draft.version }];
    }

    case 'waitOn': {
      const current = requireNode(draft, mutation.nodeId);
      const { projectId, investigationId, nodeId } = mutation.target;
      const awaitingNode = Object.freeze({
        target: Object.freeze({ projectId, investigationId, ...(nodeId !== undefined ? { nodeId } : {}) }),
        reason: mutation.reason,
        requestedAt: timestamp,
        ...(actor ? { requestedBy: actor } : {}),
      });
      const node = Object.freeze({ ...current, awaitingNode });
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [{ type: 'node_updated', payload: { nodeId: node.id, patch: { awaitingNode }, node }, version: draft.version }];
    }

    case 'cancelWait':
    case 'releaseWait': {
      const current = requireNode(draft, mutation.nodeId);
      if (current.awaitingNode === undefined) return [];
      const { awaitingNode: _ended, ...rest } = current;
      const requestedBy = mutation.type === 'releaseWait' ? (mutation.requestedBy ?? actor) : undefined;
      const awaitingAgent =
        mutation.type === 'releaseWait'
          ? placeAppRequest(current, Object.freeze({ ask: mutation.ask, requestedAt: timestamp, ...(requestedBy ? { requestedBy } : {}) }))
          : undefined;
      const node = Object.freeze((awaitingAgent ? { ...rest, awaitingAgent } : rest) as GraphNode);
      assertNodeFields(node);
      draft.nodes[node.id] = node;
      draft.version += 1;
      return [
        {
          type: 'node_updated',
          payload: { nodeId: node.id, patch: awaitingAgent ? { awaitingAgent } : {}, node },
          version: draft.version,
        },
      ];
    }

    case 'sendDrafts': {
      const nodes: GraphNode[] = [];
      const overturned: string[] = [];
      for (const current of Object.values(draft.nodes)) {
        let node = current;
        if (node.awaitingHuman?.response?.draft && node.awaitingHuman.response.overturns) overturned.push(node.id);
        if (node.awaitingAgent?.draft) {
          const { draft: _draft, ...request } = node.awaitingAgent;
          node = Object.freeze({ ...node, awaitingAgent: Object.freeze({ ...request, requestedAt: timestamp }) }) as GraphNode;
        }
        if (node.awaitingHuman?.response?.draft) {
          const { draft: _draft, ...response } = node.awaitingHuman.response;
          const awaitingHuman = Object.freeze({ ...node.awaitingHuman, response: Object.freeze({ ...response, respondedAt: timestamp }) });
          node = Object.freeze({ ...node, awaitingHuman }) as GraphNode;
        }
        if (node === current) continue;
        draft.nodes[node.id] = node;
        nodes.push(node);
      }
      const memos: Memo[] = [];
      for (const current of Object.values(draft.memos)) {
        if (!current.draft || current.resolution) continue;
        const { draft: _draft, ...rest } = current;
        const memo = Object.freeze({ ...rest, createdAt: timestamp });
        draft.memos[memo.id] = memo;
        memos.push(memo);
      }
      if (nodes.length + memos.length === 0) return [];
      draft.version += 1;
      const sent: PendingEvent = { type: 'drafts_sent', payload: { nodes: Object.freeze(nodes), memos: Object.freeze(memos) }, version: draft.version };
      return [sent, ...overturned.flatMap((id) => markDownstreamStale(draft, id, 'node_updated', timestamp))];
    }

    case 'addMemo': {
      const { id, text, createdAt } = mutation.memo;
      const memo: Memo = Object.freeze({
        id,
        text,
        createdAt,
        ...(actor ? { createdBy: actor } : {}),
        ...(mutation.memo.draft ? { draft: true as const } : {}),
      });
      const error = validateMemo(memo);
      if (error) throw error;
      if (Object.hasOwn(draft.memos, id)) {
        throw new DagValidationError('INVALID_MEMO', `Memo ${id} already exists`, { value: id });
      }
      draft.memos[id] = memo;
      draft.version += 1;
      return [{ type: 'memo_added', payload: { memo }, version: draft.version }];
    }

    case 'resolveMemo': {
      const { memoId, resolution } = mutation;
      const current = Object.hasOwn(draft.memos, memoId) ? draft.memos[memoId]! : undefined;
      if (!current) throw new DagValidationError('MEMO_NOT_FOUND', `Memo ${memoId} does not exist`, { value: memoId });
      if (current.resolution) {
        throw new DagValidationError('MEMO_ALREADY_RESOLVED', `Memo ${memoId} is already archived`, { value: memoId });
      }
      const nodeIds = [...new Set(resolution.nodeIds ?? [])];
      for (const nodeId of nodeIds) requireNode(draft, nodeId);
      const note = resolution.note?.trim();
      let memo = current;
      if (resolution.withdrawn) {
        // The user took it back: nothing was done with it, so there is nothing to archive.
        delete draft.memos[memoId];
      } else {
        memo = Object.freeze({
          ...current,
          resolution: Object.freeze({
            nodeIds: Object.freeze(nodeIds),
            ...(note ? { note } : {}),
            resolvedAt: timestamp,
            ...(actor ? { resolvedBy: actor } : {}),
          }),
        });
        draft.memos[memoId] = memo;
      }
      draft.version += 1;
      return [
        {
          type: 'memo_resolved',
          payload: {
            memoId,
            memo,
            nodeIds: Object.freeze(nodeIds),
            ...(note ? { note } : {}),
            ...(resolution.withdrawn ? { withdrawn: true as const } : {}),
          },
          version: draft.version,
        },
      ];
    }
  }
}
