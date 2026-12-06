import { afterEach, describe, expect, it } from 'vitest';
import { DagValidationError } from '../../src/domain/dagValidator.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

/** Two investigations in one project: `waiter` (node S1) waits on `target`. */
function setup() {
  const registry = new WorkspaceRegistry({ log: () => {} });
  cleanups.push(() => registry.dispose());
  const projectId = registry.createProject({ name: 'P' }).id;
  const waiter = registry.createInvestigation(projectId, { title: 'waiter' });
  const target = registry.createInvestigation(projectId, { title: 'target' });
  waiter.agent.addSymptom({ title: 'blocked work' });
  const from = { projectId, investigationId: waiter.meta.id, nodeId: 'S1' };
  const wait = (to: { investigationId: string; nodeId?: string }) => {
    const t = { projectId, ...to };
    registry.assertWaitable(from, t);
    return waiter.agent.waitOn('S1', t, 'needs the decision');
  };
  const summary = () => registry.listInvestigations(projectId).find((s) => s.id === waiter.meta.id)!;
  return { registry, projectId, waiter, target, wait, summary };
}

/** Lets the queued release check run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('waits across investigations', () => {
  it('turns the wait into a request for the agent once the awaited conclusion is resolved, not merely answered', async () => {
    const { target, waiter, wait, summary } = setup();
    target.agent.addConclusion({ title: 'decide' });
    target.agent.requestHuman('C1', 'which one?');
    wait({ investigationId: target.meta.id, nodeId: 'C1' });
    expect(summary().waitingOn).toEqual([`${target.meta.projectId}/${target.meta.id}`]);
    expect(summary().agentTurnSince).toBeUndefined();

    // An answer may be a question back: still waiting.
    target.agent.respondHuman('C1', { outcome: 'respond', text: 'do you mean X?' });
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingNode).toBeDefined();

    target.agent.resolveHuman('C1');
    await settle();
    const node = waiter.store.getNode('S1')!;
    expect(node.awaitingNode).toBeUndefined();
    expect(node.awaitingAgent?.ask).toContain(`${target.meta.id}/C1 has settled`);
    expect(node.awaitingAgent?.ask).toContain('needs the decision');
    expect(summary().waitingOn).toBeUndefined();
    expect(summary().agentTurnSince).toBe(node.awaitingAgent!.requestedAt);
  });

  it('hands the released request back to the agent that waited, so it can be told', async () => {
    const { projectId, target, waiter } = setup();
    target.agent.addNextAction({ title: 'build it' });
    const actor = { sessionId: 'mcp-1', resume: { client: 'claude-code' as const, sessionId: 'conv-1', cwd: '/w' } };
    waiter.agent.waitOn('S1', { projectId, investigationId: target.meta.id, nodeId: 'A1' }, 'needs it', { actor });
    target.agent.updateNode('A1', { status: 'finished' });
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingAgent?.requestedBy).toEqual(actor);
  });

  it('settles next actions on finished or obsolete and hypotheses on a verdict', async () => {
    const { target, waiter, wait } = setup();
    target.agent.addNextAction({ title: 'build it' });
    target.agent.addHypothesis({ title: 'maybe' });

    wait({ investigationId: target.meta.id, nodeId: 'A1' });
    target.agent.updateNode('A1', { status: 'in_progress' });
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingNode).toBeDefined();
    target.agent.updateNode('A1', { status: 'finished' });
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingAgent).toBeDefined();

    waiter.agent.resolveAgent('S1');
    wait({ investigationId: target.meta.id, nodeId: 'H1' });
    target.agent.updateHypothesisStatus('H1', 'invalidated');
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingAgent).toBeDefined();
  });

  it('ends a wait on an investigation when it is resolved', async () => {
    const { registry, projectId, target, waiter, wait } = setup();
    wait({ investigationId: target.meta.id });
    registry.updateInvestigation(projectId, target.meta.id, { status: 'resolved' });
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingAgent?.ask).toContain('has settled');
  });

  it('ends a wait on an investigation in another project once that project is archived', async () => {
    const { registry, projectId, waiter } = setup();
    const other = registry.createProject({ name: 'Q' }).id;
    const target = registry.createInvestigation(other, { title: 'elsewhere' });
    const to = { projectId: other, investigationId: target.meta.id };
    registry.assertWaitable({ projectId, investigationId: waiter.meta.id, nodeId: 'S1' }, to);
    waiter.agent.waitOn('S1', to, 'needs the decision');
    registry.updateProject(other, { archived: true });
    await settle();
    expect(waiter.store.getNode('S1')!.awaitingAgent?.ask).toContain('has settled');
  });

  it('refuses waits that could never end', () => {
    const { registry, projectId, target, waiter, wait } = setup();
    const refused = (fn: () => unknown) => expect(fn).toThrow(DagValidationError);
    refused(() => wait({ investigationId: 'nope' }));
    refused(() => wait({ investigationId: target.meta.id, nodeId: 'X9' }));
    refused(() => wait({ investigationId: waiter.meta.id }));
    refused(() => wait({ investigationId: waiter.meta.id, nodeId: 'S1' }));
    // A symptom with no open request is already settled.
    target.agent.addSymptom({ title: 'done' });
    refused(() => wait({ investigationId: target.meta.id, nodeId: 'S1' }));

    // target/A1 waits on waiter/S1, so waiter/S1 may not wait on target/A1.
    target.agent.addNextAction({ title: 'later' });
    const back = { projectId, investigationId: waiter.meta.id, nodeId: 'S1' };
    waiter.agent.requestHuman('S1', 'keep it open');
    registry.assertWaitable({ projectId, investigationId: target.meta.id, nodeId: 'A1' }, back);
    target.agent.waitOn('A1', back, 'loop');
    refused(() => wait({ investigationId: target.meta.id, nodeId: 'A1' }));
  });

  it('drops a wait on cancel without handing the turn to the agent', async () => {
    const { target, waiter, wait } = setup();
    target.agent.addNextAction({ title: 'build it' });
    wait({ investigationId: target.meta.id, nodeId: 'A1' });
    waiter.agent.cancelWait('S1');
    target.agent.updateNode('A1', { status: 'finished' });
    await settle();
    const node = waiter.store.getNode('S1')!;
    expect(node.awaitingNode).toBeUndefined();
    expect(node.awaitingAgent).toBeUndefined();
  });
});
