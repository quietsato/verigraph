import { describe, expect, it } from 'vitest';
import { isImeKey, isSubmitChord } from '../keys.ts';
import { parseConstraints } from '../ObjectiveEditor.tsx';

describe('parseConstraints', () => {
  it('keeps one trimmed constraint per non-blank line', () => {
    expect(parseConstraints(' a \n\n b\n  ')).toEqual(['a', 'b']);
  });
});

describe('isSubmitChord', () => {
  const key = (init: { key: string; metaKey?: boolean; ctrlKey?: boolean; isComposing?: boolean; keyCode?: number }) => ({
    key: init.key,
    metaKey: init.metaKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
    keyCode: init.keyCode ?? 13,
    nativeEvent: { isComposing: init.isComposing ?? false } as KeyboardEvent,
  });

  it('submits on Cmd+Enter and Ctrl+Enter only', () => {
    expect(isSubmitChord(key({ key: 'Enter', metaKey: true }))).toBe(true);
    expect(isSubmitChord(key({ key: 'Enter', ctrlKey: true }))).toBe(true);
    expect(isSubmitChord(key({ key: 'Enter' }))).toBe(false);
    expect(isSubmitChord(key({ key: 'a', metaKey: true }))).toBe(false);
  });

  it('leaves Enter alone while an IME is composing', () => {
    expect(isSubmitChord(key({ key: 'Enter', metaKey: true, isComposing: true }))).toBe(false);
    expect(isSubmitChord(key({ key: 'Enter', metaKey: true, keyCode: 229 }))).toBe(false);
  });
});

describe('isImeKey', () => {
  it('reads composition from a DOM event and from a React event', () => {
    expect(isImeKey({ isComposing: true, keyCode: 27 })).toBe(true);
    expect(isImeKey({ isComposing: false, keyCode: 27 })).toBe(false);
    expect(isImeKey({ nativeEvent: { isComposing: true } as KeyboardEvent, keyCode: 13 })).toBe(true);
    expect(isImeKey({ nativeEvent: { isComposing: false } as KeyboardEvent, keyCode: 13 })).toBe(false);
  });

  it('treats keyCode 229 as composing, which Safari sends after composition ends', () => {
    expect(isImeKey({ isComposing: false, keyCode: 229 })).toBe(true);
  });
});
