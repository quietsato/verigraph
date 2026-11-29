import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { EyeOff, MousePointerClick } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { ConfidenceBar, SeverityBadge, StatusBadge } from './DagNode';
import { MarkdownSummary } from './MarkdownSummary';
import { useNodeRefs } from './NodeRefContext';
import { KIND_META, nodeSource } from './presentation';
import { computePopoverPosition, type PopoverPosition, type PreviewPlacement } from './popoverPosition';

export type { PreviewPlacement } from './popoverPosition';

const OPEN_DELAY_MS = 120;

/** Containers whose text a left-placed popover must not cover. */
const BOUNDARY_SELECTOR = '.side-panel, .inspector';

interface NodePreviewPopoverProps {
  popoverId: string;
  nodeId: string;
  anchor: HTMLElement;
  placement: PreviewPlacement;
}

/** Card-like preview of a DAG node, portaled to `<body>` so no `overflow` container clips it. */
export function NodePreviewPopover({ popoverId, nodeId, anchor, placement }: NodePreviewPopoverProps) {
  const { t } = useI18n();
  const { graph, visibleIds } = useNodeRefs();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const node = graph.nodes[nodeId];

  let inCount = 0;
  let outCount = 0;
  for (const edge of Object.values(graph.edges)) {
    if (edge.target === nodeId) inCount++;
    if (edge.source === nodeId) outCount++;
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Triggers inside the side panel float the popover over the canvas, left of the panel border.
    const container = placement === 'left' ? anchor.closest(BOUNDARY_SELECTOR) : null;
    const boundary = container?.getBoundingClientRect();
    setPosition(
      computePopoverPosition(
        anchor.getBoundingClientRect(),
        { width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight },
        placement,
        boundary ? { left: boundary.left, right: boundary.right } : undefined,
      ),
    );
  }, [anchor, placement, node]);

  if (!node) return null;
  const meta = KIND_META[node.kind];
  const Icon = meta.icon;
  const source = nodeSource(node);
  const hidden = !visibleIds.has(node.id);

  const style: CSSProperties = position
    ? { left: position.x, top: position.y }
    : { left: 0, top: 0, visibility: 'hidden' };

  return createPortal(
    <div
      ref={ref}
      id={popoverId}
      role="tooltip"
      className={`node-preview kind-${node.kind} ${node.kind === 'hypothesis' ? `status-${node.status}` : ''} ${
        node.kind === 'symptom' && node.severity ? `severity-${node.severity}` : ''
      } ${
        position ? `side-${position.side}` : ''
      }`}
      style={style}
    >
      <div className="node-preview-header">
        <span className="kind-label">
          <Icon size={12} strokeWidth={2} />
          {t.kind[node.kind]}
        </span>
        <code className="node-preview-id">{node.id}</code>
        <span className="dag-node-spacer" />
        {node.kind === 'symptom' && node.severity && <SeverityBadge severity={node.severity} />}
        {node.kind === 'hypothesis' && <StatusBadge status={node.status} />}
      </div>

      <p className="node-preview-title">{node.title}</p>

      {node.kind === 'hypothesis' ? (
        <ConfidenceBar value={node.confidence} />
      ) : (
        source && (
          <span className="source-tag node-preview-source" title={source}>
            {source}
          </span>
        )
      )}

      {node.summary && (
        <MarkdownSummary text={node.summary} variant="compact" className="node-preview-summary" />
      )}

      {hidden && (
        <p className="node-preview-hidden">
          <EyeOff size={11} /> {t.nodeRef.hidden}
        </p>
      )}

      <div className="node-preview-footer">
        <span>{t.nodeRef.edgeCount(inCount, outCount)}</span>
        <span className="node-preview-hint">
          <MousePointerClick size={11} /> {t.nodeRef.jumpHint}
        </span>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Hover/focus preview wiring for any element that refers to a node.
 * Spread `triggerProps` onto the trigger and render `popover` next to it.
 */
export function useNodePreview(nodeId: string, placement: PreviewPlacement) {
  const popoverId = useId();
  const triggerRef = useRef<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const clearTimer = () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
  };

  const openNow = useCallback(() => {
    clearTimer();
    if (triggerRef.current) setAnchor(triggerRef.current);
  }, []);

  const openSoon = useCallback(() => {
    clearTimer();
    timer.current = window.setTimeout(openNow, OPEN_DELAY_MS);
  }, [openNow]);

  const close = useCallback(() => {
    clearTimer();
    setAnchor(null);
  }, []);

  const open = anchor !== null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    // Any scroll or resize moves the anchor; closing is simpler and less jumpy than tracking it.
    const onMove = () => close();
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, close]);

  useEffect(() => clearTimer, []);

  const setTriggerRef = useCallback((el: HTMLElement | null) => {
    triggerRef.current = el;
  }, []);

  return {
    close,
    triggerProps: {
      ref: setTriggerRef,
      onMouseEnter: openSoon,
      onMouseLeave: close,
      onFocus: openNow,
      onBlur: close,
      'aria-describedby': open ? popoverId : undefined,
    },
    popover: anchor ? (
      <NodePreviewPopover popoverId={popoverId} nodeId={nodeId} anchor={anchor} placement={placement} />
    ) : null,
  };
}
