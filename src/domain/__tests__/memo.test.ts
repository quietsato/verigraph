import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import { validateGraph } from '../dagValidator.ts';
import type { GraphEvent } from '../events.ts';
import { applyGraphEvents, createInitialStreamState } from '../graphReducer.ts';
import { GraphStore } from '../graphStore.ts';
import { HUMAN_ACTOR } from '../workspace.ts';

describe('memos', () => {
  it('keeps memos outside the DAG, archives resolved ones, deletes withdrawn ones, and mirrors them on the client', () => {
    const store = new GraphStore({ now: () => '2026-12-05T09:00:00.000Z' });
    const events: GraphEvent[] = [];
    store.subscribe((e) => events.push(e));
    const human = new InvestigationAgent(store).withActor(HUMAN_ACTOR);
    const agent = new InvestigationAgent(store);
    agent.addSymptom({ title: 'Slow' });

    const first = human.addMemo('Pool resized last week');
    expect(first).toEqual({ id: 'M2', text: 'Pool resized last week', createdAt: '2026-12-05T09:00:00.000Z', createdBy: HUMAN_ACTOR });
    const resolved = agent.resolveMemo('M2', { nodeIds: ['S1', 'S1'], note: ' on S1 ' });
    expect(resolved).toEqual({ ...first, resolution: { nodeIds: ['S1'], note: 'on S1', resolvedAt: '2026-12-05T09:00:00.000Z' } });
    expect(events.at(-1)).toMatchObject({ type: 'memo_resolved', payload: { memoId: 'M2', nodeIds: ['S1'], note: 'on S1', memo: first } });
    expect(human.addMemo('Second').id).not.toBe('M2');
    human.resolveMemo('M4', { withdrawn: true });
    expect(events.at(-1)).toMatchObject({ type: 'memo_resolved', payload: { memoId: 'M4', nodeIds: [], withdrawn: true } });

    expect(() => agent.resolveMemo('M2', {})).toThrow(/already archived/);
    expect(() => agent.resolveMemo('M4', {})).toThrow(/does not exist/);
    const third = human.addMemo('Third');
    expect(() => agent.resolveMemo(third.id, { nodeIds: ['H9'] })).toThrow(/H9/);
    expect(() => human.addMemo('   ')).toThrow(/memo.text/);

    const graph = store.getGraph();
    expect(Object.keys(graph.memos!).sort()).toEqual(['M2', third.id].sort());
    expect(Object.keys(graph.edges)).toEqual([]);
    expect(validateGraph(graph).valid).toBe(true);

    const client = applyGraphEvents(createInitialStreamState(), events);
    expect(client.graph.memos).toEqual(graph.memos);
  });
});
