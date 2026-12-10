import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphEvent } from '../../domain/events.ts';
import type { GraphNode } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';
import { EventLog } from '../EventLog.tsx';
import { filterEvents, groupWrites, isMilestone, shownWrites, summarizeEvent, updateKind } from '../eventSummary.ts';
import { MESSAGES } from '../../i18n/messages.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
const node = (id: string) => ({ id, kind: 'hypothesis', title: id, status: 'pending', createdAt: at(0), updatedAt: at(0) }) as GraphNode;
const ev = (seq: number, minute: number, type: string, payload: unknown, session = 's1'): GraphEvent =>
  ({ id: `e${seq}`, seq, type, timestamp: at(minute), version: seq, actor: { sessionId: session, label: 'agent' }, payload }) as GraphEvent;
const added = (seq: number, minute: number, id: string, session?: string) => ev(seq, minute, 'node_added', { node: node(id) }, session);
const edge = (seq: number, minute: number) =>
  ev(seq, minute, 'edge_added', { edge: { id: `x${seq}`, source: 'H1', target: 'H2', relation: 'derives', createdAt: at(minute) } });
// Clearing a mark writes an empty patch, so the fold reads it from the node before, passed as `before`.
const mark = (seq: number, minute: number, id: string, set: boolean) => {
  const stale = { fromNodeIds: ['H1'], reason: 'status_changed', markedAt: at(minute) };
  return ev(seq, minute, 'node_updated', { nodeId: id, patch: set ? { stale } : {}, node: { ...node(id), ...(set ? { stale } : {}) } });
};
/** `before` for the events at `seqs`, each a node that carried the mark the event clears. */
const markedBefore = (...seqs: number[]) =>
  ({ before: new Map(seqs.map((seq) => [`e${seq}`, { ...node('H9'), stale: { fromNodeIds: ['H1'], reason: 'status_changed', markedAt: at(0) } } as GraphNode])) });
const status = (seq: number, minute: number) =>
  ev(seq, minute, 'status_changed', { hypothesisId: 'H1', previousStatus: 'investigating', status: 'validated' });

/** Newest first, as the log is shown. */
const newestFirst = (...events: GraphEvent[]) => [...events].reverse();

const render = (events: GraphEvent[], selectedId: string | null = null, nodeId?: string, extra: object = {}) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, {
        graph: { nodes: {}, edges: {}, version: 1 },
        visibleIds: new Set<string>(),
        jumpTo: () => {},
        children: createElement(EventLog, { events, received: 0, ignored: 0, version: 9, lastSeq: 9, before: new Map(), selectedId, onSelectNode: () => {}, ...(nodeId ? { nodeId } : {}), ...extra }),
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
    expect(html.match(/<li[ >]/g)).toHaveLength(1);
    expect(html.match(/<time/g)).toHaveLength(1);
    expect(html).toContain('Marked outdated');
    expect(html).toContain('#2–3');
    expect(html.match(/class="event-row/g)).toHaveLength(2);
  });

  it('folds a write of marks alone, and names a lone cleared mark', () => {
    const marks = render(newestFirst(mark(1, 1, 'H4', false), mark(2, 1, 'H5', false)), null, undefined, markedBefore(1, 2));
    expect(marks.match(/class="event-row/g)).toHaveLength(1);
    expect(marks).toContain('Outdated cleared');
    const lone = render([mark(1, 1, 'H5', false)], null, undefined, markedBefore(1));
    expect(lone).toContain('Outdated cleared');
    expect(lone).not.toContain('· updated');
  });

  it('fold a node marked and cleared in one write into one line by where it ends, and highlight it when selected', () => {
    const write = newestFirst(status(1, 1), mark(2, 1, 'H4', true), mark(3, 1, 'H5', true), mark(4, 1, 'H4', false), mark(5, 1, 'H5', false));
    const html = render(write, 'H5', undefined, markedBefore(4, 5));
    expect(html).toContain('Marked outdated, cleared: H4 H5');
    expect(html).toContain('#2–5');
    expect(html).not.toContain('Marked outdated:');
    expect(html).not.toContain('Outdated cleared');
    expect(html).toMatch(/class="event-row is-sub is-folded is-selected"/);
    // A node marked before the write that it marks again and clears ends cleared.
    const again = render(newestFirst(status(1, 1), mark(2, 1, 'H4', true), mark(3, 1, 'H4', false)), null, undefined, markedBefore(2, 3));
    expect(again).toContain('Outdated cleared: H4');
    expect(again).not.toContain('outdated, cleared');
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
    const cleared = render(newestFirst(status(1, 1), mark(2, 1, 'H2', false)), null, undefined, markedBefore(2));
    expect(cleared).toContain('event-pill tone-muted');
    expect(cleared).not.toContain('tone-amber');
  });
});

describe('filters', () => {
  const removed = ev(5, 3, 'edge_removed', { edgeId: 'x2' });
  const log = newestFirst(added(1, 1, 'H1'), edge(2, 1), added(3, 2, 'H3', 's2'), status(4, 2), removed);
  const edges = new Map([['x2', { id: 'x2', source: 'H1', target: 'H2', relation: 'derives', createdAt: at(1) } as const]]);
  const seqs = (filter: Partial<Parameters<typeof filterEvents>[1]>) =>
    filterEvents(log, { type: '', actorId: '', nodeId: null, ...filter }, edges).map((e) => e.seq);

  it('keep everything when none is set, and apply each one alone', () => {
    expect(seqs({})).toEqual([5, 4, 3, 2, 1]);
    expect(seqs({ type: 'node_added' })).toEqual([3, 1]);
    expect(seqs({ actorId: 's2' })).toEqual([3]);
    // Links count for both ends, removed ones through the edge they removed.
    expect(seqs({ nodeId: 'H2' })).toEqual([5, 2]);
  });

  it('combine as AND, down to nothing', () => {
    expect(seqs({ type: 'edge_added', nodeId: 'H1' })).toEqual([2]);
    expect(seqs({ type: 'node_added', actorId: 's1', nodeId: 'H1' })).toEqual([1]);
    expect(seqs({ type: 'status_changed', actorId: 's2' })).toEqual([]);
  });

  it('show the writer filter only with two writers, and the node toggle disabled until a node is selected', () => {
    const one = render(newestFirst(added(1, 1, 'H1')));
    expect(one).not.toContain('All sessions');
    expect(one).toMatch(/<button[^>]*disabled=""[^>]*title="Select a node to filter to its events"/);
    const two = render(log, 'H1');
    expect(two).toContain('All sessions');
    expect(two).toContain('title="Show only H1 events"');
    expect(two).not.toMatch(/<button[^>]*disabled=""/);
  });
});

describe('selected rows', () => {
  it('highlight the rows the node filter would keep, a link included from either end', () => {
    const html = render(newestFirst(added(1, 1, 'H1'), edge(2, 2), added(3, 3, 'H3')), 'H1');
    const selected = html.match(/class="event-row[^"]*is-selected[^"]*"[^>]*>\s*<span class="event-seq">#\d+/g)?.map((m) => m.slice(-2));
    expect(selected).toEqual(['#2', '#1']);
  });
});

describe('update field names', () => {
  it('name every patched field in words, not by its key', () => {
    const update = ev(1, 1, 'node_updated', { nodeId: 'S1', patch: { references: [], constraints: [], severity: 'high', source: 'x', risk: true }, node: node('S1') });
    expect(render([update])).toContain('S1 · References, Constraints, Severity, Source, Risk');
  });
});

describe('node history', () => {
  it('lists only that node without the header and filters, while the full log keeps them', () => {
    const log = newestFirst(added(1, 1, 'H1'), edge(2, 1), added(3, 2, 'H3'));
    const history = render(log, 'H1', 'H1');
    expect(history).not.toContain('event-log-header');
    expect(history).toContain('aria-label="Event history"');
    expect(history).toContain('#1');
    expect(history).toContain('#2');
    expect(history).not.toContain('#3');
    expect(history).not.toContain('is-selected');
    // Its own rows lead nowhere; a link row leads to the other end.
    expect(history).not.toContain('title="Select H1"');
    expect(history).toContain('title="Select H2"');
    const full = render(log, 'H1');
    expect(full).toContain('event-log-header');
    expect(full).toContain('#3');
  });
});

describe('changed fields', () => {
  const update = ev(2, 1, 'node_updated', { nodeId: 'H1', patch: { summary: 'after' }, node: { ...node('H1'), summary: 'after' } });
  const before = new Map([['e2', { ...node('H1'), summary: 'before' }]]);

  it('name the field as a button that opens it in the details only when a handler is given', () => {
    const linked = render([update], null, undefined, { before, onSelectField: () => {} });
    expect(linked).toMatch(/<button[^>]*class="event-diff-label"[^>]*title="Show Summary in Inspector"[^>]*>Summary</);
    const plain = render([update], null, undefined, { before });
    expect(plain).toContain('<span class="event-diff-label">Summary</span>');
    expect(plain).not.toContain('<button type="button" class="event-diff-label"');
  });

  it('show on a status change only the summary and details it really changed, and nothing without the node before', () => {
    const prev = new Map([['e2', { ...node('H1'), summary: 'same', detail: 'old steps' } as GraphNode]]);
    const change = (payload: object) =>
      ev(2, 1, 'status_changed', { hypothesisId: 'H1', previousStatus: 'investigating', status: 'validated', summary: 'same', updatedAt: at(1), ...payload });
    const html = render([change({ detail: 'new steps' })], null, undefined, { before: prev, onSelectField: () => {} });
    expect(html).toContain('H1 · Investigating → Validated');
    expect(html).toContain('>Verification details<');
    expect(html).not.toContain('>Summary<');
    expect(html).toContain('data-diff=""');
    const unchanged = render([change({ detail: 'old steps' })], null, undefined, { before: prev });
    expect(unchanged).not.toContain('event-diff');
    expect(render([change({ detail: 'new steps' })])).not.toContain('event-diff');
  });
});

describe('update kinds', () => {
  const ask = { ask: 'Check the device', requestedAt: at(1) };
  const drafted = { ...ask, response: { outcome: 'respond', option: 'OK', respondedAt: at(2), draft: true } };
  const answered = { ...ask, response: { outcome: 'respond', option: 'OK', respondedAt: at(2) } };
  const declined = { ...ask, response: { outcome: 'decline', respondedAt: at(2) } };
  const wait = { target: { investigationId: 'x' }, reason: 'later', requestedAt: at(1) };
  const update = (patch: object, after: object) =>
    ev(9, 3, 'node_updated', { nodeId: 'H1', patch, node: { ...node('H1'), ...after } }) as GraphEvent & { type: 'node_updated' };
  const before = (fields: object) => ({ ...node('H1'), ...fields }) as GraphNode;

  it('tell what an empty patch cleared from the node before it, and nothing without it', () => {
    expect(updateKind(update({}, {}), before({ stale: { fromNodeIds: [], reason: 'node_updated', markedAt: at(0) } }))).toBe('outdated_cleared');
    expect(updateKind(update({}, {}), before({ awaitingHuman: answered }))).toBe('human_closed');
    expect(updateKind(update({}, {}), before({ awaitingAgent: ask }))).toBe('agent_closed');
    expect(updateKind(update({}, {}), before({ awaitingNode: wait }))).toBe('wait_cancelled');
    expect(updateKind(update({}, {}), before({ awaitingAgent: { ...ask, draft: true } }))).toBe('agent_draft_discarded');
  });

  it('tell an answer to a question from the user settling it or sending it back', () => {
    const question = { ...ask, origin: 'human' };
    const withAnswer = { ...question, answer: { summary: 'No.', nodeIds: ['E1'], answeredAt: at(2) } };
    expect(updateKind(update({ awaitingAgent: withAnswer }, { awaitingAgent: withAnswer }), before({ awaitingAgent: question }))).toBe('agent_answered');
    expect(updateKind(update({}, {}), before({ awaitingAgent: withAnswer }))).toBe('answer_settled');
    const back = { ...question, ask: 'Check the device\n\n---\n\nAgain', requestedAt: at(3) };
    expect(updateKind(update({ awaitingAgent: back }, { awaitingAgent: back }), before({ awaitingAgent: withAnswer }))).toBe('answer_sent_back');
    expect(updateKind(update({}, {}))).toBe('fields');
  });

  it('tell a request held behind a question from the settle, send-back or withdrawal that sends it', () => {
    const question = { ...ask, origin: 'human' };
    const withAnswer = { ...question, answer: { summary: 'No.', nodeIds: ['E1'], answeredAt: at(2) } };
    const holding = { ...withAnswer, held: { ask: 'Rerun it', requestedAt: at(3) } };
    expect(updateKind(update({ awaitingAgent: holding }, { awaitingAgent: holding }), before({ awaitingAgent: withAnswer }))).toBe('request_held');
    expect(updateKind(update({ awaitingAgent: holding }, { awaitingAgent: holding }), before({ awaitingAgent: withAnswer, awaitingNode: wait }))).toBe('wait_released');
    const sent = { ask: 'Rerun it', requestedAt: at(4) };
    const ended = (extra: object) =>
      ({ ...update({ awaitingAgent: sent }, { awaitingAgent: sent }), payload: { ...update({ awaitingAgent: sent }, { awaitingAgent: sent }).payload, ...extra } }) as GraphEvent & { type: 'node_updated' };
    expect(updateKind(ended({ settled: withAnswer.answer }), before({ awaitingAgent: holding }))).toBe('answer_settled');
    expect(updateKind(ended({ heldReleased: true }), before({ awaitingAgent: holding }))).toBe('agent_closed');
    // The answer stays while the user re-reads it; a later answer is not a new hold.
    expect(updateKind(update({ awaitingAgent: holding }, { awaitingAgent: holding }), before({ awaitingAgent: holding }))).toBe('agent_answered');
    // A send-back row reads the user's reason, not the held request joined after it.
    const back = { ...question, ask: 'Check the device\n\n---\n\nWhich one?\n\n---\n\nRerun it', requestedAt: at(5) };
    const sentBack = { ...update({ awaitingAgent: back }, { awaitingAgent: back }), payload: { ...update({ awaitingAgent: back }, { awaitingAgent: back }).payload, sentBack: withAnswer.answer } } as GraphEvent;
    expect(summarizeEvent(sentBack, MESSAGES.en, undefined, undefined, before({ awaitingAgent: holding })).text).toBe('H1 · Which one?');
  });

  it('read requests, answers and waits from the patch and the nodes around it', () => {
    expect(updateKind(update({ awaitingHuman: ask }, { awaitingHuman: ask }), before({}))).toBe('human_asked');
    expect(updateKind(update({ awaitingHuman: answered }, { awaitingHuman: answered }))).toBe('human_answered');
    expect(updateKind(update({ awaitingHuman: declined }, { awaitingHuman: declined }))).toBe('human_declined');
    expect(updateKind(update({ awaitingHuman: drafted }, { awaitingHuman: drafted }))).toBe('answer_drafted');
    expect(updateKind(update({ awaitingHuman: ask }, { awaitingHuman: ask }), before({ awaitingHuman: drafted }))).toBe('answer_discarded');
    // The same request asked again over a sent answer is a new ask.
    expect(updateKind(update({ awaitingHuman: ask }, { awaitingHuman: ask }), before({ awaitingHuman: answered }))).toBe('human_asked');
    const again = { ...ask, ask: 'Once more', requestedAt: at(3) };
    expect(updateKind(update({ awaitingHuman: again }, { awaitingHuman: again }), before({ awaitingHuman: drafted }))).toBe('human_asked');
    expect(updateKind(update({ awaitingAgent: ask }, { awaitingAgent: ask }), before({ awaitingNode: wait }))).toBe('wait_released');
    expect(updateKind(update({ awaitingAgent: ask }, { awaitingAgent: ask }), before({}))).toBe('agent_asked');
    const draft = { ...ask, draft: true };
    expect(updateKind(update({ awaitingAgent: draft }, { awaitingAgent: draft }), before({}))).toBe('agent_drafted');
    expect(updateKind(update({ awaitingNode: wait }, { awaitingNode: wait }))).toBe('wait_started');
    expect(updateKind(update({ summary: 'x' }, { summary: 'x' }))).toBe('fields');
  });

  it('keep a closed request out of the outdated fold, and name it', () => {
    const closed = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: {}, node: node('H5') });
    const html = render(newestFirst(status(1, 1), closed), null, undefined, { before: new Map([['e2', before({ awaitingHuman: answered })]]) });
    expect(html).not.toContain('Outdated cleared');
    expect(html).toContain('H5 · Check the device');
    expect(html).toContain('aria-label="Human request closed"');
    expect(html).toContain('data-request="human_closed"');
  });

  it('read the ask, the answer or the closed ask as the row, with the kind in its icon', () => {
    const asked = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: { awaitingHuman: { ...ask, ask: 'Check the device\nthen reboot' } }, node: { ...node('H5'), awaitingHuman: { ...ask, ask: 'Check the device\nthen reboot' } } });
    const html = render(newestFirst(asked), null, undefined, { before: new Map([['e2', before({})]]) });
    expect(html).toContain('H5 · Check the device<');
    expect(html).toContain('title="Asked a human · node_updated"');
    expect(html).toContain('event-pill tone-human');
    const reply = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: { awaitingHuman: answered }, node: { ...node('H5'), awaitingHuman: answered } });
    expect(render(newestFirst(reply))).toContain('H5 · Answered · OK');
    const refused = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: { awaitingHuman: declined }, node: { ...node('H5'), awaitingHuman: declined } });
    expect(render(newestFirst(refused))).toContain('event-pill tone-muted');
    // Without the node before, a clear can only name its kind.
    const closed = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: {}, node: node('H5') });
    expect(render(newestFirst(closed), null, undefined, { before: new Map([['e2', before({ awaitingAgent: ask })]]) })).toContain('H5 · Check the device');
    const cancelled = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: {}, node: node('H5') });
    expect(render(newestFirst(cancelled), null, undefined, { before: new Map([['e2', before({ awaitingNode: wait })]]) })).toContain('is-removed');
    const fields = ev(2, 1, 'node_updated', { nodeId: 'H5', patch: { summary: 'x' }, node: node('H5') });
    expect(render(newestFirst(fields))).not.toContain('data-request');
  });
});

describe('milestones and order', () => {
  const edit = ev(6, 4, 'node_updated', { nodeId: 'H1', patch: { summary: 'x' }, node: { ...node('H1'), summary: 'x' } });
  const ask = { ask: 'Check the device', requestedAt: at(5) };
  const asked = ev(7, 5, 'node_updated', { nodeId: 'H5', patch: { awaitingHuman: ask }, node: { ...node('H5'), awaitingHuman: ask } });
  // One write adds two nodes and links them; the rest are writes of their own.
  const log = newestFirst(added(1, 1, 'H1'), edge(2, 1), added(3, 1, 'H2'), mark(4, 2, 'H4', true), status(5, 3), edit, asked);
  const ids = (writes: GraphEvent[][]) => writes.map((w) => w.map((e) => e.id));

  it('keeps added nodes, status changes, requests and memos, and drops links, outdated marks and text edits', () => {
    expect(log.filter((e) => isMilestone(e)).map((e) => e.id)).toEqual(['e7', 'e5', 'e3', 'e1']);
    expect(isMilestone(ev(8, 6, 'memo_added', { memo: { id: 'M1', text: 'x' } }))).toBe(true);
    expect(isMilestone({ ...added(9, 6, 'H9'), type: 'snapshot' } as GraphEvent)).toBe(false);
    expect(isMilestone(ev(10, 6, 'memo_added', { memo: { id: 'M1', text: 'x', draft: true } }))).toBe(false);
    const finished = ev(11, 6, 'node_updated', { nodeId: 'A1', patch: { status: 'finished' }, node: { ...node('A1'), status: 'finished' } });
    expect(isMilestone(finished)).toBe(true);
    const draft = { ...ask, response: { text: 'ok', respondedAt: at(6), draft: true } };
    expect(isMilestone(ev(12, 6, 'node_updated', { nodeId: 'H5', patch: { awaitingHuman: draft }, node: { ...node('H5'), awaitingHuman: draft } }))).toBe(false);
  });

  it('lists each combination of milestones and order, keeping a write whose links hide as one entry', () => {
    const view = (milestones: boolean, oldest: boolean) => ids(shownWrites(log, new Map(), { milestones, oldest }));
    expect(view(false, false)).toEqual([['e7'], ['e6'], ['e5'], ['e4'], ['e1', 'e2', 'e3']]);
    expect(view(false, true)).toEqual([['e1', 'e2', 'e3'], ['e4'], ['e5'], ['e6'], ['e7']]);
    expect(view(true, false)).toEqual([['e7'], ['e5'], ['e1', 'e3']]);
    expect(view(true, true)).toEqual([['e1', 'e3'], ['e5'], ['e7']]);
  });

  it('reads the stored order in the events list but not in a node history', () => {
    const window = { localStorage: { getItem: () => 'true', setItem: () => {}, removeItem: () => {} } };
    Object.assign(globalThis, { window });
    try {
      const list = render(log);
      expect(list).toContain('data-oldest');
      expect(list.indexOf('#1')).toBeLessThan(list.indexOf('#7'));
      expect(list).toMatch(/class="event-log-only-selected event-log-milestones "[^>]*aria-pressed="false"/);
      const history = render(log, null, 'H1');
      expect(history).not.toContain('data-oldest');
      expect(history).not.toContain('event-log-milestones');
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
