import { afterEach, describe, expect, it } from 'vitest';
import { exportGraphToMarkdown } from '../../src/domain/exportMarkdown.ts';
import { GraphStore } from '../../src/domain/graphStore.ts';
import type { EvidenceNode, GraphEdge, GraphNode, HypothesisGraph, HypothesisStatus } from '../../src/domain/types.ts';
import { BETA_ENFORCE_CODES, GraphInvariantError, parseEnforceCodes, validateGraphInvariants, type InvariantCode } from '../graphInvariants.ts';
import { commitGraphMutation, type InvariantCheckRecord } from '../graphOperations.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

const TS = '2026-01-01T00:00:00.000Z';
const STALE = { fromNodeIds: ['X'], reason: 'node_updated' as const, markedAt: TS };

const hyp = (id: string, status: HypothesisStatus = 'validated', extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, kind: 'hypothesis', title: `Hypothesis ${id}`, status, createdAt: TS, updatedAt: TS, ...extra }) as GraphNode;
const ev = (id: string, extra: Partial<EvidenceNode> = {}): GraphNode => ({
  id,
  kind: 'evidence',
  title: `Evidence ${id}`,
  source: 'test log',
  createdAt: TS,
  updatedAt: TS,
  ...extra,
});
const edge = (source: string, target: string, relation: GraphEdge['relation']): GraphEdge => ({
  id: `${source}-${relation}-${target}`,
  source,
  target,
  relation,
  createdAt: TS,
});
const graphOf = (nodes: GraphNode[], edges: GraphEdge[] = []): HypothesisGraph => ({
  nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
  edges: Object.fromEntries(edges.map((e) => [e.id, e])),
  memos: {},
  version: 1,
});
const codesOf = (graph: HypothesisGraph) => validateGraphInvariants(graph).errors.map((v) => `${v.code}:${v.nodeIds?.[0] ?? ''}`);
const setStatus = (id: string, status: HypothesisStatus) => (g: HypothesisGraph) => {
  (g.nodes[id] as Extract<GraphNode, { kind: 'hypothesis' }>).status = status;
};
const enforce = (...codes: InvariantCode[]) => new Set<InvariantCode>(codes);

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

describe('parseEnforceCodes', () => {
  it('trims a comma-separated list and skips unknown or warning-only codes with a warning', () => {
    const warnings: string[] = [];
    const codes = parseEnforceCodes(
      ' DAG_CYCLE_DETECTED , ,NOT_A_RULE,UNADDRESSED_RISK,VALIDATED_WITHOUT_SUPPORT',
      (m) => warnings.push(m),
    );
    expect([...codes]).toEqual(['DAG_CYCLE_DETECTED', 'VALIDATED_WITHOUT_SUPPORT']);
    expect(warnings).toEqual([
      '[graphInvariants] Ignoring unknown code in VERIGRAPH_INVARIANTS_ENFORCE_CODES: NOT_A_RULE',
      '[graphInvariants] Warning-only code cannot be enforced: UNADDRESSED_RISK',
    ]);
    expect(parseEnforceCodes(undefined).size).toBe(0);
    expect(parseEnforceCodes('').size).toBe(0);
  });
});

describe('per-rule enforcement in warn mode', () => {
  // H1 validated without support; H2 investigating, ready to be validated without support too.
  const base = () => graphOf([hyp('H1', 'investigating'), hyp('H2', 'investigating')]);

  it('follows the mode × list matrix', () => {
    const validateH1 = setStatus('H1', 'validated');
    const listed = enforce('VALIDATED_WITHOUT_SUPPORT');

    // off: the list is ignored, nothing is checked.
    expect(commitGraphMutation(base(), validateH1, { mode: 'off', enforceCodes: listed }).report).toBeUndefined();
    // warn without a list: warns as before.
    expect(
      commitGraphMutation(base(), validateH1, { mode: 'warn', enforceCodes: enforce() }).invariantWarnings?.map((v) => v.code),
    ).toEqual(['VALIDATED_WITHOUT_SUPPORT']);
    // warn with the code listed: blocks.
    expect(() => commitGraphMutation(base(), validateH1, { mode: 'warn', enforceCodes: listed })).toThrow(GraphInvariantError);
    // warn with only other codes listed: still a warning.
    expect(
      commitGraphMutation(base(), validateH1, { mode: 'warn', enforceCodes: enforce('CONCLUDED_FROM_INVALIDATED') })
        .invariantWarnings?.map((v) => v.code),
    ).toEqual(['VALIDATED_WITHOUT_SUPPORT']);
    // enforce ignores the list and blocks every error.
    expect(() =>
      commitGraphMutation(base(), validateH1, { mode: 'enforce', enforceCodes: enforce('CONCLUDED_FROM_INVALIDATED') }),
    ).toThrow(GraphInvariantError);
  });

  it('reports only the listed codes as blocking and the rest as warnings, and records the block', () => {
    const records: InvariantCheckRecord[] = [];
    const start = graphOf([hyp('H1', 'investigating'), ev('E1'), hyp('H2', 'investigating')], [edge('E1', 'H2', 'refutes')]);
    let error: GraphInvariantError | undefined;
    try {
      commitGraphMutation(
        start,
        (g) => {
          setStatus('H1', 'validated')(g);
          setStatus('H2', 'validated')(g);
          g.edges['E9-supports-H2'] = { ...edge('E1', 'H2', 'supports'), id: 'E9-supports-H2' };
        },
        { mode: 'warn', enforceCodes: enforce('UNRESOLVED_REFUTATION'), recordCheck: (r) => records.push(r) },
      );
    } catch (e) {
      error = e as GraphInvariantError;
    }
    expect(error).toBeInstanceOf(GraphInvariantError);
    expect(error!.report.errors.map((v) => v.code)).toEqual(['UNRESOLVED_REFUTATION']);
    expect(error!.report.warnings.map((v) => v.code)).toContain('VALIDATED_WITHOUT_SUPPORT');
    expect(records).toEqual([
      expect.objectContaining({ mode: 'warn', outcome: 'blocked', codes: ['UNRESOLVED_REFUTATION'] }),
    ]);
  });

  it('does not deadlock on a listed violation that already existed, but always blocks structural ones', () => {
    const stuck = graphOf([hyp('H1')]); // already validated without support
    const touchH2 = (g: HypothesisGraph) => {
      g.nodes.H2 = hyp('H2', 'investigating');
    };
    const records: InvariantCheckRecord[] = [];
    const ok = commitGraphMutation(stuck, touchH2, {
      mode: 'warn',
      enforceCodes: enforce('VALIDATED_WITHOUT_SUPPORT'),
      recordCheck: (r) => records.push(r),
    });
    expect(ok.invariantWarnings?.map((v) => v.code)).toEqual(['VALIDATED_WITHOUT_SUPPORT']);
    expect(records[0]).toMatchObject({ mode: 'warn', outcome: 'warned' });

    const dangling = graphOf([hyp('H1', 'investigating')], [edge('GONE', 'H1', 'suggests')]);
    expect(() => commitGraphMutation(dangling, touchH2, { mode: 'warn', enforceCodes: enforce('DANGLING_EDGE_ENDPOINT') })).toThrow(
      GraphInvariantError,
    );
  });

  it('lets a write fix part of a listed violation that already existed', () => {
    // H1 is refuted twice; retracting one refutation leaves a smaller violation, not a new one.
    const twice = graphOf([hyp('H1'), ev('E2'), ev('E3')], [edge('E2', 'H1', 'refutes'), edge('E3', 'H1', 'refutes')]);
    const retractE2 = (g: HypothesisGraph) => {
      g.nodes.E2 = { ...(g.nodes.E2 as EvidenceNode), retracted: true };
    };
    const listed = enforce('UNRESOLVED_REFUTATION');
    expect(commitGraphMutation(twice, retractE2, { mode: 'warn', enforceCodes: listed }).invariantWarnings?.map((v) => v.code)).toContain(
      'UNRESOLVED_REFUTATION',
    );
    // A refutation on a different hypothesis is still new.
    const addH2 = (g: HypothesisGraph) => {
      g.nodes.H2 = hyp('H2');
      g.edges['E3-refutes-H2'] = edge('E3', 'H2', 'refutes');
    };
    expect(() => commitGraphMutation(twice, addH2, { mode: 'warn', enforceCodes: listed })).toThrow(GraphInvariantError);
  });

  it('lets a human override a listed code', () => {
    const result = commitGraphMutation(base(), setStatus('H1', 'validated'), {
      mode: 'warn',
      enforceCodes: enforce('VALIDATED_WITHOUT_SUPPORT'),
      validation: { isHuman: true, overrideReason: 'Checked by hand', overrideCodes: ['VALIDATED_WITHOUT_SUPPORT'] },
    });
    expect(result.invariantWarnings?.some((v) => v.code === 'VALIDATED_WITHOUT_SUPPORT' && v.overridden)).toBe(true);
  });

  it('blocks a listed code over REST with 422 when the server is started with the list', async () => {
    const server = createScenarioServer({
      invariantsMode: 'warn',
      invariantEnforceCodes: enforce('VALIDATED_WITHOUT_SUPPORT'),
      log: () => {},
    });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => server.dispose(), http.close);
    const added = (await (
      await fetch(`${http.baseUrl}/api/graph/hypotheses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Connection pool too small' }),
      })
    ).json()) as { node: { id: string } };
    const res = await fetch(`${http.baseUrl}/api/graph/hypotheses/${added.node.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'validated' }),
    });
    expect(res.status).toBe(422);
  });
});

describe('the Graph invariants (Beta) setting', () => {
  const start = async (options: Parameters<typeof createScenarioServer>[0] = {}) => {
    const server = createScenarioServer({ invariantsMode: 'warn', log: () => {}, ...options });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => server.dispose(), http.close);
    const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      fetch(`${http.baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const concludeFromInvalidated = async () => {
      const added = (await (await send('POST', '/api/graph/hypotheses', { title: 'Connection pool too small' })).json()) as {
        node: { id: string };
      };
      await send('PATCH', `/api/graph/hypotheses/${added.node.id}/status`, { status: 'invalidated' });
      return send('POST', '/api/graph/conclusions', { title: 'Pool size is the cause', links: [{ fromNodeId: added.node.id }] });
    };
    return { server, send, concludeFromInvalidated };
  };

  it('is on by default and blocks the basic rules even in warn mode', async () => {
    const { send, concludeFromInvalidated } = await start();
    expect(await (await send('GET', '/api/invariants')).json()).toEqual({
      beta: true,
      mode: 'warn',
      enforced: [...BETA_ENFORCE_CODES],
      fixedByEnv: false,
      canEdit: true,
    });
    expect((await concludeFromInvalidated()).status).toBe(422);
  });

  it('only warns once turned off, and keeps the choice', async () => {
    const { server, send, concludeFromInvalidated } = await start();
    expect(await (await send('PUT', '/api/invariants', { beta: false })).json()).toMatchObject({ beta: false, enforced: [] });
    expect(server.registry.toPersistedState()).toMatchObject({ invariantsBeta: false });
    const res = await concludeFromInvalidated();
    expect(res.status).toBe(201);
    expect(JSON.stringify(await res.json())).toContain('CONCLUDED_FROM_INVALIDATED');
  });

  it('refuses a bad body and a request from another machine', async () => {
    const { send } = await start();
    expect((await send('PUT', '/api/invariants', { beta: 'off' })).status).toBe(400);
    expect((await send('PUT', '/api/invariants', { beta: false }, { 'X-Forwarded-For': '192.0.2.10' })).status).toBe(403);
  });

  it('gives way to the codes the server was started with', async () => {
    const { send, concludeFromInvalidated } = await start({ invariantEnforceCodes: enforce() });
    expect(await (await send('GET', '/api/invariants')).json()).toMatchObject({ beta: true, enforced: [], fixedByEnv: true });
    expect((await concludeFromInvalidated()).status).toBe(201);
  });

  it('still lets an agent ask a human about a hypothesis a conclusion already rests on', async () => {
    const { send } = await start();
    const added = (await (await send('POST', '/api/graph/hypotheses', { title: 'Connection pool too small' })).json()) as {
      node: { id: string };
    };
    expect((await send('POST', '/api/graph/conclusions', { title: 'Pool size', links: [{ fromNodeId: added.node.id }] })).status).toBe(201);
    const asked = await send('POST', `/api/graph/nodes/${added.node.id}/request-human`, { ask: 'Check the pool size on the device' });
    expect(asked.status).toBe(200);
    expect(JSON.stringify(await asked.json())).toContain('BYPASSED_AWAITING_HUMAN');
  });

  it('blocks a polarity flip and an upstream link that make an existing conclusion break a rule', async () => {
    const { send } = await start();
    const add = async (title: string) =>
      ((await (await send('POST', '/api/graph/hypotheses', { title })).json()) as { node: { id: string } }).node.id;
    const h1 = await add('Connection pool too small');
    await send('PATCH', `/api/graph/hypotheses/${h1}/status`, { status: 'invalidated' });
    const negative = (await (
      await send('POST', '/api/graph/conclusions', { title: 'Not the pool', polarity: 'negative', links: [{ fromNodeId: h1 }] })
    ).json()) as { node: { id: string } };
    expect((await send('PATCH', `/api/graph/nodes/${negative.node.id}`, { polarity: 'positive' })).status).toBe(422);

    const h2 = await add('Slow disk');
    const h3 = await add('Disk is full');
    await send('POST', `/api/graph/nodes/${h2}/request-human`, { ask: 'Check the disk on the device' });
    expect((await send('POST', '/api/graph/conclusions', { title: 'Disk full', links: [{ fromNodeId: h3 }] })).status).toBe(201);
    expect((await send('POST', '/api/graph/edges', { source: h2, target: h3, relation: 'derives' })).status).toBe(422);
  });
});

describe('retracted evidence', () => {
  it('neither supports nor refutes, and needs no provenance', () => {
    const supportOnly = graphOf([hyp('H1'), ev('E1', { retracted: true, source: undefined })], [edge('E1', 'H1', 'supports')]);
    const report = validateGraphInvariants(supportOnly);
    expect(report.errors.map((v) => v.code)).toEqual(['VALIDATED_WITHOUT_SUPPORT']);
    expect(report.warnings.map((v) => v.code)).not.toContain('EVIDENCE_MISSING_PROVENANCE');

    const refuted = graphOf(
      [hyp('H1'), ev('E1'), ev('E2', { retracted: true })],
      [edge('E1', 'H1', 'supports'), edge('E2', 'H1', 'refutes')],
    );
    expect(validateGraphInvariants(refuted).errors).toEqual([]);
  });

  it('is suggested for an unresolved refutation', () => {
    const refuted = graphOf([hyp('H1'), ev('E1'), ev('E2')], [edge('E1', 'H1', 'supports'), edge('E2', 'H1', 'refutes')]);
    const [violation] = validateGraphInvariants(refuted).errors;
    expect(violation!.code).toBe('UNRESOLVED_REFUTATION');
    expect(violation!.suggestion).toContain('retracted: true');
    expect(violation!.suggestion).toContain('(E2)');
  });

  it('normalizes the retraction fields on update and refuses them on other kinds', () => {
    let now = '2026-02-01T00:00:00.000Z';
    const store = new GraphStore({ now: () => now, initialGraph: graphOf([hyp('H1'), ev('E1')], [edge('E1', 'H1', 'supports')]) });

    const first = store.updateNode('E1', { retracted: true, retractedReason: '  wrong host  ' }) as EvidenceNode;
    expect(first).toMatchObject({ retracted: true, retractedReason: 'wrong host', retractedAt: '2026-02-01T00:00:00.000Z' });

    now = '2026-03-01T00:00:00.000Z';
    const again = store.updateNode('E1', { retractedReason: '   ' }) as EvidenceNode;
    expect(again.retractedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(again.retractedReason).toBeUndefined();

    const cleared = store.updateNode('E1', { retracted: false }) as EvidenceNode;
    expect('retracted' in cleared || 'retractedReason' in cleared || 'retractedAt' in cleared).toBe(false);

    expect(() => store.updateNode('H1', { retracted: true })).toThrow(/Cannot patch retracted/);
    expect(() => store.updateNode('E1', { retractedReason: 'x' })).toThrow(/needs retracted: true/);
  });

  it('emits the stored retraction fields and leaves downstream fresh when retracted does not flip', () => {
    const store = new GraphStore({ initialGraph: graphOf([hyp('H1'), ev('E1')], [edge('E1', 'H1', 'supports')]) });
    const patches: unknown[] = [];
    store.subscribe((e) => {
      if (e.type === 'node_updated' && e.payload.nodeId === 'E1') patches.push(e.payload.patch);
    });
    store.updateNode('E1', { retracted: false });
    expect(store.getNode('H1')?.stale).toBeUndefined();

    store.updateNode('E1', { retracted: true, retractedReason: '  wrong host  ' });
    expect(patches.at(-1)).toMatchObject({ retracted: true, retractedReason: 'wrong host', retractedAt: expect.any(String) });
    store.clearNodeStale('H1');
    store.updateNode('E1', { retractedReason: 'wrong service' });
    expect(store.getNode('H1')?.stale).toBeUndefined();
  });

  it('rejects inconsistent retraction fields on import', () => {
    expect(() => new GraphStore({ initialGraph: graphOf([ev('E1', { retractedAt: TS })]) })).toThrow(/need retracted: true/);
    expect(() => new GraphStore({ initialGraph: graphOf([ev('E1', { retracted: true, retractedAt: 'soon' })]) })).toThrow(
      /retractedAt must be an ISO time/,
    );
  });

  it('marks downstream stale when supporting evidence is retracted, but not refuting-only evidence', () => {
    const store = new GraphStore({
      initialGraph: graphOf(
        [hyp('H1'), hyp('H2', 'pending'), ev('E1'), ev('E2')],
        [edge('E1', 'H1', 'supports'), edge('E2', 'H2', 'refutes')],
      ),
    });
    store.updateNode('E2', { retracted: true, retractedReason: 'measured the wrong service' });
    expect(store.getNode('H2')?.stale).toBeUndefined();
    store.updateNode('E1', { retracted: true });
    expect(store.getNode('H1')?.stale).toBeDefined();
  });

  it('is marked in the Markdown export', () => {
    const { markdown } = exportGraphToMarkdown(
      graphOf([ev('E1', { retracted: true, retractedReason: 'wrong host' })]),
    );
    expect(markdown).toContain('E1: Evidence E1 [RETRACTED: wrong host]');
  });
});

describe('support through derives', () => {
  it('counts a supported, validated child for its parent, across hops', () => {
    const oneHop = graphOf([hyp('P'), hyp('C'), ev('E1')], [edge('P', 'C', 'derives'), edge('E1', 'C', 'supports')]);
    expect(codesOf(oneHop)).toEqual([]);

    const twoHops = graphOf(
      [hyp('G'), hyp('P'), hyp('C'), ev('E1')],
      [edge('G', 'P', 'derives'), edge('P', 'C', 'derives'), edge('E1', 'C', 'supports')],
    );
    expect(codesOf(twoHops)).toEqual([]);
  });

  it('does not lend support from a stale, unvalidated or unsupported child', () => {
    const stale = graphOf([hyp('P'), hyp('C', 'validated', { stale: STALE }), ev('E1')], [edge('P', 'C', 'derives'), edge('E1', 'C', 'supports')]);
    expect(codesOf(stale)).toEqual(['VALIDATED_WITHOUT_SUPPORT:P']);

    const pending = graphOf([hyp('P'), hyp('C', 'investigating'), ev('E1')], [edge('P', 'C', 'derives'), edge('E1', 'C', 'supports')]);
    expect(codesOf(pending)).toEqual(['VALIDATED_WITHOUT_SUPPORT:P']);

    const bare = graphOf([hyp('P'), hyp('C')], [edge('P', 'C', 'derives')]);
    expect(codesOf(bare)).toEqual(['VALIDATED_WITHOUT_SUPPORT:P', 'VALIDATED_WITHOUT_SUPPORT:C']);
    expect(validateGraphInvariants(bare).errors[0]!.suggestion).toContain('derived child hypothesis (C)');
  });

  it('terminates on a derives cycle', () => {
    const cyclic = graphOf([hyp('A'), hyp('B')], [edge('A', 'B', 'derives'), edge('B', 'A', 'derives')]);
    expect(codesOf(cyclic)).toContain('DAG_CYCLE_DETECTED:A');
    expect(codesOf(cyclic).filter((c) => c.startsWith('VALIDATED_WITHOUT_SUPPORT'))).toHaveLength(2);
  });

  it('validates a 500-node, 1,000-edge graph supported only at the leaves in under 10ms', () => {
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    for (let i = 0; i < 450; i += 1) nodes.push(hyp(`H${i}`));
    for (let i = 0; i < 50; i += 1) {
      nodes.push(ev(`E${i}`));
      edges.push(edge(`E${i}`, `H${400 + i}`, 'supports'));
    }
    // Every hypothesis reaches a leaf through steps of 1 and 2; steps of 3 fill up to 1,000 edges.
    for (const step of [1, 2, 3]) {
      for (let i = 0; i + step < 450 && edges.length < 1000; i += 1) edges.push(edge(`H${i}`, `H${i + step}`, 'derives'));
    }
    expect(edges).toHaveLength(1000);
    const graph = graphOf(nodes, edges);
    validateGraphInvariants(graph);
    const start = performance.now();
    const report = validateGraphInvariants(graph);
    const elapsedMs = performance.now() - start;
    expect(report.errors).toEqual([]);
    expect(elapsedMs).toBeLessThan(10);
  });
});
