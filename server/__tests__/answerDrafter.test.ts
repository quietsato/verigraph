import { describe, expect, it, vi } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import { createAnswerDrafter, fileDraftStore, MAX_PROMPT_CHARS, summarizeDrafts, type Line } from '../answerDrafter.ts';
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
          ask: `Which way for ${id}?`,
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

describe('fileDraftStore', () => {
  it('logs a failed append instead of throwing, so a full disk does not end the server', () => {
    const log = vi.fn();
    const store = fileDraftStore('/nonexistent-dir/drafts.jsonl', log);
    expect(() => store.append({ type: 'next-step-ask', projectId: 'p', investigationId: 'i', at: '2026-01-01T00:00:00.000Z', conversationId: null })).not.toThrow();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/could not record next-step-ask in \/nonexistent-dir\/drafts\.jsonl: ENOENT/));
  });
});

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
    expect(prompt).toContain('Which way for A1?');
    expect(prompt).not.toContain('Which way for A0?');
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
    expect(summarizeDrafts(lines)).toEqual({ vg: { drafted: 2, compared: 2, matched: 0, byOption: [0, 1], byJudge: [0, 1], byKind: { choice: [0, 0, 1] }, tokens: 0, costUsd: 0 } });
    expect(lines.find((l) => l.type === 'match' && l.by === 'option')).toMatchObject({ first: false });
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

  it('drafts only questions that pick between ways', async () => {
    const { eventLog, registry, lines, store } = setup();
    const run = vi.fn(async (_prompt: string) => ({ drafts: [{ id: 'Q1', option: 'A', text: '' }] }));
    const ask = (id: string, text: string) => {
      const e = asked(id, '2026-12-07T00:30:00Z', ['A', 'B']);
      (e.payload as { node: { awaitingHuman: { ask: string } } }).node.awaitingHuman.ask = text;
      return e;
    };
    eventLog.append('vg', 'inv', ask('A1', 'Merge PR #1?'));
    eventLog.append('vg', 'inv', ask('A2', 'Shall I open the PR?'));
    eventLog.append('vg', 'inv', ask('A3', 'Checked on the device?'));
    const drafter = createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' });
    await drafter.draft('vg');
    expect(run).not.toHaveBeenCalled();

    eventLog.append('vg', 'inv', ask('A4', 'Which plan?'));
    await drafter.draft('vg');
    expect(run.mock.calls[0]![0]).toContain('Which plan?');
    expect(run.mock.calls[0]![0]).not.toContain('Merge PR #1?');
    expect(lines).toMatchObject([{ type: 'draft', key: 'inv:A4:2026-12-07T00:30:00Z' }]);
  });

  it('reads the nodes a question names as they stood when it was asked, and keeps the presets a draft cites', async () => {
    const { eventLog, registry, lines, store } = setup();
    const run = vi.fn(async (_prompt: string) => ({ drafts: [{ id: 'Q1', option: 'Merge', text: 'Merge it', presets: ['P13'] }] }));
    const node = (id: string, detail: string) =>
      ({ id: `evt-${id}-${detail}`, seq: 1, timestamp: '2026-12-07T00:00:00Z', type: 'node_added', payload: { node: { id, kind: 'evidence', title: `Node ${id}`, detail, createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z', createdBy: agent } } }) as unknown as GraphEvent;
    eventLog.append('vg', 'inv', node('E21', 'Diff before'));
    const ask = asked('A1', '2026-12-07T00:30:00Z', ['Merge', 'Wait']);
    (ask.payload as { node: { awaitingHuman: { ask: string } } }).node.awaitingHuman.ask = 'E21 is ready; see other/inv/E9. Which way?';
    eventLog.append('vg', 'inv', ask);
    eventLog.append('vg', 'inv', node('E21', 'User said wait'));
    eventLog.append('vg', 'inv', node('E9', 'Elsewhere'));
    await createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' }).draft('vg');

    const prompt = run.mock.calls[0]![0];
    expect(prompt).toContain('Diff before');
    expect(prompt).not.toContain('User said wait');
    expect(prompt).not.toContain('Elsewhere');
    expect(lines[0]).toMatchObject({ type: 'draft', presets: ['P13'] });
  });

  it('drops the oldest questions until the prompt fits', async () => {
    const { eventLog, registry, store } = setup();
    const run = vi.fn(async (_prompt: string) => ({ drafts: [] }));
    for (const [id, at] of [['A1', '00:10'], ['A2', '00:20'], ['A3', '00:30']] as const) {
      const e = asked(id, `2026-12-07T${at}:00Z`, ['A', 'B']);
      (e.payload as { node: { awaitingHuman: { ask: string } } }).node.awaitingHuman.ask = `Which plan for ${id}? ${'x'.repeat(15_000)}`;
      eventLog.append('vg', 'inv', e);
    }
    await createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' }).draft('vg');

    const prompt = run.mock.calls[0]![0];
    expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
    expect(prompt).toContain('Which plan for A3?');
    expect(prompt).toContain('Which plan for A2?');
    expect(prompt).not.toContain('Which plan for A1?');
  });

  it('records what each run used', async () => {
    const { eventLog, registry, lines, store } = setup();
    eventLog.append('vg', 'inv', asked('A1', '2026-12-07T00:30:00Z', ['Merge', 'Wait']));
    const run = vi.fn(async (_prompt: string, _schema?: object, onUsage?: (u: { tokens: number; costUsd: number }) => void) => {
      onUsage?.({ tokens: 1200, costUsd: 0.01 });
      return { drafts: [] };
    });
    await createAnswerDrafter({ registry, store, run, now: () => '2026-12-07T01:00:00Z' }).draft('vg');

    expect(lines).toEqual([{ type: 'usage', projectId: 'vg', at: '2026-12-07T01:00:00Z', by: 'draft', tokens: 1200, costUsd: 0.01 }]);
    expect(summarizeDrafts(lines).vg).toMatchObject({ tokens: 1200, costUsd: 0.01 });
  });
});
