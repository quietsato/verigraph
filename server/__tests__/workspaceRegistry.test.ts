import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INC_4127_STEPS } from '../../src/agent/scenarioRunner.ts';
import { VersionConflictError } from '../../src/domain/dagValidator.ts';
import { isValidWorkspaceId, slugifyId, type HerdrAgent, type WorkspaceSnapshot } from '../../src/domain/workspace.ts';
import {
  FileWorkspacePersistence,
  MemoryWorkspacePersistence,
  resolveDataFilePath,
} from '../persistence.ts';
import {
  DEFAULT_INVESTIGATION_ID,
  DEFAULT_PROJECT_ID,
  WorkspaceError,
  WorkspaceRegistry,
  type WorkspaceRegistryOptions,
} from '../workspaceRegistry.ts';

const DB = { sessionId: 'claude-db', label: 'Claude (DB)' };
const APP = { sessionId: 'agy-app', label: 'Antigravity (App)' };

/** Manually advanced clock, starting 2026-11-30T10:00Z. */
function manualClock() {
  let ms = Date.UTC(2026, 10, 30, 10, 0, 0);
  return {
    now: () => new Date(ms).toISOString(),
    advance: (minutes: number) => {
      ms += minutes * 60_000;
    },
  };
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function createRegistry(options: WorkspaceRegistryOptions = {}) {
  const registry = new WorkspaceRegistry({ log: () => {}, ...options });
  cleanups.push(() => registry.dispose());
  return registry;
}

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-registry-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('workspace ids', () => {
  it('accepts only lowercase alphanumerics, "-" and "_" up to 64 characters', () => {
    expect(isValidWorkspaceId('inc-4127')).toBe(true);
    expect(isValidWorkspaceId('a_b-1')).toBe(true);
    for (const bad of ['', '..', '../etc', 'a/b', 'a\\b', 'Upper', 'a.b', 'x'.repeat(65), 'sp ace']) {
      expect(isValidWorkspaceId(bad)).toBe(false);
    }
  });

  it('slugifies free text and falls back to a prefixed random id', () => {
    expect(slugifyId('Checkout Latency: Regression!')).toBe('checkout-latency-regression');
    expect(slugifyId('../../etc/passwd')).toBe('etc-passwd');
    expect(slugifyId('x'.repeat(100))).toHaveLength(64);
    const fallback = slugifyId('決済の遅延', 'inv');
    expect(fallback).toMatch(/^inv-[a-z0-9]{8}$/);
    expect(isValidWorkspaceId(fallback)).toBe(true);
  });
});

describe('WorkspaceRegistry', () => {
  it('seeds demo / inc-4127 backed by the scenario on an empty start', () => {
    const registry = createRegistry();
    const snapshot = registry.listProjects();

    expect(snapshot.defaultTarget).toEqual({ projectId: DEFAULT_PROJECT_ID, investigationId: DEFAULT_INVESTIGATION_ID });
    expect(snapshot.projects).toHaveLength(1);
    expect(snapshot.projects[0]).toMatchObject({ id: 'demo', name: 'Demo' });
    expect(snapshot.projects[0]!.investigations).toEqual([
      expect.objectContaining({
        id: 'inc-4127',
        projectId: 'demo',
        title: 'Checkout latency regression',
        status: 'active',
        isDemo: true,
        nodeCount: 0,
      }),
    ]);

    const runtime = registry.getDefaultInvestigation();
    expect(runtime.scenarioController).toBeDefined();
    expect(runtime.store).toBe(runtime.scenarioController!.store);
    runtime.scenarioController!.runAll();
    expect(registry.listInvestigations('demo')[0]!.nodeCount).toBeGreaterThan(0);
  });

  it('hosts several projects and investigations whose graphs never leak into each other', () => {
    const registry = createRegistry();
    const payments = registry.createProject({ name: 'Payments Platform', description: 'checkout + billing' });
    expect(payments.id).toBe('payments-platform');
    const search = registry.createProject({ id: 'search', name: 'Search' });

    const a = registry.createInvestigation(payments.id, { title: 'Card auth timeouts' });
    const b = registry.createInvestigation(payments.id, { title: 'Card auth timeouts' });
    const c = registry.createInvestigation(search.id, { id: 'idx-lag', title: 'Index lag' });
    expect([a.meta.id, b.meta.id, c.meta.id]).toEqual(['card-auth-timeouts', 'card-auth-timeouts-2', 'idx-lag']);

    a.agent.addSymptom({ title: 'Auth p99 > 3s' });
    a.agent.addHypothesis({ title: 'Issuer gateway slow', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    c.agent.addSymptom({ title: 'Stale results' });

    expect(Object.keys(a.store.getGraph().nodes)).toEqual(['S1', 'H1']);
    expect(Object.keys(b.store.getGraph().nodes)).toEqual([]);
    expect(c.store.getNode('S1')?.title).toBe('Stale results');
    expect(a.store).not.toBe(b.store);
    expect(a.broker).not.toBe(b.broker);

    expect(registry.listInvestigations(payments.id).map((s) => [s.id, s.nodeCount, s.edgeCount])).toEqual([
      ['card-auth-timeouts', 2, 1],
      ['card-auth-timeouts-2', 0, 0],
    ]);
    expect(registry.listProjects().projects.map((p) => p.id)).toEqual(['demo', 'payments-platform', 'search']);
  });

  it('reports since when the turn fully passed to the agent, i.e. the last answer once none is left open', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 10, 0, 0) });
    cleanups.push(() => vi.useRealTimers());
    const registry = createRegistry();
    const inv = registry.createInvestigation(registry.createProject({ name: 'P' }).id, { title: 'T' });
    const since = () => registry.listInvestigations(inv.meta.projectId)[0]!.agentTurnSince;
    inv.agent.addSymptom({ title: 'a' });
    inv.agent.addSymptom({ title: 'b' });
    inv.agent.requestHuman('S1', 'check a');
    inv.agent.requestHuman('S2', 'check b');
    expect(since()).toBeUndefined();

    vi.advanceTimersByTime(5 * 60_000);
    inv.agent.respondHuman('S1', { outcome: 'respond' });
    expect(since()).toBeUndefined();

    vi.advanceTimersByTime(5 * 60_000);
    inv.agent.respondHuman('S2', { outcome: 'decline' });
    expect(since()).toBe('2026-11-30T10:10:00.000Z');

    inv.agent.resolveHuman('S2');
    expect(since()).toBe('2026-11-30T10:05:00.000Z');
    inv.agent.resolveHuman('S1');
    expect(since()).toBeUndefined();
  });

  it('tells a request that replaced an answered one on the same node apart by its time, though the count stays', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 10, 0, 0) });
    cleanups.push(() => vi.useRealTimers());
    const registry = createRegistry();
    const inv = registry.createInvestigation(registry.createProject({ name: 'P' }).id, { title: 'T' });
    const summary = () => registry.listInvestigations(inv.meta.projectId)[0]!;
    inv.agent.addSymptom({ title: 'a' });
    expect(summary()).not.toHaveProperty('openAsks');

    inv.agent.requestHuman('S1', 'Which plan?');
    expect(summary().openAsks).toEqual([{ nodeId: 'S1', requestedAt: '2026-11-30T10:00:00.000Z' }]);

    vi.advanceTimersByTime(34 * 60_000);
    inv.agent.respondHuman('S1', { outcome: 'respond' });
    expect(summary()).not.toHaveProperty('openAsks');

    vi.advanceTimersByTime(3 * 60_000);
    inv.agent.resolveHuman('S1');
    inv.agent.requestHuman('S1', 'May I open the pull request?');
    expect(summary().awaitingHumanCount).toBe(1);
    expect(summary().openAsks).toEqual([{ nodeId: 'S1', requestedAt: '2026-11-30T10:37:00.000Z' }]);

    inv.agent.addSymptom({ title: 'b' });
    inv.agent.requestHuman('S2', 'And this one?');
    expect(summary().openAsks?.map((a) => a.nodeId)).toEqual(['S1', 'S2']);
    inv.agent.respondHuman('S1', { outcome: 'respond' });
    expect(summary().openAsks).toEqual([{ nodeId: 'S2', requestedAt: '2026-11-30T10:37:00.000Z' }]);
  });

  it('collects mentions between investigations both ways, leaving out ones that name no investigation', () => {
    const registry = createRegistry();
    const project = registry.createProject({ name: 'P' }).id;
    const a = registry.createInvestigation(project, { id: 'a', title: 'A' });
    const b = registry.createInvestigation(project, { id: 'b', title: 'B' });
    a.agent.addSymptom({ title: 'a' });
    b.agent.addSymptom({ title: `follows ${project}/a/S1`, summary: `and ${project}/gone` });
    a.agent.addSymptom({ title: `handed to ${project}/b` });
    expect(registry.crossMentions(project, 'a')).toEqual({
      mentionedBy: [{ from: `${project}/b/S1`, to: `${project}/a`, toNodeId: 'S1' }],
      mentions: [{ from: `${project}/a/S2`, to: `${project}/b` }],
    });
  });

  it('leaves drafts out of the agent turn until they are sent, and counts them for the list', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 10, 0, 0) });
    cleanups.push(() => vi.useRealTimers());
    const registry = createRegistry();
    const inv = registry.createInvestigation(registry.createProject({ name: 'P' }).id, { title: 'T' });
    const summary = () => registry.listInvestigations(inv.meta.projectId)[0]!;
    inv.agent.addSymptom({ title: 'a' });
    inv.agent.requestAgent('S1', 'look again', undefined, true);
    inv.agent.addMemo('also this', undefined, true);
    expect(summary().agentTurnSince).toBeUndefined();
    expect(summary().draftCount).toBe(2);

    vi.advanceTimersByTime(60_000);
    expect(inv.agent.sendDrafts()).toBe(2);
    expect(summary().agentTurnSince).toBe('2026-11-30T10:01:00.000Z');
    expect(summary()).not.toHaveProperty('draftCount');
  });

  it('counts a request a human made to the agent as the turn passing to it', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 30, 10, 0, 0) });
    cleanups.push(() => vi.useRealTimers());
    const registry = createRegistry();
    const inv = registry.createInvestigation(registry.createProject({ name: 'P' }).id, { title: 'T' });
    const since = () => registry.listInvestigations(inv.meta.projectId)[0]!.agentTurnSince;
    inv.agent.addSymptom({ title: 'a' });
    inv.agent.addSymptom({ title: 'b' });
    inv.agent.requestAgent('S1', 'look again');
    expect(since()).toBe('2026-11-30T10:00:00.000Z');

    // An open ask to the human still holds the turn back.
    vi.advanceTimersByTime(5 * 60_000);
    inv.agent.requestHuman('S2', 'check b');
    expect(since()).toBeUndefined();
    vi.advanceTimersByTime(5 * 60_000);
    inv.agent.respondHuman('S2', { outcome: 'respond' });
    expect(since()).toBe('2026-11-30T10:10:00.000Z');

    inv.agent.resolveHuman('S2');
    expect(since()).toBe('2026-11-30T10:00:00.000Z');
    inv.agent.resolveAgent('S1');
    expect(since()).toBeUndefined();
  });

  it('marks done only with a conclusion, no open next action, nobody waited on and the agent not at work', () => {
    const registry = createRegistry();
    const inv = registry.createInvestigation(registry.createProject({ name: 'P' }).id, { title: 'T' });
    const done = () => registry.listInvestigations(inv.meta.projectId)[0]!.actionsDone;
    inv.agent.addSymptom({ id: 'S1', title: 's' });
    inv.agent.addNextAction({ id: 'A1', title: 'a', status: 'finished' });
    expect(done()).toBeUndefined();
    // A conclusion settles it, with or without next actions.
    inv.agent.addConclusion({ id: 'C1', title: 'c' });
    expect(done()).toBe(true);
    inv.agent.addNextAction({ id: 'A2', title: 'b' });
    expect(done()).toBeUndefined();
    inv.agent.updateNode('A2', { status: 'obsolete' });
    expect(done()).toBe(true);

    // An open ask either way holds it back until it is cleared.
    inv.agent.requestHuman('S1', 'check');
    expect(done()).toBeUndefined();
    inv.agent.respondHuman('S1', { outcome: 'respond' });
    expect(done()).toBeUndefined();
    inv.agent.resolveHuman('S1');
    expect(done()).toBe(true);
    inv.agent.requestAgent('C1', 'redo');
    expect(done()).toBeUndefined();
    inv.agent.resolveAgent('C1');
    expect(done()).toBe(true);

    // So does the agent in charge while it works or sits in a dialog.
    const herdr = (status: HerdrAgent['status']) =>
      registry.setHerdrAgents(new Map([['cc-a', { target: 'session:default', paneId: 'p', status }]]));
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    herdr('working');
    registry.updateInvestigation(inv.meta.projectId, inv.meta.id, { assignee: 'cc-a' });
    expect(done()).toBeUndefined();
    herdr('blocked');
    expect(done()).toBeUndefined();
    herdr('idle');
    expect(done()).toBe(true);
    inv.agent.addMemo('note');
    expect(done()).toBeUndefined();
  });

  it('shares one graph between sessions while attributing and tracking each session', () => {
    const clock = manualClock();
    const registry = createRegistry({ now: clock.now });
    const { runtime, created } = registry.openInvestigation({
      projectId: 'shop',
      investigationId: 'inc-9001',
      title: 'Cart errors',
      projectName: 'Shop',
      actor: DB,
    });
    expect(created).toBe(true);
    expect(registry.getProject('shop')?.name).toBe('Shop');

    clock.advance(1);
    const second = registry.openInvestigation({ projectId: 'shop', investigationId: 'inc-9001', actor: APP });
    expect(second).toEqual({ runtime, created: false });

    const db = runtime.agent.withActor(DB);
    const app = runtime.agent.withActor(APP);
    db.addSymptom({ id: 'S1', title: 'Cart 500s' });
    db.addHypothesis({ id: 'H1', title: 'DB lock contention', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    app.addEvidence({ id: 'E1', title: 'Deploy at 09:58', evaluations: [{ targetId: 'H1', relation: 'refutes' }] });
    app.updateHypothesisStatus('H1', 'invalidated');
    // Per-call options override the handle's default actor.
    app.updateNode('S1', { summary: 'started 09:59' }, { actor: DB });

    const graph = runtime.store.getGraph();
    expect(graph.nodes.H1).toMatchObject({ createdBy: DB, updatedBy: APP, status: 'invalidated' });
    expect(graph.nodes.E1).toMatchObject({ createdBy: APP });
    expect(graph.nodes.S1).toMatchObject({ createdBy: DB, updatedBy: DB });
    expect(graph.edges['E1-refutes-H1']?.createdBy).toEqual(APP);

    const sessions = registry.getActiveSessions(runtime);
    expect(sessions.map((s) => [s.sessionId, s.label, s.writes])).toEqual(
      expect.arrayContaining([
        ['claude-db', 'Claude (DB)', 4],
        ['agy-app', 'Antigravity (App)', 3],
      ]),
    );

    // Optimistic concurrency between the two sessions.
    const seen = runtime.store.version;
    db.updateNode('S1', { severity: 'high' }, { expectedVersion: seen });
    expect(() => app.updateNode('S1', { severity: 'low' }, { expectedVersion: seen })).toThrow(VersionConflictError);
    expect(runtime.store.getNode('S1')).toMatchObject({ severity: 'high' });

    // Sessions fall out of the active window after 15 minutes of silence.
    clock.advance(10);
    registry.recordSessionActivity(runtime, DB);
    clock.advance(6);
    expect(registry.listInvestigations('shop')[0]!.activeSessions.map((s) => s.sessionId)).toEqual(['claude-db']);
  });

  it('keeps the latest resume of each session and lists the herdr agents behind active sessions', async () => {
    const registry = createRegistry();
    const { runtime } = registry.openInvestigation({ projectId: 'shop', investigationId: 'inc-9001', title: 'Cart errors' });
    const resume = { client: 'claude-code' as const, sessionId: 'cc-1', cwd: '/repo' };
    runtime.agent.withActor({ ...DB, resume }).addSymptom({ id: 'S1', title: 'Cart 500s' });
    // A later call without resume info (e.g. the hook missed it) keeps the one already known.
    registry.recordSessionActivity(runtime, DB);
    registry.recordSessionActivity(runtime, APP);
    expect(registry.getActiveSessions(runtime).find((s) => s.sessionId === 'claude-db')?.resume).toEqual(resume);

    const summary = () => registry.listInvestigations('shop')[0]!;
    expect(summary()).not.toHaveProperty('agents');

    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    const snapshots: WorkspaceSnapshot[] = [];
    registry.subscribeWorkspaceChanges((snapshot) => snapshots.push(snapshot));
    const agent: HerdrAgent = { target: 'session:default', paneId: 'w1:p1', status: 'idle', name: 'cart' };
    const other: HerdrAgent = { target: 'session:default', paneId: 'w2:p1', status: 'working' };
    registry.setHerdrAgents(new Map([['cc-1', agent], ['someone-else', other]]));
    expect(summary().agents).toEqual([agent]);
    await Promise.resolve();
    expect(snapshots).toHaveLength(1);

    // The same agents again do not notify.
    registry.setHerdrAgents(new Map([['cc-1', { ...agent }], ['someone-else', { ...other }]]));
    await Promise.resolve();
    expect(snapshots).toHaveLength(1);

    registry.setHerdrAgents(new Map());
    expect(summary()).not.toHaveProperty('agents');
  });

  it('puts an agent started without a conversation id in charge once herdr reports one on its pane', () => {
    const registry = createRegistry();
    registry.openInvestigation({ projectId: 'shop', investigationId: 'inc-9001', title: 'Cart errors' });
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.assignOnPane('shop', 'inc-9001', 'session:default', 'w5:p1');
    const assignee = () => registry.listInvestigations('shop')[0]!.assignee;
    registry.setHerdrAgents(new Map([['other', { target: 'session:default', paneId: 'w6:p1', status: 'idle' }]]));
    expect(assignee()).toBeUndefined();
    registry.setHerdrAgents(new Map([['agy-1', { target: 'session:default', paneId: 'w5:p1', status: 'working' }]]));
    expect(assignee()).toEqual({ conversationId: 'agy-1', linkedBy: 'human' });
  });

  it('keeps the latest writer in charge past the presence window, and lets a human pick another', () => {
    const clock = manualClock();
    const registry = createRegistry({ now: clock.now });
    const { runtime } = registry.openInvestigation({ projectId: 'shop', investigationId: 'inc-9001', title: 'Cart errors' });
    const parent = { ...APP, resume: { client: 'claude-code' as const, sessionId: 'cc-parent', cwd: '/repo' } };
    const child = { ...DB, resume: { client: 'claude-code' as const, sessionId: 'cc-child', cwd: '/wt' } };
    const childAgent: HerdrAgent = { target: 'session:default', paneId: 'w2:p1', status: 'idle', name: 'inc-9001' };
    const spare: HerdrAgent = { target: 'session:default', paneId: 'w3:p1', status: 'done' };
    registry.setHerdrSettings({ watch: ['session:default'], send: [] });
    registry.setHerdrAgents(
      new Map([
        ['cc-parent', { target: 'session:default', paneId: 'w1:p1', status: 'done' }],
        ['cc-child', childAgent],
        ['cc-spare', spare],
      ]),
    );
    const summary = () => registry.listInvestigations('shop')[0]!;

    // The parent writes the objective, then the child takes over by writing.
    runtime.agent.withActor(parent).addObjective({ id: 'O1', title: 'Fix the cart' });
    expect(summary().assignee).toEqual({ conversationId: 'cc-parent', linkedBy: 'auto' });
    runtime.agent.withActor(child).addHypothesis({ id: 'H1', title: 'Cache', links: [{ fromNodeId: 'O1', relation: 'suggests' }] });
    expect(summary().agents).toEqual([childAgent]);

    // Long after the child went quiet, it is still the one in charge.
    clock.advance(60);
    expect(summary().activeSessions).toEqual([]);
    expect(summary().agents).toEqual([childAgent]);
    expect(registry.listProjects().linkableAgents?.map((a) => a.conversationId).sort()).toEqual(['cc-parent', 'cc-spare']);

    // A human pick sticks, does not count as progress, and survives later writes by others.
    const updatedAt = summary().updatedAt;
    clock.advance(1);
    registry.updateInvestigation('shop', 'inc-9001', { assignee: 'cc-spare' });
    expect(summary().updatedAt).toBe(updatedAt);
    runtime.agent.withActor(child).updateNode('H1', { summary: 'still looking' });
    expect(summary().assignee).toEqual({ conversationId: 'cc-spare', linkedBy: 'human' });
    expect(summary().agents).toEqual([spare]);
    expect(() => registry.updateInvestigation('shop', 'inc-9001', { assignee: 'not-in-herdr' })).toThrow(/No herdr agent/);

    // Clearing it hands the investigation to the next writer again.
    registry.updateInvestigation('shop', 'inc-9001', { assignee: null });
    expect(summary()).not.toHaveProperty('assignee');
    runtime.agent.withActor(child).updateNode('H1', { summary: 'back on it' });
    expect(summary().assignee).toEqual({ conversationId: 'cc-child', linkedBy: 'auto' });

    // Once archived, in itself or with its project, a late writer does not take over: archiving closes the assignee's workspace.
    registry.updateInvestigation('shop', 'inc-9001', { status: 'archived' });
    runtime.agent.withActor(parent).updateNode('H1', { summary: 'a late note' });
    expect(summary().assignee).toEqual({ conversationId: 'cc-child', linkedBy: 'auto' });
    registry.updateInvestigation('shop', 'inc-9001', { status: 'active' });
    registry.updateProject('shop', { archived: true });
    runtime.agent.withActor(parent).updateNode('H1', { summary: 'another late note' });
    expect(summary().assignee).toEqual({ conversationId: 'cc-child', linkedBy: 'auto' });
  });

  it('opens investigations by title idempotently and respects createIfMissing: false', () => {
    const registry = createRegistry();
    const first = registry.openInvestigation({ projectId: 'ops', title: 'Disk Full on db-1' });
    const again = registry.openInvestigation({ projectId: 'ops', title: 'disk full on DB-1' });
    expect(first.created).toBe(true);
    expect(again).toEqual({ runtime: first.runtime, created: false });
    expect(first.runtime.meta.id).toBe('disk-full-on-db-1');

    expect(() => registry.openInvestigation({ projectId: 'ops', investigationId: 'nope', createIfMissing: false })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(() => registry.openInvestigation({ projectId: '../etc', investigationId: 'x' })).toThrow(WorkspaceError);
    expect(() => registry.openInvestigation({ projectId: 'ops', title: 'x', actor: { sessionId: ' ' } })).toThrow(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    );
  });

  it('archives and restores a project, and new work leaves it archived', () => {
    const registry = createRegistry();
    const inv = registry.createInvestigation('team', { title: 'Flaky deploys', createProjectIfMissing: true });
    expect(registry.updateProject('team', { archived: true }).archived).toBe(true);
    inv.agent.addSymptom({ title: 'Deploy hangs' });
    registry.createInvestigation('team', { title: 'Another' });
    expect(registry.getProject('team')?.archived).toBe(true);
    expect(registry.updateProject('team', { archived: false })).not.toHaveProperty('archived');
    expect(() => registry.updateProject('team', { archived: 'yes' as never })).toThrow(WorkspaceError);
  });

  it('updates and deletes investigations and projects, guarding the edge cases', () => {
    const registry = createRegistry();
    const inv = registry.createInvestigation('team', { title: 'Flaky deploys', createProjectIfMissing: true, projectName: 'Team' });
    expect(registry.getProject('team')?.name).toBe('Team');
    expect(() => registry.createInvestigation('missing', { title: 'x' })).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => registry.createProject({ id: 'team', name: 'Dup' })).toThrow(expect.objectContaining({ code: 'CONFLICT' }));

    const meta = registry.updateInvestigation('team', inv.meta.id, { title: 'Flaky deploys (CI)', status: 'resolved' });
    expect(meta).toMatchObject({ title: 'Flaky deploys (CI)', status: 'resolved' });
    expect(inv.meta).toBe(meta);
    expect(() => registry.updateInvestigation('team', inv.meta.id, { status: 'bogus' as never })).toThrow(WorkspaceError);
    expect(() => registry.updateInvestigation('team', inv.meta.id, {})).toThrow(WorkspaceError);
  });

  it('flags writes to an archived investigation without un-archiving it, and not on a read', async () => {
    const clock = manualClock();
    const registry = createRegistry({ now: clock.now });
    const inv = registry.createInvestigation(DEFAULT_PROJECT_ID, { id: 'old', title: 'Old' });
    inv.agent.addSymptom({ title: 'Auth p99 > 3s' });
    registry.updateInvestigation(DEFAULT_PROJECT_ID, 'old', { status: 'archived' });
    const snapshots: WorkspaceSnapshot[] = [];
    registry.subscribeWorkspaceChanges((s) => snapshots.push(s));
    const inSnapshot = (s: WorkspaceSnapshot) =>
      s.projects.find((p) => p.id === DEFAULT_PROJECT_ID)!.investigations.find((i) => i.id === 'old')!;

    registry.openInvestigation({ projectId: DEFAULT_PROJECT_ID, investigationId: 'old', actor: DB });
    inv.store.getGraph();
    registry.listInvestigations(DEFAULT_PROJECT_ID);
    expect(inv.meta.updatedWhileArchivedAt).toBeUndefined();

    clock.advance(5);
    inv.store.requestHuman('S1', 'Check the dashboard', undefined, { actor: DB });
    expect(inv.meta).toMatchObject({ status: 'archived', updatedWhileArchivedAt: clock.now() });
    await Promise.resolve();
    expect(inSnapshot(snapshots.at(-1)!)).toMatchObject({ status: 'archived', updatedWhileArchivedAt: clock.now() });

    // A rename keeps the flag; archiving again or restoring counts as having seen the writes.
    registry.updateInvestigation(DEFAULT_PROJECT_ID, 'old', { title: 'Older' });
    expect(inv.meta.updatedWhileArchivedAt).toBe(clock.now());
    registry.updateInvestigation(DEFAULT_PROJECT_ID, 'old', { status: 'archived' });
    expect(inv.meta.updatedWhileArchivedAt).toBeUndefined();

    inv.store.respondHuman('S1', { outcome: 'respond', text: 'Looks fine' }, { actor: APP });
    registry.updateInvestigation(DEFAULT_PROJECT_ID, 'old', { status: 'active' });
    inv.store.resolveHuman('S1', { actor: DB });
    expect(inv.meta).toMatchObject({ status: 'active' });
    expect(inv.meta.updatedWhileArchivedAt).toBeUndefined();
  });

  it('coalesces workspace change notifications per synchronous burst', async () => {
    const registry = createRegistry();
    const snapshots: WorkspaceSnapshot[] = [];
    const unsubscribe = registry.subscribeWorkspaceChanges((s) => snapshots.push(s));

    registry.getDefaultInvestigation().scenarioController!.runAll();
    await Promise.resolve();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.projects[0]!.investigations[0]!.nodeCount).toBeGreaterThan(0);

    registry.createProject({ name: 'New' });
    await Promise.resolve();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]!.projects.map((p) => p.id)).toContain('new');

    unsubscribe();
    registry.createProject({ name: 'Silent' });
    await Promise.resolve();
    expect(snapshots).toHaveLength(2);
  });

  it('tells the pages about the disk only when its status changes', async () => {
    const registry = createRegistry();
    const snapshots: WorkspaceSnapshot[] = [];
    registry.subscribeWorkspaceChanges((s) => snapshots.push(s));
    const low = { level: 'warning', freeBytes: 5, lostWrites: 0 } as const;

    registry.setDisk(low);
    await Promise.resolve();
    registry.setDisk({ ...low });
    await Promise.resolve();
    expect(snapshots.map((s) => s.disk)).toEqual([low]);

    registry.setDisk(undefined);
    await Promise.resolve();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).not.toHaveProperty('disk');
  });

  it('renames projects, guarding blank names and unknown projects, and notifies listeners', async () => {
    const clock = manualClock();
    const registry = createRegistry({ now: clock.now });
    const project = registry.createProject({ id: 'payments', name: 'Payments' });
    const snapshots: WorkspaceSnapshot[] = [];
    registry.subscribeWorkspaceChanges((s) => snapshots.push(s));
    clock.advance(5);

    const renamed = registry.updateProject('payments', { name: '  Billing  ' });
    expect(renamed).toMatchObject({ id: 'payments', name: 'Billing', createdAt: project.createdAt });
    expect(renamed.updatedAt > project.updatedAt).toBe(true);
    expect(registry.getProject('payments')?.name).toBe('Billing');
    await Promise.resolve();
    expect(snapshots.at(-1)!.projects.find((p) => p.id === 'payments')?.name).toBe('Billing');

    expect(registry.updateProject('payments', { description: 'Card flows' })).toMatchObject({
      name: 'Billing',
      description: 'Card flows',
    });

    for (const bad of ['', '   ']) {
      expect(() => registry.updateProject('payments', { name: bad })).toThrow(
        expect.objectContaining({ code: 'INVALID_INPUT' }) as unknown as Error,
      );
    }
    expect(() => registry.updateProject('payments', {})).toThrow(WorkspaceError);
    expect(() => registry.updateProject('missing', { name: 'x' })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }) as unknown as Error,
    );
    expect(registry.getProject('payments')?.name).toBe('Billing');
  });

  it('keeps labels trimmed and deduplicated across a reload, without counting them as progress', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const clock = manualClock();
    const first = new WorkspaceRegistry({ persistence, log: () => {}, now: clock.now });
    const inv = first.createInvestigation(first.createProject({ name: 'P' }).id, { title: 'T' });
    const { projectId, id, updatedAt } = inv.meta;
    clock.advance(5);
    expect(first.updateInvestigation(projectId, id, { labels: [' auth ', 'auth', '', 'flaky'] })).toMatchObject({ labels: ['auth', 'flaky'], updatedAt });
    await first.dispose();

    const second = createRegistry({ persistence });
    expect(second.requireInvestigation(projectId, id).meta.labels).toEqual(['auth', 'flaky']);
    second.updateInvestigation(projectId, id, { labels: [] });
    expect(second.requireInvestigation(projectId, id).meta).not.toHaveProperty('labels');
  });

  it('keeps a renamed project across a reload', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence, log: () => {} });
    first.updateProject(DEFAULT_PROJECT_ID, { name: 'Renamed demo' });
    await first.dispose();

    const second = createRegistry({ persistence });
    expect(second.getProject(DEFAULT_PROJECT_ID)?.name).toBe('Renamed demo');
  });

  it('watches and sends to no herdr server until the user turns one on, and keeps the choice across a reload', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence, log: () => {} });
    expect(first.getHerdrSettings()).toEqual({ watch: [], send: [] });
    // Sending to a herdr server also watches it.
    expect(first.setHerdrSettings({ watch: ['session:default', 'session:default'], send: ['machine:m1'] })).toEqual({
      watch: ['session:default', 'machine:m1'],
      send: ['machine:m1'],
    });
    await first.dispose();

    const second = createRegistry({ persistence });
    expect(second.getHerdrSettings()).toEqual({ watch: ['session:default', 'machine:m1'], send: ['machine:m1'] });
  });

  it('restores from MemoryWorkspacePersistence without touching disk', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence, log: () => {} });
    first.createInvestigation('demo', { id: 'mem', title: 'In memory' }).agent.addSymptom({ title: 'x' });
    await first.dispose();

    const second = createRegistry({ persistence });
    expect(second.getInvestigation('demo', 'mem')?.store.getNode('S1')?.title).toBe('x');
  });
});

describe('FileWorkspacePersistence', () => {
  it('resolves the data file from VERIGRAPH_DATA_DIR or the home directory', () => {
    expect(resolveDataFilePath({ VERIGRAPH_DATA_DIR: '/tmp/vg' })).toBe(path.join('/tmp/vg', 'state.json'));
    expect(resolveDataFilePath({})).toMatch(/[/\\]\.verigraph[/\\]state\.json$/);
  });

  it('round-trips projects, investigations, graphs, version, seq and actors through a fresh registry', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'nested', 'state.json');
    const clock = manualClock();

    const first = new WorkspaceRegistry({ persistence: new FileWorkspacePersistence({ filePath, log: () => {} }), now: clock.now, log: () => {} });
    const demo = first.getDefaultInvestigation();
    demo.scenarioController!.step();
    demo.scenarioController!.step();

    first.createProject({ id: 'payments', name: 'Payments', description: 'card flows' });
    const { runtime } = first.openInvestigation({ projectId: 'payments', investigationId: 'inc-1', title: 'Auth timeouts', actor: DB });
    const db = runtime.agent.withActor(DB);
    const app = runtime.agent.withActor(APP);
    db.addSymptom({ id: 'S1', title: 'Auth p99 > 3s', references: [{ title: 'Dashboard', url: 'https://grafana.example/d/auth' }] });
    db.addHypothesis({ id: 'H1', title: 'Issuer slow', links: [{ fromNodeId: 'S1', relation: 'suggests' }] });
    app.updateHypothesisStatus('H1', 'investigating');
    first.updateInvestigation('payments', 'inc-1', { status: 'resolved' });
    const expectedGraph = structuredClone(runtime.store.getGraph());
    const expectedSeq = runtime.store.seq;
    const demoGraph = structuredClone(demo.store.getGraph());
    const demoSeq = demo.store.seq;

    await first.dispose();

    // Atomic write: only the final file remains, no temp files.
    expect(readdirSync(path.dirname(filePath))).toEqual(['state.json']);
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    expect(raw).toMatchObject({ schemaVersion: 3, projects: [{ id: 'demo' }, { id: 'payments' }] });

    const second = createRegistry({ persistence: new FileWorkspacePersistence({ filePath, log: () => {} }) });
    expect(second.getProject('payments')).toMatchObject({ name: 'Payments', description: 'card flows' });

    const restored = second.getInvestigation('payments', 'inc-1')!;
    expect(restored.meta).toMatchObject({ title: 'Auth timeouts', status: 'resolved' });
    expect(restored.store.getGraph()).toEqual(expectedGraph);
    expect(restored.store.version).toBe(expectedGraph.version);
    expect(restored.store.seq).toBe(expectedSeq);
    expect(restored.store.getNode('S1')).toMatchObject({ createdBy: DB, updatedBy: DB });
    expect(restored.store.getNode('H1')).toMatchObject({ createdBy: DB, updatedBy: APP, status: 'investigating' });
    expect(restored.store.getEdge('S1-suggests-H1')?.createdBy).toEqual(DB);
    expect(restored.scenarioController).toBeUndefined();

    // seq resumes monotonically after the restart.
    const events: number[] = [];
    restored.store.subscribe((e) => events.push(e.seq));
    restored.agent.addEvidence({ title: 'Issuer status page green', evaluations: [{ targetId: 'H1', relation: 'refutes' }] });
    expect(events).toEqual([expectedSeq + 1, expectedSeq + 2]);

    // The demo keeps its scenario controller and playback position.
    const restoredDemo = second.getDefaultInvestigation();
    expect(restoredDemo.scenarioController).toBeDefined();
    expect(restoredDemo.store.getGraph()).toEqual(demoGraph);
    expect(restoredDemo.store.seq).toBe(demoSeq);
    expect(restoredDemo.scenarioController!.getProgress().completed).toBe(2);
    expect(restoredDemo.scenarioController!.runAll()).toHaveLength(INC_4127_STEPS.length - 2);
  });

  it('coalesces scheduled saves and writes them on flush', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    const persistence = new FileWorkspacePersistence({ filePath, debounceMs: 10_000, log: () => {} });
    const registry = createRegistry({ persistence });
    registry.createProject({ id: 'p1', name: 'P1' });
    registry.createProject({ id: 'p2', name: 'P2' });
    expect(readdirSync(dir)).toEqual([]);

    await persistence.flush();
    const saved = persistence.load();
    expect(saved?.projects.map((p) => p.id)).toEqual(['demo', 'p1', 'p2']);
  });

  it('returns null for a missing, corrupt or malformed file instead of throwing', () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    const logs: string[] = [];
    const persistence = new FileWorkspacePersistence({ filePath, log: (m) => logs.push(m) });

    expect(persistence.load()).toBeNull();
    expect(logs).toEqual([]);

    writeFileSync(filePath, '{ not json');
    expect(persistence.load()).toBeNull();
    writeFileSync(filePath, JSON.stringify({ schemaVersion: 99, savedAt: 'x', projects: [], investigations: [] }));
    expect(persistence.load()).toBeNull();
    writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 3, savedAt: 'x', projects: [{ id: '../evil', name: 'x', createdAt: 'x', updatedAt: 'x' }], investigations: [] }),
    );
    expect(persistence.load()).toBeNull();
    expect(logs).toHaveLength(3);

    // Each unusable file was moved aside as it was, not left for the next save to overwrite.
    const backups = readdirSync(dir).filter((f) => f.startsWith('state.json.unusable-'));
    expect(backups).toHaveLength(3);
    expect(backups.map((f) => readFileSync(path.join(dir, f), 'utf8'))).toContain('{ not json');

    // A registry over an unusable file falls back to the seeded demo.
    const registry = createRegistry({ persistence });
    expect(registry.getDefaultInvestigation().meta.id).toBe('inc-4127');
  });

  it('does not save over a file it could not read', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    writeFileSync(filePath, 'precious');
    chmodSync(filePath, 0o000);
    cleanups.push(() => chmodSync(filePath, 0o600));
    const logs: string[] = [];

    const registry = createRegistry({ persistence: new FileWorkspacePersistence({ filePath, log: (m) => logs.push(m) }) });
    expect(registry.getDefaultInvestigation().meta.id).toBe('inc-4127');
    registry.createInvestigation('demo', { title: 'New work' });
    await registry.dispose();

    chmodSync(filePath, 0o600);
    expect(readFileSync(filePath, 'utf8')).toBe('precious');
    expect(logs.join('\n')).toMatch(/not saving/);
  });

  it('keeps a file from a newer schema version instead of overwriting it with the demo', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    const newer = JSON.stringify({ schemaVersion: 99, savedAt: 'x', projects: [], investigations: [], future: true });
    writeFileSync(filePath, newer);

    const registry = createRegistry({ persistence: new FileWorkspacePersistence({ filePath, log: () => {} }) });
    expect(registry.getDefaultInvestigation().meta.id).toBe('inc-4127');
    await registry.dispose();

    const backups = readdirSync(dir).filter((f) => f.startsWith('state.json.unusable-'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(path.join(dir, backups[0]!), 'utf8')).toBe(newer);
  });

  it('keeps an investigation whose graph fails validation instead of dropping it on the next save', async () => {
    const dir = tempDir();
    const filePath = path.join(dir, 'state.json');
    const persistence = new FileWorkspacePersistence({ filePath, log: () => {} });
    const now = '2026-11-30T10:00:00.000Z';
    const broken = {
      meta: { id: 'broken', projectId: 'p', title: 'Broken', status: 'active', createdAt: now, updatedAt: now },
      graph: {
        nodes: {},
        edges: { e1: { id: 'e1', source: 'A', target: 'B', relation: 'suggests', createdAt: now } },
        memos: {},
        version: 3,
      },
      seq: 3,
    };
    persistence.saveSync({
      schemaVersion: 3,
      savedAt: now,
      projects: [{ id: 'p', name: 'P', createdAt: now, updatedAt: now }],
      investigations: [broken as never],
    });

    const logs: string[] = [];
    const registry = new WorkspaceRegistry({ persistence, log: (m) => logs.push(m) });
    expect(registry.getInvestigation('p', 'broken')).toBeUndefined();
    expect(logs.join('\n')).toMatch(/could not restore p\/broken/);
    registry.createInvestigation('p', { title: 'Fresh' });
    await registry.dispose();

    expect(persistence.load()?.investigations.map((i) => i.meta.id).sort()).toEqual(['broken', 'fresh']);
  });
});
