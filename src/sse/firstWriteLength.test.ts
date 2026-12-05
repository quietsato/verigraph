import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../domain/events.ts';
import { firstWriteLength } from './useGraphStream.ts';

const ev = (seq: number, timestamp: string, sessionId?: string, type: GraphEvent['type'] = 'edge_added'): GraphEvent =>
  ({ id: `evt-${seq}`, seq, version: seq, type, timestamp, ...(sessionId ? { actor: { sessionId } } : {}), payload: {} }) as GraphEvent;

describe('firstWriteLength', () => {
  it('groups the leading events of one write by timestamp and actor', () => {
    const queue = [ev(1, 'T1', 'a', 'node_added'), ev(2, 'T1', 'a'), ev(3, 'T1', 'b'), ev(4, 'T2', 'b')];
    expect(firstWriteLength(queue)).toBe(2);
    expect(firstWriteLength(queue.slice(2))).toBe(1);
    expect(firstWriteLength([])).toBe(0);
  });

  it('never pulls a snapshot into the previous write', () => {
    expect(firstWriteLength([ev(1, 'T1'), ev(2, 'T1', undefined, 'snapshot')])).toBe(1);
  });
});
