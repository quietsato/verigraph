import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTokenHealthReader, weekPace } from '../tokenHealth.ts';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const answer = (id: string, model: string, at: number, cacheRead: number, output = 100) =>
  `${JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id, model, usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: cacheRead, output_tokens: output } } })}\n`;

function projects(files: Record<string, string>): string {
  dir = mkdtempSync(path.join(tmpdir(), 'verigraph-token-health-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

describe('createTokenHealthReader', () => {
  it('sums requests per model for the last day and week, counting each answer once and large contexts apart', () => {
    const root = projects({
      'p1/s1.jsonl':
        answer('m1', 'claude-opus-5-5', NOW - HOUR, 99_990) +
        // The same answer written again as a later line.
        answer('m1', 'claude-opus-5-5', NOW - HOUR, 99_990) +
        answer('m2', 'claude-opus-5-5', NOW - 2 * DAY, 149_990) +
        '{"type":"user","message":{"content":"usage"}}\n' +
        'not json "usage"\n',
      'p2/s2.jsonl':
        answer('m3', 'claude-fable-5-2', NOW - HOUR, 399_990) +
        answer('m4', 'claude-fable-5-2', NOW - 2 * HOUR, 199_990) +
        answer('m5', '<synthetic>', NOW - HOUR, 5) +
        answer('m6', 'claude-fable-5-2', NOW - 8 * DAY, 500_000),
      'p2/s2/subagents/a1.jsonl': answer('m7', 'claude-opus-5-5', NOW - HOUR, 1_000_000),
      'p2/notes.txt': answer('m8', 'claude-opus-5-5', NOW - HOUR, 1_000_000),
    });
    expect(createTokenHealthReader(root)(NOW)).toEqual({
      day: [
        { model: 'claude-fable-5-2', calls: 2, context: 300_000, large: 1, tokens: 600_200 },
        { model: 'claude-opus-5-5', calls: 1, context: 100_000, large: 0, tokens: 100_100 },
      ],
      week: [
        { model: 'claude-fable-5-2', calls: 2, context: 300_000, large: 1, tokens: 600_200 },
        { model: 'claude-opus-5-5', calls: 2, context: 125_000, large: 0, tokens: 250_200 },
      ],
      sessions: [
        { sessionId: 's2', place: 'p2', model: 'claude-fable-5-2', calls: 2, context: 300_000, tokens: 600_200, lastAt: NOW - HOUR },
        { sessionId: 's1', place: 'p1', model: 'claude-opus-5-5', calls: 1, context: 100_000, tokens: 100_100, lastAt: NOW - HOUR },
      ],
      heavy: { tokens: 600_200, total: 700_300 },
    });
  });

  it('reads only what a record gained since the last call, and skips records untouched for a week', () => {
    const root = projects({ 'p1/s1.jsonl': answer('m1', 'claude-opus-5-5', NOW - HOUR, 99_990), 'p1/old.jsonl': answer('m0', 'claude-opus-5-5', NOW - HOUR, 99_990) });
    const old = new Date(NOW - 8 * DAY);
    utimesSync(path.join(root, 'p1/old.jsonl'), old, old);
    const read = createTokenHealthReader(root);
    expect(read(NOW).day).toEqual([{ model: 'claude-opus-5-5', calls: 1, context: 100_000, large: 0, tokens: 100_100 }]);
    appendFileSync(path.join(root, 'p1/s1.jsonl'), answer('m2', 'claude-opus-5-5', NOW - HOUR, 299_990));
    expect(read(NOW).day).toEqual([{ model: 'claude-opus-5-5', calls: 2, context: 200_000, large: 1, tokens: 400_200 }]);
  });

  it('names the three largest sessions of the day by the directory they ran in', () => {
    const cwd = (line: string, dir: string) => line.replace('{"type"', `{"cwd":"${dir}","type"`);
    const root = projects({
      'p1/a.jsonl': cwd(answer('a1', 'claude-opus-5-5', NOW - HOUR, 49_990), '/home/dev/alpha'),
      'p1/b.jsonl': answer('b1', 'claude-opus-5-5', NOW - HOUR, 39_990) + answer('b2', 'claude-opus-5-5', NOW - 2 * DAY, 900_000),
      'p1/c.jsonl': answer('c1', 'claude-opus-5-5', NOW - HOUR, 29_990),
      'p1/d.jsonl': answer('d1', 'claude-opus-5-5', NOW - HOUR, 19_990),
    });
    const { sessions } = createTokenHealthReader(root)(NOW);
    expect(sessions.map((s) => [s.sessionId, s.place, s.tokens])).toEqual([
      ['a', 'alpha', 50_100],
      ['b', 'p1', 40_100],
      ['c', 'p1', 30_100],
    ]);
  });

  it('counts fast mode as its model and skips answers without context, their directory included', () => {
    const fast = answer('f1', 'claude-opus-5-5', NOW - HOUR, 99_990).replace('"output_tokens"', '"speed":"fast","output_tokens"');
    const empty = `${JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - HOUR).toISOString(), message: { id: 'e1', model: 'claude-opus-5-5', usage: { input_tokens: 0, output_tokens: 5 } } })}\n`;
    const root = projects({ 'p1/s1.jsonl': answer('m1', 'claude-opus-5-5', NOW - HOUR, 99_990).replace('{"type"', '{"cwd":"/home/dev/alpha","type"') + fast + empty.replace('{"type"', '{"cwd":"/home/dev/beta","type"') });
    expect(createTokenHealthReader(root)(NOW).sessions[0]?.place).toBe('alpha');
    expect(createTokenHealthReader(root)(NOW).day).toEqual([{ model: 'claude-opus-5-5', calls: 2, context: 100_000, large: 0, tokens: 200_200 }]);
  });

  it('answers with nothing when the directory is missing', () => {
    expect(createTokenHealthReader('/nonexistent/verigraph-token-health')(NOW)).toEqual({ day: [], week: [], sessions: [], heavy: { tokens: 0, total: 0 } });
  });
});

describe('weekPace', () => {
  const resetsAt = NOW + 5 * DAY;
  it('projects the week from what is used so far', () => {
    expect(weekPace({ usedPercentage: 62, resetsAt }, NOW)).toEqual({ used: 62, elapsed: 29, projected: 217, resetsAt });
    expect(createTokenHealthReader('/nonexistent')(NOW, { usedPercentage: 62, resetsAt }).pace?.projected).toBe(217);
  });
  it('says nothing right after a reset or once the week is over', () => {
    expect(weekPace({ usedPercentage: 1, resetsAt: NOW + 7 * DAY - HOUR }, NOW)).toBeUndefined();
    expect(weekPace({ usedPercentage: 90, resetsAt: NOW - HOUR }, NOW)).toBeUndefined();
  });
});
