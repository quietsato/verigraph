import { describe, expect, it } from 'vitest';
import type { PrefsStorage } from '../../layout/panelPrefs.ts';
import { CODE_WRAP_STORAGE_KEY, DEFAULT_CODE_WRAP, loadCodeWrap, saveCodeWrap } from '../codeWrap.ts';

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

describe('code wrap persistence', () => {
  it('defaults to scrolling sideways', () => {
    expect(DEFAULT_CODE_WRAP).toBe(false);
    expect(loadCodeWrap(memoryStorage())).toBe(false);
    expect(loadCodeWrap(undefined)).toBe(false);
  });

  it('round-trips on and off', () => {
    const storage = memoryStorage();
    expect(saveCodeWrap(false, storage)).toBe(true);
    expect(storage.data[CODE_WRAP_STORAGE_KEY]).toBe('false');
    expect(loadCodeWrap(storage)).toBe(false);
    expect(saveCodeWrap(true, storage)).toBe(true);
    expect(loadCodeWrap(storage)).toBe(true);
  });

  it('falls back to the default for invalid stored values', () => {
    for (const value of ['', 'False', '0', 'off', '{"wrap":false}']) {
      expect(loadCodeWrap(memoryStorage({ [CODE_WRAP_STORAGE_KEY]: value }))).toBe(DEFAULT_CODE_WRAP);
    }
  });

  it('survives storage that throws SecurityError', () => {
    expect(loadCodeWrap(throwingStorage())).toBe(DEFAULT_CODE_WRAP);
    expect(saveCodeWrap(false, throwingStorage())).toBe(false);
  });
});
