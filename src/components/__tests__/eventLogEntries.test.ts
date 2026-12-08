import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../domain/events.ts';
import { eventDay, eventLogEntries, formatEventTime } from '../eventSummary.ts';

const ev = (id: string, seq: number, type: GraphEvent['type'] = 'edge_removed'): GraphEvent =>
  ({ id, seq, type, timestamp: '2026-01-02T03:04:05Z', version: seq, payload: { edgeId: id } }) as GraphEvent;

describe('eventLogEntries', () => {
  it('shows the whole history newest first, then adds only live events it lacks', () => {
    const history = [ev('a', 1), ev('b', 2)];
    const live = [ev('c', 3), ev('b', 2), ev('snap', 2, 'snapshot')];
    expect(eventLogEntries(history, live).map((e) => e.id)).toEqual(['c', 'b', 'a']);
  });

  it('falls back to the live events without a history', () => {
    const live = [ev('snap', 1, 'snapshot')];
    expect(eventLogEntries(null, live)).toBe(live);
  });
});

describe('event times', () => {
  it('formats in the local time zone and keys days locally', () => {
    const local = new Date(2026, 0, 2, 23, 59, 7);
    expect(formatEventTime(local.toISOString())).toBe('23:59:07');
    const next = new Date(2026, 0, 3, 0, 0, 1);
    expect(eventDay(local.toISOString(), 'en')!.key).not.toBe(eventDay(next.toISOString(), 'en')!.key);
    expect(eventDay('nope', 'en')).toBeNull();
  });
});
