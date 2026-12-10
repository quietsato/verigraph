import type { LayoutDirection } from '../graph/direction.ts';
import { isSearchMode, type SearchMode } from '../graph/search.ts';
import { LINK_SORTS, REFERENCE_SORTS, type LinkSort, type ReferenceSort } from '../components/references.ts';
import { DEFAULT_WORKSPACE_SORT, isWorkspaceSortOrder, type WorkspaceSortOrder } from './workspaceSort.ts';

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
/** The unsaved right panel width grows with the viewport between DEFAULT_RIGHT_WIDTH and this cap. */
export const MAX_DEFAULT_RIGHT_WIDTH = 520;
export const DEFAULT_RIGHT_VIEWPORT_RATIO = 0.32;
export const MIN_RIGHT_WIDTH = 300;
/** Keep just enough horizontal room so the resize handle never scrolls off the left edge. */
export const MIN_CANVAS_REMAINDER = 80;
/** Keyboard resize step for both separators. */
export const RIGHT_WIDTH_STEP = 20;

/** The subset of `Storage` the helpers need. */
export type PrefsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function getDefaultStorage(): PrefsStorage | undefined {
  try {
    const win = (globalThis as { window?: { localStorage?: PrefsStorage } }).window;
    const storage = win?.localStorage;
    return storage && typeof storage.getItem === 'function' ? storage : undefined;
  } catch {
    return undefined;
  }
}

export function read(key: string, storage: PrefsStorage | undefined): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function write(key: string, value: string, storage: PrefsStorage | undefined): boolean {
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

/** Width for a panel the user never resized: a share of the viewport, so wide screens give the details room. */
export function defaultRightWidth(viewportWidth?: number): number {
  if (viewportWidth === undefined || !Number.isFinite(viewportWidth)) return DEFAULT_RIGHT_WIDTH;
  return Math.min(MAX_DEFAULT_RIGHT_WIDTH, Math.max(DEFAULT_RIGHT_WIDTH, Math.round(viewportWidth * DEFAULT_RIGHT_VIEWPORT_RATIO)));
}

/** The width the user chose, clamped only to the absolute bounds, or null when they never resized the panel. */
export function loadStoredRightWidth(storage: PrefsStorage | undefined = getDefaultStorage()): number | null {
  const stored = read(RIGHT_SIDEBAR_WIDTH_KEY, storage);
  if (stored === null || stored.trim() === '') return null;
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? clampRightWidth(parsed) : null;
}

/** The stored width, or DEFAULT_RIGHT_WIDTH; the viewport bound is applied at render time. */
export function loadRightWidth(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  return loadStoredRightWidth(storage) ?? DEFAULT_RIGHT_WIDTH;
}

/** Forgets the chosen width so the panel follows defaultRightWidth again. */
export function clearRightWidth(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(RIGHT_SIDEBAR_WIDTH_KEY, '', storage);
}

export function saveRightWidth(width: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(RIGHT_SIDEBAR_WIDTH_KEY, String(clampRightWidth(width)), storage);
}

// ── Details panel docking ────────────────────────────────────────────────

/** Where the details panel sits: docked to an edge of the canvas, or floating over it. */
export type PanelDock = 'right' | 'bottom' | 'top' | 'float';
export const PANEL_DOCKS: readonly PanelDock[] = ['right', 'bottom', 'top', 'float'];
export const PANEL_DOCK_KEY = 'verigraph.rightPanelDock';
export const PANEL_HEIGHT_KEY = 'verigraph.rightPanelHeight';
export const PANEL_FLOAT_KEY = 'verigraph.rightPanelFloat';

export const DEFAULT_PANEL_HEIGHT = 320;
export const MIN_PANEL_HEIGHT = 160;
/** A floating panel keeps this much of itself inside the canvas so its header stays grabbable. */
export const FLOAT_MIN_VISIBLE = 80;

const isPanelDock = (value: unknown): value is PanelDock => PANEL_DOCKS.includes(value as PanelDock);

export function loadPanelDock(storage: PrefsStorage | undefined = getDefaultStorage()): PanelDock {
  const stored = read(PANEL_DOCK_KEY, storage);
  return isPanelDock(stored) ? stored : 'right';
}

export function savePanelDock(dock: PanelDock, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return isPanelDock(dock) && write(PANEL_DOCK_KEY, dock, storage);
}

/** Upper bound for a top or bottom panel, leaving the canvas a strip to grab the handle. */
export function maxPanelHeight(viewportHeight?: number): number {
  if (viewportHeight === undefined || !Number.isFinite(viewportHeight) || viewportHeight <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(MIN_PANEL_HEIGHT, Math.floor(viewportHeight - MIN_CANVAS_REMAINDER * 2));
}

export function clampPanelHeight(height: number, viewportHeight?: number): number {
  if (!Number.isFinite(height)) return Math.min(DEFAULT_PANEL_HEIGHT, maxPanelHeight(viewportHeight));
  return Math.min(maxPanelHeight(viewportHeight), Math.max(MIN_PANEL_HEIGHT, Math.round(height)));
}

export function loadPanelHeight(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const parsed = Number(read(PANEL_HEIGHT_KEY, storage) || NaN);
  return Number.isFinite(parsed) ? clampPanelHeight(parsed) : DEFAULT_PANEL_HEIGHT;
}

export function savePanelHeight(height: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(PANEL_HEIGHT_KEY, String(clampPanelHeight(height)), storage);
}

/** Position and size of the floating panel, relative to the canvas area's top-left corner. */
export interface FloatRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Keeps the size at least the docked minimums and the position such that the
 * header (and at least `FLOAT_MIN_VISIBLE` px of width) stays inside the area.
 */
export function clampFloatRect(rect: FloatRect, areaWidth?: number, areaHeight?: number): FloatRect {
  const width = Math.max(MIN_RIGHT_WIDTH, Math.round(rect.width));
  const height = Math.max(MIN_PANEL_HEIGHT, Math.round(rect.height));
  let x = Math.round(rect.x);
  let y = Math.max(0, Math.round(rect.y));
  if (areaWidth !== undefined && areaWidth > 0) x = Math.min(areaWidth - FLOAT_MIN_VISIBLE, Math.max(FLOAT_MIN_VISIBLE - width, x));
  if (areaHeight !== undefined && areaHeight > 0) y = Math.min(Math.max(0, areaHeight - 40), y);
  return { x, y, width, height };
}

/** An edge or corner of the floating panel, by compass direction. */
export type FloatEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const FLOAT_EDGES: readonly FloatEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * The rect after dragging `edge` of `start` by (dx, dy). The opposite edges stay put, also when the
 * minimum size stops the drag, and the top edge stops at the top of the area.
 */
export function resizeFloatRect(start: FloatRect, edge: FloatEdge, dx: number, dy: number): FloatRect {
  let { x, y, width, height } = start;
  if (edge.includes('e')) width = Math.max(MIN_RIGHT_WIDTH, start.width + dx);
  if (edge.includes('s')) height = Math.max(MIN_PANEL_HEIGHT, start.height + dy);
  if (edge.includes('w')) {
    width = Math.max(MIN_RIGHT_WIDTH, start.width - dx);
    x = start.x + start.width - width;
  }
  if (edge.includes('n')) {
    const bottom = start.y + start.height;
    height = Math.min(bottom, Math.max(MIN_PANEL_HEIGHT, start.height - dy));
    y = bottom - height;
  }
  return { x, y, width, height };
}

/** The stored floating rect, or null when none is stored yet (the panel then floats near the right edge). */
export function loadFloatRect(storage: PrefsStorage | undefined = getDefaultStorage()): FloatRect | null {
  try {
    const parsed = JSON.parse(read(PANEL_FLOAT_KEY, storage) ?? 'null') as Partial<FloatRect> | null;
    const { x, y, width, height } = parsed ?? {};
    if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    return clampFloatRect({ x: x!, y: y!, width: width!, height: height! });
  } catch {
    return null;
  }
}

export function saveFloatRect(rect: FloatRect, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(PANEL_FLOAT_KEY, JSON.stringify(clampFloatRect(rect)), storage);
}

// ── Two-column node details ──────────────────────────────────────────────

/** Minimum details-pane width where two-column node details activate; matches `details-pane` container query in inspector.css. */
export const DETAILS_SPLIT_MIN_WIDTH = 760;

/** Share of a wide panel's width given to the left (header) column of the node details. */
export const DETAILS_SPLIT_KEY = 'verigraph.detailsSplit';
export const DEFAULT_DETAILS_SPLIT = 0.4;
/** Neither column of the two-column details gets narrower than this. */
export const MIN_DETAILS_COLUMN = 300;

/**
 * Keeps the left column's share within (0, 1), and, given the grid's width, leaves both columns at
 * least `MIN_DETAILS_COLUMN` px. The CSS applies the same bounds when the panel later narrows.
 */
export function clampDetailsSplit(split: number, gridWidth?: number): number {
  if (!Number.isFinite(split)) return DEFAULT_DETAILS_SPLIT;
  let lo = 0.1;
  let hi = 0.9;
  if (gridWidth !== undefined && gridWidth >= MIN_DETAILS_COLUMN * 2) {
    lo = MIN_DETAILS_COLUMN / gridWidth;
    hi = 1 - lo;
  }
  return Math.round(Math.min(hi, Math.max(lo, split)) * 1000) / 1000;
}

export function loadDetailsSplit(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const parsed = Number(read(DETAILS_SPLIT_KEY, storage) || NaN);
  return Number.isFinite(parsed) ? clampDetailsSplit(parsed) : DEFAULT_DETAILS_SPLIT;
}

export function saveDetailsSplit(split: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(DETAILS_SPLIT_KEY, String(clampDetailsSplit(split)), storage);
}

/** How the node details are laid out: one column, two columns side by side, or the two halves as tabs. */
export type DetailsLayout = 'single' | 'split' | 'tabs';
export const DETAILS_LAYOUTS: readonly DetailsLayout[] = ['single', 'split', 'tabs'];
export const DETAILS_LAYOUT_KEY = 'verigraph.detailsLayout';
/** `split` only takes effect once the panel is wide enough, which is how the details behaved before the choice existed. */
export const DEFAULT_DETAILS_LAYOUT: DetailsLayout = 'split';

export function loadDetailsLayout(storage: PrefsStorage | undefined = getDefaultStorage()): DetailsLayout {
  const stored = read(DETAILS_LAYOUT_KEY, storage);
  return DETAILS_LAYOUTS.includes(stored as DetailsLayout) ? (stored as DetailsLayout) : DEFAULT_DETAILS_LAYOUT;
}

export function saveDetailsLayout(layout: DetailsLayout, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return DETAILS_LAYOUTS.includes(layout) && write(DETAILS_LAYOUT_KEY, layout, storage);
}

/** The half of the node details shown in the tabbed layout. */
export type DetailsTab = 'overview' | 'verification';
export const DETAILS_TAB_KEY = 'verigraph.detailsTab';

export function loadDetailsTab(storage: PrefsStorage | undefined = getDefaultStorage()): DetailsTab {
  return read(DETAILS_TAB_KEY, storage) === 'verification' ? 'verification' : 'overview';
}

export function saveDetailsTab(tab: DetailsTab, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return (tab === 'overview' || tab === 'verification') && write(DETAILS_TAB_KEY, tab, storage);
}

// ── Overview + node details split view ───────────────────────────────────

/** Minimum inspector panel width where the overview and node details split side by side. */
export const OVERVIEW_SPLIT_MIN_WIDTH = 700;
/** Minimum width of the left (overview) pane when split. */
export const MIN_OVERVIEW_PANE = 280;
/** Minimum width of the right (node details) pane when split. */
export const MIN_DETAILS_PANE = 320;

/**
 * Whether the inspector keeps the investigation overview open beside selected node details
 * whenever the panel is wide enough (such as when docked to the top or bottom).
 */
export const OVERVIEW_SPLIT_OPEN_KEY = 'verigraph.overviewSplitOpen';
export const DEFAULT_OVERVIEW_SPLIT_OPEN = true;

export function loadOverviewSplitOpen(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(OVERVIEW_SPLIT_OPEN_KEY, DEFAULT_OVERVIEW_SPLIT_OPEN, storage);
}

export function saveOverviewSplitOpen(open: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(OVERVIEW_SPLIT_OPEN_KEY, open, storage);
}

/** Whether the details tab lists the events below the node details. */
export const EVENTS_SPLIT_OPEN_KEY = 'verigraph.eventsSplitOpen';

export function loadEventsSplitOpen(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(EVENTS_SPLIT_OPEN_KEY, false, storage);
}

export function saveEventsSplitOpen(open: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(EVENTS_SPLIT_OPEN_KEY, open, storage);
}

/** Whether event lists read oldest first; a reading preference, so it outlives the session. */
export const EVENTS_OLDEST_FIRST_KEY = 'verigraph.eventsOldestFirst';

export function loadEventsOldestFirst(storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return loadBoolean(EVENTS_OLDEST_FIRST_KEY, false, storage);
}

export function saveEventsOldestFirst(oldest: boolean, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return saveBoolean(EVENTS_OLDEST_FIRST_KEY, oldest, storage);
}

/** Share of the inspector's width given to the overview pane in overview-split mode. */
export const OVERVIEW_SPLIT_KEY = 'verigraph.overviewSplit';
export const DEFAULT_OVERVIEW_SPLIT = 0.36;

/**
 * Keeps the overview pane's share within readable bounds, and, given the inspector's width,
 * leaves at least `MIN_OVERVIEW_PANE` px for the overview and `MIN_DETAILS_PANE` px for node details.
 */
export function clampOverviewSplit(split: number, gridWidth?: number): number {
  if (!Number.isFinite(split)) return DEFAULT_OVERVIEW_SPLIT;
  let lo = 0.1;
  let hi = 0.9;
  if (gridWidth !== undefined && gridWidth >= MIN_OVERVIEW_PANE + MIN_DETAILS_PANE) {
    lo = MIN_OVERVIEW_PANE / gridWidth;
    hi = 1 - MIN_DETAILS_PANE / gridWidth;
  }
  return Math.round(Math.min(hi, Math.max(lo, split)) * 1000) / 1000;
}

export function loadOverviewSplit(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const parsed = Number(read(OVERVIEW_SPLIT_KEY, storage) || NaN);
  return Number.isFinite(parsed) ? clampOverviewSplit(parsed) : DEFAULT_OVERVIEW_SPLIT;
}

export function saveOverviewSplit(split: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(OVERVIEW_SPLIT_KEY, String(clampOverviewSplit(split)), storage);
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

// ── Related nodes order in the node inspector ────────────────────────────

/** `id`: numeric node id order. `updated`: the most recently updated neighbour first. */
export type RelatedNodeSort = 'id' | 'updated';

export const RELATED_NODE_SORT_KEY = 'verigraph.relatedNodeSort';

export function loadRelatedNodeSort(storage: PrefsStorage | undefined = getDefaultStorage()): RelatedNodeSort {
  return read(RELATED_NODE_SORT_KEY, storage) === 'updated' ? 'updated' : 'id';
}

export function saveRelatedNodeSort(order: RelatedNodeSort, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(RELATED_NODE_SORT_KEY, order, storage);
}

// ── Order of the Links list and of a node's References ──────────────────

export const LINK_SORT_KEY = 'verigraph.linkSort';
export const REFERENCE_SORT_KEY = 'verigraph.referenceSort';

export function loadLinkSort(storage: PrefsStorage | undefined = getDefaultStorage()): LinkSort {
  const stored = read(LINK_SORT_KEY, storage);
  return LINK_SORTS.find((o) => o === stored) ?? 'cited';
}

export function saveLinkSort(order: LinkSort, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(LINK_SORT_KEY, order, storage);
}

export function loadReferenceSort(storage: PrefsStorage | undefined = getDefaultStorage()): ReferenceSort {
  const stored = read(REFERENCE_SORT_KEY, storage);
  return REFERENCE_SORTS.find((o) => o === stored) ?? 'written';
}

export function saveReferenceSort(order: ReferenceSort, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(REFERENCE_SORT_KEY, order, storage);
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

// ── Pinned investigations ────────────────────────────────────────────────

export const PINNED_INVESTIGATIONS_KEY = 'verigraph.pinnedInvestigations';

/** A JSON list of strings under `key`. Anything malformed reads as an empty list. */
function readStringList(key: string, storage: PrefsStorage | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(read(key, storage) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/** `projectId/investigationId` keys, in pin order. Anything malformed reads as no pins. */
export function loadPinnedInvestigations(storage: PrefsStorage | undefined = getDefaultStorage()): string[] {
  return readStringList(PINNED_INVESTIGATIONS_KEY, storage);
}

export function savePinnedInvestigations(
  keys: readonly string[],
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  return write(PINNED_INVESTIGATIONS_KEY, JSON.stringify(keys), storage);
}

// ── Collapsed inbox sections ─────────────────────────────────────────────

export const COLLAPSED_INBOX_SECTIONS_KEY = 'verigraph.collapsedInboxSections';

/** Keys of the sidebar's inbox sections ("Waiting on you" and the rest) the user closed. */
export function loadCollapsedInboxSections(storage: PrefsStorage | undefined = getDefaultStorage()): string[] {
  return readStringList(COLLAPSED_INBOX_SECTIONS_KEY, storage);
}

export function saveCollapsedInboxSections(
  keys: readonly string[],
  storage: PrefsStorage | undefined = getDefaultStorage(),
): boolean {
  return write(COLLAPSED_INBOX_SECTIONS_KEY, JSON.stringify(keys), storage);
}

// ── Seen asks ────────────────────────────────────────────────────────────

export const SEEN_ASKS_KEY = 'verigraph.seenAsks';

/** The open questions the reader marked as seen, by `project/investigation/node`; undefined until they are first recorded. */
export function loadSeenAsks(storage: PrefsStorage | undefined = getDefaultStorage()): Record<string, string> | undefined {
  try {
    const stored: unknown = JSON.parse(read(SEEN_ASKS_KEY, storage) ?? 'null');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return undefined;
    return Object.fromEntries(Object.entries(stored).filter(([, at]) => typeof at === 'string')) as Record<string, string>;
  } catch {
    return undefined;
  }
}

export function saveSeenAsks(seen: Readonly<Record<string, string>>, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(SEEN_ASKS_KEY, JSON.stringify(seen), storage);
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

// ── Input mode ───────────────────────────────────────────────────────────

/** How the user operates the app. `auto` follows the primary pointer; the others override it. */
export const INPUT_MODE_PREFS = ['auto', 'touch', 'mouse'] as const;
export type InputModePref = (typeof INPUT_MODE_PREFS)[number];
export type InputMode = 'touch' | 'mouse';
export const INPUT_MODE_KEY = 'verigraph.inputMode';
export const DEFAULT_INPUT_MODE: InputModePref = 'auto';
/**
 * The primary pointer only: `any-pointer` would also match a touchscreen laptop driven by a mouse.
 * index.html repeats this query before first paint.
 */
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

export function loadInputMode(storage: PrefsStorage | undefined = getDefaultStorage()): InputModePref {
  const stored = read(INPUT_MODE_KEY, storage);
  return INPUT_MODE_PREFS.find((pref) => pref === stored) ?? DEFAULT_INPUT_MODE;
}

export function saveInputMode(pref: InputModePref, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(INPUT_MODE_KEY, pref, storage);
}

export function resolveInputMode(pref: InputModePref, coarsePointer: boolean): InputMode {
  if (pref === 'auto') return coarsePointer ? 'touch' : 'mouse';
  return pref;
}

export const SEARCH_MODE_KEY = 'verigraph.searchMode';

/** The search dialog's mode as the user last left it; `exact` when unset or unknown. */
export function loadSearchMode(storage: PrefsStorage | undefined = getDefaultStorage()): SearchMode {
  const stored = read(SEARCH_MODE_KEY, storage);
  return stored !== null && isSearchMode(stored) ? stored : 'exact';
}

export function saveSearchMode(mode: SearchMode, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(SEARCH_MODE_KEY, mode, storage);
}
