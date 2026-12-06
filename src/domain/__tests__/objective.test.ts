import { describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../agent/investigationAgent.ts';
import { DagValidationError } from '../dagValidator.ts';
import { GraphStore } from '../graphStore.ts';
import { objectiveFromText } from '../workspace.ts';

function setup() {
  const store = new GraphStore({ now: () => '2026-12-05T09:00:00.000Z' });
  return { store, agent: new InvestigationAgent(store) };
}

describe('objective nodes', () => {
  it('roots hypotheses with suggests and keeps done-when and constraints', () => {
    const { agent } = setup();
    const o = agent.addObjective({ title: 'Scan books without cutting', doneWhen: 'Pick one scanner', constraints: ['Under 50k JPY'] });
    expect(o).toMatchObject({ id: 'O1', kind: 'objective', doneWhen: 'Pick one scanner', constraints: ['Under 50k JPY'] });
    const h = agent.addHypothesis({ title: 'Overhead scanner', links: [{ fromNodeId: 'O1', relation: 'suggests' }] });
    expect(h.id).toBe('H1');
  });

  it('marks downstream nodes stale when the objective changes', () => {
    const { agent, store } = setup();
    agent.addObjective({ title: 'Goal' });
    agent.addHypothesis({ title: 'Approach', links: [{ fromNodeId: 'O1', relation: 'suggests' }] });
    agent.updateNode('O1', { constraints: ['Mac only'] });
    expect(store.getNode('O1')).toMatchObject({ constraints: ['Mac only'] });
    expect(store.getNode('H1')?.stale?.fromNodeIds).toEqual(['O1']);
  });

  it('rejects objective fields on other kinds and malformed constraints', () => {
    const { agent } = setup();
    agent.addSymptom({ title: 'Slow' });
    expect(() => agent.updateNode('S1', { doneWhen: 'x' })).toThrow(DagValidationError);
    expect(() => agent.addObjective({ title: 'Goal', constraints: ['ok', '  '] })).toThrow(DagValidationError);
  });

  it('does not let an objective feed anything but a hypothesis', () => {
    const { agent } = setup();
    agent.addObjective({ title: 'Goal' });
    agent.addConclusion({ title: 'Done' });
    expect(() => agent.linkNodes({ source: 'O1', target: 'C1', relation: 'suggests' })).toThrow(DagValidationError);
  });
});

describe('objectiveFromText', () => {
  it('keeps a short one-liner as the title alone', () => {
    expect(objectiveFromText('  Find why login is slow \n')).toEqual({ title: 'Find why login is slow' });
  });

  it('titles a longer text with its first line and keeps all of it as the summary', () => {
    const text = 'Find why login is slow\nIt started after the deploy.';
    expect(objectiveFromText(text)).toEqual({ title: 'Find why login is slow', summary: text });
  });

  it('clips a long first line', () => {
    const { title, summary } = objectiveFromText('a'.repeat(100));
    expect(title).toHaveLength(80);
    expect(title.endsWith('…')).toBe(true);
    expect(summary).toBe('a'.repeat(100));
  });
});
