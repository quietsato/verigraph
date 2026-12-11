import { expect, it, onTestFinished, vi } from 'vitest';
import type { GraphNode } from '../../src/domain/types.ts';
import { HUMAN_ACTOR } from '../../src/domain/workspace.ts';
import type { DraftStore, Line } from '../answerDrafter.ts';
import { MemoryEventLog } from '../eventLog.ts';
import { countMetric, createLoopInspector, evaluate, parseDeclaration, type Declaration } from '../loopInspector.ts';
import type { RunClaude } from '../presetExtractor.ts';
import { localeOf } from '../inspectionText.ts';
import { collectScenes, contextOf, openInspectionInvestigation, revealInspection } from '../loopInspection.ts';
import { BETA_ENFORCE_CODES } from '../graphInvariants.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

const NOW = '2026-03-20T12:00:00.000Z';
const since = (at: string, viewed: number): Line => ({ type: 'since', projectId: 'p', investigationId: 'i', at, updated: 2, viewed });
const days = (n: number, viewed: number, from = 19) => Array.from({ length: n }, (_, i) => since(`2026-03-${String(from - i).padStart(2, '0')}T09:00:00.000Z`, viewed));
const reasons = (lines: Line[], declarations: Declaration[] = []) => evaluate(lines, declarations, 'p', NOW).map((t) => t.reason);

it('fires a metric nobody declared when it had enough chances and was never used, or is used less than before', () => {
  expect(reasons(days(4, 0))).toEqual([]);
  expect(reasons(days(5, 0))).toEqual(['unused']);
  expect(reasons(days(5, 2))).toEqual([]);
  // Used every time in the week before, three times out of five in this one.
  expect(reasons([...days(5, 2, 12), ...days(3, 2), ...days(2, 0, 16)])).toEqual(['declined']);
  // Opening one of the two changed nodes is not looking at the change; opening the list of all changes is.
  expect(reasons(days(5, 1))).toEqual(['unused']);
  expect(reasons(days(5, 0).map((l) => ({ ...l, list: true })))).toEqual([]);
  // Another project's records do not count.
  expect(reasons(days(5, 0).map((l) => ({ ...l, projectId: 'q' })))).toEqual([]);
});

it('counts each form opened from the overview as a chance and each investigation it creates as a use', () => {
  const ui = (variant: 'new-investigation' | 'node-history', action: 'open' | 'use'): Line => ({ type: 'ui', projectId: 'p', investigationId: 'i', at: '2026-03-19T09:00:00.000Z', variant, action });
  const lines = [ui('new-investigation', 'open'), ui('new-investigation', 'use'), ui('new-investigation', 'open'), ui('node-history', 'open')];
  expect(countMetric('new-investigation', lines, 'p', '2026-03-01', NOW)).toEqual({ opportunities: 2, uses: 1 });
});

it('fires a declared change on its count or its date, and leaves its metric alone otherwise', () => {
  const declared = (opportunities: number, deadline: string): Declaration => ({ investigationId: 'i', nodeId: 'H2', metric: 'since-review', opportunities, deadline, since: '2026-03-15T00:00:00.000Z', subject: 'What the change is for' });
  expect(evaluate(days(5, 0), [declared(5, '2026-04-01')], 'p', NOW)).toEqual([{ key: 'i/H2', metric: 'since-review', reason: 'due-count', opportunities: 5, uses: 0, target: 'p/i/H2' }]);
  expect(reasons(days(5, 0), [declared(10, '2026-03-20')])).toEqual(['due-date']);
  // Not due yet: the unused metric stays quiet, since the declaration says when to look.
  expect(reasons(days(5, 0), [declared(10, '2026-04-01')])).toEqual([]);
  // Chances before the declaration are not counted toward it.
  expect(reasons(days(5, 0), [{ ...declared(5, '2026-04-01'), since: '2026-03-18T00:00:00.000Z' }])).toEqual([]);
});

it('reads a declaration only from an open hypothesis that names a known metric', () => {
  const node = (patch: object) => ({ id: 'H2', kind: 'hypothesis', status: 'pending', title: 't', createdAt: NOW, updatedAt: NOW, detail: 'Why.\n\ninspect: since-review 10 2026-12-23\n', ...patch }) as unknown as GraphNode;
  expect(parseDeclaration('i', node({}))).toEqual({ investigationId: 'i', nodeId: 'H2', metric: 'since-review', opportunities: 10, deadline: '2026-12-23', since: NOW, subject: 't\n\nWhy.\n\ninspect: since-review 10 2026-12-23\n' });
  expect(parseDeclaration('i', node({ status: 'validated' }))).toBeUndefined();
  expect(parseDeclaration('i', node({ kind: 'evidence' }))).toBeUndefined();
  expect(parseDeclaration('i', node({ detail: 'inspect: unknown-metric 10 2026-12-23' }))).toBeUndefined();
  expect(parseDeclaration('i', node({ detail: 'We will inspect: since-review 10 2026-12-23' }))).toBeUndefined();
});

it('counts only after the user did something, and records the same trigger once a week', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const lines: Line[] = [];
  const store: DraftStore = { read: () => lines, append: (line) => void lines.push(line) };
  let now = NOW;
  const inspector = createLoopInspector({ registry, store, now: () => now });
  const runs = () => lines.filter((l) => l.type === 'inspect');

  await inspector.inspect(projectId);
  expect(runs()).toEqual([]);

  lines.push(...days(5, 0).map((l) => ({ ...l, projectId })));
  await inspector.inspect(projectId);
  expect(runs()).toHaveLength(1);
  expect(runs()[0]).toMatchObject({ projectId, at: NOW, triggers: [{ key: 'since-review:unused', opportunities: 5, uses: 0 }] });

  // Nothing new from the user: the next hour does not even count.
  now = '2026-03-20T13:00:00.000Z';
  await inspector.inspect(projectId);
  expect(runs()).toHaveLength(1);

  // The user is back, the feature still unused: the run is recorded, the trigger is not repeated.
  lines.push({ ...since('2026-03-20T13:30:00.000Z', 0), projectId });
  now = '2026-03-20T14:00:00.000Z';
  await inspector.inspect(projectId);
  expect(runs()).toHaveLength(2);
  expect(runs()[1]).toMatchObject({ triggers: [] });
});

it('asks claude nothing while the drafts file cannot be written, since the run that guards against repeats is not recorded', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const read = registry.createInvestigation(projectId, { title: 'Checkout latency' });
  const lines: Line[] = days(5, 0).map((l) => ({ ...l, projectId, investigationId: read.meta.id }));
  const store: DraftStore = { read: () => lines, append: () => false };
  const run = vi.fn<RunClaude>();
  await createLoopInspector({ registry, store, run, now: () => NOW }).inspect(projectId);
  expect(run).not.toHaveBeenCalled();
});

it('has claude inspect what became due, and asks the user in a new investigation without saying what claude concluded', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const read = registry.createInvestigation(projectId, { title: 'Checkout latency' });
  // Only a journey in use that names the metric is passed on, by its title.
  registry.setJourneys(projectId, [{ title: 'Check what "changed"', body: 'BODY', metrics: ['since-review'] }, { title: 'Other', body: '', metrics: ['draft-match'] }, { title: 'Retired', body: '', archived: true, metrics: ['since-review'] }], 'human');
  const lines: Line[] = days(5, 0).map((l) => ({ ...l, projectId, investigationId: read.meta.id }));
  const store: DraftStore = { read: () => lines, append: (line) => void lines.push(line) };
  const prompts: string[] = [];
  let verdict = 'remove';
  const run: RunClaude = async (prompt, _schema, onUsage) => {
    prompts.push(prompt);
    onUsage?.({ tokens: 1200, costUsd: 0.01 });
    return { labels: [{ sceneId: 'S1', label: 'unused' }, { sceneId: 'S9', label: 'unused' }, { sceneId: 'S2', label: 'bogus' }], verdict, reason: 'SECRET-REASON' };
  };
  let now = NOW;
  const inspector = createLoopInspector({ registry, store, run, now: () => now });
  const inspections = () => lines.filter((l) => l.type === 'inspection');

  await inspector.inspect(projectId);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('"id":"S5"');
  expect(prompts[0]).toContain('In \\"Checkout latency\\", the user marked 2 changed nodes as seen after opening 0 of them.');
  expect(prompts[0]).toContain('Journeys:\n{"title":"Check what \\"changed\\""}\n');
  expect(prompts[0]).not.toMatch(/Other|Retired|BODY/);
  // Ids and labels claude made up are dropped.
  expect(inspections()).toMatchObject([{ key: 'since-review:unused', verdict: 'remove', reason: 'SECRET-REASON', scenes: [{ id: 'S1', label: 'unused' }], journeys: 1 }]);
  expect(lines).toContainEqual({ type: 'usage', projectId, at: NOW, by: 'inspect', tokens: 1200, costUsd: 0.01 });

  const opened = (inspections()[0] as { investigationId: string }).investigationId;
  const graph = registry.getInvestigation(projectId, opened)!.store.getGraph();
  const nodes = Object.values(graph.nodes);
  expect(nodes.map((n) => n.kind).sort()).toEqual(['evidence', 'hypothesis', 'next_action', 'objective']);
  const action = nodes.find((n) => n.kind === 'next_action')!;
  expect(action.awaitingHuman).toMatchObject({ options: ['Keep', 'Fix', 'Remove'] });
  expect(nodes.find((n) => n.kind === 'evidence')!.detail).toContain('| Chances up to inspection | 5 |');
  expect(nodes.find((n) => n.kind === 'evidence')!.detail).toContain('## Journeys served\n\n> Check what "changed"\n');
  expect(JSON.stringify(graph)).not.toMatch(/\bJ1\b/);
  // The user chooses before seeing the verdict: nothing in the graph gives it away.
  expect(JSON.stringify(graph)).not.toMatch(/SECRET-REASON|"unused"|"label":"(kept|reverted|redone)"/);

  // While the user has yet to choose, the same thing is not inspected again, however long it takes.
  lines.push(...days(5, 0, 29).map((l) => ({ ...l, projectId, investigationId: read.meta.id })));
  now = '2026-03-30T12:00:00.000Z';
  await inspector.inspect(projectId);
  expect(prompts).toHaveLength(1);
});

it('opens nothing when claude says to keep the feature, and tries a failed inspection again a day later', async () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const before = registry.listInvestigations(projectId).length;
  const lines: Line[] = days(5, 0).map((l) => ({ ...l, projectId }));
  const store: DraftStore = { read: () => lines, append: (line) => void lines.push(line) };
  let fail = true;
  let calls = 0;
  const run: RunClaude = async () => {
    calls += 1;
    if (fail) throw new Error('claude timed out');
    return { labels: [], verdict: 'keep', reason: 'fine' };
  };
  let now = NOW;
  const inspector = createLoopInspector({ registry, store, run, now: () => now });
  const again = (at: string) => {
    now = at;
    lines.push({ ...since(new Date(Date.parse(at) - 60_000).toISOString(), 0), projectId });
    return inspector.inspect(projectId);
  };

  await inspector.inspect(projectId);
  expect(lines.at(-1)).toMatchObject({ type: 'inspection', error: 'claude timed out' });
  await again('2026-03-20T14:00:00.000Z');
  expect(calls).toBe(1);

  fail = false;
  await again('2026-03-21T13:00:00.000Z');
  expect(calls).toBe(2);
  expect(lines.at(-1)).toMatchObject({ type: 'inspection', verdict: 'keep' });
  expect(registry.listInvestigations(projectId)).toHaveLength(before);
  await again('2026-03-22T14:00:00.000Z');
  expect(calls).toBe(2);
});

it('shows each overview form as a scene, used when an investigation was created before the next form opened', () => {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const ui = (at: string, action: 'open' | 'use'): Line => ({ type: 'ui', projectId, investigationId: 'i', at, variant: 'new-investigation', action });
  const lines = [ui('2026-03-19T09:00:00.000Z', 'open'), ui('2026-03-19T09:01:00.000Z', 'open'), ui('2026-03-19T09:02:00.000Z', 'use'), ui('2026-03-19T09:03:00.000Z', 'open')];
  const scenes = collectScenes('new-investigation', { registry, lines, projectId, from: '2026-03-01', to: NOW });
  expect(scenes.map((s) => s.used)).toEqual([false, true, false]);
});

/** A project with five unused chances, an inspector whose claude says `verdict`, and the investigation it opened. */
async function inspected(verdict: string) {
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const lines: Line[] = days(5, 0).map((l) => ({ ...l, projectId }));
  const store: DraftStore = { read: () => lines, append: (line) => void lines.push(line) };
  const inspector = createLoopInspector({ registry, store, run: async () => ({ labels: [{ sceneId: 'S1', label: 'unused' }], verdict, reason: 'SECRET-REASON' }), now: () => NOW });
  await inspector.inspect(projectId);
  const line = lines.find((l) => l.type === 'inspection') as { investigationId?: string; nodeId?: string };
  const runtime = line.investigationId ? registry.getInvestigation(projectId, line.investigationId)! : undefined;
  const answer = (input: object, draft = false) => runtime!.store.respondHuman(line.nodeId!, input as never, { actor: HUMAN_ACTOR, draft });
  const action = () => runtime!.store.getNode(line.nodeId!)!;
  const outcomes = () => lines.filter((l) => l.type === 'inspection-outcome');
  return { registry, projectId, lines, inspector, runtime, answer, action, outcomes, summary: () => registry.getInvestigationSummary(projectId, line.investigationId!) };
}

it('opens no investigation when claude says there were no chances yet', async () => {
  const { runtime, lines } = await inspected('extend');
  expect(runtime).toBeUndefined();
  expect(lines.at(-1)).toMatchObject({ type: 'inspection', verdict: 'extend' });
});

it('shows the verdict once the user answered, and hands over when they chose the same', async () => {
  const { inspector, projectId, runtime, answer, action, outcomes, summary } = await inspected('fix');
  expect(summary().stewardOptOut).toBe(true);

  // A draft can still be taken back: nothing is shown for it.
  answer({ outcome: 'respond', option: 'Fix' }, true);
  inspector.reveal(projectId);
  expect(runtime!.store.getNode('E-verdict')).toBeUndefined();

  answer({ outcome: 'respond', option: 'Fix', text: 'The diff is too easy to miss.' });
  inspector.reveal(projectId);
  expect(runtime!.store.getNode('E-verdict')).toMatchObject({ title: 'Inspector verdict: fix', summary: 'SECRET-REASON' });
  expect(action().awaitingHuman).toBeUndefined();
  expect(action().awaitingAgent?.ask).toContain('The user chose Fix. They wrote: "The diff is too easy to miss.".');
  expect(outcomes()).toMatchObject([{ verdict: 'fix', first: 'fix', final: 'fix' }]);
  expect(summary().stewardOptOut).toBeFalsy();

  // Revealing again changes nothing.
  inspector.reveal(projectId);
  expect(outcomes()).toHaveLength(1);
});

it('asks once more when the user and the inspector differ, and closes the investigation on a final Keep', async () => {
  const { inspector, projectId, runtime, answer, action, outcomes, summary } = await inspected('remove');
  answer({ outcome: 'respond', option: 'Keep' });
  inspector.reveal(projectId);
  expect(runtime!.store.getNode('E-verdict')).toBeDefined();
  expect(action().awaitingHuman).toMatchObject({ options: ['Keep', 'Fix', 'Remove'] });
  expect(action().awaitingHuman!.ask).toContain('You chose "Keep". The inspector\'s verdict was "remove"');
  expect(action().awaitingHuman!.response).toBeUndefined();
  expect(outcomes()).toMatchObject([{ first: 'keep' }]);
  expect(outcomes()[0]).not.toHaveProperty('final');

  // Still waiting for the final choice: nothing more is recorded.
  inspector.reveal(projectId);
  expect(outcomes()).toHaveLength(1);

  answer({ outcome: 'respond', option: 'Keep' });
  inspector.reveal(projectId);
  expect(outcomes().at(-1)).toMatchObject({ first: 'keep', final: 'keep', verdict: 'remove' });
  expect(action()).toMatchObject({ status: 'finished' });
  expect(action().awaitingHuman).toBeUndefined();
  expect(summary().status).toBe('resolved');
});

it('closes an inspection as unanswered when its question went away or was declined', async () => {
  const dismissed = await inspected('fix');
  dismissed.runtime!.store.resolveHuman(dismissed.action().id, { actor: HUMAN_ACTOR });
  dismissed.inspector.reveal(dismissed.projectId);
  expect(dismissed.outcomes()).toMatchObject([{ final: 'unanswered' }]);
  expect(dismissed.summary().status).toBe('resolved');
  expect(dismissed.runtime!.store.getNode('E-verdict')).toBeUndefined();

  const declined = await inspected('fix');
  declined.answer({ outcome: 'decline' });
  declined.inspector.reveal(declined.projectId);
  expect(declined.outcomes()).toMatchObject([{ final: 'unanswered' }]);
  expect(declined.summary().status).toBe('resolved');
});

it('writes the investigation in Japanese for a user who writes Japanese, names the feature, and says what each choice leads to', () => {
  expect(localeOf(['ok', 'このままでよい'])).toBe('ja');
  expect(localeOf(['ok', 'LGTM', '確認'])).toBe('en');
  expect(localeOf([])).toBe('en');

  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const { id: projectId } = registry.createProject({ name: 'P' });
  const trigger = { key: 'i/H2', metric: 'since-review', reason: 'due-count', opportunities: 5, uses: 1, target: 'p/i/H2' } as const;
  const scenes = [{ id: 'S1', at: NOW, used: false, text: '場面' }];
  const open = (locale: 'en' | 'ja') => {
    const opened = openInspectionInvestigation(registry, projectId, 'since-review', trigger, scenes, [], { locale, name: `  差分で\n分かる ${'長'.repeat(200)}` });
    const runtime = registry.getInvestigation(projectId, opened.investigationId)!;
    return { ...opened, runtime, action: () => runtime.store.getNode(opened.nodeId)! };
  };

  const ja = open('ja');
  expect(registry.getInvestigationSummary(projectId, ja.investigationId).title).toBe('検査: 変更の確認');
  const ask = ja.action().awaitingHuman!;
  expect(ask.options).toEqual(['残す', '直す', '外す']);
  // The feature goes by its declaring node's title, on one line and cut short.
  expect(ask.ask).toContain('「差分で 分かる 長');
  expect(ask.ask).toContain('使える場面 5 回のうち、使われたのは 1 回です');
  expect(ask.ask).toContain('- 直す: エージェントが直し方の案を出し、承認を得てから変更します。');
  expect(ask.ask.length).toBeLessThanOrEqual(600);
  expect(JSON.stringify(ja.runtime.store.getGraph())).not.toMatch(/Keep|Chances up to inspection|Scenes/);

  // What follows the answer stays in the language of the question.
  ja.runtime.store.respondHuman(ja.nodeId, { outcome: 'respond', option: '直す' } as never, { actor: HUMAN_ACTOR });
  expect(revealInspection(registry, projectId, { ...ja, verdict: 'remove', reason: 'R', scenes: [{ id: 'S1', label: 'unused' }] }, 'p/i/H2')).toEqual({ first: 'fix' });
  expect(ja.runtime.store.getNode('E-verdict')).toMatchObject({ title: '検査役の判定: 外す', detail: expect.stringContaining('| S1 | 使われなかった |') });
  expect(ja.action().awaitingHuman).toMatchObject({ options: ['残す', '直す', '外す'], ask: expect.stringContaining('先ほどは「直す」を選びましたが、検査役の判定は「外す」でした。') });
  ja.runtime.store.respondHuman(ja.nodeId, { outcome: 'respond', option: '直す' } as never, { actor: HUMAN_ACTOR });
  expect(revealInspection(registry, projectId, { ...ja, verdict: 'remove' }, 'p/i/H2')).toEqual({ final: 'fix' });
  expect(ja.action().awaitingAgent?.ask).toContain('ユーザーは「直す」を選びました。');

  // The English one says the same things.
  const en = open('en').action().awaitingHuman!;
  expect(en.options).toEqual(['Keep', 'Fix', 'Remove']);
  expect(en.ask).toContain('- Fix: an agent proposes how to fix it and asks for your approval before changing anything.');
  expect(en.ask.length).toBeLessThanOrEqual(600);
});

it('checks its own writes against the rules the Beta switch turns on, unless the environment names them', () => {
  onTestFinished(() => void vi.unstubAllEnvs());
  vi.stubEnv('VERIGRAPH_INVARIANTS_ENFORCE_CODES', undefined);
  const registry = new WorkspaceRegistry({ eventLog: new MemoryEventLog() });
  const runtime = registry.createInvestigation(registry.createProject({ name: 'P' }).id, { title: 'inspection' });
  expect(contextOf(registry, runtime).invariantEnforceCodes).toBe(BETA_ENFORCE_CODES);
  registry.setInvariantsBeta(false);
  expect(contextOf(registry, runtime).invariantEnforceCodes).toBeUndefined();
  registry.setInvariantsBeta(true);
  vi.stubEnv('VERIGRAPH_INVARIANTS_ENFORCE_CODES', 'DAG_CYCLE_DETECTED');
  expect(contextOf(registry, runtime).invariantEnforceCodes).toBeUndefined();
});
