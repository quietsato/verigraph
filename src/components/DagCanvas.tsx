import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ControlButton,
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
import { ArrowDown, ArrowRight, Map as MapIcon } from 'lucide-react';
import { RELATION_META, minimapColor } from './presentation';

const nodeTypes: NodeTypes = { dag: DagNode };

export const FIT_VIEW_OPTIONS = { padding: 0.12, duration: 450, maxZoom: 1.15 } as const;

/** Asks the canvas to center on a node. A new nonce repeats the jump for the same node. */
export interface FocusRequest {
  id: string;
  nonce: number;
}

const FOCUS_ZOOM = { min: 0.9, max: 1.3 } as const;
const FOCUS_PULSE_MS = 1400;

interface DagCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  direction: LayoutDirection;
  onDirectionChange: (direction: LayoutDirection) => void;
  selectedId: string | null;
  focusRequest?: FocusRequest | null;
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

export function DagCanvas({
  nodes,
  edges,
  direction,
  onDirectionChange,
  selectedId,
  focusRequest = null,
  onSelect,
  hideEmptyHint = false,
}: DagCanvasProps) {
  const { fitView, setCenter, getZoom } = useReactFlow();
  const { t } = useI18n();
  const [layout, setLayout] = useState<LayoutSnapshot | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  // Hidden by default: on a small graph it is only noise in the corner.
  const [showMiniMap, setShowMiniMap] = useState(false);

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

  // Center on the requested node once its layout is known, then pulse it so
  // the eye finds it. Hidden nodes have no position, so they are skipped.
  const [pulse, setPulse] = useState<FocusRequest | null>(null);
  const handledNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!focusRequest || !layout || handledNonce.current === focusRequest.nonce) return;
    handledNonce.current = focusRequest.nonce;
    const node = layout.nodes.find((n) => n.id === focusRequest.id);
    const position = layout.positions[focusRequest.id];
    if (!node || !position) return;
    const size = NODE_SIZE[node.kind];
    const zoom = Math.min(Math.max(getZoom(), FOCUS_ZOOM.min), FOCUS_ZOOM.max);
    void setCenter(position.x + size.width / 2, position.y + size.height / 2, { zoom, duration: 450 });
    setPulse(focusRequest);
  }, [focusRequest, layout, setCenter, getZoom]);

  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(null), FOCUS_PULSE_MS);
    return () => window.clearTimeout(timer);
  }, [pulse]);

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
        data: {
          node,
          direction: layout.direction,
          related: neighbourIds.has(node.id),
          pulse: pulse?.id === node.id ? pulse.nonce : undefined,
        },
      };
    });
  }, [layout, selectedId, neighbourIds, pulse]);

  const flowEdges = useMemo<Edge[]>(() => {
    if (!layout) return [];
    const handles = HANDLE_IDS[layout.direction];
    return layout.edges.map((edge) => {
      const meta = RELATION_META[edge.relation];
      const { from, to, reversed } = flowEndpoints(edge);
      const touchesSelection = selectedId !== null && (edge.source === selectedId || edge.target === selectedId);
      const dimmed = selectedId !== null && !touchesSelection;
      // Signal relations keep their color; the rest stay slate. Selection sharpens
      // the touching edges and their labels, everything else recedes.
      const signal = edge.relation === 'supports' || edge.relation === 'refutes';
      const stroke = touchesSelection && !signal ? '#94a3b8' : meta.color;
      const marker = { type: MarkerType.ArrowClosed, color: stroke, width: 14, height: 14 };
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
          stroke,
          strokeWidth: touchesSelection ? 2 : signal ? 1.5 : 1.25,
          strokeDasharray: meta.dashed ? '5 4' : undefined,
        },
        labelStyle: touchesSelection
          ? { fill: signal ? meta.color : '#e2e8f0', fontSize: 10.5, fontWeight: 600 }
          : { fill: signal ? meta.color : '#7c8aa0', fillOpacity: signal ? 0.85 : 1, fontSize: 10, fontWeight: 500 },
        labelBgStyle: touchesSelection
          ? { fill: '#0e131c', fillOpacity: 1, stroke: 'rgba(255,255,255,0.16)', strokeWidth: 1 }
          : { fill: '#090c12', fillOpacity: 0.72, strokeWidth: 0 },
        labelBgPadding: [5, 2] as [number, number],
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
        <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="#1a2130" />
        <Controls showInteractive={false} position="bottom-left">
          {/* Layout direction sits with zoom and fit: all of them change how the graph is viewed. */}
          <ControlButton
            onClick={() => onDirectionChange(direction === 'RIGHT' ? 'DOWN' : 'RIGHT')}
            className="dir-toggle"
            title={t.canvas.directionTitle(t.canvas.direction[direction])}
            aria-label={t.canvas.directionTitle(t.canvas.direction[direction])}
          >
            {direction === 'RIGHT' ? <ArrowRight size={10} /> : <ArrowDown size={10} />}
            <span className="dir-toggle-label">{direction === 'RIGHT' ? 'LR' : 'TB'}</span>
          </ControlButton>
          <ControlButton
            onClick={() => setShowMiniMap((on) => !on)}
            className={showMiniMap ? 'is-active' : ''}
            title={showMiniMap ? t.canvas.hideMiniMap : t.canvas.showMiniMap}
            aria-label={showMiniMap ? t.canvas.hideMiniMap : t.canvas.showMiniMap}
            aria-pressed={showMiniMap}
          >
            <MapIcon size={12} />
          </ControlButton>
        </Controls>
        {showMiniMap && (
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            nodeColor={(n) => minimapColor((n as DagFlowNode).data.node)}
            nodeStrokeWidth={0}
            nodeBorderRadius={4}
            bgColor="#0b0f17"
            maskColor="rgba(9, 12, 18, 0.62)"
            maskStrokeColor="rgba(255, 255, 255, 0.14)"
            maskStrokeWidth={1}
            style={{ width: 168, height: 108 }}
          />
        )}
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
