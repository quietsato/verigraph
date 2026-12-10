import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import { callCost, computeWriterUsage, createSessionCallsReader, parseCall } from '../writerUsage.ts';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const at = (minute: number) => new Date(Date.UTC(2026, 11, 9, 10, minute)).toISOString();
const answer = (id: string, minute: number, output: number) =>
  `${JSON.stringify({ type: 'assistant', timestamp: at(minute), message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output } } })}\n`;
const write = (minute: number, sessionId?: string, human = false) =>
  ({ timestamp: at(minute), type: 'node_added', actor: { sessionId: 'mcp', ...(human ? { kind: 'human' } : {}), ...(sessionId ? { resume: { client: 'claude-code', sessionId } } : {}) }, payload: {} }) as unknown as GraphEvent;

describe('parseCall and callCost', () => {
  it('splits cache writes by duration, counts a message once and prices at list price', () => {
    const seen = new Set<string>();
    const line = JSON.stringify({ type: 'assistant', timestamp: at(0), message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_creation_input_tokens: 3_000_000, cache_creation: { ephemeral_1h_input_tokens: 1_000_000 }, cache_read_input_tokens: 1_000_000 } } });
    const call = parseCall(line, seen)!;
    expect(call).toMatchObject({ cacheWrite5m: 2_000_000, cacheWrite1h: 1_000_000 });
    expect(parseCall(line, seen)).toBeUndefined();
    // 4 input + 20 output + 2 × 5 five-minute writes + 8 one-hour write + 0.2 read
    expect(callCost(call)).toBeCloseTo(42.2);
    expect(callCost({ ...call, model: 'some-future-model' })).toBeUndefined();
  });
});

describe('computeWriterUsage', () => {
  it('gives each call, subagents included, to the investigation its session last wrote to', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'verigraph-writer-usage-'));
    mkdirSync(path.join(dir, 'cwd', 's1', 'subagents'), { recursive: true });
    // Before the first write, between the writes, after the switch to the other project, and hours after the last write.
    writeFileSync(path.join(dir, 'cwd', 's1.jsonl'), answer('a', 0, 1) + answer('b', 15, 10) + answer('c', 25, 100) + answer('e', 400, 10_000));
    writeFileSync(path.join(dir, 'cwd', 's1', 'subagents', 'agent-1.jsonl'), answer('d', 12, 1000));
    const histories = [
      { projectId: 'p1', investigationId: 'i1', events: [write(10, 's1'), write(11, 'gone'), write(12), write(13, undefined, true)] },
      { projectId: 'p1', investigationId: 'i2', events: [write(14, 's1')] },
      { projectId: 'p2', investigationId: 'i3', events: [write(20, 's1')] },
    ];
    const { usage, daily } = computeWriterUsage(histories, 'p1', at(0), createSessionCallsReader(dir));
    expect(usage).toMatchObject({ tokens: 1011, sessions: 1, agentWrites: 4, measuredWrites: 2, unpricedTokens: 0 });
    expect(usage.byInvestigation.map((row) => [row.investigationId, row.tokens])).toEqual([['i1', 1001], ['i2', 10]]);
    expect(usage.byInvestigation.reduce((sum, row) => sum + row.costUsd, 0)).toBeCloseTo(usage.costUsd);
    expect(daily.get('2026-12-09')).toBeCloseTo(callCost({ at: 0, model: 'claude-opus-5-5', input: 0, output: 1011, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 })!);
    expect(computeWriterUsage(histories, 'p2', at(0), createSessionCallsReader(dir)).usage.tokens).toBe(100);
  });
});
