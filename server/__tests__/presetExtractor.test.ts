import { describe, expect, it, vi } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { buildPrompt, ClaudeUnavailableError, collectHumanInput, createPresetExtractor } from '../presetExtractor.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const human = { sessionId: 'human', kind: 'human' };
const agent = { sessionId: 'a1', label: 'claude-code' };

/** An update of A1 carrying the user's answer, as the event log keeps it. */
const answered = (at: string, text: string): GraphEvent =>
  ({
    id: `evt-${at}`,
    seq: 1,
    timestamp: at,
    type: 'node_updated',
    payload: {
      nodeId: 'A1',
      patch: {},
      node: {
        id: 'A1',
        kind: 'next_action',
        title: 'Ship it',
        createdAt: at,
        updatedAt: at,
        createdBy: agent,
        awaitingHuman: { ask: 'Open the PR?', requestedAt: at, requestedBy: agent, response: { outcome: 'respond', option: 'Fix first', text, respondedAt: at, respondedBy: human } },
      },
    },
  }) as unknown as GraphEvent;

const objectiveAdded = (at: string): GraphEvent =>
  ({
    id: 'evt-o',
    seq: 1,
    timestamp: at,
    type: 'node_added',
    payload: { node: { id: 'O1', kind: 'objective', title: 'Faster CI', summary: 'too slow', constraints: ['no new deps'], createdAt: at, updatedAt: at, createdBy: human } },
  }) as unknown as GraphEvent;

describe('collectHumanInput', () => {
  it('takes each answer once, with its question, plus nodes the user added, and only after `since`', () => {
    const events = [objectiveAdded('2026-12-01T00:00:00Z'), answered('2026-12-02T00:00:00Z', 'Use the icon'), answered('2026-12-02T00:00:00Z', 'Use the icon')];
    const all = collectHumanInput('inv', events, undefined);
    expect(all).toEqual([
      { investigationId: 'inv', nodeId: 'O1', at: '2026-12-01T00:00:00Z', kind: 'node', text: 'Faster CI\ntoo slow\nno new deps' },
      { investigationId: 'inv', nodeId: 'A1', at: '2026-12-02T00:00:00Z', kind: 'answer', question: 'Open the PR?', text: 'Fix first / Use the icon' },
    ]);
    expect(collectHumanInput('inv', events, '2026-12-01T00:00:00Z').map((i) => i.kind)).toEqual(['answer']);
    expect(buildPrompt('Verigraph', all, ['Known one'])).toContain('- Known one');
    expect(buildPrompt('Verigraph', all, [])).not.toContain('The user also asks');
    expect(buildPrompt('Verigraph', all, [], 'Only review habits')).toContain('The user also asks:\nOnly review habits');
  });
});

describe('createPresetExtractor', () => {
  it('calls claude only when there is something new, files proposals as suggestions and moves the read position', async () => {
    const run = vi.fn(async (_prompt: string) => ({
      suggestions: [
        { text: 'Use existing icons', rationale: 'asked for the icon', investigationId: 'inv', nodeIds: ['A1'] },
        { text: 'Use existing icons', rationale: 'duplicate', investigationId: 'ghost' },
      ],
    }));
    const eventLog = new MemoryEventLog();
    const registry = new WorkspaceRegistry({ eventLog });
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
    const extractor = createPresetExtractor({ registry, run, now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.extract('vg')).toEqual({ ranAt: '2026-12-06T00:00:00Z', read: 0, suggested: 0 });
    expect(run).not.toHaveBeenCalled();

    eventLog.append('vg', 'inv', answered('2026-12-05T00:00:00Z', 'Use the icon'));
    expect(await extractor.extract('vg')).toMatchObject({ read: 1, suggested: 1 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(registry.listSuggestions()).toMatchObject([{ text: 'Use existing icons', projects: ['vg'], source: { investigationId: 'inv', nodeIds: ['A1'] } }]);
    expect(registry.getExtraction('vg')?.until).toBe('2026-12-05T00:00:00Z');

    // Nothing new since the last run: no second call.
    await extractor.extract('vg');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps the read position on failure and stops for good when claude is missing', async () => {
    const run = vi.fn(async () => {
      throw new ClaudeUnavailableError('claude is not installed');
    });
    const eventLog = new MemoryEventLog();
    const registry = new WorkspaceRegistry({ eventLog });
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
    eventLog.append('vg', 'inv', answered('2026-12-05T00:00:00Z', 'Use the icon'));
    const extractor = createPresetExtractor({ registry, run, now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.extract('vg')).toMatchObject({ read: 1, suggested: 0, error: 'claude is not installed' });
    expect(registry.getExtraction('vg')?.until).toBeUndefined();
    await extractor.extract('vg');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs on schedule only the projects whose last run is old enough', async () => {
    const run = vi.fn(async (_prompt: string) => ({ suggestions: [] }));
    const eventLog = new MemoryEventLog();
    const registry = new WorkspaceRegistry({ eventLog });
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
    const clock = { now: '2026-12-06T00:00:00Z' };
    let hours = 0;
    const extractor = createPresetExtractor({ registry, run, intervalHours: () => hours, now: () => clock.now });

    eventLog.append('vg', 'inv', answered('2026-12-05T00:00:00Z', 'a'));
    await extractor.runDue();
    expect(run).not.toHaveBeenCalled();
    hours = 24;
    await extractor.runDue();
    expect(run).toHaveBeenCalledTimes(1);

    eventLog.append('vg', 'inv', answered('2026-12-06T01:00:00Z', 'b'));
    clock.now = '2026-12-06T12:00:00Z';
    await extractor.runDue();
    expect(run).toHaveBeenCalledTimes(1);

    clock.now = '2026-12-07T00:00:00Z';
    await extractor.runDue();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toContain('"text":"Fix first / b"');
    expect(run.mock.calls[1]![0]).not.toContain('"text":"Fix first / a"');
  });
});

describe('POST /api/preset-suggestions/extract', () => {
  it('runs the extractor for one project and reports the run with the presets', async () => {
    const { createScenarioServer } = await import('../scenarioServer.ts');
    const { listen } = await import('./sseTestClient.ts');
    const run = vi.fn(async (_prompt: string) => ({ suggestions: [{ text: 'Ask before PRs', rationale: 'said so', investigationId: 'inc-4127' }] }));
    const eventLog = new MemoryEventLog();
    const server = createScenarioServer({ intervalMs: 100, eventLog, extractPresets: (registry) => createPresetExtractor({ registry, run, intervalHours: 0 }) });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    try {
      eventLog.append('demo', 'inc-4127', answered('2026-12-05T00:00:00Z', 'Ask me first'));
      const post = (body: unknown) =>
        fetch(`${http.baseUrl}/api/preset-suggestions/extract`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const res = await post({ projectId: 'demo' });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { run: unknown }).run).toMatchObject({ read: 1, suggested: 1 });
      expect((await post({ projectId: 'nope' })).status).toBe(404);

      const listed = (await (await fetch(`${http.baseUrl}/api/presets`)).json()) as { suggestions: { text: string }[]; extractions: Record<string, unknown> };
      expect(listed.suggestions.map((s) => s.text)).toEqual(['Ask before PRs']);
      expect(listed.extractions.demo).toMatchObject({ read: 1, suggested: 1, until: '2026-12-05T00:00:00Z' });

      // The project's extra instructions reach the prompt; blank text clears them.
      const put = (body: unknown) =>
        fetch(`${http.baseUrl}/api/preset-suggestions/prompt`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(await (await put({ projectId: 'demo', text: '  Only review habits  ' })).json()).toEqual({ prompt: 'Only review habits' });
      expect((await put({ projectId: 'nope', text: 'x' })).status).toBe(404);
      eventLog.append('demo', 'inc-4127', answered('2026-12-05T01:00:00Z', 'Again'));
      await post({ projectId: 'demo' });
      expect(run.mock.calls[1]![0]).toContain('The user also asks:\nOnly review habits');
      expect(((await (await fetch(`${http.baseUrl}/api/presets`)).json()) as { extractPrompts: unknown }).extractPrompts).toEqual({ demo: 'Only review habits' });
      expect(await (await put({ projectId: 'demo', text: ' ' })).json()).toEqual({ prompt: null });
      expect(((await (await fetch(`${http.baseUrl}/api/presets`)).json()) as { extractPrompts: unknown }).extractPrompts).toEqual({});
    } finally {
      await server.dispose();
      await http.close();
    }
  });
});
