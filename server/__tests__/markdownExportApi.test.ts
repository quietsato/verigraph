import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { KPI_API_PATH, UI_USE_API_PATH, workspacePaths, type KpiReport } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const cliPath = path.join(repoRoot, 'scripts/verigraph-cli.mjs');

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function runCli(args: string[], baseUrl: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, VERIGRAPH_URL: baseUrl };
    delete env.VERIGRAPH_PROJECT;
    delete env.VERIGRAPH_INVESTIGATION;
    execFile(process.execPath, [cliPath, ...args], { env }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

describe('Markdown export HTTP, CLI, and KPIs', () => {
  it('exports the graph as Markdown via HTTP with detail/mermaid options and validates bad query params', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-md-'));
    const draftsFile = path.join(dir, 'drafts.jsonl');
    const server = createScenarioServer({ intervalMs: 100, draftsFile });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }), () => server.dispose(), http.close);

    // Create a fresh investigation and populate a mini DAG.
    await fetch(`${http.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'ops', name: 'Ops' }),
    });
    await fetch(`${http.baseUrl}/api/projects/ops/investigations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'slow-api', title: 'Slow API response' }),
    });
    const base = workspacePaths.graph('ops', 'slow-api');
    await fetch(`${http.baseUrl}${base}/symptoms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'P99 above 3s', severity: 'high' }),
    });
    await fetch(`${http.baseUrl}${base}/hypotheses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'DB pool saturated',
        status: 'validated',
        summary: 'All 50 connections active.',
        detail: '```sql\nSELECT count(*) FROM pg_stat_activity;\n```',
        links: [{ fromNodeId: 'S1', relation: 'suggests' }],
      }),
    });

    const summaryRes = await fetch(`${http.baseUrl}${workspacePaths.graphMarkdown('ops', 'slow-api')}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.headers.get('content-type')).toContain('text/markdown');
    const summaryMd = await summaryRes.text();
    expect(summaryMd).toContain('# Slow API response (`ops/slow-api`)');
    expect(summaryMd).toContain('```mermaid');
    expect(summaryMd).not.toContain('SELECT count(*)');

    const fullNoMermaidRes = await fetch(
      `${http.baseUrl}${workspacePaths.graphMarkdown('ops', 'slow-api', { detail: 'full', mermaid: false })}`,
    );
    expect(fullNoMermaidRes.status).toBe(200);
    const fullNoMermaidMd = await fullNoMermaidRes.text();
    expect(fullNoMermaidMd).not.toContain('```mermaid');
    expect(fullNoMermaidMd).toContain('SELECT count(*)');

    const badDetail = await fetch(`${http.baseUrl}${base}/markdown?detail=verbose`);
    expect(badDetail.status).toBe(400);

    const badMermaid = await fetch(`${http.baseUrl}${base}/markdown?mermaid=maybe`);
    expect(badMermaid.status).toBe(400);

    // Delta since the version of the export above: only the new evidence and the edited hypothesis.
    const since = Number(fullNoMermaidRes.headers.get('x-verigraph-version'));
    await fetch(`${http.baseUrl}${base}/evidence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Pool wait time 2.4s', summary: 'Measured at peak.', evaluations: [{ targetId: 'H1', relation: 'supports' }] }),
    });
    await fetch(`${http.baseUrl}${workspacePaths.graphNode('ops', 'slow-api', 'H1')}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: 'All 50 connections active at peak.' }),
    });
    const deltaRes = await fetch(`${http.baseUrl}${workspacePaths.graphMarkdown('ops', 'slow-api', { detail: 'full', since })}`);
    expect(deltaRes.status).toBe(200);
    const delta = await deltaRes.text();
    expect(delta).toContain(`changes since version ${since}`);
    expect(delta).toContain('1 added, 1 updated, 0 removed or retracted');
    expect(delta).toContain('E1: Pool wait time 2.4s');
    expect(delta).toContain('All 50 connections active at peak.');
    expect(delta).toContain('E1 --supports--> H1');
    expect(delta).not.toContain('P99 above 3s');
    const full = await (await fetch(`${http.baseUrl}${workspacePaths.graphMarkdown('ops', 'slow-api', { detail: 'full' })}`)).text();
    expect(delta.length).toBeLessThan(full.length);
    expect(deltaRes.headers.get('x-verigraph-full-chars')).toBe(String(full.length));

    // A question asked on a node changes no content but the open items, so the diff is still offered.
    const sinceQuestion = Number(deltaRes.headers.get('x-verigraph-version'));
    await fetch(`${http.baseUrl}${base}/nodes/H1/request-human`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ask: 'Raise the pool size?' }),
    });
    const askRes = await fetch(`${http.baseUrl}${workspacePaths.graphMarkdown('ops', 'slow-api', { since: sinceQuestion })}`);
    expect(askRes.headers.get('x-verigraph-delta-changes')).toBe('1');
    expect(await askRes.text()).toContain('Raise the pool size?');

    expect((await fetch(`${http.baseUrl}${base}/markdown?since=abc`)).status).toBe(400);
    expect((await fetch(`${http.baseUrl}${base}/markdown?since=99999`)).status).toBe(409);

    // CLI export-md
    const cli = await runCli(['export-md', '--project', 'ops', '--investigation', 'slow-api', '--full', '--no-mermaid'], http.baseUrl);
    expect(cli.code).toBe(0);
    expect(cli.stderr).toBe('');
    expect(cli.stdout).toBe(await (await fetch(`${http.baseUrl}${workspacePaths.graphMarkdown('ops', 'slow-api', { detail: 'full', mermaid: false })}`)).text());
    const cliDelta = await runCli(['export-md', '--project', 'ops', '--investigation', 'slow-api', '--full', '--since', String(since)], http.baseUrl);
    expect(cliDelta.stdout).toContain('E1: Pool wait time 2.4s');

    // KPI recording & reporting for markdown-export
    const openKpi = await fetch(`${http.baseUrl}${UI_USE_API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'ops', investigationId: 'slow-api', variant: 'markdown-export', action: 'open' }),
    });
    expect(openKpi.status).toBe(200);
    const useKpi = await fetch(`${http.baseUrl}${UI_USE_API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'ops', investigationId: 'slow-api', variant: 'markdown-export', action: 'use' }),
    });
    expect(useKpi.status).toBe(200);

    await fetch(`${http.baseUrl}${UI_USE_API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'ops', investigationId: 'slow-api', variant: 'markdown-diff', action: 'use', chars: 300, fullChars: 1200 }),
    });
    const kpiReport = (await (await fetch(`${http.baseUrl}${KPI_API_PATH}?project=ops`)).json()) as KpiReport;
    expect(kpiReport.markdownDiff).toEqual({ chars: 300, fullChars: 1200 });
    expect(kpiReport.uiUse['markdown-export']).toEqual({ open: 1, use: 1 });
    expect(kpiReport.metrics['markdown-export']).toEqual({ opportunities: 1, uses: 1 });
  });
});
