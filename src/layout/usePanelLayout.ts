import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_LEFT_WIDTH,
  DEFAULT_RIGHT_WIDTH,
  LEFT_SIDEBAR_OPEN_KEY,
  RIGHT_SIDEBAR_OPEN_KEY,
  clampLeftWidth,
  clampRightWidth,
  loadBoolean,
  loadLeftWidth,
  loadRightWidth,
  saveBoolean,
  saveLeftWidth,
  saveRightWidth,
} from './panelPrefs';

export interface PanelLayout {
  leftOpen: boolean;
  setLeftOpen: (open: boolean) => void;
  toggleLeft: () => void;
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
}

const viewportWidth = () => (typeof window === 'undefined' ? undefined : window.innerWidth);

/** Open state and width of both sidebars, persisted in `localStorage`. */
export function usePanelLayout(): PanelLayout {
  const [leftOpen, setLeftOpen] = useState(() => loadBoolean(LEFT_SIDEBAR_OPEN_KEY, true));
  // Canvas first: without a stored choice the right panel starts closed and opens on selection.
  const [rightOpen, setRightOpen] = useState(() => loadBoolean(RIGHT_SIDEBAR_OPEN_KEY, false));
  const [preferredLeftWidth, setPreferredLeftWidth] = useState(loadLeftWidth);
  const [preferredRightWidth, setPreferredRightWidth] = useState(loadRightWidth);
  const [viewport, setViewport] = useState(viewportWidth);

  useEffect(() => {
    saveBoolean(LEFT_SIDEBAR_OPEN_KEY, leftOpen);
  }, [leftOpen]);

  useEffect(() => {
    saveBoolean(RIGHT_SIDEBAR_OPEN_KEY, rightOpen);
  }, [rightOpen]);

  // A narrower window shrinks panels without forgetting the preferred widths.
  useEffect(() => {
    const onResize = () => setViewport(viewportWidth());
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
    setPreferredRightWidth(DEFAULT_RIGHT_WIDTH);
    saveRightWidth(DEFAULT_RIGHT_WIDTH);
  }, []);

  const toggleLeft = useCallback(() => setLeftOpen((v) => !v), []);
  const toggleRight = useCallback(() => setRightOpen((v) => !v), []);

  return {
    leftOpen,
    setLeftOpen,
    toggleLeft,
    leftWidth: clampLeftWidth(preferredLeftWidth, viewport),
    setLeftWidth,
    resetLeftWidth,
    rightOpen,
    setRightOpen,
    toggleRight,
    rightWidth: clampRightWidth(preferredRightWidth, viewport),
    setRightWidth,
    resetRightWidth,
  };
}
