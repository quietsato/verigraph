import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import type * as events from '../../src/domain/events.ts';
import type * as types from '../../src/domain/types.ts';
import type * as workspace from '../../src/domain/workspace.ts';
import type { ServerInfo } from '../../src/sse/protocol.ts';
import { SERVER_INFO_PATH, WORKSPACE_API_PATHS, workspacePaths } from '../../src/sse/protocol.ts';
import * as api from '../openapi.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { connectSse, listen } from './sseTestClient.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

describe('OpenAPI document', () => {
  it('matches openapi.json; run `npm run openapi` after changing the schemas', () => {
    expect(readFileSync(api.OPENAPI_JSON_PATH, 'utf8')).toBe(api.renderOpenApi());
  });

  it('is satisfied by the domain types', () => {
    expectTypeOf<workspace.ActorMeta>().toExtend<z.output<typeof api.ActorMeta>>();
    expectTypeOf<types.GraphNode>().toExtend<z.output<typeof api.GraphNode>>();
    expectTypeOf<types.GraphEdge>().toExtend<z.output<typeof api.GraphEdge>>();
    expectTypeOf<types.Memo>().toExtend<z.output<typeof api.Memo>>();
    expectTypeOf<types.HypothesisGraph>().toExtend<z.output<typeof api.HypothesisGraph>>();
    expectTypeOf<workspace.ProjectMeta>().toExtend<z.output<typeof api.ProjectMeta>>();
    expectTypeOf<workspace.InvestigationSummary>().toExtend<z.output<typeof api.InvestigationSummary>>();
    expectTypeOf<events.GraphEvent>().toExtend<z.output<typeof api.GraphEvent>>();
    expectTypeOf<workspace.WorkspaceSnapshot>().toExtend<z.output<typeof api.ProjectList>>();
    expectTypeOf<ServerInfo>().toExtend<z.output<typeof api.ServerInfo>>();
  });

  it('describes what the server sends', async () => {
    const server = createScenarioServer({ intervalMs: 20 });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    cleanups.push(() => server.dispose(), http.close);
    const get = async (path: string) => (await fetch(`${http.baseUrl}${path}`)).json();

    // The demo graph starts empty; play its scenario to fill it.
    const stream = await connectSse(http.baseUrl, workspacePaths.events('demo', 'inc-4127'));
    cleanups.push(stream.close);
    await fetch(`${http.baseUrl}${workspacePaths.investigation('demo', 'inc-4127')}/scenario/start`, { method: 'POST', body: '{}' });
    for (const event of await stream.waitForEvents(20)) api.GraphEvent.parse(event);

    api.ServerInfo.parse(await get(SERVER_INFO_PATH));
    api.ProjectList.parse(await get(WORKSPACE_API_PATHS.projects));
    api.InvestigationList.parse(await get(workspacePaths.project('demo')));
    api.InvestigationList.parse(await get(workspacePaths.investigations('demo')));
    const { graph } = api.GraphResponse.parse(await get(`${workspacePaths.investigation('demo', 'inc-4127')}/graph`));
    expect(Object.keys(graph.nodes).length).toBeGreaterThan(0);
  });
});
