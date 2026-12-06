import { useEffect, useState } from 'react';
import type { HypothesisGraph } from '../domain/types.ts';
import { requestJson } from '../sse/http.ts';
import { workspacePaths } from '../sse/protocol.ts';

type Fetcher = (projectId: string, investigationId: string) => Promise<HypothesisGraph>;

const fetchGraph: Fetcher = async (projectId, investigationId) =>
  (await requestJson<{ graph: HypothesisGraph }>(workspacePaths.graph(projectId, investigationId))).graph;

/** One entry per investigation: the version it was fetched at and the pending or settled result. */
const cache = new Map<string, { version: number; graph: Promise<HypothesisGraph> }>();

/**
 * The graph of another investigation, fetched once per investigation and version.
 * Every mention of the same investigation shares one request, and a newer
 * `version` replaces the entry. A failed request is dropped so a later call retries.
 */
export function loadForeignGraph(
  projectId: string,
  investigationId: string,
  version: number,
  fetcher: Fetcher = fetchGraph,
): Promise<HypothesisGraph> {
  const key = `${projectId}/${investigationId}`;
  const hit = cache.get(key);
  if (hit && hit.version >= version) return hit.graph;
  const graph = fetcher(projectId, investigationId);
  const entry = { version, graph };
  cache.set(key, entry);
  graph.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  return graph;
}

/** Test hook: forget every fetched investigation. */
export function clearForeignGraphs(): void {
  cache.clear();
}

/**
 * The graph of `projectId/investigationId` at `version`, or `undefined` while
 * loading, after a failure, or when `enabled` is false.
 */
export function useForeignGraph(
  projectId: string,
  investigationId: string,
  version: number | undefined,
  enabled: boolean,
): HypothesisGraph | undefined {
  const [state, setState] = useState<{ key: string; graph: HypothesisGraph } | null>(null);
  const key = `${projectId}/${investigationId}@${version}`;
  useEffect(() => {
    if (!enabled || version === undefined) return;
    let live = true;
    loadForeignGraph(projectId, investigationId, version).then(
      (graph) => live && setState({ key, graph }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [enabled, projectId, investigationId, version, key]);
  // Keep showing the previous version's graph while a newer one loads.
  return enabled && state?.key.startsWith(`${projectId}/${investigationId}@`) ? state.graph : undefined;
}
