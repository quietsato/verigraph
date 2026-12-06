import { describe, expect, it } from 'vitest';
import { FIVE_HOURS_MS, projectFullAt } from '../usage.ts';

const HOUR = 3_600_000;

describe('projectFullAt', () => {
  const resetsAt = 10 * HOUR;
  const start = resetsAt - FIVE_HOURS_MS;

  it('projects the average rate since the window opened', () => {
    // 2 hours in at 50%: 100% after 4 hours, an hour before the reset.
    expect(projectFullAt({ usedPercentage: 50, resetsAt }, FIVE_HOURS_MS, start + 2 * HOUR)).toBe(start + 4 * HOUR);
  });

  it('is null when the window lasts until the reset', () => {
    expect(projectFullAt({ usedPercentage: 20, resetsAt }, FIVE_HOURS_MS, start + 2 * HOUR)).toBeNull();
  });

  it('is null before any use', () => {
    expect(projectFullAt({ usedPercentage: 0, resetsAt }, FIVE_HOURS_MS, start + 2 * HOUR)).toBeNull();
  });
});
