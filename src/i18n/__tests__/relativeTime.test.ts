import { describe, expect, it } from 'vitest';
import { formatElapsed } from '../relativeTime.ts';

describe('formatElapsed', () => {
  const since = '2026-11-30T10:00:00.000Z';
  const at = (ms: number) => Date.parse(since) + ms;

  it('floors to the largest whole unit and never shows under a minute', () => {
    expect(formatElapsed(since, 'en', at(5_000))).toBe('1 min');
    expect(formatElapsed(since, 'en', at(119_000))).toBe('1 min');
    expect(formatElapsed(since, 'en', at(3 * 3_600_000 + 59 * 60_000))).toBe('3 hr');
    expect(formatElapsed(since, 'ja', at(2 * 86_400_000))).toBe('2 日');
  });
});
