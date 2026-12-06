import { describe, expect, it, vi } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import { createAnswerDrafter, summarizeDrafts, type Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const human = { sessionId: 'human', kind: 'human' };
const agent = { sessionId: 'a1', label: 'claude-code' };

/** A1 asking the user, and later the same node carrying the answer. */
const asked = (id: string, at: string, options: string[] | undefined, response?: { option?: string; text?: string; respondedBy?: object }): GraphEvent =>
  ({
    id: `evt-${id}-${response ? 'answer' : 'ask'}`,
    seq: 1,
    timestamp: at,
    type: 'node_updated',
    payload: {
      nodeId: id,
      patch: {},
      node: {
        id,
        kind: 'next_action',
        title: 'Ship it',
        createdAt: at,
        updatedAt: at,
        createdBy: agent,
        awaitingHuman: {
          ask: `Question ${id}`,
          ...(options ? { options } : {}),
          requestedAt: at,
          requestedBy: agent,
          ...(response ? { response: { outcome: 'respond', respondedAt: at, respondedBy: human, ...response } } : {}),
        },
      },
    },
  }) as unknown as GraphEvent;

const setup = () => {
  const eventLog = new MemoryEventLog();
  const registry = new WorkspaceRegistry({ eventLog });
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  const lines: Line[] = [];
  const store = { read: () => [...lines], append: (line: Line) => void lines.push(line) };
  return { eventLog, registry, lines, store };
};

describe('createAnswerDrafter', () => {
  it('drafts new questions without the answer, compares options in code and free text with the judge', async () => {
    const { eventLog, registry, lines, store } = setup();
    const run = vi.fn(async (prompt: string) =>
      prompt.startsWith('Coding agents')
        ? { drafts: [{ id: 'Q1', option: 'Merge', text: 'Merge it' }, { id: 'Q2', option: 'Not offered', text: 'Use the icon' }, { id: 'Q3', text: 'ok' }] }
        : { verdicts: [{ id: 'P1', match: false }] },
    );
    const drafter = createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' });

    // Asked before the window: never drafted. A2 is already answered, and the answer stays out of the prompt.
    eventLog.append('vg', 'inv', asked('A0', '2026-12-06T20:00:00Z', ['Merge']));
    eventLog.append('vg', 'inv', asked('A1', '2026-12-07T00:30:00Z', ['Merge', 'Wait']));
    eventLog.append('vg', 'inv', asked('A2', '2026-12-07T00:40:00Z', undefined));
    eventLog.append('vg', 'inv', asked('A2', '2026-12-07T00:40:00Z', undefined, { text: 'Secret answer' }));
    await drafter.draft('vg');

    const prompt = run.mock.calls[0]![0];
    expect(prompt).toContain('Question A1');
    expect(prompt).not.toContain('Question A0');
    expect(prompt).not.toContain('Secret answer');
    // An option the question did not offer is dropped; Q3 named no question.
    expect(lines).toMatchObject([
      { type: 'draft', key: 'inv:A1:2026-12-07T00:30:00Z', option: 'Merge', text: 'Merge it' },
      { type: 'draft', key: 'inv:A2:2026-12-07T00:40:00Z', text: 'Use the icon' },
    ]);
    expect(lines[1]).not.toHaveProperty('option');

    // The user picks a different option: compared without claude, once.
    eventLog.append('vg', 'inv', asked('A1', '2026-12-07T00:30:00Z', ['Merge', 'Wait'], { option: 'Wait' }));
    await drafter.draft('vg');
    await drafter.draft('vg');
    expect(run).toHaveBeenCalledTimes(1);
    expect(lines.filter((l) => l.type === 'match')).toMatchObject([{ key: 'inv:A1:2026-12-07T00:30:00Z', by: 'option', match: false }]);

    await drafter.judge('vg');
    expect(run.mock.calls[1]![0]).toContain('Secret answer');
    await drafter.judge('vg');
    expect(run).toHaveBeenCalledTimes(2);
    expect(summarizeDrafts(lines)).toEqual({ vg: { drafted: 2, compared: 2, matched: 0, byOption: [0, 1], byJudge: [0, 1] } });
  });

  it('ignores answers an agent gave for the user', async () => {
    const { eventLog, registry, lines, store } = setup();
    const run = vi.fn(async () => ({ drafts: [{ id: 'Q1', option: 'Merge', text: '' }] }));
    const drafter = createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' });
    eventLog.append('vg', 'inv', asked('A1', '2026-12-07T00:30:00Z', ['Merge']));
    await drafter.draft('vg');
    eventLog.append('vg', 'inv', asked('A1', '2026-12-07T00:30:00Z', ['Merge'], { option: 'Merge', respondedBy: agent }));
    await drafter.draft('vg');
    expect(lines.filter((l) => l.type === 'match')).toEqual([]);
  });

  it('drafts nothing for an investigation out of the steward scope', async () => {
    const { eventLog, registry, store } = setup();
    const run = vi.fn(async () => ({ drafts: [] }));
    registry.updateInvestigation('vg', 'inv', { stewardOptOut: true });
    eventLog.append('vg', 'inv', asked('A1', '2026-12-07T00:30:00Z', ['Merge']));
    await createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' }).draft('vg');
    expect(run).not.toHaveBeenCalled();
  });
});
