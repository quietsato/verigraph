import { describe, expect, it, vi } from 'vitest';
import type { GraphEvent } from '../../src/domain/events.ts';
import { buildAuditPrompt, collectAgentDecisions, type DecisionJudge } from '../decisionAuditor.ts';
import { MemoryWorkspacePersistence } from '../persistence.ts';
import { createPresetExtractor } from '../presetExtractor.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const human = { sessionId: 'human', kind: 'human' };
const agent = { sessionId: 'a1', label: 'claude-code' };

const event = (type: string, timestamp: string, actor: object, payload: object): GraphEvent =>
  ({ id: `evt-${timestamp}`, seq: 1, timestamp, version: 1, type, actor, payload }) as unknown as GraphEvent;
const node = (id: string, kind: string, title: string, extra: object = {}) => ({ id, kind, title, createdAt: '', updatedAt: '', ...extra });

const history: GraphEvent[] = [
  event('node_added', '2026-12-01T00:00:00Z', agent, { node: node('H1', 'hypothesis', 'Pool too small') }),
  event('status_changed', '2026-12-01T01:00:00Z', agent, { hypothesisId: 'H1', previousStatus: 'investigating', status: 'validated', summary: 'saw it in logs' }),
  event('node_added', '2026-12-01T02:00:00Z', agent, { node: node('C1', 'conclusion', 'Raise the pool') }),
  event('node_updated', '2026-12-01T03:00:00Z', agent, { nodeId: 'A1', patch: { status: 'finished' }, node: node('A1', 'next_action', 'Open the PR', { status: 'finished' }) }),
  // The user puts the action back: the agent's decision is overturned.
  event('node_updated', '2026-12-02T00:00:00Z', human, { nodeId: 'A1', patch: { status: 'pending' }, node: node('A1', 'next_action', 'Open the PR', { status: 'pending' }) }),
  event('memo_resolved', '2026-12-02T01:00:00Z', agent, { memoId: 'M1', memo: { id: 'M1', text: 'any news?' }, nodeIds: [], note: 'nothing to do' }),
  // Not decisions: a status still open, and the user's own conclusion.
  event('status_changed', '2026-12-02T02:00:00Z', agent, { hypothesisId: 'H1', previousStatus: 'validated', status: 'investigating' }),
  event('node_added', '2026-12-02T03:00:00Z', human, { node: node('C2', 'conclusion', 'Mine') }),
];

describe('collectAgentDecisions', () => {
  it('takes settled statuses, conclusions, closed actions and handled memos by agents, and marks what the user changed later', () => {
    const decisions = collectAgentDecisions('inv', history);
    expect(decisions.map((d) => [d.kind, d.nodeId, d.overturnedAt])).toEqual([
      ['status', 'H1', undefined],
      ['conclusion', 'C1', undefined],
      ['action', 'A1', '2026-12-02T00:00:00Z'],
      ['memo', undefined, undefined],
    ]);
    expect(decisions[0]).toMatchObject({ agent: 'claude-code', text: 'Pool too small: investigating → validated\nsaw it in logs' });
  });
});

describe('decision audit', () => {
  it('judges only new decisions, reports overturned ones without asking the judge, and moves the read position', async () => {
    const registry = new WorkspaceRegistry({ persistence: new MemoryWorkspacePersistence() });
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Pool' });
    registry.createPreset({ text: 'Ask before opening a PR', projects: ['vg'] });
    vi.spyOn(registry, 'readHistory').mockReturnValue(history);
    const judge = vi.fn<DecisionJudge>(async () => [
      { decisionId: 'D1', verdict: 'ok' as const, presetIds: [], reason: '' },
      { decisionId: 'D2', verdict: 'violation' as const, presetIds: ['P1', 'P9'], reason: 'closed without asking', confidence: 0.8 },
      { decisionId: 'D9', verdict: 'doubtful' as const, presetIds: [], reason: 'unknown decision, dropped' },
    ]);
    const extractor = createPresetExtractor({ registry, run: vi.fn(), judge, now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.audit('vg')).toEqual({ ranAt: '2026-12-06T00:00:00Z', judged: 3, found: 2 });
    expect(judge.mock.calls[0]![0].decisions.map((d) => d.kind)).toEqual(['status', 'conclusion', 'memo']);
    expect(registry.listFindings()).toMatchObject([
      { id: 'F1', kind: 'overturned', nodeId: 'A1', decisionKind: 'action' },
      { id: 'F2', kind: 'violation', nodeId: 'C1', presetIds: ['P1'], reason: 'closed without asking', confidence: 0.8 },
    ]);
    expect(registry.getAudit('vg')?.until).toBe('2026-12-02T01:00:00Z');

    // Nothing new: the judge is not called again.
    expect(await extractor.audit('vg')).toMatchObject({ judged: 0, found: 0 });
    expect(judge).toHaveBeenCalledTimes(1);

    registry.dismissFinding('F1');
    expect(registry.listFindings().map((f) => f.id)).toEqual(['F2']);
  });

  it('keeps the read position when the judge fails, so the next run tries again', async () => {
    const registry = new WorkspaceRegistry();
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Pool' });
    vi.spyOn(registry, 'readHistory').mockReturnValue(history);
    const extractor = createPresetExtractor({ registry, run: vi.fn(), judge: async () => Promise.reject(new Error('boom')), now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.audit('vg')).toMatchObject({ judged: 3, found: 0, error: 'boom' });
    expect(registry.getAudit('vg')?.until).toBeUndefined();
    expect(registry.listFindings()).toEqual([]);
  });

  it('judges the oldest decisions first when there are too many, and leaves the rest for the next run', async () => {
    const registry = new WorkspaceRegistry();
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Pool' });
    const many = Array.from({ length: 101 }, (_, i) =>
      event('node_added', `2026-12-01T00:00:${String(i).padStart(3, '0')}Z`, agent, { node: node(`C${i}`, 'conclusion', `c${i}`) }),
    );
    vi.spyOn(registry, 'readHistory').mockReturnValue(many);
    const judge = vi.fn<DecisionJudge>(async () => []);
    const extractor = createPresetExtractor({ registry, run: vi.fn(), judge, now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.audit('vg')).toMatchObject({ judged: 100 });
    expect(judge.mock.calls[0]![0].decisions.at(-1)!.text).toBe('c99');
    expect(await extractor.audit('vg')).toMatchObject({ judged: 1 });
    expect(judge.mock.calls[1]![0].decisions.map((d) => d.text)).toEqual(['c100']);
  });

  it('keeps decisions that share a timestamp in the same run, even past the limit', async () => {
    const registry = new WorkspaceRegistry();
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Pool' });
    const same = Array.from({ length: 102 }, (_, i) => event('node_added', '2026-12-01T00:00:00Z', agent, { node: node(`C${i}`, 'conclusion', `c${i}`) }));
    vi.spyOn(registry, 'readHistory').mockReturnValue(same);
    const judge = vi.fn<DecisionJudge>(async () => []);
    const extractor = createPresetExtractor({ registry, run: vi.fn(), judge, now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.audit('vg')).toMatchObject({ judged: 102 });
  });

  it('survives a restart', () => {
    const persistence = new MemoryWorkspacePersistence();
    const registry = new WorkspaceRegistry({ persistence });
    registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'Pool' });
    registry.recordAudit('vg', { ranAt: 't', judged: 1, found: 1 }, 'u', [
      { investigationId: 'inv', kind: 'doubtful', decisionKind: 'memo', decision: 'x', decidedAt: 'd', presetIds: [], reason: 'r' },
    ]);
    persistence.scheduleSave(() => registry.toPersistedState());
    const restored = new WorkspaceRegistry({ persistence });
    expect(restored.getAudit('vg')).toEqual({ ranAt: 't', judged: 1, found: 1, until: 'u' });
    expect(restored.listFindings()).toMatchObject([{ id: 'F1', kind: 'doubtful' }]);
  });

  it('shows the judge every preset that reaches the project and each decision once', () => {
    const prompt = buildAuditPrompt({
      projectName: 'Verigraph',
      presets: [{ id: 'P1', text: 'Ask first', when: 'PRs' }],
      decisions: [{ id: 'D1', investigationId: 'inv', kind: 'memo', at: 't', text: 'memo: hi' }],
    });
    expect(prompt).toContain('{"id":"P1","text":"Ask first","condition":"PRs"}');
    expect(prompt).toContain('"id":"D1"');
  });
});
