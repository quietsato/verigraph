import { describe, expect, it } from 'vitest';
import { isSubmitChord, parseConstraints } from '../ObjectiveEditor.tsx';

describe('parseConstraints', () => {
  it('keeps one trimmed constraint per non-blank line', () => {
    expect(parseConstraints(' a \n\n b\n  ')).toEqual(['a', 'b']);
  });
});

describe('isSubmitChord', () => {
  const key = (init: { key: string; metaKey?: boolean; ctrlKey?: boolean; isComposing?: boolean }) => ({
    key: init.key,
    metaKey: init.metaKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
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
  });
});
