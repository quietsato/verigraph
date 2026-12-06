import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { HypothesisGraph, WaitTarget } from '../domain/types.ts';
import type { InvestigationSummary, ProjectSummary } from '../domain/workspace.ts';

export interface NodeRefContextValue {
  /** Localized graph used for previews. */
  graph: HypothesisGraph;
  /** IDs that pass the current filters and are therefore on the canvas. */
  visibleIds: ReadonlySet<string>;
  /** All node IDs, used to detect mentions in free text. */
  nodeIds: readonly string[];
  /** Selects the node and asks the canvas to center on it. */
  jumpTo: (id: string) => void;
  /** Project IDs, used to detect `<project>/<investigation>` mentions in free text. */
  projectIds: readonly string[];
  /** The named investigation, or null when it does not exist (any more). */
  findInvestigation: (projectId: string, investigationId: string) => InvestigationSummary | null;
  /** Opens another investigation, selecting the node when one is named. */
  openTarget: (target: WaitTarget) => void;
}

const NO_PROJECTS: readonly ProjectSummary[] = [];
const noop = () => {};

const NodeRefContext = createContext<NodeRefContextValue | null>(null);

export function NodeRefProvider({
  graph,
  visibleIds,
  jumpTo,
  projects = NO_PROJECTS,
  openTarget = noop,
  children,
}: Pick<NodeRefContextValue, 'graph' | 'visibleIds' | 'jumpTo'> & {
  projects?: readonly ProjectSummary[];
  openTarget?: (target: WaitTarget) => void;
  children: ReactNode;
}) {
  const nodeIds = useMemo(() => Object.keys(graph.nodes), [graph]);
  const value = useMemo(() => {
    const projectIds = projects.map((p) => p.id);
    const findInvestigation = (projectId: string, investigationId: string) =>
      projects.find((p) => p.id === projectId)?.investigations.find((i) => i.id === investigationId) ?? null;
    return { graph, visibleIds, nodeIds, jumpTo, projectIds, findInvestigation, openTarget };
  }, [graph, visibleIds, nodeIds, jumpTo, projects, openTarget]);
  return <NodeRefContext.Provider value={value}>{children}</NodeRefContext.Provider>;
}

export function useNodeRefs(): NodeRefContextValue {
  const value = useContext(NodeRefContext);
  if (!value) throw new Error('useNodeRefs must be used inside <NodeRefProvider>');
  return value;
}
