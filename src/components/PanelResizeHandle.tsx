import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { MIN_LEFT_WIDTH, MIN_RIGHT_WIDTH, RIGHT_WIDTH_STEP, maxLeftWidth, maxRightWidth } from '../layout/panelPrefs';

interface PanelResizeHandleProps {
  /** Which sidebar owns this handle (`left` sits on its right edge; `right` sits on its left edge). */
  side?: 'left' | 'right';
  width: number;
  onResize: (width: number, commit: boolean) => void;
  onReset: () => void;
}

const DRAGGING_CLASS = 'is-resizing-panel';

/**
 * Vertical separator for resizing either the left or right sidebar.
 * Arrow keys resize in fixed steps; a double click restores the default width.
 */
export function PanelResizeHandle({ side = 'right', width, onResize, onReset }: PanelResizeHandleProps) {
  const { t } = useI18n();
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; last: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const minWidth = side === 'left' ? MIN_LEFT_WIDTH : MIN_RIGHT_WIDTH;
  const maxWidth = (vw?: number) => (side === 'left' ? maxLeftWidth(vw) : maxRightWidth(vw));
  const label = side === 'left' ? t.layout.resizeLeftSidebar : t.layout.resizeRightPanel;

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    document.body.classList.remove(DRAGGING_CLASS);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    onResize(current.last, true);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startWidth: width, last: width };
    setDragging(true);
    document.body.classList.add(DRAGGING_CLASS);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    const delta = side === 'left' ? e.clientX - current.startX : current.startX - e.clientX;
    current.last = current.startWidth + delta;
    onResize(current.last, false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const growKey = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
    const shrinkKey = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
    let next: number | null = null;
    if (e.key === growKey) next = width + RIGHT_WIDTH_STEP;
    else if (e.key === shrinkKey) next = width - RIGHT_WIDTH_STEP;
    else if (e.key === 'Home') next = minWidth;
    else if (e.key === 'End') next = maxWidth(window.innerWidth);
    if (next === null) return;
    e.preventDefault();
    onResize(next, true);
  };

  const resolvedMax = maxWidth(typeof window === 'undefined' ? undefined : window.innerWidth);
  return (
    <div
      className={`panel-resize-handle side-${side} ${dragging ? 'is-dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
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
