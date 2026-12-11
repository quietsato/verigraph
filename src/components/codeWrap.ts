import { loadBoolean, saveBoolean, type PrefsStorage } from '../layout/panelPrefs.ts';

/**
 * Global default for wrapping long lines in markdown code blocks. Each block
 * can still be toggled on its own; that choice is not persisted.
 */
export const CODE_WRAP_STORAGE_KEY = 'verigraph.codeWrap';

/** Long lines scroll sideways so identifiers and paths are never split mid-word; wrapping is one click away. */
export const DEFAULT_CODE_WRAP = false;

export function loadCodeWrap(storage?: PrefsStorage): boolean {
  return loadBoolean(CODE_WRAP_STORAGE_KEY, DEFAULT_CODE_WRAP, storage);
}

/** Returns false when storage is unavailable or full. */
export function saveCodeWrap(wrap: boolean, storage?: PrefsStorage): boolean {
  return saveBoolean(CODE_WRAP_STORAGE_KEY, wrap, storage);
}
