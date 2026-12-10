import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import {
  MIN_LEFT_WIDTH,
  clampDetailsSplit,
  clampOverviewSplit,
  MIN_PANEL_HEIGHT,
  MIN_RIGHT_WIDTH,
  RIGHT_WIDTH_STEP,
  maxLeftWidth,
  maxPanelHeight,
  maxRightWidth,
} from '../layout/panelPrefs.ts';

interface PanelResizeHandleProps {
  /**
   * Where the owning panel is docked; the handle sits on the edge facing the canvas
   * (`left` on its right edge, `right` on its left edge, `top` on its bottom edge, `bottom` on its top edge).
   * `width` is the panel's height for `top` and `bottom`.
   */
  side?: 'left' | 'right' | 'top' | 'bottom';
  width: number;
  onResize: (width: number, commit: boolean) => void;
  onReset: () => void;
}

const DRAGGING_CLASS = 'is-resizing-panel';
const ROWS_CLASS = 'is-resizing-rows';

/**
 * Separator for resizing a docked panel: vertical beside the canvas, horizontal above or below it.
 * Arrow keys resize in fixed steps; a double click restores the default width.
 */
export function PanelResizeHandle({ side = 'right', width, onResize, onReset }: PanelResizeHandleProps) {
  const { t } = useI18n();
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; last: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const stacked = side === 'top' || side === 'bottom';
  const minWidth = side === 'left' ? MIN_LEFT_WIDTH : stacked ? MIN_PANEL_HEIGHT : MIN_RIGHT_WIDTH;
  const maxWidth = (win: Window) =>
    side === 'left' ? maxLeftWidth(win.innerWidth) : stacked ? maxPanelHeight(win.innerHeight) : maxRightWidth(win.innerWidth);
  const label = side === 'left' ? t.layout.resizeLeftSidebar : stacked ? t.layout.resizePanelHeight : t.layout.resizeRightPanel;
  // Moving the pointer toward the canvas grows the panel.
  const sign = side === 'left' || side === 'top' ? 1 : -1;
  const pos = (e: PointerEvent<HTMLDivElement>) => (stacked ? e.clientY : e.clientX);

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    e.currentTarget.ownerDocument.body.classList.remove(DRAGGING_CLASS, ROWS_CLASS);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    onResize(current.last, true);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // The overlaid right panel can show wider than its saved width; grow or shrink from what is on screen.
    const shown = side === 'right' ? Math.round(e.currentTarget.parentElement?.getBoundingClientRect().width ?? width) : width;
    const start = Math.max(width, shown);
    drag.current = { pointerId: e.pointerId, startX: pos(e), startWidth: start, last: start };
    setDragging(true);
    // The panel may sit in its own window, so mark the body of the document the handle is in.
    const { body } = e.currentTarget.ownerDocument;
    body.classList.add(DRAGGING_CLASS);
    if (stacked) body.classList.add(ROWS_CLASS);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    current.last = current.startWidth + sign * (pos(e) - current.startX);
    onResize(current.last, false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const growKey = { left: 'ArrowRight', right: 'ArrowLeft', top: 'ArrowDown', bottom: 'ArrowUp' }[side];
    const shrinkKey = { left: 'ArrowLeft', right: 'ArrowRight', top: 'ArrowUp', bottom: 'ArrowDown' }[side];
    let next: number | null = null;
    if (e.key === growKey) next = width + RIGHT_WIDTH_STEP;
    else if (e.key === shrinkKey) next = width - RIGHT_WIDTH_STEP;
    else if (e.key === 'Home') next = minWidth;
    else if (e.key === 'End') next = maxWidth(e.currentTarget.ownerDocument.defaultView ?? window);
    if (next === null) return;
    e.preventDefault();
    onResize(next, true);
  };

  const resolvedMax = typeof window === 'undefined' ? Number.POSITIVE_INFINITY : maxWidth(window);
  return (
    <div
      className={`panel-resize-handle side-${side} ${dragging ? 'is-dragging' : ''}`}
      role="separator"
      aria-orientation={stacked ? 'horizontal' : 'vertical'}
      aria-label={label}
      title={label}
      aria-valuenow={width}
      aria-valuemin={minWidth}
      aria-valuemax={Number.isFinite(resolvedMax) ? resolvedMax : undefined}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={(e) => {
        if (drag.current) endDrag(e);
      }}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}

interface ColumnSplitHandleProps {
  /** Share of the grid's width given to the left column. */
  split: number;
  onResize: (split: number, commit: boolean) => void;
  onReset: () => void;
}

interface InternalSplitHandleProps extends ColumnSplitHandleProps {
  containerSelector: string;
  className: string;
  label: string;
  clamp: (split: number, gridWidth?: number) => number;
}

function ColumnSplitHandle({
  split,
  onResize,
  onReset,
  containerSelector,
  className,
  label,
  clamp,
}: InternalSplitHandleProps) {
  const drag = useRef<{ pointerId: number; last: number; body: HTMLElement } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(
    () => () => {
      drag.current?.body.classList.remove(DRAGGING_CLASS);
    },
    [],
  );

  const gridRect = (el: Element) => el.closest(containerSelector)?.getBoundingClientRect();
  const splitAt = (e: PointerEvent<HTMLDivElement>) => {
    const rect = gridRect(e.currentTarget);
    return rect && rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, rect.width) : split;
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    current.body.classList.remove(DRAGGING_CLASS);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    onResize(current.last, true);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // The details may sit in the panel's own window, so mark the body of the document the handle is in.
    const { body } = e.currentTarget.ownerDocument;
    drag.current = { pointerId: e.pointerId, last: split, body };
    setDragging(true);
    body.classList.add(DRAGGING_CLASS);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    current.last = splitAt(e);
    onResize(current.last, false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const width = gridRect(e.currentTarget)?.width;
    if (!width) return;
    const step = RIGHT_WIDTH_STEP / width;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = split + step;
    else if (e.key === 'ArrowLeft') next = split - step;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 1;
    if (next === null) return;
    e.preventDefault();
    onResize(clamp(next, width), true);
  };

  return (
    <div
      className={`panel-resize-handle ${className} ${dragging ? 'is-dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={label}
      aria-valuenow={Math.round(split * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={(e) => {
        if (drag.current) endDrag(e);
      }}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * Separator between the two columns of the node details in a wide panel. It sits on the left edge of
 * the right column and looks and behaves like the docked panel's separator; the CSS shows it only
 * while the details are in two columns.
 */
export function DetailsSplitHandle(props: ColumnSplitHandleProps) {
  const { t } = useI18n();
  return (
    <ColumnSplitHandle
      {...props}
      containerSelector=".inspector-details"
      className="details-split-handle"
      label={t.layout.resizeDetailsColumns}
      clamp={clampDetailsSplit}
    />
  );
}

/**
 * Separator between the investigation overview and the selected node details in overview-split mode.
 * Sits on the left edge of the details pane and is shown only while the panel is wide enough to split.
 */
export function OverviewSplitHandle(props: ColumnSplitHandleProps) {
  const { t } = useI18n();
  return (
    <ColumnSplitHandle
      {...props}
      containerSelector=".inspector.is-overview-split"
      className="overview-split-handle"
      label={t.layout.resizeOverviewSplit}
      clamp={clampOverviewSplit}
    />
  );
}
