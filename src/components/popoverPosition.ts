/** Preferred side relative to the trigger; the popover flips when that side lacks room. */
export type PreviewPlacement = 'top' | 'bottom' | 'left' | 'right';

export type PopoverSide = 'top' | 'bottom' | 'left' | 'right';

export interface PopoverPosition {
  x: number;
  y: number;
  side: PopoverSide;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** Gap between the trigger and the popover. */
const GAP = 8;
/** Gap between a container boundary and the popover, a little wider so the panel border stays readable. */
const BOUNDARY_GAP = 12;
/** Minimum distance from the viewport edges. */
const MARGIN = 8;

const FALLBACKS: Record<PreviewPlacement, PopoverSide[]> = {
  top: ['top', 'bottom', 'right', 'left'],
  bottom: ['bottom', 'top', 'right', 'left'],
  left: ['left', 'bottom', 'top', 'right'],
  right: ['right', 'left', 'bottom', 'top'],
};

/**
 * Picks the first side where the popover fits entirely, then clamps it into the viewport.
 *
 * `boundary` is the horizontal extent of the container that hosts the trigger,
 * such as the side panel. When given, the left side is measured from the
 * container's left edge instead of the trigger, so the popover floats outside
 * the container and never covers its text.
 */
export function computePopoverPosition(
  anchor: Rect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  placement: PreviewPlacement,
  boundary?: { left: number; right: number },
): PopoverPosition {
  const { width: w, height: h } = size;
  const middleY = anchor.top + anchor.height / 2 - h / 2;
  const place = (side: PopoverSide): PopoverPosition => {
    switch (side) {
      case 'top':
        return { side, x: anchor.left + anchor.width / 2 - w / 2, y: anchor.top - GAP - h };
      case 'bottom':
        return { side, x: anchor.left + anchor.width / 2 - w / 2, y: anchor.bottom + GAP };
      case 'left':
        return {
          side,
          x: boundary ? Math.min(boundary.left, anchor.left) - BOUNDARY_GAP - w : anchor.left - GAP - w,
          y: middleY,
        };
      case 'right':
        return { side, x: anchor.right + GAP, y: middleY };
    }
  };
  const fits = ({ side, x, y }: PopoverPosition) => {
    if (side === 'top') return y >= MARGIN;
    if (side === 'bottom') return y + h <= viewport.height - MARGIN;
    if (side === 'left') return x >= MARGIN;
    return x + w <= viewport.width - MARGIN;
  };
  const chosen = FALLBACKS[placement].map(place).find(fits) ?? place(placement);
  const clamp = (v: number, max: number) => Math.max(MARGIN, Math.min(v, max - MARGIN));
  return {
    side: chosen.side,
    x: clamp(chosen.x, viewport.width - w),
    y: clamp(chosen.y, viewport.height - h),
  };
}
