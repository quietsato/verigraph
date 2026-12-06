import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useMediaQuery } from '../layout/compact.ts';
import {
  COARSE_POINTER_QUERY,
  DEFAULT_INPUT_MODE,
  loadInputMode,
  resolveInputMode,
  saveInputMode,
  type InputMode,
  type InputModePref,
} from '../layout/panelPrefs.ts';

export interface InputModeValue {
  pref: InputModePref;
  setPref: (pref: InputModePref) => void;
  /** What the UI is laid out for now: `pref`, or the primary pointer when `pref` is `auto`. */
  mode: InputMode;
}

// Outside a provider (static renders, tests) the UI stays in mouse mode and the setter is a no-op.
const InputModeContext = createContext<InputModeValue>({ pref: DEFAULT_INPUT_MODE, setPref: () => {}, mode: 'mouse' });

/** Mirrors the mode into `<html data-input>`, which the touch stylesheet keys on. */
export function InputModeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<InputModePref>(() => loadInputMode());
  const coarse = useMediaQuery(COARSE_POINTER_QUERY);
  const mode = resolveInputMode(pref, coarse);

  useLayoutEffect(() => {
    document.documentElement.dataset.input = mode;
  }, [mode]);

  const setPref = useCallback((next: InputModePref) => {
    setPrefState(next);
    saveInputMode(next);
  }, []);

  const value = useMemo<InputModeValue>(() => ({ pref, setPref, mode }), [pref, setPref, mode]);
  return <InputModeContext.Provider value={value}>{children}</InputModeContext.Provider>;
}

export function useInputMode(): InputModeValue {
  return useContext(InputModeContext);
}
