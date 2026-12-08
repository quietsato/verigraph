import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../domain/events.ts';
import type { GraphNode } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';
import { EventLog } from '../EventLog.tsx';
import { groupWrites } from '../eventSummary.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
const node = (id: string) => ({ id, kind: 'hypothesis', title: id, status: 'pending', createdAt: at(0), updatedAt: at(0) }) as GraphNode;
const ev = (seq: number, minute: number, type: string, payload: unknown, session = 's1'): GraphEvent =>
  ({ id: `e${seq}`, seq, type, timestamp: at(minute), version: seq, actor: { sessionId: session, label: 'agent' }, payload }) as GraphEvent;
const added = (seq: number, minute: number, id: string, session?: string) => ev(seq, minute, 'node_added', { node: node(id) }, session);
const edge = (seq: number, minute: number) =>
  ev(seq, minute, 'edge_added', { edge: { id: `x${seq}`, source: 'H1', target: 'H2', relation: 'derives', createdAt: at(minute) } });
const mark = (seq: number, minute: number, id: string, set: boolean) =>
  ev(seq, minute, 'node_updated', { nodeId: id, patch: set ? { stale: { fromNodeIds: ['H1'], reason: 'status_changed', markedAt: at(minute) } } : {}, node: node(id) });
const status = (seq: number, minute: number) =>
  ev(seq, minute, 'status_changed', { hypothesisId: 'H1', previousStatus: 'investigating', status: 'validated' });

/** Newest first, as the log is shown. */
const newestFirst = (...events: GraphEvent[]) => [...events].reverse();

const render = (events: GraphEvent[]) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, {
        graph: { nodes: {}, edges: {}, version: 1 },
        visibleIds: new Set<string>(),
        jumpTo: () => {},
        children: createElement(EventLog, { events, received: 0, ignored: 0, version: 9, lastSeq: 9, before: new Map(), selectedId: null, onSelectNode: () => {} }),
      }),
    }),
  );

describe('groupWrites', () => {
  it('takes consecutive events with one timestamp and actor as one write, oldest first', () => {
    const writes = groupWrites(newestFirst(added(1, 1, 'H1'), edge(2, 1), added(3, 2, 'H2'), edge(4, 2)));
    expect(writes.map((w) => w.map((e) => e.seq))).toEqual([[3, 4], [1, 2]]);
  });

  it('keeps writes apart across actors, seq gaps and snapshots', () => {
    const otherActor = groupWrites(newestFirst(added(1, 1, 'H1'), added(2, 1, 'H2', 's2')));
    const gap = groupWrites(newestFirst(added(1, 1, 'H1'), added(3, 1, 'H2')));
    const snapshot = groupWrites(newestFirst({ ...added(1, 1, 'H1'), type: 'snapshot' } as GraphEvent, added(2, 1, 'H2')));
    for (const writes of [otherActor, gap, snapshot]) expect(writes).toHaveLength(2);
  });
});

describe('event log writes', () => {
  it('shows a write as one item with time once, and folds its outdated marks into one line', () => {
    const html = render(newestFirst(status(1, 1), mark(2, 1, 'H4', true), mark(3, 1, 'H5', true)));
    expect(html.match(/<li/g)).toHaveLength(1);
    expect(html.match(/<time/g)).toHaveLength(1);
    expect(html).toContain('Marked outdated');
    expect(html).toContain('#2–3');
    expect(html.match(/class="event-row/g)).toHaveLength(2);
  });

  it('folds a write of marks alone, and names a lone cleared mark', () => {
    const marks = render(newestFirst(mark(1, 1, 'H4', false), mark(2, 1, 'H5', false)));
    expect(marks.match(/class="event-row/g)).toHaveLength(1);
    expect(marks).toContain('Outdated cleared');
    const lone = render([mark(1, 1, 'H5', false)]);
    expect(lone).toContain('Outdated cleared');
    expect(lone).not.toContain('· updated');
  });

  it('lists the later events of a write as sub rows, and leaves single events as they were', () => {
    const write = render(newestFirst(added(1, 1, 'H1'), edge(2, 1), edge(3, 1)));
    expect(write.match(/is-sub/g)).toHaveLength(2);
    const single = render(newestFirst(added(1, 1, 'H1'), added(2, 2, 'H2')));
    expect(single).not.toContain('is-sub');
    expect(single.match(/<time/g)).toHaveLength(2);
  });
});

describe('removed edges', () => {
  it('read like the added edge found earlier in the log, and fall back to the edge id', () => {
    const removed = ev(3, 2, 'edge_removed', { edgeId: 'x1' });
    const known = render(newestFirst({ ...edge(1, 1), payload: { edge: { id: 'x1', source: 'H3', target: 'H5', relation: 'derives', createdAt: at(1) } } } as GraphEvent, removed));
    expect(known).toContain('H3 —derives→ H5');
    expect(known).toContain('is-removed');
    expect(render([removed])).toContain('x1');
  });
});

describe('type icons', () => {
  it('name the event type for tooltips and screen readers, and mark folded outdated lines with their own icon', () => {
    const html = render(newestFirst(status(1, 1), mark(2, 1, 'H2', true)));
    expect(html).toContain('aria-label="Status changed"');
    expect(html).toContain('title="Status changed · status_changed"');
    expect(html).toContain('event-pill tone-amber');
    expect(html).not.toContain('>status_changed<');
    const cleared = render(newestFirst(status(1, 1), mark(2, 1, 'H2', false)));
    expect(cleared).toContain('event-pill tone-muted');
    expect(cleared).not.toContain('tone-amber');
  });
});
