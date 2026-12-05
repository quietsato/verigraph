import type { LayoutDirection } from '../graph/direction';
import { DEFAULT_WORKSPACE_SORT, isWorkspaceSortOrder, type WorkspaceSortOrder } from './workspaceSort';

/**
 * Layout preferences: whether each sidebar is open, the right panel's width
 * and the DAG layout direction. Pure helpers with an injectable storage, so they behave the
 * same in Node tests, private browsing, or sandboxed iframes where touching
 * `localStorage` throws.
 */

export const LEFT_SIDEBAR_OPEN_KEY = 'verigraph.leftSidebarOpen';
export const LEFT_SIDEBAR_WIDTH_KEY = 'verigraph.leftSidebarWidth';
/**
 * Whether the left sidebar is docked beside the canvas. Unpinned (the
 * default) it floats over the canvas as an overlay for quick switching, so
 * opening it never narrows the graph.
 */
export const LEFT_SIDEBAR_PINNED_KEY = 'verigraph.leftSidebarPinned';
export const DEFAULT_LEFT_SIDEBAR_PINNED = false;
export const RIGHT_SIDEBAR_OPEN_KEY = 'verigraph.rightSidebarOpen';
export const RIGHT_SIDEBAR_WIDTH_KEY = 'verigraph.rightSidebarWidth';

export const DEFAULT_LEFT_WIDTH = 276;
export const MIN_LEFT_WIDTH = 200;
export const MAX_LEFT_WIDTH = 440;
/** The left sidebar never takes more than this share of the viewport. */
export const MAX_LEFT_VIEWPORT_RATIO = 0.35;

export const DEFAULT_RIGHT_WIDTH = 380;
export const MIN_RIGHT_WIDTH = 300;
/** Keep just enough horizontal room so the resize handle never scrolls off the left edge. */
export const MIN_CANVAS_REMAINDER = 80;
/** Keyboard resize step for both separators. */
export const RIGHT_WIDTH_STEP = 20;

/** The subset of `Storage` the helpers need. */
export type PrefsStorage = Pick<Storage, 'getItem' | 'setItem'>;

function getDefaultStorage(): PrefsStorage | undefined {
  try {
    const win = (globalThis as { window?: { localStorage?: PrefsStorage } }).window;
    const storage = win?.localStorage;
    return storage && typeof storage.getItem === 'function' ? storage : undefined;
  } catch {
    return undefined;
  }
}

function read(key: string, storage: PrefsStorage | undefined): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string, storage: PrefsStorage | undefined): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function loadBoolean(
  key: string,
  fallback: boolean,
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  const stored = read(key, storage);
  if (stored === 'true') return true;
  if (stored === 'false') return false;
  return fallback;
}

/** Returns false when storage is unavailable or full. */
export function saveBoolean(key: string, value: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(key, value ? 'true' : 'false', storage);
}

export function loadLeftPinned(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(LEFT_SIDEBAR_PINNED_KEY, DEFAULT_LEFT_SIDEBAR_PINNED, storage);
}

export function saveLeftPinned(pinned: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(LEFT_SIDEBAR_PINNED_KEY, pinned, storage);
}

/**
 * Initial open state of the left sidebar. A pinned sidebar restores its last
 * open state (open by default); an overlay always starts closed regardless of
 * any stored open state.
 */
export function loadInitialLeftOpen(pinned: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return pinned ? loadBoolean(LEFT_SIDEBAR_OPEN_KEY, true, storage) : false;
}

/** Upper bound for the left sidebar at the given viewport width, never below the minimum. */
export function maxLeftWidth(viewportWidth?: number): number {
  if (viewportWidth === undefined || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return MAX_LEFT_WIDTH;
  return Math.max(MIN_LEFT_WIDTH, Math.min(MAX_LEFT_WIDTH, Math.floor(viewportWidth * MAX_LEFT_VIEWPORT_RATIO)));
}

/** Rounds and clamps a left sidebar width into `[MIN_LEFT_WIDTH, maxLeftWidth(viewportWidth)]`. */
export function clampLeftWidth(width: number, viewportWidth?: number): number {
  if (!Number.isFinite(width)) return Math.min(DEFAULT_LEFT_WIDTH, maxLeftWidth(viewportWidth));
  return Math.min(maxLeftWidth(viewportWidth), Math.max(MIN_LEFT_WIDTH, Math.round(width)));
}

export function loadLeftWidth(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const stored = read(LEFT_SIDEBAR_WIDTH_KEY, storage);
  if (stored === null || stored.trim() === '') return DEFAULT_LEFT_WIDTH;
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? clampLeftWidth(parsed) : DEFAULT_LEFT_WIDTH;
}

export function saveLeftWidth(width: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(LEFT_SIDEBAR_WIDTH_KEY, String(clampLeftWidth(width)), storage);
}

/** Upper bound for the right panel: unrestricted up to the viewport width (leaving handle reach). */
export function maxRightWidth(viewportWidth?: number): number {
  if (viewportWidth === undefined || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(MIN_RIGHT_WIDTH, Math.floor(viewportWidth - MIN_CANVAS_REMAINDER));
}

/** Rounds and clamps a right panel width into `[MIN_RIGHT_WIDTH, maxRightWidth(viewportWidth)]`. */
export function clampRightWidth(width: number, viewportWidth?: number): number {
  if (!Number.isFinite(width)) return Math.min(DEFAULT_RIGHT_WIDTH, maxRightWidth(viewportWidth));
  return Math.min(maxRightWidth(viewportWidth), Math.max(MIN_RIGHT_WIDTH, Math.round(width)));
}

/** The stored width, clamped only to the absolute bounds; the viewport bound is applied at render time. */
export function loadRightWidth(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const stored = read(RIGHT_SIDEBAR_WIDTH_KEY, storage);
  if (stored === null || stored.trim() === '') return DEFAULT_RIGHT_WIDTH;
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? clampRightWidth(parsed) : DEFAULT_RIGHT_WIDTH;
}

export function saveRightWidth(width: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(RIGHT_SIDEBAR_WIDTH_KEY, String(clampRightWidth(width)), storage);
}

// ── Layout direction ─────────────────────────────────────────────────────

/** Global (not per-project) DAG layout direction: `RIGHT` is LR, `DOWN` is TB. */
export const LAYOUT_DIRECTION_KEY = 'verigraph.layoutDirection';
export const DEFAULT_LAYOUT_DIRECTION: LayoutDirection = 'RIGHT';

const isLayoutDirection = (value: unknown): value is LayoutDirection => value === 'RIGHT' || value === 'DOWN';

/** The stored direction, or `RIGHT` when nothing valid is stored or storage is unavailable. */
export function loadLayoutDirection(storage: PrefsStorage | undefined = getDefaultStorage()): LayoutDirection {
  const stored = read(LAYOUT_DIRECTION_KEY, storage);
  return isLayoutDirection(stored) ? stored : DEFAULT_LAYOUT_DIRECTION;
}

export function saveLayoutDirection(
  direction: LayoutDirection,
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  if (!isLayoutDirection(direction)) return false;
  return write(LAYOUT_DIRECTION_KEY, direction, storage);
}

// ── Workspace sidebar sort order ─────────────────────────────────────────

export const WORKSPACE_SORT_KEY = 'verigraph.workspaceSort';

export function loadWorkspaceSort(storage: PrefsStorage | undefined = getDefaultStorage()): WorkspaceSortOrder {
  const stored = read(WORKSPACE_SORT_KEY, storage);
  return isWorkspaceSortOrder(stored) ? stored : DEFAULT_WORKSPACE_SORT;
}

export function saveWorkspaceSort(
  order: WorkspaceSortOrder,
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  if (!isWorkspaceSortOrder(order)) return false;
  return write(WORKSPACE_SORT_KEY, order, storage);
}

// ── Workspace sidebar grouping ───────────────────────────────────────────

export const WORKSPACE_GROUP_BY_PROJECT_KEY = 'verigraph.workspaceGroupByProject';

export function loadWorkspaceGroupByProject(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(WORKSPACE_GROUP_BY_PROJECT_KEY, true, storage);
}

export function saveWorkspaceGroupByProject(
  grouped: boolean,
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  return saveBoolean(WORKSPACE_GROUP_BY_PROJECT_KEY, grouped, storage);
}

// ── Application font scale ───────────────────────────────────────────────

/** Global multiplier for the root font size; every `rem` in the stylesheet follows it. */
export const FONT_SCALE_KEY = 'verigraph.fontScale';
export const DEFAULT_FONT_SCALE = 1;
export const MIN_FONT_SCALE = 0.85;
export const MAX_FONT_SCALE = 1.4;
export const FONT_SCALE_STEP = 0.05;

export const FONT_SCALE_PRESETS = [
  { id: 'sm', scale: 0.9 },
  { id: 'md', scale: 1 },
  { id: 'lg', scale: 1.15 },
  { id: 'xl', scale: 1.3 },
] as const;

export type FontScalePresetId = (typeof FONT_SCALE_PRESETS)[number]['id'];

/** Clamps into `[MIN_FONT_SCALE, MAX_FONT_SCALE]` and rounds to 2 decimals; non-finite input falls back to the default. */
export function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FONT_SCALE;
  const clamped = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value));
  return Math.round(clamped * 100) / 100;
}

export function loadFontScale(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const stored = read(FONT_SCALE_KEY, storage);
  if (stored === null || stored.trim() === '') return DEFAULT_FONT_SCALE;
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? clampFontScale(parsed) : DEFAULT_FONT_SCALE;
}

export function saveFontScale(scale: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(FONT_SCALE_KEY, String(clampFontScale(scale)), storage);
}

/** Sets `--font-scale` on the root element; a no-op outside the browser. */
export function applyFontScale(scale: number): void {
  const doc = (globalThis as { document?: Document }).document;
  doc?.documentElement?.style.setProperty('--font-scale', String(clampFontScale(scale)));
}

// ── Application font family ──────────────────────────────────────────────

export type FontFamilyKind = 'sans' | 'mono';

export const FONT_FAMILY_KEYS: Record<FontFamilyKind, string> = {
  sans: 'verigraph.fontFamilySans',
  mono: 'verigraph.fontFamilyMono',
};

/** The user's font family; an empty string means the stylesheet default. */
export function loadFontFamily(kind: FontFamilyKind, storage: PrefsStorage | undefined = getDefaultStorage()): string {
  return read(FONT_FAMILY_KEYS[kind], storage)?.trim() ?? '';
}

export function saveFontFamily(
  kind: FontFamilyKind,
  family: string,
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  return write(FONT_FAMILY_KEYS[kind], family.trim(), storage);
}

/**
 * The `font-family` value for a user choice: a bare name is quoted, a stack the user typed is kept, and the
 * default stack always follows so missing faces and Japanese glyphs still fall back. Empty means the default.
 * index.html repeats this rule before first paint.
 */
export function fontFamilyValue(kind: FontFamilyKind, family: string): string | null {
  const trimmed = family.trim();
  if (trimmed === '') return null;
  const head = /[,'"]/.test(trimmed) ? trimmed : `"${trimmed}"`;
  return `${head}, var(--font-${kind}-default)`;
}

/** Sets or clears `--font-sans` / `--font-mono` on the root element; a no-op outside the browser. */
export function applyFontFamily(kind: FontFamilyKind, family: string): void {
  const style = (globalThis as { document?: Document }).document?.documentElement?.style;
  if (!style) return;
  const value = fontFamilyValue(kind, family);
  if (value === null) style.removeProperty(`--font-${kind}`);
  else style.setProperty(`--font-${kind}`, value);
}

// ── Canvas hover preview ─────────────────────────────────────────────────

/** Off by default so panning and reading dense graphs never flashes popups over neighbours. */
export const CANVAS_HOVER_PREVIEW_KEY = 'verigraph.canvasHoverPreview';
export const DEFAULT_CANVAS_HOVER_PREVIEW = false;

export function loadCanvasHoverPreview(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(CANVAS_HOVER_PREVIEW_KEY, DEFAULT_CANVAS_HOVER_PREVIEW, storage);
}

export function saveCanvasHoverPreview(
  enabled: boolean,
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  return saveBoolean(CANVAS_HOVER_PREVIEW_KEY, enabled, storage);
}

// ── Auto-follow latest updated node ──────────────────────────────────────

/** Off by default: following moves the viewport on every streamed write, which only suits watching a live run. */
export const FOLLOW_LATEST_KEY = 'verigraph.followLatest';
export const DEFAULT_FOLLOW_LATEST = false;

export function loadFollowLatest(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(FOLLOW_LATEST_KEY, DEFAULT_FOLLOW_LATEST, storage);
}

export function saveFollowLatest(enabled: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(FOLLOW_LATEST_KEY, enabled, storage);
}

// ── Slow mode ────────────────────────────────────────────────────────────

/** Off by default: holding writes back only helps while a human watches a burst of them. */
export const SLOW_MODE_KEY = 'verigraph.slowMode';

export function loadSlowMode(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(SLOW_MODE_KEY, false, storage);
}

export function saveSlowMode(enabled: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(SLOW_MODE_KEY, enabled, storage);
}

/** Interval between two writes in slow mode: fast, normal, slow. */
export const SLOW_MODE_STEP_PRESETS = [600, 1200, 2400] as const;
export type SlowModeStepMs = (typeof SLOW_MODE_STEP_PRESETS)[number];
export const SLOW_MODE_STEP_KEY = 'verigraph.slowModeStepMs';
export const DEFAULT_SLOW_MODE_STEP_MS: SlowModeStepMs = 1200;

export function loadSlowModeStepMs(storage: PrefsStorage | undefined = getDefaultStorage()): SlowModeStepMs {
  const stored = Number(read(SLOW_MODE_STEP_KEY, storage));
  return SLOW_MODE_STEP_PRESETS.find((ms) => ms === stored) ?? DEFAULT_SLOW_MODE_STEP_MS;
}

export function saveSlowModeStepMs(ms: SlowModeStepMs, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(SLOW_MODE_STEP_KEY, String(ms), storage);
}

// ── Canvas quick-fit mode ────────────────────────────────────────────────

/** How the quick-fit control frames the graph: the whole graph, its width, or its height. */
export type CanvasFitMode = 'all' | 'width' | 'height';

/** The last fit mode the user picked; the main fit button and automatic re-fits follow it. */
export const FIT_MODE_KEY = 'verigraph.fitMode';
export const DEFAULT_FIT_MODE: CanvasFitMode = 'all';
export const FIT_MODES: readonly CanvasFitMode[] = ['all', 'width', 'height'];

export const isCanvasFitMode = (value: unknown): value is CanvasFitMode =>
  value === 'all' || value === 'width' || value === 'height';

export function loadCanvasFitMode(storage: PrefsStorage | undefined = getDefaultStorage()): CanvasFitMode {
  const stored = read(FIT_MODE_KEY, storage);
  return isCanvasFitMode(stored) ? stored : DEFAULT_FIT_MODE;
}

export function saveCanvasFitMode(mode: CanvasFitMode, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  if (!isCanvasFitMode(mode)) return false;
  return write(FIT_MODE_KEY, mode, storage);
}

// ── Code block syntax highlighting ───────────────────────────────────────

/** Default for every code block; each block can still be switched on its own without saving. */
export const CODE_HIGHLIGHT_KEY = 'verigraph.codeHighlight';
export const DEFAULT_CODE_HIGHLIGHT = true;

export function loadCodeHighlight(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(CODE_HIGHLIGHT_KEY, DEFAULT_CODE_HIGHLIGHT, storage);
}

export function saveCodeHighlight(enabled: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(CODE_HIGHLIGHT_KEY, enabled, storage);
}
