import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readUsageLimits, setUsageEnabled, usageEnabled } from '../usageLimits.ts';

function write(dir: string, name: string, body: unknown, mtimeSec: number) {
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(body));
  utimesSync(file, mtimeSec, mtimeSec);
}

describe('usage limits', () => {
  it('turns on by creating the directory and off by removing it with its files', () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'vg-usage-')), 'verigraph-usage');
    expect(usageEnabled(dir)).toBe(false);
    setUsageEnabled(dir, true);
    write(dir, 's1.json', {}, 1);
    expect(usageEnabled(dir)).toBe(true);
    setUsageEnabled(dir, false);
    expect(usageEnabled(dir)).toBe(false);
  });

  it('reads the newest session that carries limits', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vg-usage-'));
    const limits = (used: number) => ({ five_hour: { used_percentage: used, resets_at: 2000 }, seven_day: { used_percentage: 31, resets_at: 9000 } });
    write(dir, 'old.json', { at: 100, rate_limits: limits(40) }, 100);
    write(dir, 'mid.json', { at: 200, rate_limits: limits(62) }, 200);
    // A session on an API key, newest but without limits.
    write(dir, 'api.json', { at: 300, rate_limits: null }, 300);
    write(dir, 'broken.json', '{', 400);
    expect(readUsageLimits(dir)).toEqual({
      at: 200_000,
      fiveHour: { usedPercentage: 62, resetsAt: 2_000_000 },
      sevenDay: { usedPercentage: 31, resetsAt: 9_000_000 },
    });
  });

  it('reads nothing from a missing directory', () => {
    expect(readUsageLimits(path.join(tmpdir(), 'vg-usage-missing-dir'))).toEqual({});
  });
});
