import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_LEFT_WIDTH,
  clearRightWidth,
  defaultRightWidth,
  LEFT_SIDEBAR_OPEN_KEY,
  RIGHT_SIDEBAR_OPEN_KEY,
  clampLeftWidth,
  clampFloatRect,
  clampPanelHeight,
  clampRightWidth,
  DEFAULT_PANEL_HEIGHT,
  DEFAULT_DETAILS_SPLIT,
  DEFAULT_OVERVIEW_SPLIT,
  clampDetailsSplit,
  clampOverviewSplit,
  loadDetailsSplit,
  loadDetailsLayout,
  loadDetailsTab,
  loadOverviewSplit,
  loadOverviewSplitOpen,
  saveDetailsLayout,
  saveDetailsTab,
  saveOverviewSplit,
  saveOverviewSplitOpen,
  type DetailsLayout,
  type DetailsTab,
  saveDetailsSplit,
  loadFloatRect,
  loadPanelDock,
  loadPanelHeight,
  saveFloatRect,
  savePanelDock,
  savePanelHeight,
  type FloatRect,
  type PanelDock,
  loadBoolean,
  loadInitialLeftOpen,
  loadLeftPinned,
  loadLeftWidth,
  loadStoredRightWidth,
  saveBoolean,
  saveLeftPinned,
  saveLeftWidth,
  saveRightWidth,
} from './panelPrefs.ts';

export interface PanelLayout {
  leftOpen: boolean;
  setLeftOpen: (open: boolean) => void;
  toggleLeft: () => void;
  /** Docked beside the canvas; otherwise the sidebar floats over it as an overlay. */
  leftPinned: boolean;
  setLeftPinned: (pinned: boolean) => void;
  /** Pinning also opens the sidebar; unpinning leaves it open, now floating. */
  toggleLeftPinned: () => void;
  /** Left sidebar width after the viewport bound is applied. */
  leftWidth: number;
  /** Updates the left sidebar width; `commit` also persists it. */
  setLeftWidth: (width: number, commit: boolean) => void;
  resetLeftWidth: () => void;
  rightOpen: boolean;
  setRightOpen: (open: boolean) => void;
  toggleRight: () => void;
  /** Right panel width after the viewport bound is applied. */
  rightWidth: number;
  /** Updates the width; `commit` also persists it (end of a drag, keyboard step). */
  setRightWidth: (width: number, commit: boolean) => void;
  resetRightWidth: () => void;
  /** Where the details panel sits. */
  dock: PanelDock;
  setDock: (dock: PanelDock) => void;
  /** Height of the panel docked to the top or bottom, after the viewport bound. */
  panelHeight: number;
  setPanelHeight: (height: number, commit: boolean) => void;
  resetPanelHeight: () => void;
  /** Position and size of the floating panel. */
  floatRect: FloatRect;
  setFloatRect: (rect: FloatRect, commit: boolean) => void;
  /** Share of the width given to the left column when the node details split into two columns. */
  detailsSplit: number;
  setDetailsSplit: (split: number, commit: boolean) => void;
  resetDetailsSplit: () => void;
  detailsLayout: DetailsLayout;
  setDetailsLayout: (layout: DetailsLayout) => void;
  /** The half shown when `detailsLayout` is `tabs`. */
  detailsTab: DetailsTab;
  setDetailsTab: (tab: DetailsTab) => void;
  /** Keep the investigation overview open beside selected node details when the panel is wide enough. */
  overviewSplitOpen: boolean;
  setOverviewSplitOpen: (open: boolean) => void;
  /** Share of the inspector width given to the overview pane when overview-split is active. */
  overviewSplit: number;
  setOverviewSplit: (split: number, commit: boolean) => void;
  resetOverviewSplit: () => void;
}

const viewportHeight = () => (typeof window === 'undefined' ? undefined : window.innerHeight);

const viewportWidth = () => (typeof window === 'undefined' ? undefined : window.innerWidth);

/** Open state and width of both sidebars, persisted in `localStorage`. */
export function usePanelLayout(): PanelLayout {
  const [leftPinned, setLeftPinnedState] = useState(loadLeftPinned);
  const [leftOpen, setLeftOpen] = useState(() => loadInitialLeftOpen(leftPinned));
  // Canvas first: without a stored choice the right panel starts closed and opens on selection.
  const [rightOpen, setRightOpen] = useState(() => loadBoolean(RIGHT_SIDEBAR_OPEN_KEY, false));
  const [preferredLeftWidth, setPreferredLeftWidth] = useState(loadLeftWidth);
  // null until the user resizes: the panel then follows the viewport through defaultRightWidth.
  const [preferredRightWidth, setPreferredRightWidth] = useState<number | null>(() => loadStoredRightWidth());
  const [viewport, setViewport] = useState(viewportWidth);
  const [viewportH, setViewportH] = useState(viewportHeight);
  const [dock, setDockState] = useState(loadPanelDock);
  const [preferredPanelHeight, setPreferredPanelHeight] = useState(loadPanelHeight);
  const [storedFloatRect, setStoredFloatRect] = useState(loadFloatRect);
  const [detailsSplit, setDetailsSplitState] = useState(loadDetailsSplit);
  const [detailsLayout, setDetailsLayoutState] = useState(loadDetailsLayout);
  const [detailsTab, setDetailsTabState] = useState(loadDetailsTab);
  const [overviewSplitOpen, setOverviewSplitOpenState] = useState(loadOverviewSplitOpen);
  const [overviewSplit, setOverviewSplitState] = useState(loadOverviewSplit);

  // Only a docked sidebar remembers being open; an overlay starts closed on every load.
  useEffect(() => {
    if (leftPinned) saveBoolean(LEFT_SIDEBAR_OPEN_KEY, leftOpen);
  }, [leftOpen, leftPinned]);

  const setLeftPinned = useCallback((pinned: boolean) => {
    setLeftPinnedState(pinned);
    saveLeftPinned(pinned);
    if (pinned) setLeftOpen(true);
  }, []);

  const toggleLeftPinned = useCallback(() => setLeftPinned(!leftPinned), [leftPinned, setLeftPinned]);

  useEffect(() => {
    saveBoolean(RIGHT_SIDEBAR_OPEN_KEY, rightOpen);
  }, [rightOpen]);

  // A narrower window shrinks panels without forgetting the preferred widths.
  useEffect(() => {
    const onResize = () => {
      setViewport(viewportWidth());
      setViewportH(viewportHeight());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const setLeftWidth = useCallback((width: number, commit: boolean) => {
    const next = clampLeftWidth(width, viewportWidth());
    setPreferredLeftWidth(next);
    if (commit) saveLeftWidth(next);
  }, []);

  const resetLeftWidth = useCallback(() => {
    setPreferredLeftWidth(DEFAULT_LEFT_WIDTH);
    saveLeftWidth(DEFAULT_LEFT_WIDTH);
  }, []);

  const setRightWidth = useCallback((width: number, commit: boolean) => {
    const next = clampRightWidth(width, viewportWidth());
    setPreferredRightWidth(next);
    if (commit) saveRightWidth(next);
  }, []);

  const resetRightWidth = useCallback(() => {
    setPreferredRightWidth(null);
    clearRightWidth();
  }, []);

  const setDock = useCallback((next: PanelDock) => {
    setDockState(next);
    savePanelDock(next);
  }, []);

  const setPanelHeight = useCallback((height: number, commit: boolean) => {
    const next = clampPanelHeight(height, viewportHeight());
    setPreferredPanelHeight(next);
    if (commit) savePanelHeight(next);
  }, []);

  const resetPanelHeight = useCallback(() => {
    setPreferredPanelHeight(DEFAULT_PANEL_HEIGHT);
    savePanelHeight(DEFAULT_PANEL_HEIGHT);
  }, []);

  const setFloatRect = useCallback((rect: FloatRect, commit: boolean) => {
    const next = clampFloatRect(rect);
    setStoredFloatRect(next);
    if (commit) saveFloatRect(next);
  }, []);

  const setDetailsSplit = useCallback((split: number, commit: boolean) => {
    const next = clampDetailsSplit(split);
    setDetailsSplitState(next);
    if (commit) saveDetailsSplit(next);
  }, []);

  const resetDetailsSplit = useCallback(() => {
    setDetailsSplitState(DEFAULT_DETAILS_SPLIT);
    saveDetailsSplit(DEFAULT_DETAILS_SPLIT);
  }, []);

  const setDetailsLayout = useCallback((layout: DetailsLayout) => {
    setDetailsLayoutState(layout);
    saveDetailsLayout(layout);
  }, []);

  const setDetailsTab = useCallback((tab: DetailsTab) => {
    setDetailsTabState(tab);
    saveDetailsTab(tab);
  }, []);

  const setOverviewSplitOpen = useCallback((open: boolean) => {
    setOverviewSplitOpenState(open);
    saveOverviewSplitOpen(open);
  }, []);

  const setOverviewSplit = useCallback((split: number, commit: boolean) => {
    const next = clampOverviewSplit(split);
    setOverviewSplitState(next);
    if (commit) saveOverviewSplit(next);
  }, []);

  const resetOverviewSplit = useCallback(() => {
    setOverviewSplitState(DEFAULT_OVERVIEW_SPLIT);
    saveOverviewSplit(DEFAULT_OVERVIEW_SPLIT);
  }, []);

  const rightWidth = clampRightWidth(preferredRightWidth ?? defaultRightWidth(viewport), viewport);
  // Until the user places it, the floating panel appears near the top-right corner at the docked width.
  const floatRect = clampFloatRect(
    storedFloatRect ?? {
      x: (viewport ?? 1280) - rightWidth - 24,
      y: 16,
      width: rightWidth,
      height: Math.min(560, (viewportH ?? 800) - 160),
    },
    viewport,
    viewportH === undefined ? undefined : viewportH - 48,
  );

  const toggleLeft = useCallback(() => setLeftOpen((v) => !v), []);
  const toggleRight = useCallback(() => setRightOpen((v) => !v), []);

  return {
    leftOpen,
    setLeftOpen,
    toggleLeft,
    leftPinned,
    setLeftPinned,
    toggleLeftPinned,
    leftWidth: clampLeftWidth(preferredLeftWidth, viewport),
    setLeftWidth,
    resetLeftWidth,
    rightOpen,
    setRightOpen,
    toggleRight,
    rightWidth,
    setRightWidth,
    resetRightWidth,
    dock,
    setDock,
    panelHeight: clampPanelHeight(preferredPanelHeight, viewportH),
    setPanelHeight,
    resetPanelHeight,
    floatRect,
    setFloatRect,
    detailsSplit,
    setDetailsSplit,
    resetDetailsSplit,
    detailsLayout,
    setDetailsLayout,
    detailsTab,
    setDetailsTab,
    overviewSplitOpen,
    setOverviewSplitOpen,
    overviewSplit,
    setOverviewSplit,
    resetOverviewSplit,
  };
}
