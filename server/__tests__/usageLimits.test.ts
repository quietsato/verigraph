import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAgentUsageReader, readUsageLimits, setUsageEnabled, usageEnabled } from '../usageLimits.ts';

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

  it("reads an agent's context and adds up its tokens, each answer once and only the new lines on later reads", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'vg-agent-usage-'));
    const usageDir = path.join(root, 'usage');
    const projectsDir = path.join(root, 'projects');
    mkdirSync(usageDir);
    mkdirSync(path.join(projectsDir, '-src-demo'), { recursive: true });
    const record = path.join(projectsDir, '-src-demo', 's1.jsonl');
    const answer = (id: string, input: number, output: number) =>
      JSON.stringify({ type: 'assistant', message: { id, model: 'claude-opus-5-5', usage: { input_tokens: input, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output } } });
    // The same answer split over two lines, a user line, and an answer still being written.
    writeFileSync(record, [answer('m1', 1, 5), answer('m1', 1, 5), JSON.stringify({ type: 'user', message: { content: 'usage' } }), ''].join('\n') + answer('m2', 2, 6).slice(0, 20));
    writeFileSync(path.join(usageDir, 's1.json'), JSON.stringify({ at: 1, context: { used_percentage: 41 } }));
    const read = createAgentUsageReader(usageDir, projectsDir);
    expect(read('s1')).toEqual({ contextPercent: 41, tokens: 116, model: 'claude-opus-5-5' });
    appendFileSync(record, answer('m2', 2, 6).slice(20) + '\n');
    expect(read('s1')).toEqual({ contextPercent: 41, tokens: 116 + 118, model: 'claude-opus-5-5' });
    expect(read('unknown')).toBeUndefined();
    expect(read('../s1')).toBeUndefined();
  });
});
