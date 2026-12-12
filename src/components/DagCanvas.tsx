import { branchMode } from '../trial/OptionBranches.tsx';
import { SUMMARY_PREVIEW_HEIGHT } from '../layout/elkLayout.ts';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useReactFlow,
  useUpdateNodeInternals,
  useViewportStore,
  type Edge,
  type NodeMouseHandler,
  type NodeTypes,
  type OnNodesChange,
} from '@xyflow/react';
import { ArrowDown, ArrowRight, Check, CircleHelp, Ellipsis, Layers, LocateFixed, Map as MapIcon, NotebookPen, Turtle, type LucideIcon } from 'lucide-react';
import { answeredRequest, isFinishedNextAction, type GraphEdge, type GraphNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { useTheme } from '../theme/ThemeContext.tsx';
import { HANDLE_IDS, flowEndpoints, isEvidential, type LayoutDirection } from '../graph/direction.ts';
import { partitionEvidence, type AttachedEvidence } from '../graph/evidence.ts';
import { evidenceCountsOf, type EvidenceCounts, type LayoutLink } from '../graph/filter.ts';
import {
  computeElkLayout,
  estimateNodeSize,
  nodeSize,
  type NodeSize,
  type Point,
} from '../layout/elkLayout.ts';
import { FIT_INSETS, boundsOfLayout, computeFitViewport } from '../layout/fitViewport.ts';
import { loadCanvasFitMode, saveCanvasFitMode, type CanvasFitMode } from '../layout/panelPrefs.ts';
import { CanvasHelpPopover, HELP_TOGGLE_CLASS } from './CanvasHelpPopover.tsx';
import {
  CanvasHoverContext,
  DagNode,
  EvidenceInteractionContext,
  type CanvasHover,
  type DagFlowNode,
  type DagNodeData,
  type EvidenceInteraction,
} from './DagNode.tsx';
import { CopyIdsMenuItems, openMenuAt } from './CopyIdsMenu.tsx';
import { useInputMode } from './InputModeContext.tsx';
import { isImeKey } from './keys.ts';
import { OVERLAY_SELECTOR, QuickMemoPopover, withNodeId } from './MemoInbox.tsx';
import { recordUiUse } from '../sse/http.ts';
import { FitModeControl } from './FitModeControl.tsx';
import { CANVAS_HOVER_DELAY_MS, NodePreviewPopover, usePreviewController } from './NodePreviewPopover.tsx';
import {
  CANVAS_PALETTE,
  RELATION_META,
  formatCanvasEdgeLabel,
  isInconclusiveConclusionEdge,
  isInconclusiveOutgoingEdge,
  isNegativeConclusionEdge,
  isObsoleteNextActionEdge,
  isRuledOutConclusionEdge,
  isValidatedRiskConclusionEdge,
  minimapColor,
} from './presentation.ts';

const nodeTypes: NodeTypes = { dag: DagNode };

const NO_LAYOUT_LINKS: readonly LayoutLink[] = [];

export const FIT_VIEW_OPTIONS = {
  /** Extra top & left padding keeps fitted cards clear of the floating FilterBar and bottom-left Controls. */
  padding: { top: '76px', right: '36px', bottom: '36px', left: '64px' },
  duration: 450,
  maxZoom: 1.15,
} as const;

/** Below this zoom level, unselected edge labels hide automatically so dense overviews stay uncluttered. */
export const EDGE_LABEL_ZOOM_THRESHOLD = 0.68;

/** Asks the canvas to center on a node. A new nonce repeats the jump for the same node. */
export interface FocusRequest {
  id: string;
  nonce: number;
}

const FOCUS_ZOOM = { min: 0.9, max: 1.3 } as const;
/** Card titles stay legible from about this zoom; touch opens the graph no smaller. */
const TOUCH_READABLE_ZOOM = 0.6;
const FOCUS_PULSE_MS = 1400;

/** Ids of the dot markers drawn at both ends of evidential edges in expanded mode. */
const DOT_MARKER = { supports: 'vg-dot-supports', refutes: 'vg-dot-refutes' } as const;

interface DagCanvasProps {
  trialView?: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /**
   * Layout-only ordering constraints that bridge nodes hidden by a filter, so
   * downstream cards keep their layer. Never drawn as edges.
   */
  layoutLinks?: readonly LayoutLink[];
  /** Grounded evidence counts over the whole graph, keyed by hypothesis id. */
  evidenceCounts: Record<string, EvidenceCounts>;
  direction: LayoutDirection;
  onDirectionChange: (direction: LayoutDirection) => void;
  /** Draw evidence as separate DAG nodes instead of rows inside hypothesis cards. */
  expandEvidence: boolean;
  onExpandEvidenceChange: (expand: boolean) => void;
  selectedId: string | null;
  focusRequest?: FocusRequest | null;
  onSelect: (id: string | null) => void;
  /** Suppress the "no nodes match" hint, e.g. while a parent shows its own empty state. */
  hideEmptyHint?: boolean;
  /** Application font scale: card sizes and edge labels grow with it. */
  fontScale?: number;
  /** Text typeface; card sizes are estimated, so a change only needs a fresh layout. */
  fontFamily?: string;
  /** Whether hovering a canvas card opens a floating summary popover (off by default). */
  canvasHoverPreview?: boolean;
  /**
   * Auto-follow of the latest updated node. While on, a focus on a freshly
   * streamed layout wins over the automatic re-fit, so the view pans to the
   * change instead of zooming out to the whole graph.
   */
  followLatest?: boolean;
  /** Shows the follow toggle in the canvas controls when given. */
  onFollowLatestChange?: (enabled: boolean) => void;
  /** Slow mode; the toggle shows in the canvas controls when onSlowModeChange is given. */
  slowMode?: boolean;
  onSlowModeChange?: (enabled: boolean) => void;
  /** Writes slow mode is holding back; a button under the toggle shows them all at once. */
  backlog?: number;
  onFlushBacklog?: () => void;
  /** Cards a streamed write added or changed, keyed by node id. */
  changeMarks?: ReadonlyMap<string, NonNullable<DagNodeData['change']>>;
  /** Nodes that changed since the reader's baseline; the rest step back while there are any. */
  sinceChanges?: NonNullable<DagNodeData['since']>;
  /** The open investigation; right-clicking a card then offers to copy its ids. */
  copyScope?: { projectId: string; investigationId: string } | null;
  /** Writes a memo to the open investigation; the canvas then offers its memo form, also from a card's menu. */
  onAddMemo?: (text: string, draft: boolean) => Promise<boolean>;
}

/** A layout result paired with the exact inputs it was computed for. */
interface LayoutSnapshot {
  branches: Set<string>;
  nodes: GraphNode[];
  edges: GraphEdge[];
  layoutLinks: readonly LayoutLink[];
  direction: LayoutDirection;
  positions: Record<string, Point>;
  sizes: Record<string, NodeSize>;
  attachments: Record<string, AttachedEvidence[]>;
  hostsByEvidence: Record<string, string[]>;
}

export function DagCanvas({
  trialView,
  nodes,
  edges,
  layoutLinks = NO_LAYOUT_LINKS,
  evidenceCounts,
  direction,
  onDirectionChange,
  expandEvidence,
  onExpandEvidenceChange,
  selectedId,
  focusRequest = null,
  onSelect,
  hideEmptyHint = false,
  fontScale = 1,
  fontFamily = '',
  canvasHoverPreview: hoverPreviewSetting = false,
  followLatest = false,
  onFollowLatestChange,
  slowMode = false,
  onSlowModeChange,
  backlog = 0,
  onFlushBacklog,
  changeMarks,
  sinceChanges,
  copyScope = null,
  onAddMemo,
}: DagCanvasProps) {
  const { fitView, setCenter, getZoom, setViewport } = useReactFlow();
  // A tap fires mouseenter too, so in touch mode a preview would pop over the card being opened.
  const { mode: inputMode } = useInputMode();
  const canvasHoverPreview = hoverPreviewSetting && inputMode === 'mouse';
  const updateNodeInternals = useUpdateNodeInternals();
  const zoomedOut = useViewportStore((s) => s.transform[2] < EDGE_LABEL_ZOOM_THRESHOLD);
  const { t } = useI18n();
  const ariaLabelConfig = useMemo(() => {
    const a = t.canvas.flowAria;
    return {
      'controls.ariaLabel': a.controls,
      'controls.zoomIn.ariaLabel': a.zoomIn,
      'controls.zoomOut.ariaLabel': a.zoomOut,
      'minimap.ariaLabel': a.minimap,
      'node.a11yDescription.default': a.node,
      'node.a11yDescription.keyboardDisabled': a.node,
    };
  }, [t]);
  const { theme } = useTheme();
  const palette = CANVAS_PALETTE[theme];
  const [layout, setLayout] = useState<LayoutSnapshot | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  // Preserves React Flow's measured DOM dimensions across controlled `flowNodes`
  // rebuilds (e.g. incremental SSE diffs). Without `measured`, `@xyflow/system`'s
  // `parseHandles` wipes `internals.handleBounds` on unchanged nodes whose
  // ResizeObserver won't fire again, causing their edges to disappear.
  const measuredRef = useRef<Map<string, { width: number; height: number }>>(new Map());
  const handleNodesChange = useCallback<OnNodesChange<DagFlowNode>>((changes) => {
    for (const change of changes.getByType('dimensions')) {
      if (change.dimensions) measuredRef.current.set(change.id, change.dimensions);
    }
    for (const change of changes.getByType('remove')) {
      measuredRef.current.delete(change.id);
    }
  }, []);
  // Hidden by default: on a small graph it is only noise in the corner.
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [hoveredEvidenceId, setHoveredEvidenceId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const helpId = useId();
  const previewId = useId();

  // Canvas hover preview. Its state lives beside `flowNodes`, never inside it,
  // so opening a preview never makes React Flow re-measure the cards.
  const {
    target: preview,
    openSoon: openPreviewSoon,
    scheduleClose: schedulePreviewClose,
    close: closePreview,
    popoverProps: previewPopoverProps,
  } = usePreviewController(CANVAS_HOVER_DELAY_MS);
  const canvasHover = useMemo<CanvasHover>(
    () => ({
      previews: canvasHoverPreview,
      enter: (nodeId, anchor) => {
        if (canvasHoverPreview) openPreviewSoon({ nodeId, anchor });
      },
      leave: schedulePreviewClose,
      close: closePreview,
    }),
    [canvasHoverPreview, openPreviewSoon, schedulePreviewClose, closePreview],
  );
  useEffect(() => {
    if (!canvasHoverPreview) closePreview();
  }, [canvasHoverPreview, closePreview]);

  // Attached mode folds evidence into hypothesis cards, so the DAG only carries forward edges.
  const view = useMemo(() => {
    if (expandEvidence) return { nodes, edges, attachments: {}, hostsByEvidence: {} };
    return partitionEvidence(nodes, edges);
  }, [nodes, edges, expandEvidence]);

  const expanded = branchMode === 'selected' && view.nodes.some(n =>
    n.id === selectedId && n.kind === 'decision' && n.comparison) ? selectedId : null;
  useEffect(() => {
    let cancelled = false;
    const branches = new Set<string>();
    const sizes: Record<string, NodeSize> = {};
    for (const node of view.nodes) {
      const rows = view.attachments[node.id] ?? [];
      sizes[node.id] = estimateNodeSize(
        node,
        rows.map((r) => ({ title: r.evidence.title, shared: r.hostCount > 1 })),
        fontScale,
      );
      if (branchMode && node.kind === 'decision' && node.comparison && (branchMode === 'all' || expanded === node.id)) {
        branches.add(node.id);
        sizes[node.id]!.height += Math.round((Math.min(5, node.comparison.options.length) * 34 - SUMMARY_PREVIEW_HEIGHT) * fontScale);
      }
    }
    computeElkLayout(view.nodes, view.edges, direction, sizes, layoutLinks)
      .then(({ positions }) => {
        if (cancelled) return;
        setLayout({ ...view, layoutLinks, direction, positions, sizes, branches });
        setLayoutError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLayoutError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [view, layoutLinks, direction, fontScale, fontFamily, expanded]);

  // Quick fit: the main button repeats the last picked mode, and automatic re-fits follow it too.
  const wrapRef = useRef<HTMLDivElement>(null);
  // The cards floating at the top left stop above the zoom controls; they read the controls' room from the bottom here.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = wrap?.parentElement;
    const controls = wrap?.querySelector('.react-flow__controls');
    if (!canvas || !controls || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const room = canvas.getBoundingClientRect().bottom - controls.getBoundingClientRect().top;
      canvas.style.setProperty('--canvas-controls-room', `${Math.round(room)}px`);
    });
    observer.observe(controls);
    return () => observer.disconnect();
  }, []);
  const [fitMode, setFitMode] = useState<CanvasFitMode>(() => loadCanvasFitMode());
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const touchRef = useRef(inputMode === 'touch');
  touchRef.current = inputMode === 'touch';
  const applyFitMode = useCallback(
    (mode: CanvasFitMode, duration: number = FIT_VIEW_OPTIONS.duration, automatic = false) => {
      const current = layoutRef.current;
      const wrap = wrapRef.current;
      // On touch, a fit nobody asked for never shrinks the graph past reading size; the start of the flow shows first.
      const readable = automatic && touchRef.current;
      const covered = coveredRight(wrap);
      const fitOptions = { ...FIT_VIEW_OPTIONS, padding: { ...FIT_VIEW_OPTIONS.padding, right: `${FIT_INSETS.right + covered}px` as const }, duration };
      if (!current || !wrap) {
        void fitView(fitOptions);
        return;
      }
      const byId = new Map(current.nodes.map((n) => [n.id, n]));
      const sizeOf = (id: string) => nodeSize(byId.get(id)!, current.sizes);
      // In the trial, keep the incoming findings and choices readable. Manual fit still shows the full DAG.
      const focusBranches = automatic && current.branches.size > 0;
      const ids = focusBranches ? [...current.branches, ...current.edges
        .filter(edge => edge.relation === 'informs' && current.branches.has(edge.target))
        .map(edge => edge.source)] : [...byId.keys()];
      const bounds = boundsOfLayout(ids, current.positions, sizeOf);
      // Nothing laid out yet: a fitView here would wait for the first cards and then undo the real fit.
      if (!bounds) return;
      if (wrap.clientWidth === 0 || wrap.clientHeight === 0) {
        void fitView(fitOptions);
        return;
      }
      const viewport = computeFitViewport(
        bounds,
        { width: wrap.clientWidth, height: wrap.clientHeight },
        focusBranches ? 'all' : mode,
        focusBranches ? {
          minZoom: current.branches.size === 1 ? 0.85 : 0.2,
          anchor: boundsOfLayout([...current.branches], current.positions, sizeOf),
          insets: { top: filterBarInset(wrap), right: FIT_INSETS.right + covered },
        } : readable
          ? { minZoom: TOUCH_READABLE_ZOOM, anchor: boundsOfLayout(rootIds(current), current.positions, sizeOf), insets: { top: filterBarInset(wrap), right: FIT_INSETS.right + covered } }
          : { insets: { right: FIT_INSETS.right + covered } },
      );
      void setViewport(viewport, { duration });
    },
    [fitView, setViewport],
  );
  const pickFitMode = useCallback(
    (mode: CanvasFitMode) => {
      setFitMode(mode);
      saveCanvasFitMode(mode);
      applyFitMode(mode);
    },
    [applyFitMode],
  );
  const fitModeRef = useRef(fitMode);
  fitModeRef.current = fitMode;
  const followLatestRef = useRef(followLatest);
  followLatestRef.current = followLatest;
  // The layout the last focus request centered on. A re-fit scheduled for that
  // same layout would undo the pan, so follow mode lets the focus win.
  const focusedLayoutRef = useRef<LayoutSnapshot | null>(null);

  // Re-fit when the visible node set, the edge set (including the layout-only
  // bridges across hidden nodes) or direction changes: filters, streamed
  // additions, reset. Content-only updates such as a summary edit keep the
  // user's viewport.
  const fitKey = useMemo(
    () =>
      layout
        ? [
            trialView,
            layout.direction,
            ...layout.branches,
            layout.nodes.map((n) => n.id).join(','),
            layout.edges.map((e) => e.id).join(','),
            layout.layoutLinks.map((l) => `${l.from}>${l.to}`).join(','),
          ].join('|')
        : null,
    [layout, trialView],
  );
  // A canvas hidden behind the compact overview tab has no size yet, so its first fit waits until it shows.
  const [wrapShown, setWrapShown] = useState(false);
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(() => setWrapShown(wrap.clientWidth > 0 && wrap.clientHeight > 0));
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);
  const fittedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (fitKey === null || !wrapShown || fittedKeyRef.current === fitKey) return;
    const frame = requestAnimationFrame(() => {
      fittedKeyRef.current = fitKey;
      const current = layoutRef.current;
      // Direction flips and filter changes produce a layout nobody focused, so they still re-fit.
      if (followLatestRef.current && current && focusedLayoutRef.current === current) return;
      applyFitMode(fitModeRef.current, FIT_VIEW_OPTIONS.duration, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [fitKey, wrapShown, applyFitMode]);

  // Center on the requested node once its layout is known, then pulse it so
  // the eye finds it. Attached evidence has no card of its own, so the first
  // hypothesis hosting it stands in. Hidden nodes have no position and are skipped.
  // A node that was just streamed in is already in `view` but not yet in the
  // async ELK `layout`: the request stays pending until the layout catches up.
  const [pulse, setPulse] = useState<(FocusRequest & { evidenceId?: string }) | null>(null);
  const handledNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!focusRequest || !layout || handledNonce.current === focusRequest.nonce) return;
    const targetId = layout.positions[focusRequest.id]
      ? focusRequest.id
      : layout.hostsByEvidence[focusRequest.id]?.find((id) => layout.positions[id]);
    const node = targetId ? layout.nodes.find((n) => n.id === targetId) : undefined;
    const position = targetId ? layout.positions[targetId] : undefined;
    if (!node || !position) {
      const hosts: readonly string[] | undefined = (view.hostsByEvidence as Record<string, string[]>)[focusRequest.id];
      const expectedInView = view.nodes.some((n) => n.id === focusRequest.id) || Boolean(hosts?.length);
      // Hidden by a filter: nothing to wait for.
      if (!expectedInView) handledNonce.current = focusRequest.nonce;
      return;
    }
    handledNonce.current = focusRequest.nonce;
    focusedLayoutRef.current = layout;
    const size = nodeSize(node, layout.sizes);
    const zoom = Math.min(Math.max(getZoom(), FOCUS_ZOOM.min), FOCUS_ZOOM.max);
    // Center in the part of the canvas the overlaid panel leaves visible.
    const covered = coveredRight(wrapRef.current);
    void setCenter(position.x + size.width / 2 + covered / (2 * zoom), position.y + size.height / 2, { zoom, duration: 450 });
    setPulse({
      id: node.id,
      nonce: focusRequest.nonce,
      ...(node.id !== focusRequest.id ? { evidenceId: focusRequest.id } : {}),
    });
  }, [focusRequest, layout, view, setCenter, getZoom]);

  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(null), FOCUS_PULSE_MS);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  const neighbourIds = useMemo(() => neighbourIdsOf(layout, selectedId), [layout, selectedId]);

  const interaction = useMemo<EvidenceInteraction>(
    () => ({
      activeEvidenceId:
        hoveredEvidenceId ??
        (selectedId && layout?.hostsByEvidence[selectedId] ? selectedId : null) ??
        // A focused evidence row lights up while its host card pulses.
        pulse?.evidenceId ??
        null,
      selectedId,
      onSelect: (id) => onSelect(id),
      onHover: setHoveredEvidenceId,
    }),
    [hoveredEvidenceId, selectedId, layout, pulse, onSelect],
  );

  // A hovered row that disappears (filter, reset) must not keep its highlight.
  useEffect(() => {
    if (hoveredEvidenceId && layout && !layout.hostsByEvidence[hoveredEvidenceId]) setHoveredEvidenceId(null);
  }, [hoveredEvidenceId, layout]);

  // Force handle measurement after layout commits so newly streamed nodes,
  // direction flips, and attached-evidence height changes always render edges.
  useEffect(() => {
    if (!layout) return;
    const present = new Set(layout.nodes.map((n) => n.id));
    for (const id of measuredRef.current.keys()) {
      if (!present.has(id)) measuredRef.current.delete(id);
    }
    if (layout.nodes.length === 0) return;
    const ids = layout.nodes.map((n) => n.id);
    const frame = requestAnimationFrame(() => updateNodeInternals(ids));
    return () => cancelAnimationFrame(frame);
  }, [layout, updateNodeInternals]);

  // The newest batch keeps a static mark under reduced motion, where the glow does not play.
  const latestChangeNonce = useMemo(
    () => Math.max(0, ...[...(changeMarks?.values() ?? [])].map((m) => m.nonce)),
    [changeMarks],
  );

  const flowNodes = useMemo<DagFlowNode[]>(() => {
    if (!layout) return [];
    const selectedIsAttached = selectedId !== null && layout.hostsByEvidence[selectedId] !== undefined;
    const successors = new Map<string, string>();
    if (branchMode) for (const n of layout.nodes) {
      if (n.kind === 'decision' && n.replaces) successors.set(n.replaces, n.id);
    }
    return layout.nodes.map((node) => {
      const size = nodeSize(node, layout.sizes);
      const measured = measuredRef.current.get(node.id);
      const compare = branchMode === 'all' && selectedId && layout.branches.has(selectedId) && layout.branches.has(node.id);
      const dimmed = !compare && selectedId !== null && node.id !== selectedId && !neighbourIds.has(node.id);
      const since = sinceChanges && sinceChanges.size > 0 ? sinceChanges : undefined;
      const sinceOld =
        since !== undefined && !since.has(node.id) && !(layout.attachments[node.id] ?? []).some((a) => since.has(a.evidence.id));
      return {
        id: node.id,
        type: 'dag',
        position: layout.positions[node.id] ?? { x: 0, y: 0 },
        initialWidth: size.width,
        initialHeight: size.height,
        ...(measured ? { measured } : {}),
        style: { width: size.width, minHeight: size.height },
        selected: node.id === selectedId,
        className: `${dimmed ? 'is-dimmed' : ''}${sinceOld ? ' is-since-old' : ''}`,
        data: {
          node,
          branches: layout.branches.has(node.id),
          successor: successors.get(node.id),
          ...(since ? { since } : {}),
          direction: layout.direction,
          related: neighbourIds.has(node.id) && !selectedIsAttached,
          pulse: pulse?.id === node.id ? pulse.nonce : undefined,
          change: changeOf(changeMarks?.get(node.id), latestChangeNonce),
          ...(node.kind === 'hypothesis'
            ? { evidence: evidenceCountsOf(evidenceCounts, node.id), attached: layout.attachments[node.id] }
            : node.kind === 'next_action' && layout.attachments[node.id]
              ? { attached: layout.attachments[node.id] }
              : {}),
        },
      };
    });
  }, [layout, selectedId, neighbourIds, pulse, evidenceCounts, changeMarks, latestChangeNonce, sinceChanges]);

  const flowEdges = useMemo<Edge[]>(() => {
    if (!layout) return [];
    const handles = HANDLE_IDS[layout.direction];
    const labelFontSize = Math.round(12 * fontScale * 10) / 10;
    const selectedLabelFontSize = Math.round(12.5 * fontScale * 10) / 10;
    const nodeById = new Map(layout.nodes.map((n) => [n.id, n]));
    return layout.edges.map((edge) => {
      const meta = RELATION_META[edge.relation];
      const sourceNode = nodeById.get(edge.source);
      const ruledOut = isRuledOutConclusionEdge(edge, sourceNode);
      const inconclusive = isInconclusiveOutgoingEdge(edge, sourceNode);
      const inconclusiveConcludes = isInconclusiveConclusionEdge(edge, sourceNode);
      const obsoleteTarget = isObsoleteNextActionEdge(edge, nodeById.get(edge.target));
      // Edges into a finished next action keep their violet but recede, arrowhead included, with the faded card.
      const finishedTarget = isFinishedNextAction(nodeById.get(edge.target));
      // Violet (inconclusive) wins over rose so the uncertainty warning is never lost.
      // A confirmed risk drives its conclusion in rose even when the conclusion omits `polarity`.
      const negativeTarget =
        !inconclusive &&
        (isNegativeConclusionEdge(edge, nodeById.get(edge.target)) || isValidatedRiskConclusionEdge(edge, sourceNode));
      const color = obsoleteTarget
        ? palette.relation.derives
        : inconclusive
          ? palette.inconclusiveEdge
          : negativeTarget
            ? palette.negativeConclusion
            : palette.relation[edge.relation];
      const dashed = meta.dashed || ruledOut || inconclusive || obsoleteTarget;
      const { from, to } = flowEndpoints(edge);
      const touchesSelection = selectedId !== null && (edge.source === selectedId || edge.target === selectedId);
      const dimmed = selectedId !== null && !touchesSelection;
      // Signal relations keep their color; the rest stay slate. Selection sharpens
      // the touching edges and their labels, everything else recedes.
      const signal = isEvidential(edge.relation);
      // `concludes` and `proposes` are forward flow (arrowhead) but keep their
      // signal color: emerald and violet, violet when leaving an inconclusive
      // hypothesis, rose when entering a negative conclusion or leaving a validated risk,
      // or muted slate dashed when pointing to an obsolete next action.
      const concludes = edge.relation === 'concludes';
      const proposes = edge.relation === 'proposes' && !obsoleteTarget;
      const colored = !obsoleteTarget && (signal || concludes || proposes || inconclusive);
      const emphasizedLabel = ruledOut || inconclusiveConcludes;
      const stroke = touchesSelection && !colored ? palette.edgeHighlight : color;
      // Evidential edges carry no direction of flow, so they end in quiet dots
      // instead of an arrowhead that would point back upstream.
      const markers = signal
        ? { markerStart: DOT_MARKER[edge.relation as 'supports' | 'refutes'], markerEnd: DOT_MARKER[edge.relation as 'supports' | 'refutes'] }
        : { markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 14, height: 14 } };
      const showLabel = !zoomedOut || touchesSelection;
      return {
        id: edge.id,
        source: from,
        target: to,
        sourceHandle: handles.source,
        targetHandle: handles.target,
        type: 'default',
        label: showLabel ? formatCanvasEdgeLabel(edge, sourceNode, t) : undefined,
        ...markers,
        animated: touchesSelection && !dashed,
        selectable: false,
        focusable: false,
        className: `dag-edge relation-${edge.relation}${ruledOut ? ' is-ruled-out' : ''}${inconclusive ? ' is-inconclusive' : ''}${negativeTarget ? ' is-negative-conclusion' : ''}${finishedTarget ? ' is-finished-target' : ''}${dimmed ? ' is-dimmed' : ''}${touchesSelection ? ' is-highlighted' : ''}`,
        style: {
          stroke,
          strokeOpacity: touchesSelection ? 1 : colored ? 0.88 : 0.58,
          strokeWidth: concludes || proposes ? (touchesSelection ? 2.5 : finishedTarget ? 1.5 : 2) : touchesSelection ? 2 : signal || inconclusive ? 1.5 : 1.25,
          strokeDasharray: dashed ? '5 4' : undefined,
        },
        labelStyle: touchesSelection
          ? { fill: colored ? color : palette.labelTextStrong, fontSize: selectedLabelFontSize, fontWeight: 600 }
          : emphasizedLabel
            ? { fill: color, fillOpacity: 1, fontSize: labelFontSize, fontWeight: 600 }
            : { fill: colored ? color : palette.labelText, fillOpacity: colored ? 0.85 : 1, fontSize: labelFontSize, fontWeight: 500 },
        labelBgStyle: touchesSelection
          ? { fill: palette.labelBgStrong, fillOpacity: 1, stroke: emphasizedLabel ? color : palette.labelBorderStrong, strokeWidth: 1 }
          : emphasizedLabel
            ? { fill: palette.labelBgStrong, fillOpacity: 0.92, stroke: color, strokeWidth: 0.85 }
            : { fill: palette.labelBg, fillOpacity: palette.labelBgOpacity, strokeWidth: 0 },
        labelBgPadding: [5, 2] as [number, number],
        labelBgBorderRadius: 4,
        zIndex: touchesSelection ? 10 : 0,
      };
    });
  }, [layout, selectedId, zoomedOut, t, palette, fontScale]);

  const handleNodeClick = useCallback<NodeMouseHandler>(
    (_event, node) => {
      closePreview();
      onSelect(node.id);
    },
    [closePreview, onSelect],
  );
  const handleNodeMouseEnter = useCallback<NodeMouseHandler>(
    (event, node) => {
      if (!canvasHoverPreview) return;
      if (event.currentTarget instanceof HTMLElement) openPreviewSoon({ nodeId: node.id, anchor: event.currentTarget });
    },
    [canvasHoverPreview, openPreviewSoon],
  );
  const handleNodeMouseLeave = useCallback<NodeMouseHandler>(() => schedulePreviewClose(), [schedulePreviewClose]);
  const nodeMenuRef = useRef<HTMLDivElement>(null);
  const [menuNodeId, setMenuNodeId] = useState<string | null>(null);
  const menuAt = useRef({ x: 0, y: 0 });
  const handleNodeContextMenu = useCallback<NodeMouseHandler>(
    (event, node) => {
      if (!copyScope) return;
      event.preventDefault();
      closePreview();
      setMenuNodeId(node.id);
      const { clientX, clientY } = event;
      menuAt.current = { x: clientX, y: clientY };
      // Open after React renders the menu's items for this node, so its size is known.
      requestAnimationFrame(() => {
        if (nodeMenuRef.current) openMenuAt(nodeMenuRef.current, clientX, clientY);
      });
    },
    [copyScope, closePreview],
  );

  // The memo form's unsent text, per investigation, so an id written for one never lands in another.
  const memoRef = useRef<HTMLDivElement>(null);
  const [memoOrigin, setMemoOrigin] = useState<'canvas-memo' | 'node-memo' | null>(null);
  const memoOriginRef = useRef(memoOrigin);
  memoOriginRef.current = memoOrigin;
  const memoReturnFocus = useRef<HTMLElement | null>(null);
  const [memoOpenCount, setMemoOpenCount] = useState(0);
  const [memoTexts, setMemoTexts] = useState<Record<string, string>>({});
  const memoScope = copyScope ? `${copyScope.projectId}/${copyScope.investigationId}` : '';
  const memoScopeRef = useRef(memoScope);
  memoScopeRef.current = memoScope;
  const setMemoText = useCallback((text: string) => setMemoTexts((all) => ({ ...all, [memoScope]: text })), [memoScope]);
  const closeMemo = useCallback(() => {
    const memo = memoRef.current;
    if (!memo?.matches(':popover-open')) return;
    memo.hidePopover();
    setMemoOrigin(null);
    if (memoReturnFocus.current?.isConnected) memoReturnFocus.current.focus();
    memoReturnFocus.current = null;
  }, []);
  // Counts `open` only from closed, or when a node's menu takes over a form opened elsewhere.
  const openMemo = useCallback(
    (origin: 'canvas-memo' | 'node-memo', x: number, y: number, nodeId?: string) => {
      const memo = memoRef.current;
      if (!memo || !copyScope) return;
      if (nodeId) setMemoTexts((all) => ({ ...all, [memoScope]: withNodeId(all[memoScope] ?? '', nodeId) }));
      const focusForm = () => setMemoOpenCount((n) => n + 1);
      if (memo.matches(':popover-open')) {
        focusForm();
        if (origin === 'node-memo' && memoOriginRef.current !== origin) {
          setMemoOrigin(origin);
          recordUiUse(copyScope, origin, 'open');
        }
        return;
      }
      memoReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setMemoOrigin(origin);
      recordUiUse(copyScope, origin, 'open');
      // Place it once the form is rendered, so its full height is kept inside the viewport.
      requestAnimationFrame(() => {
        openMenuAt(memo, x, y);
        focusForm();
      });
    },
    [copyScope, memoScope],
  );
  // From the button, the `M` key or the touch menu: beside the canvas controls.
  const openMemoFromControls = useCallback(() => {
    const r = wrapRef.current?.querySelector('.react-flow__controls')?.getBoundingClientRect();
    openMemo('canvas-memo', r ? r.right + 6 : 8, r ? r.bottom : 8);
  }, [openMemo]);
  const toggleMemo = useCallback(() => {
    if (memoRef.current?.matches(':popover-open')) closeMemo();
    else openMemoFromControls();
  }, [closeMemo, openMemoFromControls]);
  useEffect(closeMemo, [memoScope, closeMemo]);
  useEffect(() => {
    if (!onAddMemo || !copyScope) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isImeKey(e)) return;
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      if (document.querySelector(OVERLAY_SELECTOR)) return;
      // Only while the canvas shows, not under another tab or panel of a narrow layout.
      const wrap = wrapRef.current;
      const r = wrap?.getBoundingClientRect();
      if (!wrap || !r || !wrap.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) return;
      e.preventDefault();
      openMemoFromControls();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAddMemo, copyScope, openMemoFromControls]);

  const handlePaneClick = useCallback(() => {
    closePreview();
    onSelect(null);
  }, [closePreview, onSelect]);

  // A card that unmounts (filter, reset, mode switch) takes its preview with it.
  useEffect(() => {
    if (preview && !preview.anchor.isConnected) closePreview();
  }, [layout, preview, closePreview]);

  const expandLabel = expandEvidence ? t.canvas.attachEvidence : t.canvas.expandEvidence;

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <svg className="dag-marker-defs" aria-hidden="true" focusable="false">
        <defs>
          {(['supports', 'refutes'] as const).map((relation) => (
            <marker
              key={relation}
              id={DOT_MARKER[relation]}
              viewBox="0 0 10 10"
              refX="5"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              markerUnits="userSpaceOnUse"
            >
              <circle cx="5" cy="5" r="4" fill={palette.relation[relation]} />
            </marker>
          ))}
        </defs>
      </svg>
      <CanvasHoverContext.Provider value={canvasHover}>
      <EvidenceInteractionContext.Provider value={interaction}>
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onNodeClick={handleNodeClick}
        onNodeContextMenu={handleNodeContextMenu}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        onPaneClick={handlePaneClick}
        onMoveStart={closePreview}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        // Dragging already pans. With Space as the pan key, React Flow cancels Space on every
        // <summary> in the page, so the sidebar's and inspector's sections would not toggle with it.
        panActivationKeyCode={null}
        forceColorMode={theme}
        ariaLabelConfig={ariaLabelConfig}
        minZoom={0.2}
        maxZoom={2}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1} color={palette.gridDot} />
        <Controls showFitView={false} showInteractive={false} position="bottom-left">
          {/* Sits right under zoom out, where the built-in fit button used to be. */}
          <FitModeControl mode={fitMode} onPick={pickFitMode} />
          {inputMode === 'touch' ? (
            <>
            {backlog > 0 && onFlushBacklog && (
              <ControlButton onClick={onFlushBacklog} className="slow-backlog-btn" title={t.slowMode.flushTitle} aria-label={t.slowMode.flushTitle}>
                {t.slowMode.backlog(backlog)}
              </ControlButton>
            )}
            {/* Pinch already zooms, so the buttons kept out here are the ones a single finger needs. */}
            <CanvasMoreMenu
              items={[
                ...(onFollowLatestChange
                  ? [{ key: 'follow', group: 0, Icon: LocateFixed, label: t.canvas.moreMenu.follow, checked: followLatest, onSelect: () => onFollowLatestChange(!followLatest) }]
                  : []),
                ...(onSlowModeChange
                  ? [{ key: 'slow', group: 0, Icon: Turtle, label: t.canvas.moreMenu.slow, checked: slowMode, onSelect: () => onSlowModeChange(!slowMode) }]
                  : []),
                ...(['RIGHT', 'DOWN'] as const).map((d) => ({
                  key: d,
                  group: 1,
                  Icon: d === 'RIGHT' ? ArrowRight : ArrowDown,
                  label: t.canvas.moreMenu.direction[d],
                  checked: direction === d,
                  radio: true,
                  onSelect: () => onDirectionChange(d),
                })),
                { key: 'expand', group: 2, Icon: Layers, label: t.canvas.moreMenu.expandEvidence, checked: expandEvidence, onSelect: () => onExpandEvidenceChange(!expandEvidence) },
                { key: 'minimap', group: 2, Icon: MapIcon, label: t.canvas.showMiniMap, checked: showMiniMap, onSelect: () => setShowMiniMap((on) => !on) },
                ...(onAddMemo && copyScope ? [{ key: 'memo', group: 3, Icon: NotebookPen, label: t.memo.quickOpen, onSelect: openMemoFromControls }] : []),
                { key: 'help', group: 3, Icon: CircleHelp, label: t.canvas.help, className: HELP_TOGGLE_CLASS, onSelect: () => setHelpOpen((on) => !on) },
              ]}
            />
            </>
          ) : (
            <>
              {onFollowLatestChange && <FollowLatestControlButton active={followLatest} onToggle={onFollowLatestChange} />}
              {onSlowModeChange && <SlowModeControlButton active={slowMode} onToggle={onSlowModeChange} />}
              {backlog > 0 && onFlushBacklog && (
                <ControlButton onClick={onFlushBacklog} className="slow-backlog-btn" title={t.slowMode.flushTitle} aria-label={t.slowMode.flushTitle}>
                  {t.slowMode.backlog(backlog)}
                </ControlButton>
              )}
              {/* Layout direction sits with zoom and fit: all of them change how the graph is viewed. */}
              <ControlButton
                onClick={() => onDirectionChange(direction === 'RIGHT' ? 'DOWN' : 'RIGHT')}
                className="dir-toggle"
                title={t.canvas.directionTitle(t.canvas.direction[direction])}
                aria-label={t.canvas.directionTitle(t.canvas.direction[direction])}
              >
                {direction === 'RIGHT' ? <ArrowRight /> : <ArrowDown />}
                <span className="dir-toggle-label">{direction === 'RIGHT' ? 'LR' : 'TB'}</span>
              </ControlButton>
              <ControlButton
                onClick={() => onExpandEvidenceChange(!expandEvidence)}
                className={expandEvidence ? 'is-active' : ''}
                title={expandLabel}
                aria-label={t.canvas.expandEvidence}
                aria-pressed={expandEvidence}
              >
                <Layers />
              </ControlButton>
              <ControlButton
                onClick={() => setShowMiniMap((on) => !on)}
                className={showMiniMap ? 'is-active' : ''}
                title={showMiniMap ? t.canvas.hideMiniMap : t.canvas.showMiniMap}
                aria-label={showMiniMap ? t.canvas.hideMiniMap : t.canvas.showMiniMap}
                aria-pressed={showMiniMap}
              >
                <MapIcon />
              </ControlButton>
              {onAddMemo && copyScope && (
                <ControlButton onClick={toggleMemo} title={t.memo.quickOpenKey} aria-label={t.memo.quickOpen} aria-haspopup="dialog" aria-expanded={memoOrigin !== null}>
                  <NotebookPen />
                </ControlButton>
              )}
              <ControlButton
                onClick={() => setHelpOpen((on) => !on)}
                className={`${HELP_TOGGLE_CLASS} ${helpOpen ? 'is-active' : ''}`}
                title={t.canvas.help}
                aria-label={t.canvas.help}
                aria-expanded={helpOpen}
                aria-controls={helpOpen ? helpId : undefined}
                aria-haspopup="dialog"
              >
                <CircleHelp />
              </ControlButton>
            </>
          )}
        </Controls>
        {showMiniMap && (
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            nodeColor={(n) => minimapColor((n as DagFlowNode).data.node, theme)}
            nodeStrokeWidth={0}
            nodeBorderRadius={4}
            bgColor={palette.minimapBg}
            maskColor={palette.minimapMask}
            maskStrokeColor={palette.minimapMaskStroke}
            maskStrokeWidth={1}
            style={{ width: 168, height: 108 }}
          />
        )}
      </ReactFlow>
      {copyScope && (
        <div
          ref={nodeMenuRef}
          className="ws-inv-menu"
          role="menu"
          aria-label={menuNodeId ? t.workspace.nodeMenu(menuNodeId) : undefined}
          popover="auto"
        >
          {menuNodeId && onAddMemo && (
            <>
              <button
                type="button"
                role="menuitem"
                className="ws-inv-menu-item"
                onClick={() => {
                  nodeMenuRef.current?.hidePopover();
                  // Below the node rather than at the pointer, so the form leaves the node it is about in view.
                  const r = wrapRef.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(menuNodeId)}"]`)?.getBoundingClientRect();
                  openMemo('node-memo', r ? r.left : menuAt.current.x, r ? r.bottom + 6 : menuAt.current.y, menuNodeId);
                }}
              >
                <NotebookPen className="icon-xs" aria-hidden />
                <span className="ws-inv-menu-text">{t.memo.aboutNode(menuNodeId)}</span>
              </button>
              <hr className="ws-inv-menu-sep" />
            </>
          )}
          {menuNodeId && (
            <CopyIdsMenuItems
              target={{ ...copyScope, nodeId: menuNodeId }}
              onDone={() => nodeMenuRef.current?.hidePopover()}
            />
          )}
        </div>
      )}
      </EvidenceInteractionContext.Provider>
      </CanvasHoverContext.Provider>

      {onAddMemo && copyScope && (
        <QuickMemoPopover
          popoverRef={memoRef}
          open={memoOrigin !== null}
          openCount={memoOpenCount}
          onClose={closeMemo}
          onAdd={onAddMemo}
          text={memoTexts[memoScope] ?? ''}
          onTextChange={setMemoText}
          onMention={(action) => recordUiUse(copyScope, 'memo-mention', action)}
          onSent={() => {
            // A send that finishes after switching investigations leaves the new one's form alone.
            if (memoScopeRef.current !== memoScope) return;
            if (memoOrigin) recordUiUse(copyScope, memoOrigin, 'use');
            closeMemo();
          }}
        />
      )}

      {helpOpen && <CanvasHelpPopover id={helpId} onClose={closeHelp} />}
      {preview && (
        <NodePreviewPopover
          popoverId={previewId}
          nodeId={preview.nodeId}
          anchor={preview.anchor}
          placement="right"
          hint="select"
          {...previewPopoverProps}
        />
      )}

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

const changeOf = (mark: DagNodeData['change'], latestNonce: number): DagNodeData['change'] =>
  mark && { ...mark, latest: mark.nonce === latestNonce };

/** Canvas-controls toggle for auto-following the latest updated node. */
export function FollowLatestControlButton({
  active,
  onToggle,
}: {
  active: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useI18n();
  const title = active ? t.follow.disableTitle : t.follow.enableTitle;
  return (
    <ControlButton
      onClick={() => onToggle(!active)}
      className={`follow-control-btn ${active ? 'is-active' : ''}`}
      title={title}
      aria-label={t.follow.ariaLabel}
      aria-pressed={active}
    >
      <LocateFixed />
    </ControlButton>
  );
}

export function SlowModeControlButton({
  active,
  onToggle,
}: {
  active: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <ControlButton
      onClick={() => onToggle(!active)}
      className={`slow-control-btn ${active ? 'is-active' : ''}`}
      title={active ? t.slowMode.disableTitle : t.slowMode.enableTitle}
      aria-label={t.slowMode.ariaLabel}
      aria-pressed={active}
    >
      <Turtle />
    </ControlButton>
  );
}

interface CanvasMoreItem {
  key: string;
  /** Items of one group sit together; a rule separates the groups. */
  group: number;
  Icon: LucideIcon;
  label: string;
  /** On/off state; leave out for a plain action. */
  checked?: boolean;
  /** One of a set where exactly one is checked. */
  radio?: boolean;
  className?: string;
  onSelect: () => void;
}

/** Touch-mode overflow for the canvas controls: the view toggles that a single finger rarely needs. */
function CanvasMoreMenu({ items }: { items: readonly CanvasMoreItem[] }) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // Light dismiss closes the menu before the click lands, so the press itself remembers whether it was open.
  const wasOpen = useRef(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const sync = () => setOpen(menu.matches(':popover-open'));
    menu.addEventListener('toggle', sync);
    return () => menu.removeEventListener('toggle', sync);
  }, []);
  // A view left on (a held-back stream above all) should not hide behind a closed menu.
  const anyOn = items.some((item) => item.checked && !item.radio);
  return (
    <>
      <ControlButton
        className={`canvas-more-btn ${anyOn ? 'has-on' : ''}`}
        title={t.canvas.moreControls}
        aria-label={t.canvas.moreControls}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onPointerDown={() => {
          wasOpen.current = menuRef.current?.matches(':popover-open') ?? false;
        }}
        onClick={(e) => {
          const menu = menuRef.current;
          if (!menu || wasOpen.current) {
            wasOpen.current = false;
            return;
          }
          const r = e.currentTarget.getBoundingClientRect();
          openMenuAt(menu, r.right + 6, r.bottom);
        }}
      >
        <Ellipsis />
      </ControlButton>
      <div ref={menuRef} id={menuId} className="ws-inv-menu canvas-more-menu" role="menu" aria-label={t.canvas.moreControls} popover="auto">
        {items.map(({ key, group, Icon, label, checked, radio, className, onSelect }, i) => (
          <Fragment key={key}>
            {i > 0 && items[i - 1]!.group !== group && <hr className="ws-inv-menu-sep" />}
            <button
              type="button"
              role={checked === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox'}
              aria-checked={checked}
              className={`ws-inv-menu-item ${className ?? ''}`}
              onClick={() => {
                // On/off items stay open so several can be flipped in a row and the check is seen to change.
                if (checked === undefined || radio) menuRef.current?.hidePopover();
                onSelect();
              }}
            >
              <Icon className="icon-xs" aria-hidden />
              <span className="ws-inv-menu-text">{label}</span>
              {checked && <Check className="icon-xs canvas-more-check" aria-hidden />}
            </button>
          </Fragment>
        ))}
      </div>
    </>
  );
}

/** Cards nothing flows into: where a reader starts. */
function rootIds(layout: LayoutSnapshot): string[] {
  const downstream = new Set([...layout.edges.map((e) => flowEndpoints(e).to), ...layout.layoutLinks.map((l) => l.to)]);
  return layout.nodes.map((n) => n.id).filter((id) => !downstream.has(id));
}

/** Width of the canvas's right edge hidden under a panel floating over it; 0 when the panel sits beside the canvas. */
function coveredRight(wrap: HTMLElement | null): number {
  if (!wrap) return 0;
  return parseFloat(getComputedStyle(wrap).getPropertyValue('--canvas-covered-right')) || 0;
}

/** Room above the fitted graph: the floating FilterBar wraps to two rows on a phone, taller than `FIT_INSETS.top` assumes. */
function filterBarInset(wrap: HTMLElement): number {
  const bar = wrap.parentElement?.querySelector('.filter-bar');
  if (!bar) return FIT_INSETS.top;
  return Math.max(FIT_INSETS.top, bar.getBoundingClientRect().bottom - wrap.getBoundingClientRect().top + 16);
}

/** The nodes that stay lit around the selection. Selected attached evidence lights up every card that hosts it, and an answered question lights the answer's evidence wherever it sits. */
export function neighbourIdsOf(layout: Pick<LayoutSnapshot, 'nodes' | 'edges' | 'attachments' | 'hostsByEvidence'> | null, selectedId: string | null): Set<string> {
  const ids = new Set<string>();
  if (!layout || !selectedId) return ids;
  for (const hostId of layout.hostsByEvidence[selectedId] ?? []) ids.add(hostId);
  for (const e of layout.edges) {
    if (e.source === selectedId) ids.add(e.target);
    if (e.target === selectedId) ids.add(e.source);
  }
  // Evidence folded into a card is not in the layout's nodes, only in its attachments.
  const selected =
    layout.nodes.find((n) => n.id === selectedId) ??
    Object.values(layout.attachments)
      .flat()
      .find((a) => a.evidence.id === selectedId)?.evidence;
  for (const id of (selected && answeredRequest(selected)?.answer.nodeIds) ?? []) {
    ids.add(id);
    for (const hostId of layout.hostsByEvidence[id] ?? []) ids.add(hostId);
  }
  return ids;
}
