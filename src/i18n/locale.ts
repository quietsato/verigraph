/**
 * Locale selection and persistence. Pure helpers with an injectable storage so
 * they run unchanged in Node tests, private browsing, or sandboxed iframes.
 */

export type Locale = 'ja' | 'en';

export const LOCALES: readonly Locale[] = ['ja', 'en'];

export const DEFAULT_LOCALE: Locale = 'ja';

export const LOCALE_STORAGE_KEY = 'verigraph.locale';

/** The subset of `Storage` the helpers need. */
export type LocaleStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Returns `window.localStorage` when it can be used. Merely touching the
 * property throws a `SecurityError` in some sandboxed contexts, and Node only
 * provides it behind a flag.
 */
export function getDefaultStorage(): LocaleStorage | undefined {
  try {
    // Go through `window` so Node (no window) never touches its experimental global.
    const win = (globalThis as { window?: { localStorage?: LocaleStorage } }).window;
    const storage = win?.localStorage;
    return storage && typeof storage.getItem === 'function' ? storage : undefined;
  } catch {
    return undefined;
  }
}

export function loadLocale(storage: LocaleStorage | undefined = getDefaultStorage()): Locale {
  if (!storage) return DEFAULT_LOCALE;
  try {
    const stored = storage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** Persists the locale. Returns false when storage is unavailable or full. */
export function saveLocale(locale: Locale, storage: LocaleStorage | undefined = getDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(LOCALE_STORAGE_KEY, locale);
    return true;
  } catch {
    return false;
  }
}

/** Mirrors the locale into `<html lang>` so fonts and line breaking follow it. */
export function applyDocumentLocale(locale: Locale, doc: Document | undefined = globalThis.document): void {
  if (doc?.documentElement) doc.documentElement.lang = locale;
}
