import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  applyDocumentTheme,
  isTheme,
  loadTheme,
  saveTheme,
  type ThemeStorage,
} from '../theme';

function memoryStorage(initial: Record<string, string> = {}): ThemeStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

function throwingStorage(): ThemeStorage {
  const fail = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  return { getItem: fail, setItem: fail };
}

describe('theme persistence', () => {
  it('defaults to dark', () => {
    expect(DEFAULT_THEME).toBe('dark');
    expect(loadTheme(memoryStorage())).toBe('dark');
    expect(loadTheme(undefined)).toBe('dark');
  });

  it('round-trips light and dark', () => {
    const storage = memoryStorage();
    expect(saveTheme('light', storage)).toBe(true);
    expect(storage.data[THEME_STORAGE_KEY]).toBe('light');
    expect(loadTheme(storage)).toBe('light');
    expect(saveTheme('dark', storage)).toBe(true);
    expect(loadTheme(storage)).toBe('dark');
  });

  it('falls back to the default for invalid stored values', () => {
    for (const value of ['', 'Light', 'sepia', '{"theme":"light"}']) {
      expect(loadTheme(memoryStorage({ [THEME_STORAGE_KEY]: value }))).toBe(DEFAULT_THEME);
    }
    expect(isTheme('light')).toBe(true);
    expect(isTheme(null)).toBe(false);
  });

  it('survives storage that throws SecurityError', () => {
    expect(loadTheme(throwingStorage())).toBe(DEFAULT_THEME);
    expect(saveTheme('light', throwingStorage())).toBe(false);
    expect(saveTheme('light', undefined)).toBe(false);
  });

  it('applies the theme to the document root', () => {
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
    applyDocumentTheme('light', { documentElement: root } as unknown as Document);
    expect(root.dataset.theme).toBe('light');
    expect(root.style.colorScheme).toBe('light');
    expect(() => applyDocumentTheme('dark', undefined)).not.toThrow();
  });
});
