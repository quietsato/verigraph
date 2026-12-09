import { describe, expect, it } from 'vitest';
import { sampleGraph } from '../../data/sampleGraph.ts';
import type { HypothesisGraph } from '../types.ts';
import { exportGraphToMarkdown, sanitizeLocalAssets, shiftMarkdownHeadings } from '../exportMarkdown.ts';

const NOW = '2026-12-09T00:00:00.000Z';

describe('exportGraphToMarkdown', () => {
  it('handles an empty graph gracefully', () => {
    const empty: HypothesisGraph = { nodes: {}, edges: {}, memos: {}, version: 0 };
    const res = exportGraphToMarkdown(empty, { title: 'Empty case' });
    expect(res.nodeCount).toBe(0);
    expect(res.edgeCount).toBe(0);
    expect(res.markdown).toContain('# Empty case');
    expect(res.markdown).toContain('No nodes recorded yet.');
    expect(res.charCount).toBe(res.markdown.length);
  });

  it('orders demo/inc-4127 executive-first with Mermaid skeleton, spanning forest, and deduplicated shared evidence', () => {
    const res = exportGraphToMarkdown(sampleGraph, {
      title: 'Checkout latency regression',
      projectId: 'demo',
      investigationId: 'inc-4127',
    });
    const md = res.markdown;

    // Header & Mermaid skeleton
    expect(md).toContain('# Checkout latency regression (`demo/inc-4127`)');
    expect(md).toContain('## Reasoning Graph');
    expect(md).toContain('```mermaid\nflowchart TD');
    expect(md).toContain('H1 -->|derives: who holds connections?| H4');
    expect(md).toContain('H1 -->|derives| H5');
    expect(md).toContain('H3 -->|derives: slow capture × retries| H5');

    // Executive-first section order: Symptoms -> Conclusions -> Next Actions -> Hypotheses -> Shared Evidence
    const idxSymptoms = md.indexOf('## Symptoms');
    const idxConclusions = md.indexOf('## Conclusions');
    const idxActions = md.indexOf('## Next Actions');
    const idxHypotheses = md.indexOf('## Hypotheses');
    const idxShared = md.indexOf('## Shared Evidence');
    expect(idxSymptoms).toBeGreaterThan(0);
    expect(idxConclusions).toBeGreaterThan(idxSymptoms);
    expect(idxActions).toBeGreaterThan(idxConclusions);
    expect(idxHypotheses).toBeGreaterThan(idxActions);
    expect(idxShared).toBeGreaterThan(idxHypotheses);

    // Multi-parent hypothesis H5 appears only once (under validated H1) with secondary parent H3 noted
    const h5Headings = md.match(/^#+ H5:/gm) ?? [];
    expect(h5Headings).toHaveLength(1);
    expect(h5Headings[0]).toBe('#### H5:');
    expect(md).toContain('- **Derived from**: H1 (who holds connections?)');
    expect(md).toContain('- **Also derived from**: H3 (slow capture × retries)');

    // Ruled-out hypothesis H2 is separated under Ruled-Out Hypotheses
    expect(md).toContain('### Ruled-Out Hypotheses');
    expect(md).toContain('#### H2: Redis cache stampede on product catalog (`invalidated`)');

    // Shared evidence E1 & E3 defined once in Shared Evidence and cross-referenced inline
    expect(md.match(/^### E1:/gm) ?? []).toHaveLength(1);
    expect(md.match(/^### E3:/gm) ?? []).toHaveLength(1);
    expect(md).toContain('*(see Shared Evidence)*');

    // Single-target evidence E2 & E4 are inlined under H2 / H3 and NOT repeated in Shared Evidence
    expect(md).toContain('- **Refutes** — **E2:');
    expect(md).toContain('- **Refutes** — **E4:');
    expect(md).not.toContain('### E2:');
    expect(md).not.toContain('### E4:');
  });

  it('omits detail blocks in summary mode and includes heading-shifted details in full mode', () => {
    const summary = exportGraphToMarkdown(sampleGraph, { title: 'Demo', detailLevel: 'summary' });
    const full = exportGraphToMarkdown(sampleGraph, { title: 'Demo', detailLevel: 'full' });

    expect(full.charCount).toBeGreaterThan(summary.charCount);
    expect(summary.markdown).not.toContain('```promql');
    expect(full.markdown).toContain('```promql');
  });

  it('omits Mermaid section when includeMermaid is false', () => {
    const res = exportGraphToMarkdown(sampleGraph, { title: 'Demo', includeMermaid: false });
    expect(res.markdown).not.toContain('## Reasoning Graph');
    expect(res.markdown).not.toContain('```mermaid');
  });

  it('renders objectives, risk hypotheses, negative conclusions, open items, unlinked evidence, and excludes unsent drafts', () => {
    const graph: HypothesisGraph = {
      version: 1,
      nodes: {
        O1: {
          id: 'O1',
          kind: 'objective',
          title: 'Reduce tail latency',
          summary: 'Bring checkout P99 under 500ms.',
          doneWhen: 'P99 stays below 500ms for 24h.',
          constraints: ['No schema migration', 'Zero downtime'],
          createdAt: NOW,
          updatedAt: NOW,
          awaitingAgent: { ask: 'Review constraints', requestedAt: NOW },
        },
        H1: {
          id: 'H1',
          kind: 'hypothesis',
          title: 'Lock contention on hot row',
          status: 'investigating',
          risk: true,
          summary: 'Counter update serializes transactions.',
          detail: '# Query\n```sql\n# comment inside code fence\nSELECT 1;\n```\n![Shot](/api/assets/shot.png)\n![Ext](https://example.com/chart.png)',
          createdAt: NOW,
          updatedAt: NOW,
          awaitingHuman: { ask: 'Confirm prod table size', options: ['Small', 'Large'], requestedAt: NOW },
        },
        C1: {
          id: 'C1',
          kind: 'conclusion',
          title: 'Block deploy until lock is removed',
          polarity: 'negative',
          summary: 'Hot row lock causes timeouts.',
          createdAt: NOW,
          updatedAt: NOW,
          stale: { fromNodeIds: ['H1'], reason: 'node_updated', markedAt: NOW },
        },
        A1: {
          id: 'A1',
          kind: 'next_action',
          title: 'Switch counter to async rollup',
          status: 'finished',
          summary: 'Shipped in patch.',
          createdAt: NOW,
          updatedAt: NOW,
          awaitingNode: { target: { projectId: 'ops', investigationId: 'db-tune', nodeId: 'C1' }, reason: 'Wait for index', requestedAt: NOW },
        },
        E1: {
          id: 'E1',
          kind: 'evidence',
          title: 'Benchmark after patch',
          summary: 'P99 dropped to 180ms.',
          references: [{ title: 'Benchmark report', url: 'https://example.com/bench' }],
          createdAt: NOW,
          updatedAt: NOW,
        },
        E2: {
          id: 'E2',
          kind: 'evidence',
          title: 'Unattached log note',
          summary: 'Observed during canary.',
          createdAt: NOW,
          updatedAt: NOW,
        },
        H2: {
          id: 'H2',
          kind: 'hypothesis',
          title: 'Draft request holder',
          status: 'pending',
          createdAt: NOW,
          updatedAt: NOW,
          awaitingAgent: { ask: 'Unsent draft ask', requestedAt: NOW, draft: true },
        },
      },
      edges: {
        e1: { id: 'e1', source: 'O1', target: 'H1', relation: 'suggests', createdAt: NOW },
        e2: { id: 'e2', source: 'H1', target: 'C1', relation: 'concludes', label: 'blocker', createdAt: NOW },
        e3: { id: 'e3', source: 'C1', target: 'A1', relation: 'proposes', createdAt: NOW },
        e4: { id: 'e4', source: 'E1', target: 'A1', relation: 'supports', label: 'verified', createdAt: NOW },
      },
      memos: {
        M1: { id: 'M1', text: 'Check read replicas too', createdAt: NOW },
        M2: { id: 'M2', text: 'Unsent draft memo', createdAt: NOW, draft: true },
        M3: {
          id: 'M3',
          text: 'Already resolved memo',
          createdAt: NOW,
          resolution: { nodeIds: ['H1'], note: 'Applied', resolvedAt: NOW },
        },
      },
    };

    const md = exportGraphToMarkdown(graph, { title: 'Latency study', detailLevel: 'full' }).markdown;

    // Objectives
    expect(md).toContain('## Objectives');
    expect(md).toContain('**Done when**: P99 stays below 500ms for 24h.');
    expect(md).toContain('- No schema migration');
    expect(md).toContain('- Zero downtime');

    // Risk & negative polarity & finished action with attached evidence
    expect(md).toContain('### H1: Lock contention on hot row (`investigating`) [RISK]');
    expect(md).toContain('### C1: Block deploy until lock is removed (`negative`)');
    expect(md).toContain('### A1: Switch counter to async rollup (`finished`)');
    expect(md).toContain('- **Supports** — **E1: Benchmark after patch** (verified): P99 dropped to 180ms.');
    expect(md).toContain('[Benchmark report](https://example.com/bench)');

    // Heading demotion + local image sanitization + external image preserved
    expect(md).toContain('#### Query');
    expect(md).toContain('# comment inside code fence');
    expect(md).toContain('*(Local image omitted: Shot)*');
    expect(md).toContain('![Ext](https://example.com/chart.png)');

    // Open items include sent items and exclude unsent drafts / resolved memos
    expect(md).toContain('## Open Questions & Pending Items');
    expect(md).toContain('**Waiting on human** (H1: Lock contention on hot row): Confirm prod table size Options: `Small` / `Large`');
    expect(md).toContain('**Waiting on agent** (O1: Reduce tail latency): Review constraints');
    expect(md).toContain('**Waiting on `ops/db-tune/C1`** (A1: Switch counter to async rollup): Wait for index');
    expect(md).toContain('**Outdated / needs review** (C1: Block deploy until lock is removed): upstream changed (H1, `node_updated`)');
    expect(md).toContain('**Pending memo** (M1): Check read replicas too');
    expect(md).not.toContain('Unsent draft ask');
    expect(md).not.toContain('Unsent draft memo');
    expect(md).not.toContain('Already resolved memo');

    // Unlinked evidence preserved
    expect(md).toContain('## Unlinked Evidence');
    expect(md).toContain('### E2: Unattached log note');
  });
});

describe('sanitizeLocalAssets & shiftMarkdownHeadings', () => {
  it('rewrites local Verigraph asset links including titles, angle brackets, and HTML img tags', () => {
    const input = [
      '![Pool chart](/api/assets/abc.png)',
      '![With title](/api/assets/titled.png "chart title")',
      '![Angle](</api/assets/angle.png>)',
      '![](/api/assets/noalt.png)',
      '<img src="/api/assets/raw.png" alt="Raw shot" />',
      '![Ext](https://example.com/a.png)',
    ].join(' | ');
    const out = sanitizeLocalAssets(input);
    expect(out).toContain('*(Local image omitted: Pool chart)*');
    expect(out).toContain('*(Local image omitted: With title)*');
    expect(out).toContain('*(Local image omitted: Angle)*');
    expect(out).toContain('*(Local image omitted)*');
    expect(out).toContain('*(Local image omitted: Raw shot)*');
    expect(out).toContain('![Ext](https://example.com/a.png)');
  });

  it('shifts headings outside fenced blocks, ignores inline triple backticks, and handles leading spaces', () => {
    const input = '  # Top\n```inline``` text\n## Sub\n```bash\n# shell comment\n```\n~~~\n# tilde fence\n~~~\n### Deep';
    const out = shiftMarkdownHeadings(input, 4);
    expect(out).toBe('  #### Top\n```inline``` text\n##### Sub\n```bash\n# shell comment\n```\n~~~\n# tilde fence\n~~~\n###### Deep');
  });

  it('handles Mermaid reserved keywords/id collisions, bracketed reference titles, and multiline evidence summaries', () => {
    const graph: HypothesisGraph = {
      version: 1,
      nodes: {
        end: { id: 'end', kind: 'symptom', title: 'Keyword id', createdAt: NOW, updatedAt: NOW },
        'H-1': { id: 'H-1', kind: 'hypothesis', title: 'Hyp dash', status: 'validated', createdAt: NOW, updatedAt: NOW },
        H_1: { id: 'H_1', kind: 'hypothesis', title: 'Hyp underscore', status: 'pending', createdAt: NOW, updatedAt: NOW },
        E1: {
          id: 'E1',
          kind: 'evidence',
          title: 'Multiline check',
          summary: 'Line one\nLine two',
          references: [{ title: '[SEV-1] Postmortem', url: 'https://example.com/wiki/Foo_(bar)' }],
          createdAt: NOW,
          updatedAt: NOW,
        },
      },
      edges: {
        e1: { id: 'e1', source: 'end', target: 'H-1', relation: 'suggests', createdAt: NOW },
        e2: { id: 'e2', source: 'end', target: 'H_1', relation: 'suggests', createdAt: NOW },
        e3: { id: 'e3', source: 'E1', target: 'H-1', relation: 'supports', createdAt: NOW },
      },
      memos: {},
    };
    const md = exportGraphToMarkdown(graph, { title: 'Edge cases' }).markdown;
    expect(md).toContain('n_end["end: Keyword id"]');
    expect(md).toContain('H_1["H_1: Hyp underscore (pending)"]');
    expect(md).toContain('H_1_2["H-1: Hyp dash (validated)"]');
    expect(md).toContain('- **Supports** — **E1: Multiline check**: Line one\n  Line two');
    expect(md).toContain('[\\[SEV-1\\] Postmortem](<https://example.com/wiki/Foo_(bar)>)');
  });
});
