import { expect, it } from 'vitest';
import { diffText, foldContext } from './textDiff.ts';

const marked = (before: string, after: string) =>
  diffText(before, after)
    .map((p) => (p.kind === 'added' ? `[+${p.value}]` : p.kind === 'removed' ? `[-${p.value}]` : p.value))
    .join('');

it('marks only the words that changed, in text with and without spaces', () => {
  expect(marked('The pool hit its limit. See E3.', 'The resolver was slow. See E3 and E7.')).toBe(
    'The [-pool hit its limit][+resolver was slow]. See E3 [+and E7].',
  );
  expect(marked('上限に達したことが原因だ。根拠は E3 にある。', '名前解決の遅れが原因だ。根拠は E3 と E7 にある。')).toBe(
    '[-上限に達したこと][+名前解決の遅れ]が原因だ。根拠は E3 [+と E7 ]にある。',
  );
});

it('reports text that did not change as one shared run', () => {
  expect(diffText('same', 'same')).toEqual([{ value: 'same', kind: 'same' }]);
});

it('folds shared text far from a change and keeps what surrounds it', () => {
  const folded = foldContext(
    [
      { value: 'abcdefgh', kind: 'same' },
      { value: 'X', kind: 'added' },
      { value: 'ijklmnopqr', kind: 'same' },
      { value: 'Y', kind: 'removed' },
      { value: 'stuvwxyz', kind: 'same' },
    ],
    2,
  );
  expect(folded.map((p) => (p.kind === 'folded' ? '<…>' : p.value)).join('|')).toBe('|<…>|gh|X|ij|<…>|qr|Y|st|<…>|');
});
