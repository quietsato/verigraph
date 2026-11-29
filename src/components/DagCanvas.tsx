import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Edge,
  type NodeMouseHandler,
  type NodeTypes,
} from '@xyflow/react';
import type { GraphEdge, GraphNode } from '../domain/types';
import { useI18n } from '../i18n/I18nContext';
import { HANDLE_IDS, flowEndpoints, type LayoutDirection } from '../graph/direction';
import { NODE_SIZE, computeElkLayout, type Point } from '../layout/elkLayout';
import { DagNode, type DagFlowNode } from './DagNode';
import { RELATION_META, nodeAccent } from './presentation';

const nodeTypes: NodeTypes = { dag: DagNode };

export const FIT_VIEW_OPTIONS = { padding: 0.12, duration: 450, maxZoom: 1.15 } as const;

interface DagCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  direction: LayoutDirection;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Suppress the "no nodes match" hint, e.g. while a parent shows its own empty state. */
  hideEmptyHint?: boolean;
}

/** A layout result paired with the exact inputs it was computed for. */
interface LayoutSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
  direction: LayoutDirection;
  positions: Record<string, Point>;
}

export function DagCanvas({ nodes, edges, direction, selectedId, onSelect, hideEmptyHint = false }: DagCanvasProps) {
  const { fitView } = useReactFlow();
  const { t } = useI18n();
  const [layout, setLayout] = useState<LayoutSnapshot | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    computeElkLayout(nodes, edges, direction)
      .then(({ positions }) => {
        if (cancelled) return;
        setLayout({ nodes, edges, direction, positions });
        setLayoutError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLayoutError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [nodes, edges, direction]);

  // Re-fit when the visible node set or direction changes (filters, streamed
  // node additions, reset). Content-only updates such as a status change keep
  // the user's viewport.
  const fitKey = useMemo(
    () => (layout ? `${layout.direction}|${layout.nodes.map((n) => n.id).join(',')}` : null),
    [layout],
  );
  useEffect(() => {
    if (fitKey === null) return;
    const frame = requestAnimationFrame(() => {
      void fitView(FIT_VIEW_OPTIONS);
    });
    return () => cancelAnimationFrame(frame);
  }, [fitKey, fitView]);

  const neighbourIds = useMemo(() => {
    const ids = new Set<string>();
    if (!layout || !selectedId) return ids;
    for (const e of layout.edges) {
      if (e.source === selectedId) ids.add(e.target);
      if (e.target === selectedId) ids.add(e.source);
    }
    return ids;
  }, [layout, selectedId]);

  const flowNodes = useMemo<DagFlowNode[]>(() => {
    if (!layout) return [];
    return layout.nodes.map((node) => {
      const size = NODE_SIZE[node.kind];
      return {
        id: node.id,
        type: 'dag',
        position: layout.positions[node.id] ?? { x: 0, y: 0 },
        width: size.width,
        height: size.height,
        selected: node.id === selectedId,
        className: selectedId && node.id !== selectedId && !neighbourIds.has(node.id) ? 'is-dimmed' : '',
        data: { node, direction: layout.direction, related: neighbourIds.has(node.id) },
      };
    });
  }, [layout, selectedId, neighbourIds]);

  const flowEdges = useMemo<Edge[]>(() => {
    if (!layout) return [];
    const handles = HANDLE_IDS[layout.direction];
    return layout.edges.map((edge) => {
      const meta = RELATION_META[edge.relation];
      const { from, to, reversed } = flowEndpoints(edge);
      const touchesSelection = selectedId !== null && (edge.source === selectedId || edge.target === selectedId);
      const dimmed = selectedId !== null && !touchesSelection;
      const marker = { type: MarkerType.ArrowClosed, color: meta.color, width: 16, height: 16 };
      return {
        id: edge.id,
        source: from,
        target: to,
        sourceHandle: handles.source,
        targetHandle: handles.target,
        type: 'default',
        label: edge.label ?? t.relation[edge.relation],
        ...(reversed ? { markerStart: marker } : { markerEnd: marker }),
        animated: touchesSelection && !meta.dashed,
        selectable: false,
        focusable: false,
        className: `dag-edge relation-${edge.relation}${dimmed ? ' is-dimmed' : ''}${touchesSelection ? ' is-highlighted' : ''}`,
        style: {
          stroke: meta.color,
          strokeWidth: touchesSelection ? 2.4 : 1.6,
          strokeDasharray: meta.dashed ? '6 5' : undefined,
        },
        labelStyle: { fill: meta.color, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.02em' },
        labelBgStyle: { fill: '#0b1220', fillOpacity: 0.92, stroke: meta.color, strokeOpacity: 0.35 },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 4,
        zIndex: touchesSelection ? 10 : 0,
      };
    });
  }, [layout, selectedId, t]);

  const handleNodeClick = useCallback<NodeMouseHandler>(
    (_event, node) => onSelect(node.id),
    [onSelect],
  );

  return (
    <div className="canvas-wrap">
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodeClick={handleNodeClick}
        onPaneClick={() => onSelect(null)}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        forceColorMode="dark"
        minZoom={0.2}
        maxZoom={2}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#1e293b" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          nodeColor={(n) => nodeAccent((n as DagFlowNode).data.node)}
          nodeStrokeWidth={0}
          nodeBorderRadius={6}
          maskColor="rgba(2, 6, 23, 0.72)"
          style={{ width: 180, height: 120 }}
        />
      </ReactFlow>

      {layout && layout.nodes.length === 0 && !hideEmptyHint && (
        <div className="canvas-overlay">
          <p className="canvas-overlay-title">{t.canvas.noMatchTitle}</p>
          <p className="canvas-overlay-hint">{t.canvas.noMatchHint}</p>
        </div>
      )}
      {layoutError && (
        <div className="canvas-overlay is-error">
          <p className="canvas-overlay-title">{t.canvas.layoutFailed}</p>
          <p className="canvas-overlay-hint">{layoutError}</p>
        </div>
      )}
    </div>
  );
}
