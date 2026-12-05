import { describe, expect, it } from 'vitest';
import { parseConstraints } from '../ObjectiveEditor';

describe('parseConstraints', () => {
  it('keeps one trimmed constraint per non-blank line', () => {
    expect(parseConstraints(' a \n\n b\n  ')).toEqual(['a', 'b']);
  });
});
