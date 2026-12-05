import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { HypothesisGraph } from '../domain/types.ts';

export interface NodeRefContextValue {
  /** Localized graph used for previews. */
  graph: HypothesisGraph;
  /** IDs that pass the current filters and are therefore on the canvas. */
  visibleIds: ReadonlySet<string>;
  /** All node IDs, used to detect mentions in free text. */
  nodeIds: readonly string[];
  /** Selects the node and asks the canvas to center on it. */
  jumpTo: (id: string) => void;
}

const NodeRefContext = createContext<NodeRefContextValue | null>(null);

export function NodeRefProvider({
  graph,
  visibleIds,
  jumpTo,
  children,
}: Omit<NodeRefContextValue, 'nodeIds'> & { children: ReactNode }) {
  const nodeIds = useMemo(() => Object.keys(graph.nodes), [graph]);
  const value = useMemo(() => ({ graph, visibleIds, nodeIds, jumpTo }), [graph, visibleIds, nodeIds, jumpTo]);
  return <NodeRefContext.Provider value={value}>{children}</NodeRefContext.Provider>;
}

export function useNodeRefs(): NodeRefContextValue {
  const value = useContext(NodeRefContext);
  if (!value) throw new Error('useNodeRefs must be used inside <NodeRefProvider>');
  return value;
}
