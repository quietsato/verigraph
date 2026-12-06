import { describe, expect, it } from 'vitest';
import {
  FIT_INSETS,
  FIT_MAX_AXIS_ZOOM,
  FIT_MAX_ZOOM,
  FIT_MIN_ZOOM,
  boundsOfLayout,
  computeFitViewport,
  type FitBounds,
  type FitViewport,
} from '../fitViewport.ts';

const container = { width: 1200, height: 800 };
const availW = container.width - FIT_INSETS.left - FIT_INSETS.right;
const availH = container.height - FIT_INSETS.top - FIT_INSETS.bottom;

/** Screen-space box of the graph under a viewport. */
const screenBox = (b: FitBounds, v: FitViewport) => ({
  left: b.minX * v.zoom + v.x,
  top: b.minY * v.zoom + v.y,
  right: b.maxX * v.zoom + v.x,
  bottom: b.maxY * v.zoom + v.y,
});

describe('boundsOfLayout', () => {
  it('spans every positioned card and skips unknown ids', () => {
    const positions = { A: { x: 44, y: 44 }, B: { x: 500, y: 300 } };
    const bounds = boundsOfLayout(['A', 'B', 'missing'], positions, () => ({ width: 384, height: 140 }));
    expect(bounds).toEqual({ minX: 44, minY: 44, maxX: 884, maxY: 440 });
  });

  it('returns null when nothing is laid out', () => {
    expect(boundsOfLayout([], {}, () => ({ width: 1, height: 1 }))).toBeNull();
  });
});

describe('computeFitViewport', () => {
  it("'all' fits both axes and centers the graph", () => {
    const bounds = { minX: 44, minY: 44, maxX: 2044, maxY: 1044 };
    const v = computeFitViewport(bounds, container, 'all');
    expect(v.zoom).toBeCloseTo(Math.min(availW / 2000, availH / 1000));
    const box = screenBox(bounds, v);
    expect(box.left).toBeGreaterThanOrEqual(FIT_INSETS.left - 0.01);
    expect(box.right).toBeLessThanOrEqual(container.width - FIT_INSETS.right + 0.01);
    expect(box.top).toBeGreaterThanOrEqual(FIT_INSETS.top - 0.01);
    expect(box.bottom).toBeLessThanOrEqual(container.height - FIT_INSETS.bottom + 0.01);
    expect((box.left + box.right) / 2).toBeCloseTo(FIT_INSETS.left + availW / 2);
    expect((box.top + box.bottom) / 2).toBeCloseTo(FIT_INSETS.top + availH / 2);
  });

  it("'all' never blows a single card up past the cap", () => {
    const v = computeFitViewport({ minX: 44, minY: 44, maxX: 428, maxY: 184 }, container, 'all');
    expect(v.zoom).toBe(FIT_MAX_ZOOM);
  });

  it("'width' fills the width of a tall TB graph and pins its top", () => {
    const bounds = { minX: 44, minY: 44, maxX: 1308, maxY: 4044 };
    const v = computeFitViewport(bounds, container, 'width');
    expect(v.zoom).toBeCloseTo(availW / 1264);
    const box = screenBox(bounds, v);
    expect(box.left).toBeCloseTo(FIT_INSETS.left);
    expect(box.right).toBeCloseTo(container.width - FIT_INSETS.right);
    // Taller than the canvas: the top of the DAG sits just under the FilterBar.
    expect(box.top).toBeCloseTo(FIT_INSETS.top);
    expect(box.bottom).toBeGreaterThan(container.height);
  });

  it("'width' centers a short graph vertically and caps the zoom", () => {
    const bounds = { minX: 0, minY: 0, maxX: 400, maxY: 200 };
    const v = computeFitViewport(bounds, container, 'width');
    expect(v.zoom).toBe(FIT_MAX_AXIS_ZOOM);
    const box = screenBox(bounds, v);
    expect((box.top + box.bottom) / 2).toBeCloseTo(FIT_INSETS.top + availH / 2);
  });

  it("'height' fills the height of a wide LR graph and pins its left edge", () => {
    const bounds = { minX: 44, minY: 44, maxX: 4044, maxY: 1044 };
    const v = computeFitViewport(bounds, container, 'height');
    expect(v.zoom).toBeCloseTo(availH / 1000);
    const box = screenBox(bounds, v);
    expect(box.top).toBeCloseTo(FIT_INSETS.top);
    expect(box.bottom).toBeCloseTo(container.height - FIT_INSETS.bottom);
    // Wider than the canvas: the start of the flow sits at the left inset.
    expect(box.left).toBeCloseTo(FIT_INSETS.left);
    expect(box.right).toBeGreaterThan(container.width);
  });

  it("'height' centers a narrow graph horizontally", () => {
    const bounds = { minX: 44, minY: 44, maxX: 444, maxY: 2044 };
    const v = computeFitViewport(bounds, container, 'height');
    const box = screenBox(bounds, v);
    expect((box.left + box.right) / 2).toBeCloseTo(FIT_INSETS.left + availW / 2);
  });

  it('respects the minimum zoom and custom insets', () => {
    const huge = { minX: 0, minY: 0, maxX: 100_000, maxY: 100_000 };
    expect(computeFitViewport(huge, container, 'width').zoom).toBe(FIT_MIN_ZOOM);
    const v = computeFitViewport({ minX: 0, minY: 0, maxX: 1000, maxY: 5000 }, container, 'width', {
      insets: { top: 0, left: 0, right: 0 },
    });
    expect(v.zoom).toBeCloseTo(1.2);
    expect(v.x).toBeCloseTo(0);
    expect(v.y).toBeCloseTo(0);
  });

  it("'all' held up by minZoom pins the overflowing graph to its start", () => {
    const wide = { minX: 44, minY: 44, maxX: 8044, maxY: 1044 };
    const v = computeFitViewport(wide, container, 'all', { minZoom: 0.6 });
    expect(v.zoom).toBe(0.6);
    const box = screenBox(wide, v);
    expect(box.left).toBeCloseTo(FIT_INSETS.left);
    expect((box.top + box.bottom) / 2).toBeCloseTo(FIT_INSETS.top + availH / 2);
  });

  it('an overflowing axis centers on the anchor but never past the graph edges', () => {
    // A TB graph wider than the canvas whose top row sits in the middle of its width.
    const tall = { minX: 0, minY: 0, maxX: 4000, maxY: 3000 };
    const roots = { minX: 1800, minY: 0, maxX: 2200, maxY: 100 };
    const v = computeFitViewport(tall, container, 'all', { minZoom: 0.6, anchor: roots });
    const top = screenBox(roots, v);
    expect((top.left + top.right) / 2).toBeCloseTo(FIT_INSETS.left + availW / 2);
    expect(screenBox(tall, v).top).toBeCloseTo(FIT_INSETS.top);
    // An anchor at the far edge stops where the graph's own edge meets the inset.
    const edge = computeFitViewport(tall, container, 'all', { minZoom: 0.6, anchor: { minX: 3900, minY: 0, maxX: 4000, maxY: 100 } });
    expect(screenBox(tall, edge).right).toBeCloseTo(FIT_INSETS.left + availW);
    // An anchor wider than the room shows from its own start.
    const wideRoots = { minX: 1000, minY: 0, maxX: 3000, maxY: 100 };
    const wide = computeFitViewport(tall, container, 'all', { minZoom: 0.6, anchor: wideRoots });
    expect(screenBox(wideRoots, wide).left).toBeCloseTo(FIT_INSETS.left);
  });
});
