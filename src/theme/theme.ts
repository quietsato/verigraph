/**
 * Theme selection and persistence. Pure helpers with an injectable storage so
 * they run unchanged in Node tests, private browsing, or sandboxed iframes.
 */

export type Theme = 'dark' | 'light';

export const THEMES: readonly Theme[] = ['dark', 'light'];

/** Fallback when neither a saved theme nor an OS preference is available. */
export const DEFAULT_THEME: Theme = 'dark';

export const THEME_STORAGE_KEY = 'verigraph.theme';

/** The subset of `Storage` the helpers need. */
export type ThemeStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/**
 * Returns `window.localStorage` when it can be used. Merely touching the
 * property throws a `SecurityError` in some sandboxed contexts.
 */
function getDefaultStorage(): ThemeStorage | undefined {
  try {
    const win = (globalThis as { window?: { localStorage?: ThemeStorage } }).window;
    const storage = win?.localStorage;
    return storage && typeof storage.getItem === 'function' ? storage : undefined;
  } catch {
    return undefined;
  }
}

/** The OS color scheme, or DEFAULT_THEME when `matchMedia` is unavailable. */
export function systemTheme(matchMedia: ((query: string) => { matches: boolean }) | undefined = globalThis.matchMedia): Theme {
  try {
    return matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** The saved theme, falling back to `fallback` (the OS color scheme by default). */
export function loadTheme(storage: ThemeStorage | undefined = getDefaultStorage(), fallback: Theme = systemTheme()): Theme {
  if (!storage) return fallback;
  try {
    const stored = storage.getItem(THEME_STORAGE_KEY);
    return isTheme(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
}

/** Persists the theme. Returns false when storage is unavailable or full. */
export function saveTheme(theme: Theme, storage: ThemeStorage | undefined = getDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

/** Mirrors the theme into `<html data-theme>` and `color-scheme` so CSS tokens and native controls follow it. */
export function applyDocumentTheme(theme: Theme, doc: Document | undefined = globalThis.document): void {
  const root = doc?.documentElement;
  if (!root) return;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}
