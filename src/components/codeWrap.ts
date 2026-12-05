import { loadBoolean, saveBoolean, type PrefsStorage } from '../layout/panelPrefs.ts';

/**
 * Global default for wrapping long lines in markdown code blocks. Each block
 * can still be toggled on its own; that choice is not persisted.
 */
export const CODE_WRAP_STORAGE_KEY = 'verigraph.codeWrap';

/** Wrapping never hides content in the narrow inspector; no-wrap is one click away when alignment matters. */
export const DEFAULT_CODE_WRAP = true;

export function loadCodeWrap(storage?: PrefsStorage): boolean {
  return loadBoolean(CODE_WRAP_STORAGE_KEY, DEFAULT_CODE_WRAP, storage);
}

/** Returns false when storage is unavailable or full. */
export function saveCodeWrap(wrap: boolean, storage?: PrefsStorage): boolean {
  return saveBoolean(CODE_WRAP_STORAGE_KEY, wrap, storage);
}
