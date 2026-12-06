import { describe, expect, it } from 'vitest';
import { keysBetween } from '../InvestigationSelection.tsx';

describe('keysBetween', () => {
  const order = ['a/1', 'a/2', 'b/1', 'b/2'];
  it('takes both ends and what lies between, in either direction', () => {
    expect(keysBetween(order, 'a/2', 'b/2')).toEqual(['a/2', 'b/1', 'b/2']);
    expect(keysBetween(order, 'b/2', 'a/2')).toEqual(['a/2', 'b/1', 'b/2']);
  });
  it('takes only the clicked row without a start', () => {
    expect(keysBetween(order, null, 'b/1')).toEqual(['b/1']);
    expect(keysBetween(order, 'gone/9', 'b/1')).toEqual(['b/1']);
  });
});
