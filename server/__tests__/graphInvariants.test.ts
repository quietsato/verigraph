import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphEdge, GraphNode, HypothesisGraph } from '../../src/domain/types.ts';
import { KPI_API_PATH, type KpiReport } from '../../src/sse/protocol.ts';
import {
  GraphInvariantError,
  deriveFacts,
  extractFacts,
  evaluateViolations,
  parseInvariantsMode,
  validateGraphInvariants,
} from '../graphInvariants.ts';
import { commitGraphMutation } from '../graphOperations.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

const TS = '2026-01-01T00:00:00.000Z';

function makeNode(node: Partial<GraphNode> & { id: string; kind: GraphNode['kind']; title?: string }): GraphNode {
  const base = {
    id: node.id,
    kind: node.kind,
    title: node.title ?? `Node ${node.id}`,
    createdAt: TS,
    updatedAt: TS,
  };
  switch (node.kind) {
    case 'hypothesis':
      return { ...base, status: 'pending', ...node } as GraphNode;
    default:
      return { ...base, ...node } as GraphNode;
  }
}

function makeEdge(edge: Partial<GraphEdge> & { id: string; source: string; target: string; relation: GraphEdge['relation'] }): GraphEdge {
  return {
    createdAt: TS,
    ...edge,
  };
}

function makeGraph(nodes: GraphNode[], edges: GraphEdge[], version = 1): HypothesisGraph {
  return {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
    memos: {},
    version,
  };
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

describe('graphInvariants 3-layer pipeline & all 10 rules', () => {
  it('passes a clean, well-supported graph with zero errors and zero warnings', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'O1', kind: 'objective', title: 'Fix latency spike' }),
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'validated', title: 'Index missing' }),
        makeNode({
          id: 'E1',
          kind: 'evidence',
          source: 'EXPLAIN ANALYZE',
          references: [{ title: 'Query plan', url: 'https://example.com/plan' }],
        }),
        makeNode({ id: 'C1', kind: 'conclusion', polarity: 'positive', title: 'Add composite index' }),
        makeNode({ id: 'A1', kind: 'next_action', status: 'finished', title: 'Deploy migration' }),
        makeNode({ id: 'E2', kind: 'evidence', source: 'Post-deploy p99 metric' }),
      ],
      [
        makeEdge({ id: 'e1', source: 'O1', target: 'H1', relation: 'suggests' }),
        makeEdge({ id: 'e2', source: 'E1', target: 'H1', relation: 'supports' }),
        makeEdge({ id: 'e3', source: 'H1', target: 'C1', relation: 'concludes' }),
        makeEdge({ id: 'e4', source: 'C1', target: 'A1', relation: 'proposes' }),
        makeEdge({ id: 'e5', source: 'E2', target: 'A1', relation: 'supports' }),
      ],
    );

    const facts = extractFacts(graph);
    const derived = deriveFacts(facts);
    const report = evaluateViolations(facts, derived);

    expect(facts.nodes.size).toBe(6);
    expect(facts.staleIds.size).toBe(0);
    expect(facts.pendingHumanIds.size).toBe(0);
    expect(derived.cycleNodeIds).toBeNull();
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it('Rule 1: detects DANGLING_EDGE_ENDPOINT (non-overridable)', () => {
    const graph = makeGraph(
      [makeNode({ id: 'H1', kind: 'hypothesis', status: 'investigating' })],
      [makeEdge({ id: 'e1', source: 'MISSING_SRC', target: 'H1', relation: 'suggests' })],
    );
    const report = validateGraphInvariants(graph);
    expect(report.ok).toBe(false);
    expect(report.errors.map((v) => v.code)).toContain('DANGLING_EDGE_ENDPOINT');
    const violation = report.errors.find((v) => v.code === 'DANGLING_EDGE_ENDPOINT')!;
    expect(violation.overridableByHuman).toBe(false);
    expect(violation.edgeIds).toEqual(['e1']);
    expect(violation.nodeIds).toEqual(['MISSING_SRC']);
    expect(violation.suggestion.length).toBeGreaterThan(0);
  });

  it('Rule 2: detects DAG_CYCLE_DETECTED on a 3-node cycle A -> B -> C -> A (non-overridable)', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'A', kind: 'hypothesis', status: 'investigating' }),
        makeNode({ id: 'B', kind: 'hypothesis', status: 'investigating' }),
        makeNode({ id: 'C', kind: 'hypothesis', status: 'investigating' }),
      ],
      [
        makeEdge({ id: 'ab', source: 'A', target: 'B', relation: 'derives' }),
        makeEdge({ id: 'bc', source: 'B', target: 'C', relation: 'derives' }),
        makeEdge({ id: 'ca', source: 'C', target: 'A', relation: 'derives' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    expect(report.ok).toBe(false);
    const violation = report.errors.find((v) => v.code === 'DAG_CYCLE_DETECTED')!;
    expect(violation).toBeDefined();
    expect(violation.overridableByHuman).toBe(false);
    expect(violation.nodeIds).toEqual(['A', 'B', 'C', 'A']);
    expect(violation.edgeIds).toEqual(['ab', 'bc', 'ca']);
  });

  it('Rule 3: detects EDGE_TYPE_MISMATCH (non-overridable)', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'A1', kind: 'next_action', status: 'pending' }),
        makeNode({ id: 'C1', kind: 'conclusion' }),
      ],
      [makeEdge({ id: 'bad', source: 'A1', target: 'C1', relation: 'concludes' })],
    );
    const report = validateGraphInvariants(graph);
    expect(report.ok).toBe(false);
    const violation = report.errors.find((v) => v.code === 'EDGE_TYPE_MISMATCH')!;
    expect(violation).toBeDefined();
    expect(violation.overridableByHuman).toBe(false);
    expect(violation.edgeIds).toEqual(['bad']);
    expect(violation.nodeIds).toEqual(['A1', 'C1']);
  });

  it('Rule 4: detects VALIDATED_WITHOUT_SUPPORT and ignores stale/invalidated supports (overridable)', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'validated' }),
        makeNode({
          id: 'E1',
          kind: 'evidence',
          source: 'logs',
          stale: { fromNodeIds: ['S1'], reason: 'node_updated', markedAt: TS },
        }),
        makeNode({ id: 'H2', kind: 'hypothesis', status: 'invalidated' }),
      ],
      [
        makeEdge({ id: 'e1', source: 'E1', target: 'H1', relation: 'supports' }),
        makeEdge({ id: 'e2', source: 'H2', target: 'H1', relation: 'supports' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    expect(report.ok).toBe(false);
    const violation = report.errors.find((v) => v.code === 'VALIDATED_WITHOUT_SUPPORT')!;
    expect(violation).toBeDefined();
    expect(violation.overridableByHuman).toBe(true);
    expect(violation.nodeIds).toEqual(['H1']);
  });

  it('Rule 5: detects UNRESOLVED_REFUTATION on validated hypothesis and positive conclusion (overridable)', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'validated' }),
        makeNode({ id: 'E1', kind: 'evidence', source: 'metric' }),
        makeNode({ id: 'E2', kind: 'evidence', source: 'counter-log' }),
        makeNode({ id: 'C1', kind: 'conclusion', polarity: 'positive' }),
        makeNode({ id: 'C2', kind: 'conclusion', polarity: 'negative' }),
      ],
      [
        makeEdge({ id: 's1', source: 'E1', target: 'H1', relation: 'supports' }),
        makeEdge({ id: 'r1', source: 'E2', target: 'H1', relation: 'refutes' }),
        makeEdge({ id: 'c1', source: 'H1', target: 'C1', relation: 'concludes' }),
        makeEdge({ id: 'r2', source: 'E2', target: 'C1', relation: 'refutes' }),
        makeEdge({ id: 'r3', source: 'E2', target: 'C2', relation: 'refutes' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    const refutations = report.errors.filter((v) => v.code === 'UNRESOLVED_REFUTATION');
    expect(refutations).toHaveLength(2);
    expect(refutations.map((v) => v.nodeIds[0]).sort()).toEqual(['C1', 'H1']);
    expect(refutations.every((v) => v.overridableByHuman)).toBe(true);
  });

  it('Rule 6: detects CONCLUDED_FROM_INVALIDATED on positive conclusion but allows negative conclusion (non-overridable)', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'invalidated' }),
        makeNode({ id: 'C_POS', kind: 'conclusion', polarity: 'positive' }),
        makeNode({ id: 'C_NEG', kind: 'conclusion', polarity: 'negative' }),
      ],
      [
        makeEdge({ id: 'e1', source: 'H1', target: 'C_POS', relation: 'concludes' }),
        makeEdge({ id: 'e2', source: 'H1', target: 'C_NEG', relation: 'concludes' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    const violations = report.errors.filter((v) => v.code === 'CONCLUDED_FROM_INVALIDATED');
    expect(violations).toHaveLength(1);
    expect(violations[0]!.overridableByHuman).toBe(false);
    expect(violations[0]!.nodeIds).toEqual(['C_POS', 'H1']);
  });

  it('Rule 7: detects CONCLUDED_FROM_STALE_UPSTREAM from a 2-hop upstream stale node (overridable)', () => {
    // S1 (stale) -> H1 -> H2 -> C1 -> A1 (finished)
    const graph = makeGraph(
      [
        makeNode({
          id: 'S1',
          kind: 'symptom',
          stale: { fromNodeIds: ['O0'], reason: 'node_updated', markedAt: TS },
        }),
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'validated' }),
        makeNode({ id: 'E1', kind: 'evidence', source: 'trace' }),
        makeNode({ id: 'H2', kind: 'hypothesis', status: 'validated' }),
        makeNode({ id: 'E2', kind: 'evidence', source: 'trace2' }),
        makeNode({ id: 'C1', kind: 'conclusion', polarity: 'positive' }),
        makeNode({ id: 'A1', kind: 'next_action', status: 'finished' }),
      ],
      [
        makeEdge({ id: 'e1', source: 'S1', target: 'H1', relation: 'suggests' }),
        makeEdge({ id: 'e2', source: 'E1', target: 'H1', relation: 'supports' }),
        makeEdge({ id: 'e3', source: 'H1', target: 'H2', relation: 'derives' }),
        makeEdge({ id: 'e4', source: 'E2', target: 'H2', relation: 'supports' }),
        makeEdge({ id: 'e5', source: 'H2', target: 'C1', relation: 'concludes' }),
        makeEdge({ id: 'e6', source: 'C1', target: 'A1', relation: 'proposes' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    const staleViolations = report.errors.filter((v) => v.code === 'CONCLUDED_FROM_STALE_UPSTREAM');
    expect(staleViolations).toHaveLength(2);
    expect(staleViolations.map((v) => v.nodeIds[0]).sort()).toEqual(['A1', 'C1']);
    expect(staleViolations.every((v) => v.nodeIds.includes('S1'))).toBe(true);
    expect(staleViolations.every((v) => v.overridableByHuman)).toBe(true);
  });

  it('Rule 8: detects BYPASSED_AWAITING_HUMAN for unanswered and draft-only responses (non-overridable)', () => {
    const graph = makeGraph(
      [
        makeNode({
          id: 'H1',
          kind: 'hypothesis',
          status: 'validated',
          awaitingHuman: { ask: 'Confirm prod toggle?', requestedAt: TS },
        }),
        makeNode({
          id: 'H2',
          kind: 'hypothesis',
          status: 'validated',
          awaitingHuman: {
            ask: 'Draft answer not sent yet?',
            requestedAt: TS,
            response: { outcome: 'respond', text: 'yes', respondedAt: TS, draft: true },
          },
        }),
        makeNode({ id: 'E1', kind: 'evidence', source: 'logs' }),
        makeNode({ id: 'C1', kind: 'conclusion', polarity: 'positive' }),
        makeNode({ id: 'C2', kind: 'conclusion', polarity: 'positive' }),
      ],
      [
        makeEdge({ id: 's1', source: 'E1', target: 'H1', relation: 'supports' }),
        makeEdge({ id: 's2', source: 'E1', target: 'H2', relation: 'supports' }),
        makeEdge({ id: 'c1', source: 'H1', target: 'C1', relation: 'concludes' }),
        makeEdge({ id: 'c2', source: 'H2', target: 'C2', relation: 'concludes' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    const bypassed = report.errors.filter((v) => v.code === 'BYPASSED_AWAITING_HUMAN');
    expect(bypassed).toHaveLength(2);
    expect(bypassed.every((v) => v.overridableByHuman === false)).toBe(true);
  });

  it('Rule 9 & 10: emits warnings for EVIDENCE_MISSING_PROVENANCE and UNADDRESSED_RISK without failing ok', () => {
    const graph = makeGraph(
      [
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'validated' }),
        makeNode({ id: 'H_RISK', kind: 'hypothesis', status: 'investigating', risk: true }),
        makeNode({ id: 'E1', kind: 'evidence' }), // neither source nor references
        makeNode({ id: 'C1', kind: 'conclusion', polarity: 'positive' }),
      ],
      [
        makeEdge({ id: 's1', source: 'E1', target: 'H1', relation: 'supports' }),
        makeEdge({ id: 'c1', source: 'H1', target: 'C1', relation: 'concludes' }),
      ],
    );
    const report = validateGraphInvariants(graph);
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings.map((w) => w.code).sort()).toEqual(['EVIDENCE_MISSING_PROVENANCE', 'UNADDRESSED_RISK']);
  });
});

describe('Human Override rules', () => {
  it('downgrades overridable rules to warning with reason, while keeping non-overridable rules as error', () => {
    const graph = makeGraph(
      [
        makeNode({
          id: 'H1',
          kind: 'hypothesis',
          status: 'validated',
          awaitingHuman: { ask: 'Need sign-off', requestedAt: TS },
        }),
        makeNode({ id: 'C1', kind: 'conclusion', polarity: 'positive' }),
      ],
      [makeEdge({ id: 'c1', source: 'H1', target: 'C1', relation: 'concludes' })],
    );

    const report = validateGraphInvariants(graph, {
      isHuman: true,
      overrideReason: 'Verified directly in staging',
      overrideCodes: ['VALIDATED_WITHOUT_SUPPORT', 'BYPASSED_AWAITING_HUMAN'],
    });

    // VALIDATED_WITHOUT_SUPPORT is overridable -> downgraded to warning with reason and overridden flag
    expect(
      report.warnings.some(
        (w) =>
          w.code === 'VALIDATED_WITHOUT_SUPPORT' &&
          w.overridden === true &&
          w.message.includes('[Human Override: Verified directly in staging]'),
      ),
    ).toBe(true);
    // BYPASSED_AWAITING_HUMAN is NOT overridable -> remains error
    expect(report.ok).toBe(false);
    expect(report.errors.map((e) => e.code)).toEqual(['BYPASSED_AWAITING_HUMAN']);
  });

  it('refuses override when isHuman is false or overrideReason is blank, and rejects DAG_CYCLE_DETECTED override', () => {
    const cycleGraph = makeGraph(
      [
        makeNode({ id: 'H1', kind: 'hypothesis', status: 'validated' }),
        makeNode({ id: 'H2', kind: 'hypothesis', status: 'investigating' }),
      ],
      [
        makeEdge({ id: 'e1', source: 'H1', target: 'H2', relation: 'derives' }),
        makeEdge({ id: 'e2', source: 'H2', target: 'H1', relation: 'derives' }),
      ],
    );

    const noHuman = validateGraphInvariants(cycleGraph, {
      isHuman: false,
      overrideReason: 'Agent attempt',
      overrideCodes: ['VALIDATED_WITHOUT_SUPPORT', 'DAG_CYCLE_DETECTED'],
    });
    expect(noHuman.errors.map((e) => e.code).sort()).toEqual(['DAG_CYCLE_DETECTED', 'VALIDATED_WITHOUT_SUPPORT']);

    const blankReason = validateGraphInvariants(cycleGraph, {
      isHuman: true,
      overrideReason: '   ',
      overrideCodes: ['VALIDATED_WITHOUT_SUPPORT'],
    });
    expect(blankReason.errors.map((e) => e.code)).toContain('VALIDATED_WITHOUT_SUPPORT');

    const humanCycle = validateGraphInvariants(cycleGraph, {
      isHuman: true,
      overrideReason: 'Force cycle',
      overrideCodes: ['VALIDATED_WITHOUT_SUPPORT', 'DAG_CYCLE_DETECTED'],
    });
    expect(humanCycle.ok).toBe(false);
    expect(humanCycle.errors.map((e) => e.code)).toEqual(['DAG_CYCLE_DETECTED']);
    expect(humanCycle.warnings.some((w) => w.code === 'VALIDATED_WITHOUT_SUPPORT')).toBe(true);
  });
});

describe('commitGraphMutation & VERIGRAPH_INVARIANTS_MODE behavior', () => {
  it('parses VERIGRAPH_INVARIANTS_MODE with warn as default', () => {
    expect(parseInvariantsMode(undefined)).toBe('warn');
    expect(parseInvariantsMode('')).toBe('warn');
    expect(parseInvariantsMode('invalid')).toBe('warn');
    expect(parseInvariantsMode('off')).toBe('off');
    expect(parseInvariantsMode('WARN')).toBe('warn');
    expect(parseInvariantsMode('enforce')).toBe('enforce');
  });

  it('commits with invariantWarnings in warn mode and aborts with GraphInvariantError in enforce mode', () => {
    const base = makeGraph([makeNode({ id: 'H1', kind: 'hypothesis', status: 'investigating' })], [], 3);
    const logs: string[] = [];

    // warn mode: commits, bumps version, emits invariantWarnings & log
    const warned = commitGraphMutation(
      base,
      (candidate) => {
        (candidate.nodes.H1 as Extract<GraphNode, { kind: 'hypothesis' }>).status = 'validated';
      },
      { mode: 'warn', log: (msg) => logs.push(msg) },
    );
    expect(warned.graph.version).toBe(4);
    expect(base.version).toBe(3); // original untouched
    expect((base.nodes.H1 as Extract<GraphNode, { kind: 'hypothesis' }>).status).toBe('investigating');
    expect(warned.invariantWarnings?.map((v) => v.code)).toEqual(['VALIDATED_WITHOUT_SUPPORT']);
    expect(logs.length).toBe(1);

    // enforce mode: throws GraphInvariantError and does not commit
    expect(() =>
      commitGraphMutation(
        base,
        (candidate) => {
          (candidate.nodes.H1 as Extract<GraphNode, { kind: 'hypothesis' }>).status = 'validated';
        },
        { mode: 'enforce' },
      ),
    ).toThrow(GraphInvariantError);

    // off mode: skips validation completely
    const skipped = commitGraphMutation(
      base,
      (candidate) => {
        (candidate.nodes.H1 as Extract<GraphNode, { kind: 'hypothesis' }>).status = 'validated';
      },
      { mode: 'off' },
    );
    expect(skipped.graph.version).toBe(4);
    expect(skipped.report).toBeUndefined();
    expect(skipped.invariantWarnings).toBeUndefined();
  });
});

describe('REST 422, MCP isError, Human Override, and KPI integration', () => {
  it('returns HTTP 422 in enforce mode, allows human override, returns MCP violations, and records KPIs', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-invariants-'));
    const draftsFile = path.join(dir, 'drafts.jsonl');
    const server = createScenarioServer({ invariantsMode: 'enforce', draftsFile });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => server.dispose(), http.close, () => rmSync(dir, { recursive: true, force: true }));

    // Add a hypothesis via REST
    const addRes = await fetch(`${http.baseUrl}/api/graph/hypotheses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Cache eviction race' }),
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as { node: { id: string }; version: number };
    const hId = added.node.id;

    // 1. REST enforce blocks validating without support with HTTP 422 and keeps store version unchanged
    const blockedRes = await fetch(`${http.baseUrl}/api/graph/hypotheses/${hId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'validated' }),
    });
    expect(blockedRes.status).toBe(422);
    const blockedBody = (await blockedRes.json()) as {
      error: { code: string; violations: Array<{ code: string; suggestion: string }> };
    };
    expect(blockedBody.error.code).toBe('GRAPH_INVARIANT_VIOLATION');
    expect(blockedBody.error.violations.map((v) => v.code)).toContain('VALIDATED_WITHOUT_SUPPORT');
    expect(blockedBody.error.violations[0]!.suggestion.length).toBeGreaterThan(0);

    const afterBlocked = (await (await fetch(`${http.baseUrl}/api/graph`)).json()) as { version: number };
    expect(afterBlocked.version).toBe(added.version);

    // 2. MCP tool call in enforce mode returns isError: true with structured violations + suggestion
    const mcpRes = await fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'verigraph_update_hypothesis_status',
          arguments: { projectId: 'demo', investigationId: 'inc-4127', id: hId, status: 'validated' },
        },
      }),
    });
    expect(mcpRes.status).toBe(200);
    const mcpJson = (await mcpRes.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(mcpJson.result.isError).toBe(true);
    const mcpPayload = JSON.parse(mcpJson.result.content[0]!.text) as {
      error: { code: string; violations: Array<{ code: string; suggestion: string }> };
    };
    expect(mcpPayload.error.code).toBe('GRAPH_INVARIANT_VIOLATION');
    expect(mcpPayload.error.violations[0]!.code).toBe('VALIDATED_WITHOUT_SUPPORT');
    expect(mcpPayload.error.violations[0]!.suggestion.length).toBeGreaterThan(0);

    // 3. REST Human Override with X-Verigraph-Human: 1 + overrideReason + overrideCodes succeeds
    const overrideRes = await fetch(`${http.baseUrl}/api/graph/hypotheses/${hId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Verigraph-Human': '1' },
      body: JSON.stringify({
        status: 'validated',
        overrideReason: 'Confirmed manually on test instance',
        overrideCodes: ['VALIDATED_WITHOUT_SUPPORT'],
      }),
    });
    expect(overrideRes.status).toBe(200);
    const overrideBody = (await overrideRes.json()) as { invariantWarnings?: Array<{ code: string; overridden?: boolean }> };
    expect(overrideBody.invariantWarnings?.some((w) => w.code === 'VALIDATED_WITHOUT_SUPPORT' && w.overridden === true)).toBe(true);

    // 4. Subsequent agent write after human override is NOT deadlocked, and surfaces non-error warnings
    const evidenceRes = await fetch(`${http.baseUrl}/api/graph/evidence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Follow-up observation without source',
        evaluations: [{ targetId: hId, relation: 'supports' }],
      }),
    });
    expect(evidenceRes.status).toBe(201);
    const evidenceBody = (await evidenceRes.json()) as { invariantWarnings?: Array<{ code: string }> };
    expect(evidenceBody.invariantWarnings?.map((w) => w.code)).toContain('EVIDENCE_MISSING_PROVENANCE');

    // 5. KPI endpoint reflects ok + blocked + overridden counts and medianMs
    const kpiRes = await fetch(`${http.baseUrl}${KPI_API_PATH}?project=demo&days=1`);
    expect(kpiRes.status).toBe(200);
    const kpis = (await kpiRes.json()) as KpiReport;
    expect(kpis.invariants.checked).toBe(5);
    expect(kpis.invariants.blocked).toBe(2);
    expect(kpis.invariants.overridden).toBe(1);
    expect(kpis.invariants.warned).toBe(0);
    expect(kpis.invariants.medianMs).not.toBeNull();
    expect(kpis.invariants.medianMs!).toBeGreaterThanOrEqual(0);
  });

  it('commits with invariantWarnings over REST in warn mode (default)', async () => {
    const logs: string[] = [];
    const server = createScenarioServer({ invariantsMode: 'warn', log: (m) => logs.push(m) });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => server.dispose(), http.close);

    const addRes = await fetch(`${http.baseUrl}/api/graph/hypotheses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Timeout threshold too low' }),
    });
    const added = (await addRes.json()) as { node: { id: string } };

    const warnRes = await fetch(`${http.baseUrl}/api/graph/hypotheses/${added.node.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'validated' }),
    });
    expect(warnRes.status).toBe(200);
    const warnBody = (await warnRes.json()) as { invariantWarnings?: Array<{ code: string }> };
    expect(warnBody.invariantWarnings?.map((v) => v.code)).toContain('VALIDATED_WITHOUT_SUPPORT');
    expect(logs.some((line) => line.includes('VALIDATED_WITHOUT_SUPPORT'))).toBe(true);
  });
});

describe('performance benchmark', () => {
  it('validates a synthetic 500-node, 1,000-edge DAG in under 50ms', () => {
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];

    // 500 nodes: 250 hypotheses (H0..H249) + 250 evidence (E0..E249)
    for (let i = 0; i < 250; i += 1) {
      nodes.push(makeNode({ id: `H${i}`, kind: 'hypothesis', status: 'validated' }));
      nodes.push(makeNode({ id: `E${i}`, kind: 'evidence', source: `benchmark-source-${i}` }));
    }

    // 1,000 acyclic edges:
    // - 250 supports edges (E_i -> H_i)
    // - 750 derives edges (H_i -> H_j where i < j)
    let edgeSeq = 0;
    for (let i = 0; i < 250; i += 1) {
      edges.push(makeEdge({ id: `edge-${edgeSeq++}`, source: `E${i}`, target: `H${i}`, relation: 'supports' }));
    }
    for (let i = 0; i < 250 && edges.length < 1000; i += 1) {
      for (const step of [1, 2, 3, 5]) {
        if (i + step < 250 && edges.length < 1000) {
          edges.push(makeEdge({ id: `edge-${edgeSeq++}`, source: `H${i}`, target: `H${i + step}`, relation: 'derives' }));
        }
      }
    }

    expect(nodes.length).toBe(500);
    expect(edges.length).toBe(1000);
    const graph = makeGraph(nodes, edges);

    // Warm up JIT once, then measure
    validateGraphInvariants(graph);
    const start = performance.now();
    const report = validateGraphInvariants(graph);
    const elapsedMs = performance.now() - start;

    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(elapsedMs).toBeLessThan(50);
  });

  it('validates a 500-node, 1,000-edge DAG with 200 stale nodes in under 50ms', () => {
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];

    for (let i = 0; i < 250; i += 1) {
      nodes.push(
        makeNode({
          id: `H${i}`,
          kind: 'hypothesis',
          status: 'investigating',
          ...(i < 200 ? { stale: { fromNodeIds: ['H0'], reason: 'node_updated', markedAt: TS } } : {}),
        }),
      );
      nodes.push(makeNode({ id: `E${i}`, kind: 'evidence', source: `benchmark-source-${i}` }));
    }

    let edgeSeq = 0;
    for (let i = 0; i < 250; i += 1) {
      edges.push(makeEdge({ id: `edge-${edgeSeq++}`, source: `E${i}`, target: `H${i}`, relation: 'supports' }));
    }
    for (let i = 0; i < 250 && edges.length < 1000; i += 1) {
      for (const step of [1, 2, 3, 5]) {
        if (i + step < 250 && edges.length < 1000) {
          edges.push(makeEdge({ id: `edge-${edgeSeq++}`, source: `H${i}`, target: `H${i + step}`, relation: 'derives' }));
        }
      }
    }

    const graph = makeGraph(nodes, edges);
    validateGraphInvariants(graph);
    const start = performance.now();
    const report = validateGraphInvariants(graph);
    const elapsedMs = performance.now() - start;

    expect(report.ok).toBe(true);
    expect(elapsedMs).toBeLessThan(50);
  });
});
