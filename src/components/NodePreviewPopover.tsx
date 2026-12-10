import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Archive, EyeOff, MousePointerClick } from 'lucide-react';
import { isNegativeConclusion, isRiskHypothesis, nextActionStatus, type HypothesisGraph } from '../domain/types.ts';
import { localizeGraph } from '../i18n/demoContent.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { countHypothesisEvidence } from '../graph/filter.ts';
import { ActionStatusBadge, EvidenceCountPills, SeverityBadge, StatusBadge } from './DagNode.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { RetractedPill } from './RetractedMark.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';
import { nodeIcon, nodeKindLabel, nodeSource } from './presentation.ts';
import { computePopoverPosition, type PopoverPosition, type PreviewPlacement } from './popoverPosition.ts';
import { isImeKey } from './keys.ts';

export type { PreviewPlacement } from './popoverPosition.ts';

/** Hover delay before a preview opens from a tag or inspector row. */
export const OPEN_DELAY_MS = 280;
/** Gentler delay on the canvas (when enabled in Settings), so sweeping across cards does not flash previews. */
export const CANVAS_HOVER_DELAY_MS = 420;
/** Grace period after the cursor leaves, long enough to move it onto the preview. */
export const CLOSE_DELAY_MS = 180;

/** Containers whose text a left-placed popover must not cover. */
const BOUNDARY_SELECTOR = '.side-panel, .inspector';
/** The open side panel, which a right-placed canvas popover must not cover. */
const SIDE_PANEL_SELECTOR = '.side-panel:not([hidden])';

/** A node of another investigation: its graph, already fetched, and that investigation's ID. */
export interface ForeignPreview {
  graph: HypothesisGraph;
  investigationId: string;
  archived?: boolean;
}

export interface PreviewTarget {
  nodeId: string;
  anchor: HTMLElement;
}

const sameTarget = (a: PreviewTarget | null, b: PreviewTarget | null) =>
  a === b || (a !== null && b !== null && a.nodeId === b.nodeId && a.anchor === b.anchor);

interface PopoverHoverProps {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  popoverRef: (el: HTMLDivElement | null) => void;
}

interface NodePreviewPopoverProps extends PopoverHoverProps {
  popoverId: string;
  nodeId: string;
  anchor: HTMLElement;
  placement: PreviewPlacement;
  /** Footer hint; canvas cards select on click instead of jumping. */
  hint?: 'jump' | 'select';
  /** Preview a node of another investigation instead of this one. */
  foreign?: ForeignPreview;
}

/**
 * Card-like preview of a DAG node, portaled to `<body>` so no `overflow`
 * container clips it. The cursor can move onto it to select and copy text.
 */
export function NodePreviewPopover({
  popoverId,
  nodeId,
  anchor,
  placement,
  hint = 'jump',
  foreign,
  onMouseEnter,
  onMouseLeave,
  popoverRef,
}: NodePreviewPopoverProps) {
  const { t, locale } = useI18n();
  const refs = useNodeRefs();
  const foreignGraph = useMemo(() => foreign && localizeGraph(foreign.graph, locale), [foreign, locale]);
  const graph = foreignGraph ?? refs.graph;
  const ref = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const node = graph.nodes[nodeId];

  let inCount = 0;
  let outCount = 0;
  for (const edge of Object.values(graph.edges)) {
    if (edge.target === nodeId) inCount++;
    if (edge.source === nodeId) outCount++;
  }

  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      popoverRef(el);
    },
    [popoverRef],
  );

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The panel may live in another window; measure against the window the popover is in.
    const doc = anchor.ownerDocument;
    const view = doc.defaultView ?? window;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      // Triggers inside the side panel float the popover over the canvas, left of the panel border.
      const container = placement === 'left' ? anchor.closest(BOUNDARY_SELECTOR) : null;
      const boundary = container?.getBoundingClientRect();
      // Canvas previews stay left of the open side panel.
      const panel = placement === 'right' && !anchor.closest(BOUNDARY_SELECTOR) ? doc.querySelector(SIDE_PANEL_SELECTOR) : null;
      const panelLeft = panel?.getBoundingClientRect().left;
      const viewportWidth = panelLeft !== undefined && panelLeft > 0 ? Math.min(view.innerWidth, panelLeft) : view.innerWidth;
      setPosition(
        computePopoverPosition(
          anchor.getBoundingClientRect(),
          { width: rect.width, height: rect.height },
          { width: viewportWidth, height: view.innerHeight },
          placement,
          boundary ? { left: boundary.left, right: boundary.right } : undefined,
        ),
      );
    };
    measure();
    // Images in the summary load late and change the height.
    const observer = typeof view.ResizeObserver !== 'undefined' ? new view.ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [anchor, placement, node]);

  if (!node) return null;
  const Icon = nodeIcon(node);
  const source = nodeSource(node);
  const hidden = !foreign && !refs.visibleIds.has(node.id);
  const risk = isRiskHypothesis(node);

  const style: CSSProperties = position
    ? { left: position.x, top: position.y }
    : { left: 0, top: 0, visibility: 'hidden' };

  return createPortal(
    <div
      ref={setRef}
      id={popoverId}
      role="dialog"
      aria-modal="false"
      aria-label={node.title}
      className={`node-preview kind-${node.kind} ${
        node.kind === 'hypothesis'
          ? `status-${node.status}`
          : node.kind === 'next_action'
            ? `action-status-${nextActionStatus(node)}`
            : ''
      } ${
        node.kind === 'symptom' && node.severity ? `severity-${node.severity}` : ''
      }${isNegativeConclusion(node) ? ' polarity-negative' : ''}${risk ? ' is-risk' : ''} ${position ? `side-${position.side}` : ''}`}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      // The popover is a React child of its trigger's parent; keep its clicks from reaching row handlers.
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="node-preview-header">
        <span className="kind-label">
          <Icon className="icon-xs" strokeWidth={2} />
          {nodeKindLabel(node, t)}
        </span>
        <code className="node-preview-id">
          {foreign && <span className="cross-ref-prefix">{foreign.investigationId}</span>}
          {node.id}
        </code>
        {node.kind === 'evidence' && <RetractedPill evidence={node} />}
        <span className="dag-node-spacer" />
        {node.kind === 'symptom' && node.severity && <SeverityBadge severity={node.severity} />}
        {node.kind === 'hypothesis' && <StatusBadge status={node.status} risk={risk} />}
        {node.kind === 'next_action' && <ActionStatusBadge status={nextActionStatus(node)} />}
      </div>

      <p className={`node-preview-title${node.kind === 'evidence' && node.retracted ? ' is-retracted' : ''}`}>{node.title}</p>

      {node.kind === 'hypothesis' ? (
        <EvidenceCountPills counts={countHypothesisEvidence(graph, node.id)} />
      ) : (
        source && (
          <span className="source-tag node-preview-source" title={source}>
            {source}
          </span>
        )
      )}

      {node.summary && <MarkdownSummary text={node.summary} plainRefs className="node-preview-summary" />}

      {hidden && (
        <p className="node-preview-hidden">
          <EyeOff className="icon-xs" /> {t.nodeRef.hidden}
        </p>
      )}

      {foreign?.archived && (
        <p className="node-preview-hidden">
          <Archive className="icon-xs" /> {t.crossRef.archived}
        </p>
      )}

      <div className="node-preview-footer">
        <span>{t.nodeRef.edgeCount(inCount, outCount)}</span>
        <span className="node-preview-hint">
          <MousePointerClick className="icon-xs" />{' '}
          {foreign ? t.crossRef.openHint : hint === 'select' ? t.nodeRef.selectHint : t.nodeRef.jumpHint}
        </span>
      </div>
    </div>,
    anchor.ownerDocument.body,
  );
}

/**
 * Open/close timing shared by every preview trigger. Leaving the trigger
 * closes after `CLOSE_DELAY_MS`; entering the popover cancels that, so the
 * cursor can reach the preview and select text in it.
 */
export function usePreviewController(openDelay: number = OPEN_DELAY_MS) {
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const targetRef = useRef<PreviewTarget | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const popoverEl = useRef<HTMLDivElement | null>(null);
  const overPopover = useRef(false);

  const clearTimers = useCallback(() => {
    if (openTimer.current !== undefined) window.clearTimeout(openTimer.current);
    if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current);
    openTimer.current = undefined;
    closeTimer.current = undefined;
  }, []);

  const commit = useCallback((next: PreviewTarget | null) => {
    if (sameTarget(targetRef.current, next)) return;
    targetRef.current = next;
    if (next === null) overPopover.current = false;
    setTarget(next);
  }, []);

  const show = useCallback(
    (next: PreviewTarget) => {
      clearTimers();
      commit(next);
    },
    [clearTimers, commit],
  );

  const openSoon = useCallback(
    (next: PreviewTarget) => {
      clearTimers();
      if (sameTarget(targetRef.current, next)) return;
      openTimer.current = window.setTimeout(() => commit(next), openDelay);
    },
    [clearTimers, commit, openDelay],
  );

  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimer.current = window.setTimeout(() => commit(null), CLOSE_DELAY_MS);
  }, [clearTimers, commit]);

  const close = useCallback(() => {
    clearTimers();
    commit(null);
  }, [clearTimers, commit]);

  /** Blur closes, unless the cursor or focus went to the popover (e.g. to select text). */
  const closeOnBlur = useCallback(
    (related: EventTarget | null) => {
      if (overPopover.current) return;
      if (related instanceof Node && popoverEl.current?.contains(related)) return;
      close();
    },
    [close],
  );

  // The trigger's window, which differs from this one when the panel is in its own window.
  const view = target?.anchor.ownerDocument.defaultView ?? null;

  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      // Ignore Escape that cancels an IME conversion, e.g. in the search box.
      if (e.key === 'Escape' && !isImeKey(e)) close();
    };
    // A scroll or resize moves the anchor; closing is simpler and less jumpy than tracking it.
    // Scrolling inside a long popover is the exception.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && popoverEl.current?.contains(e.target)) return;
      close();
    };
    view.document.addEventListener('keydown', onKey);
    view.addEventListener('scroll', onScroll, true);
    view.addEventListener('resize', close);
    return () => {
      view.document.removeEventListener('keydown', onKey);
      view.removeEventListener('scroll', onScroll, true);
      view.removeEventListener('resize', close);
    };
  }, [view, close]);

  useEffect(() => clearTimers, [clearTimers]);

  const onPopoverEnter = useCallback(() => {
    overPopover.current = true;
    clearTimers();
  }, [clearTimers]);

  const onPopoverLeave = useCallback(() => {
    overPopover.current = false;
    scheduleClose();
  }, [scheduleClose]);

  const popoverRef = useCallback((el: HTMLDivElement | null) => {
    popoverEl.current = el;
  }, []);

  return {
    target,
    show,
    openSoon,
    scheduleClose,
    close,
    closeOnBlur,
    popoverProps: { onMouseEnter: onPopoverEnter, onMouseLeave: onPopoverLeave, popoverRef } satisfies PopoverHoverProps,
  };
}

/**
 * Hover/focus preview wiring for any element that refers to a node.
 * Spread `triggerProps` onto the trigger and render `popover` next to it.
 */
export function useNodePreview(nodeId: string, placement: PreviewPlacement, foreign?: ForeignPreview) {
  const popoverId = useId();
  const triggerRef = useRef<HTMLElement | null>(null);
  const { target, show, openSoon, scheduleClose, close, closeOnBlur, popoverProps } = usePreviewController(OPEN_DELAY_MS);

  const setTriggerRef = useCallback((el: HTMLElement | null) => {
    triggerRef.current = el;
  }, []);

  return {
    close,
    triggerProps: {
      ref: setTriggerRef,
      onMouseEnter: () => {
        if (triggerRef.current) openSoon({ nodeId, anchor: triggerRef.current });
      },
      onMouseLeave: scheduleClose,
      onFocus: () => {
        if (triggerRef.current) show({ nodeId, anchor: triggerRef.current });
      },
      onBlur: (e: { relatedTarget: EventTarget | null }) => closeOnBlur(e.relatedTarget),
      'aria-describedby': target ? popoverId : undefined,
    },
    popover: target ? (
      <NodePreviewPopover
        popoverId={popoverId}
        nodeId={target.nodeId}
        anchor={target.anchor}
        placement={placement}
        foreign={foreign}
        {...popoverProps}
      />
    ) : null,
  };
}
