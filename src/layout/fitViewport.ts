import type { CanvasFitMode } from './panelPrefs.ts';

/** Axis-aligned extent of the laid-out cards in flow coordinates. */
export interface FitBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface FitContainer {
  width: number;
  height: number;
}

export interface FitInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface FitViewportOptions {
  insets?: Partial<FitInsets>;
  minZoom?: number;
  /** Zoom cap for `'all'`; a tiny graph never blows up past it. */
  maxZoom?: number;
  /** Zoom cap for `'width'` and `'height'`, slightly higher so a narrow TB graph reads at full size. */
  maxAxisZoom?: number;
  /**
   * Cards to keep in view when the graph overflows: an overflowing axis centers on them, as far as the
   * graph's own edges allow. Without it, an overflowing axis pins to its start.
   */
  anchor?: FitBounds | null;
}

export interface FitViewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Room kept clear around the fitted graph: the floating FilterBar sits on
 * top and the zoom controls on the bottom left. Matches `FIT_VIEW_OPTIONS`.
 */
export const FIT_INSETS: FitInsets = { top: 76, right: 36, bottom: 36, left: 64 };
export const FIT_MIN_ZOOM = 0.2;
export const FIT_MAX_ZOOM = 1.15;
export const FIT_MAX_AXIS_ZOOM = 1.35;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Bounds of every positioned card, or `null` when nothing is laid out. */
export function boundsOfLayout(
  ids: readonly string[],
  positions: Readonly<Record<string, { x: number; y: number }>>,
  sizeOf: (id: string) => { width: number; height: number },
): FitBounds | null {
  let bounds: FitBounds | null = null;
  for (const id of ids) {
    const p = positions[id];
    if (!p) continue;
    const s = sizeOf(id);
    if (!bounds) bounds = { minX: p.x, minY: p.y, maxX: p.x + s.width, maxY: p.y + s.height };
    else {
      bounds.minX = Math.min(bounds.minX, p.x);
      bounds.minY = Math.min(bounds.minY, p.y);
      bounds.maxX = Math.max(bounds.maxX, p.x + s.width);
      bounds.maxY = Math.max(bounds.maxY, p.y + s.height);
    }
  }
  return bounds;
}

/**
 * Viewport transform (`x`, `y` in screen px, plus `zoom`) that frames the
 * graph for a quick-fit mode.
 *
 * - `'all'` fits both axes and centers the graph.
 * - `'width'` fills the available width. A graph taller than the canvas is
 *   pinned to the top so the symptoms are visible first; a shorter one is
 *   centered vertically.
 * - `'height'` fills the available height. A graph wider than the canvas is
 *   pinned to the left so the start of the flow is visible first; a narrower
 *   one is centered horizontally.
 */
export function computeFitViewport(
  bounds: FitBounds,
  container: FitContainer,
  mode: CanvasFitMode,
  options: FitViewportOptions = {},
): FitViewport {
  const insets = { ...FIT_INSETS, ...options.insets };
  const minZoom = options.minZoom ?? FIT_MIN_ZOOM;
  const maxZoom = options.maxZoom ?? FIT_MAX_ZOOM;
  const maxAxisZoom = options.maxAxisZoom ?? FIT_MAX_AXIS_ZOOM;

  const availW = Math.max(1, container.width - insets.left - insets.right);
  const availH = Math.max(1, container.height - insets.top - insets.bottom);
  const graphW = Math.max(1, bounds.maxX - bounds.minX);
  const graphH = Math.max(1, bounds.maxY - bounds.minY);

  const zoom =
    mode === 'width'
      ? clamp(availW / graphW, minZoom, maxAxisZoom)
      : mode === 'height'
        ? clamp(availH / graphH, minZoom, maxAxisZoom)
        : clamp(Math.min(availW / graphW, availH / graphH), minZoom, maxZoom);

  const scaledW = graphW * zoom;
  const scaledH = graphH * zoom;
  const centerX = insets.left + (availW - scaledW) / 2 - bounds.minX * zoom;
  const centerY = insets.top + (availH - scaledH) / 2 - bounds.minY * zoom;
  const startX = insets.left - bounds.minX * zoom;
  const startY = insets.top - bounds.minY * zoom;
  const endX = insets.left + availW - bounds.maxX * zoom;
  const endY = insets.top + availH - bounds.maxY * zoom;
  const anchor = options.anchor;
  // An anchor wider than the room starts at its own start rather than losing both ends.
  const anchorX = anchor ? insets.left + Math.max(0, availW - (anchor.maxX - anchor.minX) * zoom) / 2 - anchor.minX * zoom : startX;
  const anchorY = anchor ? insets.top + Math.max(0, availH - (anchor.maxY - anchor.minY) * zoom) / 2 - anchor.minY * zoom : startY;

  // An axis that overflows (the one not fitted, or any axis held up by `minZoom`) shows its start, or the
  // anchor, instead of centering; the graph's edges never pull in past the insets.
  const x = scaledW > availW ? clamp(anchorX, endX, startX) : centerX;
  const y = scaledH > availH ? clamp(anchorY, endY, startY) : centerY;
  return { x, y, zoom };
}
