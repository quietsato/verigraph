import { describe, expect, it } from 'vitest';
import { isImeKey, isSubmitChord } from '../keys.ts';
import { changedFields, draftOf, parseConstraints } from '../ObjectiveEditor.tsx';

describe('parseConstraints', () => {
  it('keeps one trimmed constraint per non-blank line', () => {
    expect(parseConstraints(' a \n\n b\n  ')).toEqual(['a', 'b']);
  });
});

describe('changedFields', () => {
  const base = { title: 'T', summary: 'S', doneWhen: 'D', constraints: ['a', 'b'] };

  it('sends nothing when nothing changed', () => {
    expect(changedFields(base, { ...base, constraints: ['a', 'b'] })).toEqual({});
  });

  it('treats surrounding whitespace on the node as unchanged', () => {
    const node = { id: 'O1', kind: 'objective', title: ' T ', summary: 'S\n', doneWhen: 'D', constraints: [' a ', '', 'b'], createdAt: '', updatedAt: '' } as Parameters<typeof draftOf>[0];
    expect(changedFields(draftOf(node), base)).toEqual({});
  });

  it('sends only the edited fields and keeps cleared ones', () => {
    expect(changedFields(base, { ...base, title: 'T2', doneWhen: '', constraints: [] })).toEqual({ title: 'T2', doneWhen: '', constraints: [] });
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
