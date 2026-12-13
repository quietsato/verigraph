import { isUploadedImage } from './optionImages.ts';
import {
  CONCLUSION_POLARITIES,
  EDGE_RELATIONS,
  HYPOTHESIS_STATUSES,
  NEXT_ACTION_STATUSES,
  NODE_KINDS,
  STALE_REASONS,
  HUMAN_RESPONSE_OUTCOMES,
  isEvidentialRelation,
  type EdgeRelation,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type NodeKind,
  type NodeReference,
} from './types.ts';
import { RESUME_CLIENTS, RESUME_SESSION_ID_PATTERN, type ActorMeta, type ClientResume } from './workspace.ts';

/**
 * Pure integrity rules for the Hypothesis DAG.
 *
 * Everything here is side-effect free: functions take a graph (and a
 * candidate change) and either return structured errors or throw a typed
 * `DagValidationError`. `GraphStore` runs these before every mutation.
 */

export type DagValidationCode =
  | 'DUPLICATE_NODE_ID'
  | 'NODE_ID_MISMATCH'
  | 'NODE_NOT_FOUND'
  | 'NOT_A_HYPOTHESIS'
  | 'INVALID_NODE_KIND'
  | 'INVALID_STATUS'
  | 'INVALID_PATCH'
  | 'INVALID_REFERENCE'
  | 'INVALID_ACTOR'
  | 'INVALID_STALE'
  | 'INVALID_AWAITING_HUMAN'
  | 'NOT_AWAITING_HUMAN'
  | 'ALREADY_AWAITING_HUMAN'
  | 'ALREADY_ANSWERED'
  | 'PROXY_NOT_ALLOWED'
  | 'NO_PROXY_ANSWER'
  | 'NOT_DISMISSED'
  | 'INVALID_MEMO'
  | 'MEMO_NOT_FOUND'
  | 'MEMO_ALREADY_RESOLVED'
  | 'INVALID_AWAITING_AGENT'
  | 'NOT_ANSWERED'
  | 'ANSWER_CHANGED'
  | 'SETTLE_NOT_ALLOWED'
  | 'INVALID_AWAITING_NODE'
  | 'INVALID_WAIT_TARGET'
  | 'DUPLICATE_EDGE_ID'
  | 'EDGE_ID_MISMATCH'
  | 'EDGE_NOT_FOUND'
  | 'DUPLICATE_EDGE'
  | 'DANGLING_REFERENCE'
  | 'INVALID_RELATION'
  | 'INVALID_EDGE_ENDPOINTS'
  | 'CYCLE_DETECTED';

export interface DagValidationDetails {
  nodeId?: string;
  edgeId?: string;
  source?: string;
  target?: string;
  relation?: string;
  value?: unknown;
}

export class DagValidationError extends Error {
  readonly code: DagValidationCode;
  readonly details: DagValidationDetails;

  constructor(code: DagValidationCode, message: string, details: DagValidationDetails = {}) {
    super(message);
    this.name = 'DagValidationError';
    this.code = code;
    this.details = details;
  }
}

export class CycleDetectedError extends DagValidationError {
  /** Closed node path, e.g. `['H1', 'H2', 'H1']`; a self-loop is `['H1', 'H1']`. */
  readonly cyclePath: string[];

  constructor(cyclePath: string[], details: DagValidationDetails = {}) {
    super('CYCLE_DETECTED', `Cycle detected: ${cyclePath.join(' -> ')}`, details);
    this.name = 'CycleDetectedError';
    this.cyclePath = cyclePath;
  }
}

/**
 * Thrown when a write carries `expectedVersion` and the graph has moved on.
 * Not a `DagValidationError`: the write itself may be valid, it was just
 * based on a stale view of the graph.
 */
export class VersionConflictError extends Error {
  readonly code = 'VERSION_CONFLICT' as const;
  readonly expectedVersion: number;
  readonly currentVersion: number;

  constructor(expectedVersion: number, currentVersion: number) {
    super(`Version conflict: expected graph version ${expectedVersion}, current version is ${currentVersion}`);
    this.name = 'VersionConflictError';
    this.expectedVersion = expectedVersion;
    this.currentVersion = currentVersion;
  }
}

export interface GraphValidationResult {
  valid: boolean;
  errors: DagValidationError[];
}

/** Endpoint kinds of one relation; both `source` and `target` list every kind allowed at that end. */
export interface EdgeEndpointRule {
  source: readonly NodeKind[];
  target: readonly NodeKind[];
}

/** Allowed endpoint kinds per relation, in stored (semantic) direction. */
export const EDGE_ENDPOINT_RULES: Readonly<Record<EdgeRelation, EdgeEndpointRule>> = {
  suggests: { source: ['objective', 'symptom'], target: ['hypothesis'] },
  derives: { source: ['hypothesis'], target: ['hypothesis'] },
  supports: { source: ['evidence'], target: ['hypothesis', 'next_action'] },
  refutes: { source: ['evidence'], target: ['hypothesis', 'next_action'] },
  concludes: { source: ['hypothesis'], target: ['conclusion'] },
  informs: { source: ['conclusion'], target: ['decision'] },
  proposes: { source: ['conclusion', 'decision', 'hypothesis'], target: ['next_action'] },
};

// ── Cycle detection ──────────────────────────────────────────────────────

/**
 * `semantic` follows stored `source -> target`. `flow` mirrors
 * `src/graph/direction.ts`, which draws evidential edges as
 * `hypothesis -> evidence`.
 */
export type CycleProjection = 'semantic' | 'flow';

type EdgeLike = Pick<GraphEdge, 'source' | 'target' | 'relation'>;

function project(edge: EdgeLike, projection: CycleProjection): [from: string, to: string] {
  return projection === 'flow' && isEvidentialRelation(edge.relation)
    ? [edge.target, edge.source]
    : [edge.source, edge.target];
}

function buildAdjacency(edges: Iterable<EdgeLike>, projection: CycleProjection): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const [from, to] = project(edge, projection);
    const list = adjacency.get(from);
    if (list) list.push(to);
    else adjacency.set(from, [to]);
  }
  return adjacency;
}

/** Returns a closed cycle path (first node repeated at the end), or null. */
export function findCycle(graph: HypothesisGraph, projection: CycleProjection = 'semantic'): string[] | null {
  const adjacency = buildAdjacency(Object.values(graph.edges), projection);
  const onStack = new Set<string>();
  const done = new Set<string>();
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    onStack.add(id);
    stack.push(id);
    for (const next of adjacency.get(id) ?? []) {
      if (onStack.has(next)) return [...stack.slice(stack.indexOf(next)), next];
      if (!done.has(next)) {
        const cycle = visit(next);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    onStack.delete(id);
    done.add(id);
    return null;
  };

  for (const id of new Set([...Object.keys(graph.nodes), ...adjacency.keys()])) {
    if (done.has(id)) continue;
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

/** Shortest path `from -> ... -> to` (BFS), or null. */
function findPath(adjacency: Map<string, string[]>, from: string, to: string): string[] | null {
  const parent = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i]!;
    if (id === to) {
      const path: string[] = [];
      for (let cur: string | null = id; cur !== null; cur = parent.get(cur) ?? null) path.unshift(cur);
      return path;
    }
    for (const next of adjacency.get(id) ?? []) {
      if (!parent.has(next)) {
        parent.set(next, id);
        queue.push(next);
      }
    }
  }
  return null;
}

/**
 * Would adding `source -> target` close a cycle? Detects self-loops and
 * indirect cycles on the stored direction. When `relation` is given, the
 * flow projection used for rendering is checked as well.
 *
 * Returns the closed cycle path, e.g. `['H1', 'H2', 'H1']` for adding
 * `H1 -> H2` while `H2 -> H1` exists.
 */
export function wouldCreateCycle(
  graph: HypothesisGraph,
  source: string,
  target: string,
  relation?: EdgeRelation,
): string[] | null {
  if (source === target) return [source, source];
  const edges = Object.values(graph.edges);
  const candidates: Array<[CycleProjection, string, string]> = [['semantic', source, target]];
  if (relation) {
    const [from, to] = project({ source, target, relation }, 'flow');
    candidates.push(['flow', from, to]);
  }
  for (const [projection, from, to] of candidates) {
    const back = findPath(buildAdjacency(edges, projection), to, from);
    if (back) return [from, ...back];
  }
  return null;
}

// ── Downstream traversal ─────────────────────────────────────────────────

/**
 * Every node reachable from `startIds` along stored `source -> target`
 * edges of any relation, in BFS order. `startIds` themselves are excluded,
 * and the result is deduplicated. Neighbours are visited in edge insertion
 * order, so the result is deterministic for a given graph.
 */
export function getDownstreamNodeIds(graph: HypothesisGraph, startIds: readonly string[]): string[] {
  const adjacency = buildAdjacency(Object.values(graph.edges), 'semantic');
  const starts = new Set(startIds);
  const visited = new Set(startIds);
  const queue = [...starts];
  const result: string[] = [];
  for (let i = 0; i < queue.length; i += 1) {
    for (const next of adjacency.get(queue[i]!) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
      result.push(next);
    }
  }
  return result;
}

// ── Node rules ───────────────────────────────────────────────────────────

/** Checks an optional `NodeStaleInfo`; returns null when absent or well-formed. */
export function validateStale(stale: unknown, nodeId?: string): DagValidationError | null {
  if (stale === undefined) return null;
  const on = nodeId ? ` on ${nodeId}` : '';
  const fail = (message: string, value: unknown) =>
    new DagValidationError('INVALID_STALE', `${message}${on}`, { nodeId, value });
  if (typeof stale !== 'object' || stale === null || Array.isArray(stale)) {
    return fail('stale must be an object with fromNodeIds, reason and markedAt', stale);
  }
  const { fromNodeIds, reason, markedAt } = stale as Record<string, unknown>;
  if (
    !Array.isArray(fromNodeIds) ||
    fromNodeIds.length === 0 ||
    !fromNodeIds.every((id) => typeof id === 'string' && id.length > 0)
  ) {
    return fail('stale.fromNodeIds must be a non-empty array of node ids', fromNodeIds);
  }
  if (!(STALE_REASONS as readonly unknown[]).includes(reason)) {
    return fail(`stale.reason must be one of ${STALE_REASONS.join(', ')}`, reason);
  }
  if (typeof markedAt !== 'string') return fail('stale.markedAt must be a timestamp string', markedAt);
  return null;
}

/** Checks an optional `AwaitingHumanInfo`; returns null when absent or well-formed. */
export function validateAwaitingAgent(awaiting: unknown, nodeId?: string): DagValidationError | null {
  if (awaiting === undefined) return null;
  const on = nodeId ? ` on ${nodeId}` : '';
  const fail = (message: string, value: unknown) =>
    new DagValidationError('INVALID_AWAITING_AGENT', `${message}${on}`, { nodeId, value });
  if (typeof awaiting !== 'object' || awaiting === null || Array.isArray(awaiting)) {
    return fail('awaitingAgent must be an object with ask and requestedAt', awaiting);
  }
  const { ask, requestedAt, requestedBy, draft, origin, answer, held } = awaiting as Record<string, unknown>;
  if (typeof ask !== 'string' || ask.trim().length === 0) return fail('awaitingAgent.ask must be a non-blank string', ask);
  if (typeof requestedAt !== 'string') return fail('awaitingAgent.requestedAt must be a timestamp string', requestedAt);
  if (draft !== undefined && draft !== true) return fail('awaitingAgent.draft must be true when present', draft);
  if (origin !== undefined && origin !== 'human') return fail("awaitingAgent.origin must be 'human' when present", origin);
  if (held !== undefined) {
    const h = held as Record<string, unknown> | null;
    if (origin !== 'human' || typeof h !== 'object' || h === null || typeof h.ask !== 'string' || h.ask.trim().length === 0 || typeof h.requestedAt !== 'string') {
      return fail('awaitingAgent.held must have a non-blank ask and requestedAt, on a question the user asked', held);
    }
    const by = validateActor(h.requestedBy, 'awaitingAgent.held.requestedBy', nodeId ? { nodeId } : {});
    if (by) return by;
  }
  if (answer !== undefined) {
    const a = answer as Record<string, unknown> | null;
    if (origin !== 'human' || typeof a !== 'object' || a === null || typeof a.summary !== 'string' || !Array.isArray(a.nodeIds) || typeof a.answeredAt !== 'string') {
      return fail('awaitingAgent.answer must have summary, nodeIds and answeredAt, on a request the user asked', answer);
    }
    if (a.withWrite !== undefined && a.withWrite !== true) return fail('awaitingAgent.answer.withWrite must be true when present', a.withWrite);
    const by = validateActor(a.answeredBy, 'awaitingAgent.answer.answeredBy', nodeId ? { nodeId } : {});
    if (by) return by;
  }
  return validateActor(requestedBy, 'awaitingAgent.requestedBy', nodeId ? { nodeId } : {});
}

/** Checks an optional `AwaitingNodeInfo`; returns null when absent or well-formed. */
export function validateAwaitingNode(awaiting: unknown, nodeId?: string): DagValidationError | null {
  if (awaiting === undefined) return null;
  const on = nodeId ? ` on ${nodeId}` : '';
  const fail = (message: string, value: unknown) =>
    new DagValidationError('INVALID_AWAITING_NODE', `${message}${on}`, { nodeId, value });
  if (typeof awaiting !== 'object' || awaiting === null || Array.isArray(awaiting)) {
    return fail('awaitingNode must be an object with target, reason and requestedAt', awaiting);
  }
  const { target, reason, requestedAt, requestedBy } = awaiting as Record<string, unknown>;
  const t = target as Record<string, unknown> | null;
  if (
    typeof t !== 'object' ||
    t === null ||
    typeof t.projectId !== 'string' ||
    typeof t.investigationId !== 'string' ||
    (t.nodeId !== undefined && (typeof t.nodeId !== 'string' || t.nodeId.length === 0))
  ) {
    return fail('awaitingNode.target must have projectId, investigationId and an optional nodeId', target);
  }
  if (typeof reason !== 'string' || reason.trim().length === 0) return fail('awaitingNode.reason must be a non-blank string', reason);
  if (typeof requestedAt !== 'string') return fail('awaitingNode.requestedAt must be a timestamp string', requestedAt);
  return validateActor(requestedBy, 'awaitingNode.requestedBy', nodeId ? { nodeId } : {});
}

export function validateAwaitingHuman(awaiting: unknown, nodeId?: string): DagValidationError | null {
  if (awaiting === undefined) return null;
  const on = nodeId ? ` on ${nodeId}` : '';
  const fail = (message: string, value: unknown) =>
    new DagValidationError('INVALID_AWAITING_HUMAN', `${message}${on}`, { nodeId, value });
  if (typeof awaiting !== 'object' || awaiting === null || Array.isArray(awaiting)) {
    return fail('awaitingHuman must be an object with ask and requestedAt', awaiting);
  }
  const { ask, options, multiSelect, requestedAt, requestedBy, response } = awaiting as Record<string, unknown>;
  if (typeof ask !== 'string' || ask.trim().length === 0) return fail('awaitingHuman.ask must be a non-blank string', ask);
  if (options !== undefined) {
    if (
      !Array.isArray(options) ||
      options.length === 0 ||
      options.length > MAX_HUMAN_OPTIONS ||
      !options.every((o) => typeof o === 'string' && o.trim().length > 0 && o.length <= MAX_HUMAN_OPTION_LENGTH) ||
      new Set(options).size !== options.length
    ) {
      return fail(
        `awaitingHuman.options must be 1-${MAX_HUMAN_OPTIONS} distinct non-blank strings of at most ${MAX_HUMAN_OPTION_LENGTH} characters`,
        options,
      );
    }
  }
  if (multiSelect !== undefined && (multiSelect !== true || options === undefined)) {
    return fail('awaitingHuman.multiSelect must be true and come with options', multiSelect);
  }
  if (typeof requestedAt !== 'string') return fail('awaitingHuman.requestedAt must be a timestamp string', requestedAt);
  const actorDetails = nodeId ? { nodeId } : {};
  const requesterError = validateActor(requestedBy, 'awaitingHuman.requestedBy', actorDetails);
  if (requesterError) return requesterError;
  if (response === undefined) return null;
  if (typeof response !== 'object' || response === null || Array.isArray(response)) {
    return fail('awaitingHuman.response must be an object with outcome and respondedAt', response);
  }
  const { outcome, text, option, options: picked, respondedAt, respondedBy, proxy, overturns } = response as Record<string, unknown>;
  if (overturns !== undefined && (typeof overturns !== 'object' || overturns === null || !('proxy' in overturns))) {
    return fail('awaitingHuman.response.overturns must be a proxy answer', overturns);
  }
  if (proxy !== undefined) {
    const { basis, reason, kept } = (typeof proxy === 'object' && proxy !== null ? proxy : {}) as Record<string, unknown>;
    if (kept !== undefined && typeof (kept as { at?: unknown } | null)?.at !== 'string') {
      return fail('awaitingHuman.response.proxy.kept must have a timestamp', kept);
    }
    if (
      !Array.isArray(basis) ||
      basis.length === 0 ||
      !basis.every((id) => typeof id === 'string' && id.length > 0) ||
      typeof reason !== 'string' ||
      reason.trim().length === 0
    ) {
      return fail('awaitingHuman.response.proxy must have basis (node ids) and a non-blank reason', proxy);
    }
  }
  if (!(HUMAN_RESPONSE_OUTCOMES as readonly unknown[]).includes(outcome)) {
    return fail(`awaitingHuman.response.outcome must be one of ${HUMAN_RESPONSE_OUTCOMES.join(', ')}`, outcome);
  }
  if (text !== undefined && typeof text !== 'string') return fail('awaitingHuman.response.text must be a string', text);
  if (option !== undefined && !(Array.isArray(options) && options.includes(option))) {
    return fail('awaitingHuman.response.option must be one of awaitingHuman.options', option);
  }
  if (
    picked !== undefined &&
    (option !== undefined ||
      !Array.isArray(picked) ||
      picked.length < 2 ||
      new Set(picked).size !== picked.length ||
      !picked.every((p) => Array.isArray(options) && options.includes(p)))
  ) {
    return fail('awaitingHuman.response.options must be two or more distinct awaitingHuman.options, without option', picked);
  }
  if (typeof respondedAt !== 'string') return fail('awaitingHuman.response.respondedAt must be a timestamp string', respondedAt);
  return validateActor(respondedBy, 'awaitingHuman.response.respondedBy', actorDetails);
}

/** Choices are buttons in the inspector, so keep them few and short. */
export const MAX_HUMAN_OPTIONS = 10;
export const MAX_HUMAN_OPTION_LENGTH = 200;

/** True for an absolute `http:` / `https:` URL with a host. */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0;
}

/**
 * Checks a node's `references`: an array of `{ title, url }` where `title` is
 * non-blank and `url` is `http:` / `https:`. Other schemes such as
 * `javascript:` or `data:` are rejected because the UI turns them into links.
 */
export function validateReferences(references: unknown, nodeId?: string, allowUpload = false): DagValidationError[] {
  if (references === undefined) return [];
  const on = nodeId ? ` on ${nodeId}` : '';
  const fail = (message: string, value: unknown) =>
    new DagValidationError('INVALID_REFERENCE', `${message}${on}`, { nodeId, value });
  if (!Array.isArray(references)) return [fail('references must be an array', references)];

  const errors: DagValidationError[] = [];
  references.forEach((ref: unknown, i) => {
    const at = `references[${i}]`;
    if (typeof ref !== 'object' || ref === null || Array.isArray(ref)) {
      errors.push(fail(`${at} must be an object with title and url`, ref));
      return;
    }
    const { title, url } = ref as Partial<Record<keyof NodeReference, unknown>>;
    if (typeof title !== 'string' || title.trim().length === 0) {
      errors.push(fail(`${at}.title must be a non-empty string`, title));
    }
    if (!isHttpUrl(url) && !(allowUpload && isUploadedImage(url))) {
      errors.push(fail(`${at}.url must be an http(s) URL (got ${JSON.stringify(url)})`, url));
    }
  });
  return errors;
}

/**
 * Checks an optional `ActorMeta`: an object whose `sessionId` is a non-blank
 * string and whose `label`, when present, is a string. `field` names the
 * property in error messages (e.g. `createdBy`).
 */
export function validateActor(
  actor: unknown,
  field = 'actor',
  details: DagValidationDetails = {},
): DagValidationError | null {
  if (actor === undefined) return null;
  const at = details.nodeId ?? details.edgeId;
  const on = at ? ` on ${at}` : '';
  if (typeof actor !== 'object' || actor === null || Array.isArray(actor)) {
    return new DagValidationError('INVALID_ACTOR', `${field} must be an object with a sessionId${on}`, {
      ...details,
      value: actor,
    });
  }
  const { sessionId, label, kind } = actor as Partial<Record<keyof ActorMeta, unknown>>;
  if (kind !== undefined && kind !== 'human') {
    return new DagValidationError('INVALID_ACTOR', `${field}.kind must be "human" when set${on}`, { ...details, value: kind });
  }
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
    return new DagValidationError('INVALID_ACTOR', `${field}.sessionId must be a non-empty string${on}`, {
      ...details,
      value: sessionId,
    });
  }
  if (label !== undefined && typeof label !== 'string') {
    return new DagValidationError('INVALID_ACTOR', `${field}.label must be a string${on}`, { ...details, value: label });
  }
  const { resume } = actor as ActorMeta;
  if (resume !== undefined && !isValidResume(resume)) {
    return new DagValidationError(
      'INVALID_ACTOR',
      `${field}.resume must be { client: ${RESUME_CLIENTS.join(' | ')}, sessionId, cwd? }${on}`,
      { ...details, value: resume },
    );
  }
  return null;
}

function isValidResume(resume: unknown): boolean {
  if (typeof resume !== 'object' || resume === null || Array.isArray(resume)) return false;
  const { client, sessionId, cwd } = resume as Partial<Record<keyof ClientResume, unknown>>;
  return (
    (RESUME_CLIENTS as readonly unknown[]).includes(client) &&
    typeof sessionId === 'string' &&
    RESUME_SESSION_ID_PATTERN.test(sessionId) &&
    (cwd === undefined || (typeof cwd === 'string' && cwd.trim().length > 0 && !/[\u0000-\u001f]/.test(cwd)))
  );
}

/** Field-level checks that do not depend on the rest of the graph. */
export function validateNode(node: GraphNode): DagValidationError[] {
  const errors: DagValidationError[] = [];
  if (!(NODE_KINDS as readonly string[]).includes(node.kind)) {
    errors.push(
      new DagValidationError('INVALID_NODE_KIND', `Unknown node kind "${String(node.kind)}" on ${node.id}`, {
        nodeId: node.id,
        value: node.kind,
      }),
    );
    return errors;
  }
  for (const field of ['summary', 'detail'] as const) {
    const value: unknown = node[field];
    if (value !== undefined && typeof value !== 'string') {
      errors.push(
        new DagValidationError('INVALID_PATCH', `${field} must be a string on ${node.id}`, { nodeId: node.id, value }),
      );
    }
  }
  errors.push(...validateReferences(node.references, node.id));
  for (const field of ['createdBy', 'updatedBy'] as const) {
    const actorError = validateActor(node[field], field, { nodeId: node.id });
    if (actorError) errors.push(actorError);
  }
  const staleError = validateStale(node.stale, node.id);
  if (staleError) errors.push(staleError);
  const awaitingError = validateAwaitingHuman(node.awaitingHuman, node.id);
  if (awaitingError) errors.push(awaitingError);
  const agentError = validateAwaitingAgent(node.awaitingAgent, node.id);
  if (agentError) errors.push(agentError);
  if (node.prGate !== undefined) {
    const { commit, decision, claims } = (typeof node.prGate === 'object' && node.prGate !== null ? node.prGate : {}) as Record<string, unknown>;
    if (typeof commit !== 'string' || !/^[0-9a-f]{7,40}$/.test(commit) || (decision !== 'pass' && decision !== 'stop') || !Array.isArray(claims)) {
      errors.push(new DagValidationError('INVALID_PATCH', `prGate on ${node.id} needs a commit hash, a decision and the claims`, { nodeId: node.id, value: node.prGate }));
    }
  }
  const waitError = validateAwaitingNode(node.awaitingNode, node.id);
  if (waitError) errors.push(waitError);
  if (node.kind === 'hypothesis') {
    if (!(HYPOTHESIS_STATUSES as readonly string[]).includes(node.status)) {
      errors.push(
        new DagValidationError('INVALID_STATUS', `Unknown hypothesis status "${String(node.status)}" on ${node.id}`, {
          nodeId: node.id,
          value: node.status,
        }),
      );
    }
    const risk: unknown = node.risk;
    if (risk !== undefined && typeof risk !== 'boolean') {
      errors.push(
        new DagValidationError('INVALID_PATCH', `risk must be a boolean on ${node.id}`, { nodeId: node.id, value: risk }),
      );
    }
  }
  if (node.kind === 'objective') {
    const doneWhen: unknown = node.doneWhen;
    if (doneWhen !== undefined && typeof doneWhen !== 'string') {
      errors.push(
        new DagValidationError('INVALID_PATCH', `doneWhen must be a string on ${node.id}`, { nodeId: node.id, value: doneWhen }),
      );
    }
    const constraints: unknown = node.constraints;
    if (
      constraints !== undefined &&
      !(Array.isArray(constraints) && constraints.every((c) => typeof c === 'string' && c.trim().length > 0))
    ) {
      errors.push(
        new DagValidationError('INVALID_PATCH', `constraints must be an array of non-empty strings on ${node.id}`, {
          nodeId: node.id,
          value: constraints,
        }),
      );
    }
  }
  if (node.kind === 'evidence') {
    const { retracted, retractedReason, retractedAt } = node as {
      retracted?: unknown;
      retractedReason?: unknown;
      retractedAt?: unknown;
    };
    if (retracted !== undefined && typeof retracted !== 'boolean') {
      errors.push(
        new DagValidationError('INVALID_PATCH', `retracted must be a boolean on ${node.id}`, { nodeId: node.id, value: retracted }),
      );
    }
    if (retractedReason !== undefined && typeof retractedReason !== 'string') {
      errors.push(
        new DagValidationError('INVALID_PATCH', `retractedReason must be a string on ${node.id}`, {
          nodeId: node.id,
          value: retractedReason,
        }),
      );
    }
    if (retractedAt !== undefined && (typeof retractedAt !== 'string' || Number.isNaN(Date.parse(retractedAt)))) {
      errors.push(
        new DagValidationError('INVALID_PATCH', `retractedAt must be an ISO time on ${node.id}`, { nodeId: node.id, value: retractedAt }),
      );
    }
    if (retracted !== true && (retractedReason !== undefined || retractedAt !== undefined)) {
      errors.push(
        new DagValidationError('INVALID_PATCH', `retractedReason and retractedAt need retracted: true on ${node.id}`, {
          nodeId: node.id,
        }),
      );
    }
  }
  if (node.kind === 'decision') {
    const nonempty = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
    const review = node.comparison?.phase === 'review';
    const invalidOutcome = review
      ? [node.decider, node.decidedAt, node.deciderName, node.delegation, node.tradeoff, node.alternatives, node.deferred]
          .some(value => value !== undefined)
      : !['human', 'ai', 'unknown'].includes(node.decider ?? '') || !nonempty(node.tradeoff) ||
        (node.decider === 'ai' && !nonempty(node.delegation)) ||
        (node.decidedAt !== undefined && (!nonempty(node.decidedAt) || !Number.isFinite(Date.parse(node.decidedAt))));
    if (invalidOutcome || ![node.summary, node.priority].every(nonempty) ||
        !Number.isSafeInteger(node.basisVersion) || node.basisVersion < 0 ||
        !Array.isArray(node.basis) || !node.basis.length ||
        !node.basis.every(b => b && nonempty(b.id) && nonempty(b.title) && nonempty(b.updatedAt)
          && (b.summary === undefined || typeof b.summary === 'string')) ||
        new Set(node.basis.map(b => b.id)).size !== node.basis.length ||
        [node.deciderName, node.delegation, node.alternatives, node.deferred, node.revisit, node.replaces]
          .some(s => s !== undefined && !nonempty(s))) {
      errors.push(new DagValidationError('INVALID_PATCH', review ? 'An open comparison needs a reason, priority and conclusions. Omit decision outcomes.'
        : 'Invalid decision. Include reason, priority, tradeoff, conclusions and delegation for AI.', { nodeId: node.id }));
    } else if (node.comparison !== undefined && !validComparison(node)) {
      errors.push(new DagValidationError('INVALID_PATCH', 'Invalid comparison. Check unique option IDs, criteria, linked conclusions and statuses for this phase.', { nodeId: node.id }));
    }
  }
  if (node.kind === 'conclusion' && node.polarity !== undefined) {
    if (!(CONCLUSION_POLARITIES as readonly string[]).includes(node.polarity)) {
      errors.push(
        new DagValidationError('INVALID_PATCH', `Unknown conclusion polarity "${String(node.polarity)}" on ${node.id}`, {
          nodeId: node.id,
          value: node.polarity,
        }),
      );
    }
  }
  if (node.kind === 'next_action' && node.status !== undefined) {
    if (!(NEXT_ACTION_STATUSES as readonly string[]).includes(node.status)) {
      errors.push(
        new DagValidationError('INVALID_STATUS', `Unknown next action status "${String(node.status)}" on ${node.id}`, {
          nodeId: node.id,
          value: node.status,
        }),
      );
    }
  }
  return errors;
}

export function assertValidNodeAddition(graph: HypothesisGraph, node: GraphNode): void {
  if (Object.hasOwn(graph.nodes, node.id)) {
    throw new DagValidationError('DUPLICATE_NODE_ID', `Node ${node.id} already exists`, { nodeId: node.id });
  }
  const [first] = validateNode(node);
  if (first) throw first;
  if (node.kind === 'decision') {
    if (node.basisVersion !== graph.version || node.basis.some(b => {
      const source = graph.nodes[b.id];
      return source?.kind !== 'conclusion' || source.updatedAt !== b.updatedAt ||
        source.title !== b.title || source.summary !== b.summary;
    })) {
      throw new DagValidationError('INVALID_PATCH', 'Decision needs current conclusion references.', { nodeId: node.id });
    }
    const prior = node.replaces ? graph.nodes[node.replaces] : undefined;
    if (node.comparison?.phase === 'review' && prior?.kind === 'decision' && prior.comparison?.phase !== 'review') {
      throw new DagValidationError('INVALID_PATCH', 'An open comparison cannot supersede a decision.', { nodeId: node.id });
    }
    if (node.replaces && (graph.nodes[node.replaces]?.kind !== 'decision' ||
        Object.values(graph.nodes).some(n => n.kind === 'decision' && n.replaces === node.replaces))) {
      throw new DagValidationError('INVALID_PATCH', 'Replace the latest decision in the chain.', { nodeId: node.id });
    }
  }
}

// ── Edge rules ───────────────────────────────────────────────────────────

function validateEdgeShape(
  nodes: HypothesisGraph['nodes'],
  edge: GraphEdge,
): { errors: DagValidationError[]; resolvable: boolean } {
  const details: DagValidationDetails = {
    edgeId: edge.id,
    source: edge.source,
    target: edge.target,
    relation: edge.relation,
  };
  if (!(EDGE_RELATIONS as readonly string[]).includes(edge.relation)) {
    return {
      errors: [new DagValidationError('INVALID_RELATION', `Unknown relation "${String(edge.relation)}" on ${edge.id}`, details)],
      resolvable: false,
    };
  }

  const errors: DagValidationError[] = [];
  const actorError = validateActor(edge.createdBy, 'createdBy', details);
  if (actorError) errors.push(actorError);
  const sourceNode = nodes[edge.source];
  const targetNode = nodes[edge.target];
  for (const [end, id, node] of [
    ['source', edge.source, sourceNode],
    ['target', edge.target, targetNode],
  ] as const) {
    if (!node) {
      errors.push(
        new DagValidationError('DANGLING_REFERENCE', `Edge ${edge.id} ${end} ${id} does not exist`, {
          ...details,
          nodeId: id,
        }),
      );
    }
  }
  if (!sourceNode || !targetNode) return { errors, resolvable: false };

  if (sourceNode.kind === 'decision' && sourceNode.comparison?.phase === 'review' && edge.relation === 'proposes') {
    errors.push(new DagValidationError('INVALID_EDGE_ENDPOINTS', 'An open comparison cannot authorize an action.', details));
  }
  const rule = EDGE_ENDPOINT_RULES[edge.relation];
  if (!rule.source.includes(sourceNode.kind) || !rule.target.includes(targetNode.kind)) {
    errors.push(
      new DagValidationError(
        'INVALID_EDGE_ENDPOINTS',
        `"${edge.relation}" must connect ${rule.source.join(' | ')} -> ${rule.target.join(' | ')}, ` +
          `got ${sourceNode.kind} ${edge.source} -> ${targetNode.kind} ${edge.target}`,
        details,
      ),
    );
  }
  return { errors, resolvable: true };
}

function semanticKey(edge: EdgeLike): string {
  return `${edge.source}\u0000${edge.target}\u0000${edge.relation}`;
}

/** All reasons `edge` cannot be added to `graph`; empty when it is valid. */
export function validateEdgeAddition(graph: HypothesisGraph, edge: GraphEdge): DagValidationError[] {
  const details: DagValidationDetails = {
    edgeId: edge.id,
    source: edge.source,
    target: edge.target,
    relation: edge.relation,
  };
  const errors: DagValidationError[] = [];
  if (Object.hasOwn(graph.edges, edge.id)) {
    errors.push(new DagValidationError('DUPLICATE_EDGE_ID', `Edge ${edge.id} already exists`, details));
  }

  const shape = validateEdgeShape(graph.nodes, edge);
  errors.push(...shape.errors);
  if (!shape.resolvable) return errors;

  const key = semanticKey(edge);
  const twin = Object.values(graph.edges).find((e) => semanticKey(e) === key);
  if (twin) {
    errors.push(
      new DagValidationError(
        'DUPLICATE_EDGE',
        `${edge.source} --${edge.relation}--> ${edge.target} already exists as ${twin.id}`,
        details,
      ),
    );
  }

  const cycle = wouldCreateCycle(graph, edge.source, edge.target, edge.relation);
  if (cycle) errors.push(new CycleDetectedError(cycle, details));
  return errors;
}

export function assertValidEdgeAddition(graph: HypothesisGraph, edge: GraphEdge): void {
  const [first] = validateEdgeAddition(graph, edge);
  if (first) throw first;
}

// ── Whole-graph validation ──────────────────────────────────────────────

export function validateGraph(graph: HypothesisGraph): GraphValidationResult {
  const errors: DagValidationError[] = [];

  const seenNodeIds = new Set<string>();
  for (const [key, node] of Object.entries(graph.nodes)) {
    if (key !== node.id) {
      errors.push(
        new DagValidationError('NODE_ID_MISMATCH', `Node stored under "${key}" has id "${node.id}"`, {
          nodeId: node.id,
          value: key,
        }),
      );
    }
    if (seenNodeIds.has(node.id)) {
      errors.push(new DagValidationError('DUPLICATE_NODE_ID', `Node id ${node.id} appears more than once`, { nodeId: node.id }));
    }
    seenNodeIds.add(node.id);
    errors.push(...validateNode(node));
  }

  const seenEdgeIds = new Set<string>();
  const seenSemantic = new Map<string, string>();
  for (const [key, edge] of Object.entries(graph.edges)) {
    const details: DagValidationDetails = {
      edgeId: edge.id,
      source: edge.source,
      target: edge.target,
      relation: edge.relation,
    };
    if (key !== edge.id) {
      errors.push(
        new DagValidationError('EDGE_ID_MISMATCH', `Edge stored under "${key}" has id "${edge.id}"`, { ...details, value: key }),
      );
    }
    if (seenEdgeIds.has(edge.id)) {
      errors.push(new DagValidationError('DUPLICATE_EDGE_ID', `Edge id ${edge.id} appears more than once`, details));
    }
    seenEdgeIds.add(edge.id);

    errors.push(...validateEdgeShape(graph.nodes, edge).errors);

    const semantic = semanticKey(edge);
    const twin = seenSemantic.get(semantic);
    if (twin !== undefined) {
      errors.push(
        new DagValidationError(
          'DUPLICATE_EDGE',
          `${edge.source} --${edge.relation}--> ${edge.target} is duplicated by ${twin} and ${edge.id}`,
          details,
        ),
      );
    } else {
      seenSemantic.set(semantic, edge.id);
    }
  }

  // A restored choice may outlive a revision of its conclusions. Check IDs, not current text.
  const replaced = new Set<string>();
  const inputs = new Map<string, Set<string>>();
  for (const edge of Object.values(graph.edges)) {
    if (edge.relation !== 'informs') continue;
    const ids = inputs.get(edge.target) ?? new Set<string>();
    ids.add(edge.source);
    inputs.set(edge.target, ids);
  }
  for (const d of Object.values(graph.nodes)) {
    if (d.kind !== 'decision') continue;
    const ids = inputs.get(d.id);
    if (d.basisVersion >= graph.version || !Array.isArray(d.basis) || ids?.size !== d.basis.length ||
        d.basis.some(b => !b || !ids.has(b.id))) {
      errors.push(new DagValidationError('INVALID_PATCH', 'Decision inputs do not match the recorded basis.', { nodeId: d.id }));
    }
    if (!d.replaces) continue;
    const prior = graph.nodes[d.replaces];
    if (prior?.kind !== 'decision' || prior.basisVersion >= d.basisVersion || (d.comparison?.phase === 'review' && prior.comparison?.phase !== 'review') || replaced.has(d.replaces)) {
      errors.push(new DagValidationError('INVALID_PATCH', 'Invalid decision history.', { nodeId: d.id }));
    }
    replaced.add(d.replaces);
  }

  const cycle = findCycle(graph, 'semantic') ?? findCycle(graph, 'flow');
  if (cycle) errors.push(new CycleDetectedError(cycle));

  if (graph.memos !== undefined) {
    if (typeof graph.memos !== 'object' || graph.memos === null || Array.isArray(graph.memos)) {
      errors.push(new DagValidationError('INVALID_MEMO', 'memos must be an object keyed by memo id', { value: graph.memos }));
    } else {
      for (const [key, memo] of Object.entries(graph.memos)) {
        const error = validateMemo(memo, key);
        if (error) errors.push(error);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Checks one stored memo; returns null when it is well-formed and stored under its own id. */
export function validateMemo(memo: unknown, key?: string): DagValidationError | null {
  const fail = (message: string, value: unknown) => new DagValidationError('INVALID_MEMO', message, { value });
  if (typeof memo !== 'object' || memo === null || Array.isArray(memo)) return fail(`memo ${key ?? ''} must be an object`, memo);
  const { id, text, createdAt, createdBy, resolution, draft } = memo as Record<string, unknown>;
  if (typeof id !== 'string' || id.trim().length === 0) return fail('memo.id must be a non-empty string', id);
  if (key !== undefined && key !== id) return fail(`Memo stored under "${key}" has id "${id}"`, key);
  if (typeof text !== 'string' || text.trim().length === 0) return fail(`memo.text must be a non-blank string on ${id}`, text);
  if (typeof createdAt !== 'string') return fail(`memo.createdAt must be a timestamp string on ${id}`, createdAt);
  if (draft !== undefined && draft !== true) return fail(`memo.draft must be true when present on ${id}`, draft);
  if (resolution !== undefined) {
    if (typeof resolution !== 'object' || resolution === null || Array.isArray(resolution)) {
      return fail(`memo.resolution must be an object on ${id}`, resolution);
    }
    const { nodeIds, note, resolvedAt, resolvedBy } = resolution as Record<string, unknown>;
    if (!Array.isArray(nodeIds) || nodeIds.some((n) => typeof n !== 'string')) {
      return fail(`memo.resolution.nodeIds must be an array of node ids on ${id}`, nodeIds);
    }
    if (note !== undefined && typeof note !== 'string') return fail(`memo.resolution.note must be a string on ${id}`, note);
    if (typeof resolvedAt !== 'string') return fail(`memo.resolution.resolvedAt must be a timestamp string on ${id}`, resolvedAt);
    const resolvedByError = validateActor(resolvedBy, 'memo.resolution.resolvedBy');
    if (resolvedByError) return resolvedByError;
  }
  return validateActor(createdBy, 'memo.createdBy');
}

export function assertValidGraph(graph: HypothesisGraph): void {
  const [first] = validateGraph(graph).errors;
  if (first) throw first;
}

function validComparison(node: import('./types.ts').DecisionNode): boolean {
  const c = node.comparison;
  const text = (v: unknown) => typeof v === 'string' && !!v.trim();
  if (!c || !['review', 'decided'].includes(c.phase) || !text(c.question) ||
      !Array.isArray(c.criteria) ||
      !c.criteria.length || !c.criteria.every(text) || new Set(c.criteria).size !== c.criteria.length ||
      !Array.isArray(c.options) || !c.options.length) return false;
  const allowed = c.phase === 'review' ? ['recommended', 'considering'] : ['selected', 'rejected', 'deferred'];
  const linked = new Set(node.basis.map(b => b.id));
  const ids = new Set<string>();
  let preferred = 0;
  for (const option of c.options) {
    if (!option || !text(option.id) || ids.has(option.id) || !text(option.title) || !text(option.reason) ||
        (option.summary !== undefined && !text(option.summary)) ||
        validateReferences(option.references, node.id, true).length > 0 ||
        (option.previewUrl !== undefined && !isHttpUrl(option.previewUrl) && !isUploadedImage(option.previewUrl)) ||
        !allowed.includes(option.status) || (option.revisit !== undefined && !text(option.revisit)) ||
        !Array.isArray(option.assessments)) return false;
    ids.add(option.id);
    if (option.status === allowed[0]) preferred++;
    const seen = new Set<string>();
    for (const a of option.assessments) {
      if (!a || !c.criteria.includes(a.criterion) || seen.has(a.criterion) || !text(a.text)) return false;
      if (a.basis !== undefined && (!Array.isArray(a.basis) || new Set(a.basis).size !== a.basis.length ||
          !a.basis.every((id: string) => linked.has(id)))) return false;
      seen.add(a.criterion);
    }
  }
  return c.phase === 'review' ? preferred <= 1 : preferred === 1;
}
