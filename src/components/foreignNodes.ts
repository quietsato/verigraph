import { useEffect, useState } from 'react';
import type { GraphNode } from '../domain/types.ts';
import { requestJson } from '../sse/http.ts';
import { workspacePaths } from '../sse/protocol.ts';

export type ForeignNodes = Readonly<Record<string, GraphNode>>;
type Fetcher = (projectId: string, investigationId: string) => Promise<ForeignNodes>;

const fetchNodes: Fetcher = async (projectId, investigationId) =>
  (await requestJson<{ graph: { nodes: ForeignNodes } }>(workspacePaths.graph(projectId, investigationId))).graph.nodes;

/** One entry per investigation: the version it was fetched at and the pending or settled result. */
const cache = new Map<string, { version: number; nodes: Promise<ForeignNodes> }>();

/**
 * Nodes of another investigation, fetched once per investigation and version.
 * Every mention of the same investigation shares one request, and a newer
 * `version` replaces the entry. A failed request is dropped so a later call retries.
 */
export function loadForeignNodes(
  projectId: string,
  investigationId: string,
  version: number,
  fetcher: Fetcher = fetchNodes,
): Promise<ForeignNodes> {
  const key = `${projectId}/${investigationId}`;
  const hit = cache.get(key);
  if (hit && hit.version >= version) return hit.nodes;
  const nodes = fetcher(projectId, investigationId);
  const entry = { version, nodes };
  cache.set(key, entry);
  nodes.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  return nodes;
}

/** Test hook: forget every fetched investigation. */
export function clearForeignNodes(): void {
  cache.clear();
}

/**
 * The nodes of `projectId/investigationId` at `version`, or `undefined` while
 * loading, after a failure, or when `enabled` is false.
 */
export function useForeignNodes(
  projectId: string,
  investigationId: string,
  version: number | undefined,
  enabled: boolean,
): ForeignNodes | undefined {
  const [state, setState] = useState<{ key: string; nodes: ForeignNodes } | null>(null);
  const key = `${projectId}/${investigationId}@${version}`;
  useEffect(() => {
    if (!enabled || version === undefined) return;
    let live = true;
    loadForeignNodes(projectId, investigationId, version).then(
      (nodes) => live && setState({ key, nodes }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [enabled, projectId, investigationId, version, key]);
  // Keep showing the previous version's nodes while a newer one loads.
  return enabled && state?.key.startsWith(`${projectId}/${investigationId}@`) ? state.nodes : undefined;
}
