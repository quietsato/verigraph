import { describe, expect, it } from 'vitest';
import {
  INPUT_MODE_KEY,
  loadInputMode,
  resolveInputMode,
  saveInputMode,
  DEFAULT_DETAILS_SPLIT,
  DEFAULT_OVERVIEW_SPLIT,
  DEFAULT_OVERVIEW_SPLIT_OPEN,
  DETAILS_SPLIT_KEY,
  DETAILS_LAYOUT_KEY,
  MIN_DETAILS_PANE,
  MIN_OVERVIEW_PANE,
  OVERVIEW_SPLIT_KEY,
  OVERVIEW_SPLIT_OPEN_KEY,
  clampOverviewSplit,
  loadSearchMode,
  saveSearchMode,
  loadDetailsLayout,
  loadDetailsTab,
  loadOverviewSplit,
  loadOverviewSplitOpen,
  saveDetailsLayout,
  saveDetailsTab,
  saveOverviewSplit,
  saveOverviewSplitOpen,
  clampDetailsSplit,
  loadDetailsSplit,
  saveDetailsSplit,
  DEFAULT_FOLLOW_LATEST,
  FOLLOW_LATEST_KEY,
  CANVAS_HOVER_PREVIEW_KEY,
  DEFAULT_CANVAS_HOVER_PREVIEW,
  DEFAULT_FIT_MODE,
  FIT_MODES,
  FIT_MODE_KEY,
  DEFAULT_FONT_SCALE,
  DEFAULT_LEFT_WIDTH,
  DEFAULT_RIGHT_WIDTH,
  clearRightWidth,
  defaultRightWidth,
  loadStoredRightWidth,
  MAX_DEFAULT_RIGHT_WIDTH,
  FONT_SCALE_KEY,
  FONT_SCALE_PRESETS,
  FONT_SCALE_STEP,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  LAYOUT_DIRECTION_KEY,
  LEFT_SIDEBAR_OPEN_KEY,
  LEFT_SIDEBAR_PINNED_KEY,
  DEFAULT_LEFT_SIDEBAR_PINNED,
  LEFT_SIDEBAR_WIDTH_KEY,
  MAX_LEFT_WIDTH,
  MIN_CANVAS_REMAINDER,
  MIN_LEFT_WIDTH,
  MIN_RIGHT_WIDTH,
  RIGHT_SIDEBAR_OPEN_KEY,
  RIGHT_SIDEBAR_WIDTH_KEY,
  WORKSPACE_GROUP_BY_PROJECT_KEY,
  WORKSPACE_SORT_KEY,
  applyFontScale,
  fontFamilyValue,
  loadFontFamily,
  saveFontFamily,
  clampFontScale,
  clampLeftWidth,
  clampRightWidth,
  loadBoolean,
  isCanvasFitMode,
  loadCanvasFitMode,
  loadCanvasHoverPreview,
  loadFollowLatest,
  loadFontScale,
  loadLayoutDirection,
  loadInitialLeftOpen,
  loadLeftPinned,
  loadLeftWidth,
  loadRightWidth,
  loadCollapsedInboxSections,
  loadPinnedInvestigations,
  loadWorkspaceGroupByProject,
  loadWorkspaceSort,
  maxRightWidth,
  saveBoolean,
  saveCanvasFitMode,
  saveCanvasHoverPreview,
  saveFollowLatest,
  saveFontScale,
  saveLayoutDirection,
  saveLeftPinned,
  saveLeftWidth,
  saveRightWidth,
  saveCollapsedInboxSections,
  savePinnedInvestigations,
  saveWorkspaceGroupByProject,
  saveWorkspaceSort,
  type PrefsStorage,
  PANEL_DOCK_KEY,
  PANEL_FLOAT_KEY,
  clampFloatRect,
  clampPanelHeight,
  resizeFloatRect,
  loadFloatRect,
  loadPanelDock,
  savePanelDock,
  saveFloatRect,
  MIN_PANEL_HEIGHT,
} from '../panelPrefs.ts';

function memoryStorage(initial: Record<string, string> = {}): PrefsStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

function throwingStorage(): PrefsStorage {
  const fail = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  return { getItem: fail, setItem: fail };
}

describe('left sidebar pinning', () => {
  it('uses the documented key and defaults to an unpinned overlay', () => {
    expect(LEFT_SIDEBAR_PINNED_KEY).toBe('verigraph.leftSidebarPinned');
    expect(DEFAULT_LEFT_SIDEBAR_PINNED).toBe(false);
    expect(loadLeftPinned(memoryStorage())).toBe(false);
    expect(loadLeftPinned(memoryStorage({ [LEFT_SIDEBAR_PINNED_KEY]: 'garbage' }))).toBe(false);
    expect(loadLeftPinned(throwingStorage())).toBe(false);
    expect(loadLeftPinned(undefined)).toBe(false);
  });

  it('round-trips true and false', () => {
    const storage = memoryStorage();
    expect(saveLeftPinned(true, storage)).toBe(true);
    expect(storage.data[LEFT_SIDEBAR_PINNED_KEY]).toBe('true');
    expect(loadLeftPinned(storage)).toBe(true);
    saveLeftPinned(false, storage);
    expect(storage.data[LEFT_SIDEBAR_PINNED_KEY]).toBe('false');
    expect(loadLeftPinned(storage)).toBe(false);
    expect(saveLeftPinned(true, throwingStorage())).toBe(false);
  });

  it('starts an overlay closed even when an older open state is stored', () => {
    expect(loadInitialLeftOpen(false, memoryStorage({ [LEFT_SIDEBAR_OPEN_KEY]: 'true' }))).toBe(false);
    expect(loadInitialLeftOpen(false, memoryStorage())).toBe(false);
  });

  it('restores a pinned sidebar\'s open state, open by default', () => {
    expect(loadInitialLeftOpen(true, memoryStorage())).toBe(true);
    expect(loadInitialLeftOpen(true, memoryStorage({ [LEFT_SIDEBAR_OPEN_KEY]: 'false' }))).toBe(false);
    expect(loadInitialLeftOpen(true, memoryStorage({ [LEFT_SIDEBAR_OPEN_KEY]: 'true' }))).toBe(true);
  });
});

describe('panel open state', () => {
  it('uses the documented keys', () => {
    expect(LEFT_SIDEBAR_OPEN_KEY).toBe('verigraph.leftSidebarOpen');
    expect(RIGHT_SIDEBAR_OPEN_KEY).toBe('verigraph.rightSidebarOpen');
    expect(RIGHT_SIDEBAR_WIDTH_KEY).toBe('verigraph.rightSidebarWidth');
  });

  it('falls back to the default when nothing or garbage is stored', () => {
    expect(loadBoolean(LEFT_SIDEBAR_OPEN_KEY, true, memoryStorage())).toBe(true);
    expect(loadBoolean(LEFT_SIDEBAR_OPEN_KEY, true, memoryStorage({ [LEFT_SIDEBAR_OPEN_KEY]: 'yes' }))).toBe(true);
    expect(loadBoolean(RIGHT_SIDEBAR_OPEN_KEY, false, memoryStorage())).toBe(false);
  });

  it('round-trips both values', () => {
    const storage = memoryStorage();
    expect(saveBoolean(RIGHT_SIDEBAR_OPEN_KEY, false, storage)).toBe(true);
    expect(storage.data[RIGHT_SIDEBAR_OPEN_KEY]).toBe('false');
    expect(loadBoolean(RIGHT_SIDEBAR_OPEN_KEY, true, storage)).toBe(false);
    saveBoolean(RIGHT_SIDEBAR_OPEN_KEY, true, storage);
    expect(loadBoolean(RIGHT_SIDEBAR_OPEN_KEY, false, storage)).toBe(true);
  });

  it('never throws when storage is restricted or missing', () => {
    expect(loadBoolean(LEFT_SIDEBAR_OPEN_KEY, true, throwingStorage())).toBe(true);
    expect(saveBoolean(LEFT_SIDEBAR_OPEN_KEY, false, throwingStorage())).toBe(false);
    expect(loadBoolean(LEFT_SIDEBAR_OPEN_KEY, true, undefined)).toBe(true);
    expect(saveBoolean(LEFT_SIDEBAR_OPEN_KEY, true, undefined)).toBe(false);
  });
});

describe('right panel width', () => {
  it('enforces only the minimum width without a fixed upper cap', () => {
    expect(clampRightWidth(100)).toBe(MIN_RIGHT_WIDTH);
    expect(clampRightWidth(1400)).toBe(1400);
    expect(clampRightWidth(420.6)).toBe(421);
    expect(clampRightWidth(Number.NaN)).toBe(DEFAULT_RIGHT_WIDTH);
  });

  it('bounds only to keep the handle reachable inside the viewport', () => {
    expect(maxRightWidth(1000)).toBe(1000 - MIN_CANVAS_REMAINDER);
    expect(clampRightWidth(980, 1000)).toBe(1000 - MIN_CANVAS_REMAINDER);
    expect(maxRightWidth(2000)).toBe(2000 - MIN_CANVAS_REMAINDER);
    expect(maxRightWidth(320)).toBe(MIN_RIGHT_WIDTH);
    expect(clampRightWidth(500, 320)).toBe(MIN_RIGHT_WIDTH);
  });

  it('loads the default, a stored value, or the default for garbage', () => {
    expect(loadRightWidth(memoryStorage())).toBe(DEFAULT_RIGHT_WIDTH);
    expect(loadRightWidth(memoryStorage({ [RIGHT_SIDEBAR_WIDTH_KEY]: '512' }))).toBe(512);
    expect(loadRightWidth(memoryStorage({ [RIGHT_SIDEBAR_WIDTH_KEY]: '1280' }))).toBe(1280);
    expect(loadRightWidth(memoryStorage({ [RIGHT_SIDEBAR_WIDTH_KEY]: 'wide' }))).toBe(DEFAULT_RIGHT_WIDTH);
    expect(loadRightWidth(memoryStorage({ [RIGHT_SIDEBAR_WIDTH_KEY]: '' }))).toBe(DEFAULT_RIGHT_WIDTH);
  });

  it('grows the unsaved default with the viewport, and a stored width still wins', () => {
    expect(defaultRightWidth(undefined)).toBe(DEFAULT_RIGHT_WIDTH);
    expect(defaultRightWidth(1024)).toBe(DEFAULT_RIGHT_WIDTH);
    expect(defaultRightWidth(1440)).toBe(461);
    expect(defaultRightWidth(2560)).toBe(MAX_DEFAULT_RIGHT_WIDTH);
    expect(loadStoredRightWidth(memoryStorage())).toBeNull();
    expect(loadStoredRightWidth(memoryStorage({ [RIGHT_SIDEBAR_WIDTH_KEY]: '400' }))).toBe(400);
    const storage = memoryStorage({ [RIGHT_SIDEBAR_WIDTH_KEY]: '400' });
    clearRightWidth(storage);
    expect(loadStoredRightWidth(storage)).toBeNull();
  });

  it('saves a clamped width', () => {
    const storage = memoryStorage();
    expect(saveRightWidth(10, storage)).toBe(true);
    expect(storage.data[RIGHT_SIDEBAR_WIDTH_KEY]).toBe(String(MIN_RIGHT_WIDTH));
  });

  it('never throws when storage is restricted', () => {
    expect(loadRightWidth(throwingStorage())).toBe(DEFAULT_RIGHT_WIDTH);
    expect(saveRightWidth(400, throwingStorage())).toBe(false);
  });
});

describe('layout direction', () => {
  it('uses the documented key', () => {
    expect(LAYOUT_DIRECTION_KEY).toBe('verigraph.layoutDirection');
  });

  it('defaults to RIGHT when nothing or garbage is stored', () => {
    expect(loadLayoutDirection(memoryStorage())).toBe('RIGHT');
    expect(loadLayoutDirection(memoryStorage({ [LAYOUT_DIRECTION_KEY]: 'LEFT' }))).toBe('RIGHT');
    expect(loadLayoutDirection(memoryStorage({ [LAYOUT_DIRECTION_KEY]: '' }))).toBe('RIGHT');
  });

  it('round-trips both directions', () => {
    const storage = memoryStorage();
    expect(saveLayoutDirection('DOWN', storage)).toBe(true);
    expect(storage.data[LAYOUT_DIRECTION_KEY]).toBe('DOWN');
    expect(loadLayoutDirection(storage)).toBe('DOWN');
    saveLayoutDirection('RIGHT', storage);
    expect(loadLayoutDirection(storage)).toBe('RIGHT');
  });

  it('never throws when storage is restricted or missing', () => {
    expect(loadLayoutDirection(throwingStorage())).toBe('RIGHT');
    expect(saveLayoutDirection('DOWN', throwingStorage())).toBe(false);
    expect(loadLayoutDirection(undefined)).toBe('RIGHT');
    expect(saveLayoutDirection('DOWN', undefined)).toBe(false);
  });
});

describe('left sidebar width & workspace sort', () => {
  it('clamps and persists left sidebar width', () => {
    expect(LEFT_SIDEBAR_WIDTH_KEY).toBe('verigraph.leftSidebarWidth');
    expect(clampLeftWidth(50)).toBe(MIN_LEFT_WIDTH);
    expect(clampLeftWidth(999)).toBe(MAX_LEFT_WIDTH);
    expect(DEFAULT_LEFT_WIDTH).toBe(276);
    expect(clampLeftWidth(Number.NaN)).toBe(DEFAULT_LEFT_WIDTH);
    const storage = memoryStorage();
    expect(loadLeftWidth(storage)).toBe(DEFAULT_LEFT_WIDTH);
    expect(saveLeftWidth(320, storage)).toBe(true);
    expect(loadLeftWidth(storage)).toBe(320);
  });

  it('defaults workspace sort to updated and round-trips valid orders', () => {
    expect(WORKSPACE_SORT_KEY).toBe('verigraph.workspaceSort');
    const storage = memoryStorage();
    expect(loadWorkspaceSort(storage)).toBe('updated');
    expect(saveWorkspaceSort('name', storage)).toBe(true);
    expect(loadWorkspaceSort(storage)).toBe('name');
    expect(loadWorkspaceSort(memoryStorage({ [WORKSPACE_SORT_KEY]: 'invalid' }))).toBe('updated');
  });

  it('defaults group-by-project to true and persists false/true', () => {
    expect(WORKSPACE_GROUP_BY_PROJECT_KEY).toBe('verigraph.workspaceGroupByProject');
    const storage = memoryStorage();
    expect(loadWorkspaceGroupByProject(storage)).toBe(true);
    expect(saveWorkspaceGroupByProject(false, storage)).toBe(true);
    expect(loadWorkspaceGroupByProject(storage)).toBe(false);
    expect(saveWorkspaceGroupByProject(true, storage)).toBe(true);
    expect(loadWorkspaceGroupByProject(storage)).toBe(true);
  });
});

describe('font scale', () => {
  it('uses the documented key and bounds', () => {
    expect(FONT_SCALE_KEY).toBe('verigraph.fontScale');
    expect(DEFAULT_FONT_SCALE).toBe(1);
    expect(MIN_FONT_SCALE).toBe(0.85);
    expect(MAX_FONT_SCALE).toBe(1.4);
    expect(FONT_SCALE_STEP).toBe(0.05);
    expect(FONT_SCALE_PRESETS.map((p) => p.scale)).toEqual([0.9, 1, 1.15, 1.3]);
  });

  it('keeps every preset inside the bounds', () => {
    for (const preset of FONT_SCALE_PRESETS) expect(clampFontScale(preset.scale)).toBe(preset.scale);
  });

  it.each([
    [1, 1],
    [1.15, 1.15],
    [0.5, 0.85],
    [0.849, 0.85],
    [2, 1.4],
    [1.401, 1.4],
    [0.9000000000000001, 0.9],
    [1.234, 1.23],
    [1.2350001, 1.24],
  ])('clamps and rounds %d to %d', (input, expected) => {
    expect(clampFontScale(input)).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('falls back to the default for %d', (input) => {
    expect(clampFontScale(input)).toBe(DEFAULT_FONT_SCALE);
  });

  it('loads the default when nothing or garbage is stored', () => {
    expect(loadFontScale(memoryStorage())).toBe(1);
    expect(loadFontScale(memoryStorage({ [FONT_SCALE_KEY]: '' }))).toBe(1);
    expect(loadFontScale(memoryStorage({ [FONT_SCALE_KEY]: 'large' }))).toBe(1);
    expect(loadFontScale(memoryStorage({ [FONT_SCALE_KEY]: 'Infinity' }))).toBe(1);
    expect(loadFontScale(undefined)).toBe(1);
  });

  it('clamps an out-of-range stored value', () => {
    expect(loadFontScale(memoryStorage({ [FONT_SCALE_KEY]: '3' }))).toBe(1.4);
    expect(loadFontScale(memoryStorage({ [FONT_SCALE_KEY]: '0.2' }))).toBe(0.85);
  });

  it('round-trips a saved scale, clamped', () => {
    const storage = memoryStorage();
    expect(saveFontScale(1.15, storage)).toBe(true);
    expect(storage.data[FONT_SCALE_KEY]).toBe('1.15');
    expect(loadFontScale(storage)).toBe(1.15);
    saveFontScale(9, storage);
    expect(storage.data[FONT_SCALE_KEY]).toBe('1.4');
  });

  it('survives restricted storage', () => {
    expect(loadFontScale(throwingStorage())).toBe(1);
    expect(saveFontScale(1.3, throwingStorage())).toBe(false);
  });

  it('does not throw without a document or default storage', () => {
    expect(() => applyFontScale(1.3)).not.toThrow();
    expect(() => loadFontScale()).not.toThrow();
    expect(() => saveFontScale(1)).not.toThrow();
  });
});

describe('canvas hover preview', () => {
  it('defaults to off and round-trips both values', () => {
    expect(CANVAS_HOVER_PREVIEW_KEY).toBe('verigraph.canvasHoverPreview');
    expect(DEFAULT_CANVAS_HOVER_PREVIEW).toBe(false);
    const storage = memoryStorage();
    expect(loadCanvasHoverPreview(storage)).toBe(false);
    expect(saveCanvasHoverPreview(true, storage)).toBe(true);
    expect(storage.data[CANVAS_HOVER_PREVIEW_KEY]).toBe('true');
    expect(loadCanvasHoverPreview(storage)).toBe(true);
    expect(saveCanvasHoverPreview(false, storage)).toBe(true);
    expect(loadCanvasHoverPreview(storage)).toBe(false);
  });

  it('survives restricted or missing storage', () => {
    expect(loadCanvasHoverPreview(throwingStorage())).toBe(false);
    expect(saveCanvasHoverPreview(true, throwingStorage())).toBe(false);
    expect(loadCanvasHoverPreview(undefined)).toBe(false);
    expect(saveCanvasHoverPreview(true, undefined)).toBe(false);
  });
});

describe('canvas fit mode', () => {
  it('uses the documented key and defaults to fitting the whole graph', () => {
    expect(FIT_MODE_KEY).toBe('verigraph.fitMode');
    expect(DEFAULT_FIT_MODE).toBe('all');
    expect(FIT_MODES).toEqual(['all', 'width', 'height']);
    expect(loadCanvasFitMode(memoryStorage())).toBe('all');
  });

  it('ignores unknown stored values', () => {
    expect(loadCanvasFitMode(memoryStorage({ [FIT_MODE_KEY]: 'zoom' }))).toBe('all');
    expect(loadCanvasFitMode(memoryStorage({ [FIT_MODE_KEY]: '' }))).toBe('all');
    expect(isCanvasFitMode('width')).toBe(true);
    expect(isCanvasFitMode('WIDTH')).toBe(false);
    expect(isCanvasFitMode(undefined)).toBe(false);
  });

  it('round-trips every mode', () => {
    const storage = memoryStorage();
    for (const mode of FIT_MODES) {
      expect(saveCanvasFitMode(mode, storage)).toBe(true);
      expect(storage.data[FIT_MODE_KEY]).toBe(mode);
      expect(loadCanvasFitMode(storage)).toBe(mode);
    }
  });

  it('rejects invalid modes without writing', () => {
    const storage = memoryStorage();
    expect(saveCanvasFitMode('zoom' as never, storage)).toBe(false);
    expect(storage.data[FIT_MODE_KEY]).toBeUndefined();
  });

  it('falls back to the default when storage is unavailable or throws', () => {
    expect(loadCanvasFitMode(undefined)).toBe('all');
    expect(loadCanvasFitMode(throwingStorage())).toBe('all');
    expect(saveCanvasFitMode('height', undefined)).toBe(false);
    expect(saveCanvasFitMode('height', throwingStorage())).toBe(false);
  });
});

describe('follow latest', () => {
  it('defaults to off and round-trips both values', () => {
    expect(FOLLOW_LATEST_KEY).toBe('verigraph.followLatest');
    expect(DEFAULT_FOLLOW_LATEST).toBe(false);
    const storage = memoryStorage();
    expect(loadFollowLatest(storage)).toBe(false);
    expect(saveFollowLatest(true, storage)).toBe(true);
    expect(storage.data[FOLLOW_LATEST_KEY]).toBe('true');
    expect(loadFollowLatest(storage)).toBe(true);
    expect(saveFollowLatest(false, storage)).toBe(true);
    expect(loadFollowLatest(storage)).toBe(false);
  });

  it('ignores garbage and survives restricted or missing storage', () => {
    expect(loadFollowLatest(memoryStorage({ [FOLLOW_LATEST_KEY]: 'yes' }))).toBe(false);
    expect(loadFollowLatest(throwingStorage())).toBe(false);
    expect(saveFollowLatest(true, throwingStorage())).toBe(false);
    expect(loadFollowLatest(undefined)).toBe(false);
    expect(saveFollowLatest(true, undefined)).toBe(false);
  });
});

describe('font family', () => {
  it('round-trips a trimmed family and defaults to empty', () => {
    const storage = memoryStorage();
    expect(loadFontFamily('sans', storage)).toBe('');
    saveFontFamily('mono', '  HackGen  ', storage);
    expect(loadFontFamily('mono', storage)).toBe('HackGen');
    expect(loadFontFamily('sans', storage)).toBe('');
  });

  it('quotes a bare name, keeps a typed stack, and always falls back to the default stack', () => {
    expect(fontFamilyValue('sans', '')).toBeNull();
    expect(fontFamilyValue('sans', 'BIZ UDPGothic')).toBe('"BIZ UDPGothic", var(--font-sans-default)');
    expect(fontFamilyValue('mono', "'Fira Code', Menlo")).toBe("'Fira Code', Menlo, var(--font-mono-default)");
  });
});

describe('details panel docking', () => {
  it('defaults to the right and round-trips a valid dock', () => {
    expect(loadPanelDock(memoryStorage())).toBe('right');
    expect(loadPanelDock(memoryStorage({ [PANEL_DOCK_KEY]: 'left' }))).toBe('right');
    expect(loadPanelDock(throwingStorage())).toBe('right');
    const storage = memoryStorage();
    expect(savePanelDock('bottom', storage)).toBe(true);
    expect(loadPanelDock(storage)).toBe('bottom');
  });

  it('clamps the docked height between the minimum and the viewport', () => {
    expect(clampPanelHeight(10)).toBe(MIN_PANEL_HEIGHT);
    expect(clampPanelHeight(5000, 800)).toBe(800 - MIN_CANVAS_REMAINDER * 2);
  });

  it('keeps a floating panel grabbable inside its area', () => {
    expect(clampFloatRect({ x: -5000, y: -20, width: 10, height: 10 }, 1000, 700)).toEqual({
      x: 80 - MIN_RIGHT_WIDTH,
      y: 0,
      width: MIN_RIGHT_WIDTH,
      height: MIN_PANEL_HEIGHT,
    });
    expect(clampFloatRect({ x: 5000, y: 5000, width: 400, height: 400 }, 1000, 700)).toMatchObject({ x: 920, y: 660 });
  });

  it('resizes a floating panel from any edge, keeping the opposite edges in place', () => {
    const start = { x: 100, y: 100, width: 400, height: 500 };
    expect(resizeFloatRect(start, 'e', 50, 999)).toEqual({ x: 100, y: 100, width: 450, height: 500 });
    expect(resizeFloatRect(start, 's', 999, 40)).toEqual({ x: 100, y: 100, width: 400, height: 540 });
    expect(resizeFloatRect(start, 'w', -30, 0)).toEqual({ x: 70, y: 100, width: 430, height: 500 });
    expect(resizeFloatRect(start, 'n', 0, 20)).toEqual({ x: 100, y: 120, width: 400, height: 480 });
    expect(resizeFloatRect(start, 'nw', 10, -10)).toEqual({ x: 110, y: 90, width: 390, height: 510 });
    expect(resizeFloatRect(start, 'se', 10, 10)).toEqual({ x: 100, y: 100, width: 410, height: 510 });
  });

  it('stops a floating resize at the minimum size and at the top of the area', () => {
    const start = { x: 100, y: 100, width: 400, height: 500 };
    expect(resizeFloatRect(start, 'w', 1000, 0)).toEqual({ x: 500 - MIN_RIGHT_WIDTH, y: 100, width: MIN_RIGHT_WIDTH, height: 500 });
    expect(resizeFloatRect(start, 'n', 0, 1000)).toEqual({ x: 100, y: 600 - MIN_PANEL_HEIGHT, width: 400, height: MIN_PANEL_HEIGHT });
    expect(resizeFloatRect(start, 'ne', -1000, -1000)).toEqual({ x: 100, y: 0, width: MIN_RIGHT_WIDTH, height: 600 });
  });

  it('round-trips the floating rect and ignores garbage', () => {
    const storage = memoryStorage();
    expect(loadFloatRect(storage)).toBeNull();
    saveFloatRect({ x: 10, y: 20, width: 400, height: 500 }, storage);
    expect(loadFloatRect(storage)).toEqual({ x: 10, y: 20, width: 400, height: 500 });
    expect(loadFloatRect(memoryStorage({ [PANEL_FLOAT_KEY]: '{"x":"a"}' }))).toBeNull();
    expect(loadFloatRect(memoryStorage({ [PANEL_FLOAT_KEY]: 'not json' }))).toBeNull();
  });
});

describe('details column split', () => {
  it('leaves both columns at least 300px of the grid', () => {
    expect(clampDetailsSplit(0.05, 1000)).toBe(0.3);
    expect(clampDetailsSplit(0.95, 1000)).toBe(0.7);
    expect(clampDetailsSplit(0.5, 1000)).toBe(0.5);
    expect(clampDetailsSplit(Number.NaN, 1000)).toBe(DEFAULT_DETAILS_SPLIT);
  });

  it('round-trips the split and falls back to the default on garbage', () => {
    const storage = memoryStorage();
    expect(loadDetailsSplit(storage)).toBe(DEFAULT_DETAILS_SPLIT);
    saveDetailsSplit(0.55, storage);
    expect(loadDetailsSplit(storage)).toBe(0.55);
    expect(loadDetailsSplit(memoryStorage({ [DETAILS_SPLIT_KEY]: 'wide' }))).toBe(DEFAULT_DETAILS_SPLIT);
  });
});

describe('details layout', () => {
  it('round-trips the layout and the tab, falling back to two columns and the overview', () => {
    const storage = memoryStorage();
    expect(loadDetailsLayout(storage)).toBe('split');
    expect(loadDetailsTab(storage)).toBe('overview');
    saveDetailsLayout('tabs', storage);
    saveDetailsTab('verification', storage);
    expect(loadDetailsLayout(storage)).toBe('tabs');
    expect(loadDetailsTab(storage)).toBe('verification');
    expect(loadDetailsLayout(memoryStorage({ [DETAILS_LAYOUT_KEY]: 'grid' }))).toBe('split');
  });
});

describe('overview split view', () => {
  it('defaults to open and round-trips true and false', () => {
    expect(OVERVIEW_SPLIT_OPEN_KEY).toBe('verigraph.overviewSplitOpen');
    expect(DEFAULT_OVERVIEW_SPLIT_OPEN).toBe(true);
    const storage = memoryStorage();
    expect(loadOverviewSplitOpen(storage)).toBe(true);
    expect(saveOverviewSplitOpen(false, storage)).toBe(true);
    expect(storage.data[OVERVIEW_SPLIT_OPEN_KEY]).toBe('false');
    expect(loadOverviewSplitOpen(storage)).toBe(false);
    expect(saveOverviewSplitOpen(true, storage)).toBe(true);
    expect(loadOverviewSplitOpen(storage)).toBe(true);
    expect(loadOverviewSplitOpen(memoryStorage({ [OVERVIEW_SPLIT_OPEN_KEY]: 'garbage' }))).toBe(true);
    expect(loadOverviewSplitOpen(throwingStorage())).toBe(true);
    expect(saveOverviewSplitOpen(false, throwingStorage())).toBe(false);
  });

  it('clamps overview split to keep minimum readable pane widths', () => {
    expect(MIN_OVERVIEW_PANE).toBe(280);
    expect(MIN_DETAILS_PANE).toBe(320);
    expect(clampOverviewSplit(0.05, 1000)).toBe(0.28);
    expect(clampOverviewSplit(0.95, 1000)).toBe(0.68);
    expect(clampOverviewSplit(0.4, 1000)).toBe(0.4);
    expect(clampOverviewSplit(0.05)).toBe(0.1);
    expect(clampOverviewSplit(0.95)).toBe(0.9);
    expect(clampOverviewSplit(Number.NaN, 1000)).toBe(DEFAULT_OVERVIEW_SPLIT);
  });

  it('round-trips the overview split share and falls back on garbage', () => {
    expect(OVERVIEW_SPLIT_KEY).toBe('verigraph.overviewSplit');
    const storage = memoryStorage();
    expect(loadOverviewSplit(storage)).toBe(DEFAULT_OVERVIEW_SPLIT);
    expect(saveOverviewSplit(0.42, storage)).toBe(true);
    expect(loadOverviewSplit(storage)).toBe(0.42);
    expect(loadOverviewSplit(memoryStorage({ [OVERVIEW_SPLIT_KEY]: 'wide' }))).toBe(DEFAULT_OVERVIEW_SPLIT);
    expect(loadOverviewSplit(throwingStorage())).toBe(DEFAULT_OVERVIEW_SPLIT);
  });
});

describe('pinned investigations', () => {
  it('round-trips the pin order and reads anything malformed as no pins', () => {
    const storage = memoryStorage();
    expect(loadPinnedInvestigations(storage)).toEqual([]);
    savePinnedInvestigations(['p/b', 'p/a'], storage);
    expect(loadPinnedInvestigations(storage)).toEqual(['p/b', 'p/a']);
    expect(loadPinnedInvestigations(memoryStorage({ 'verigraph.pinnedInvestigations': '{bad' }))).toEqual([]);
    expect(loadPinnedInvestigations(memoryStorage({ 'verigraph.pinnedInvestigations': '[1,"p/a"]' }))).toEqual(['p/a']);
    expect(loadPinnedInvestigations(throwingStorage())).toEqual([]);
  });
});

describe('collapsed inbox sections', () => {
  it('round-trips the closed sections and reads anything malformed as all open', () => {
    const storage = memoryStorage();
    expect(loadCollapsedInboxSections(storage)).toEqual([]);
    saveCollapsedInboxSections(['agent', 'pinned'], storage);
    expect(loadCollapsedInboxSections(storage)).toEqual(['agent', 'pinned']);
    expect(loadCollapsedInboxSections(memoryStorage({ 'verigraph.collapsedInboxSections': '{bad' }))).toEqual([]);
    expect(loadCollapsedInboxSections(throwingStorage())).toEqual([]);
  });
});

describe('input mode', () => {
  it('defaults to auto and reads anything unknown as auto', () => {
    expect(loadInputMode(memoryStorage())).toBe('auto');
    expect(loadInputMode(memoryStorage({ [INPUT_MODE_KEY]: 'pen' }))).toBe('auto');
    expect(loadInputMode(throwingStorage())).toBe('auto');
  });

  it('round-trips the setting', () => {
    const storage = memoryStorage();
    saveInputMode('touch', storage);
    expect(loadInputMode(storage)).toBe('touch');
    saveInputMode('mouse', storage);
    expect(loadInputMode(storage)).toBe('mouse');
  });

  it('follows the primary pointer on auto, and the setting otherwise', () => {
    expect(resolveInputMode('auto', true)).toBe('touch');
    expect(resolveInputMode('auto', false)).toBe('mouse');
    expect(resolveInputMode('touch', false)).toBe('touch');
    expect(resolveInputMode('mouse', true)).toBe('mouse');
  });
});

describe('search mode', () => {
  it('round-trips the mode and reads anything unknown as exact', () => {
    const storage = memoryStorage();
    expect(loadSearchMode(storage)).toBe('exact');
    saveSearchMode('regex', storage);
    expect(loadSearchMode(storage)).toBe('regex');
    expect(loadSearchMode(memoryStorage({ 'verigraph.searchMode': 'glob' }))).toBe('exact');
    expect(loadSearchMode(throwingStorage())).toBe('exact');
  });
});
