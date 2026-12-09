import { describe, expect, it, vi } from 'vitest';
import { MemoryWorkspacePersistence } from '../persistence.ts';
import { createPresetExtractor } from '../presetExtractor.ts';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';

function setup() {
  const registry = new WorkspaceRegistry();
  registry.openInvestigation({ projectId: 'vg', investigationId: 'inv', title: 'UI' });
  registry.createPreset({ text: 'Reply to each review comment', when: 'reviews', projects: ['vg'] });
  registry.createPreset({ text: 'Answer every review comment', when: 'reviews', projects: [] });
  registry.createPreset({ text: 'Keep logs short', projects: ['vg'] });
  registry.createPreset({ text: 'Only for another project', projects: ['other'] });
  return registry;
}

describe('preset review', () => {
  it('shows claude only the enabled presets that reach the project and keeps proposals about them', async () => {
    const registry = setup();
    const run = vi.fn(async (_prompt: string, _schema?: object) => ({
      reviews: [
        { kind: 'merge', presetIds: ['P1', 'P2'], text: 'Reply to every review comment', condition: 'reviews', rationale: 'same' },
        { kind: 'disable', presetIds: ['P4'], rationale: 'not shown, so dropped' },
        { kind: 'narrow', presetIds: ['P3'], text: '', rationale: 'no text, so dropped' },
        { kind: 'merge', presetIds: ['P3'], text: 'x', rationale: 'one preset, so dropped' },
      ],
    }));
    const extractor = createPresetExtractor({ registry, run, now: () => '2026-12-06T00:00:00Z' });

    expect(await extractor.review('vg')).toEqual({ ranAt: '2026-12-06T00:00:00Z', reviewed: 3, proposed: 1 });
    expect(run.mock.calls[0]![0]).toContain('"id":"P3"');
    expect(run.mock.calls[0]![0]).not.toContain('P4');
    expect(run.mock.calls[0]![0]).toContain('"condition":"reviews"');
    expect(registry.listReviews()).toMatchObject([{ id: 'R1', projectId: 'vg', kind: 'merge', presetIds: ['P1', 'P2'], when: 'reviews' }]);
  });

  it('changes no preset until the user adopts, and a merge turns the sources off instead of deleting them', () => {
    const registry = setup();
    registry.replaceReviews('vg', [{ kind: 'merge', presetIds: ['P1', 'P2'], text: 'Reply to every review comment', when: 'reviews' }]);
    expect(registry.listPresets().every((p) => p.enabled)).toBe(true);

    const changed = registry.adoptReview('R1');
    // P2 reached every project, so the merged preset does too.
    expect(changed[0]).toMatchObject({ id: 'P5', text: 'Reply to every review comment', projects: [] });
    expect(registry.listPresets().filter((p) => !p.enabled).map((p) => p.id)).toEqual(['P1', 'P2']);
    expect(registry.listReviews()).toEqual([]);
  });

  it('rewrites the first preset for conflict and narrow, and turns presets off for disable', () => {
    const registry = setup();
    registry.replaceReviews('vg', [
      { kind: 'narrow', presetIds: ['P3'], text: 'Keep logs under 20 lines', when: 'when quoting logs' },
      { kind: 'disable', presetIds: ['P2'] },
    ]);
    registry.adoptReview('R1');
    registry.adoptReview('R2');
    const byId = Object.fromEntries(registry.listPresets().map((p) => [p.id, p]));
    expect(byId.P3).toMatchObject({ text: 'Keep logs under 20 lines', when: 'when quoting logs', enabled: true });
    expect(byId.P2!.enabled).toBe(false);
  });

  it('drops other pending proposals about the presets an adopted one changed', () => {
    const registry = setup();
    registry.replaceReviews('vg', [
      { kind: 'disable', presetIds: ['P1'] },
      { kind: 'narrow', presetIds: ['P1'], text: 'x', when: 'y' },
      { kind: 'disable', presetIds: ['P3'] },
    ]);
    registry.adoptReview('R1');
    expect(registry.listReviews().map((r) => r.id)).toEqual(['R3']);
  });

  it('refuses a proposal whose preset was deleted since the review', () => {
    const registry = setup();
    registry.replaceReviews('vg', [{ kind: 'disable', presetIds: ['P3'] }]);
    registry.updatePreset('P3', { archived: true });
    registry.deletePreset('P3');
    expect(() => registry.adoptReview('R1')).toThrow(/no longer exists/);
  });

  it('refuses a proposal whose preset was archived since the review, and drops new ones about archived presets', () => {
    const registry = setup();
    registry.replaceReviews('vg', [{ kind: 'disable', presetIds: ['P3'] }]);
    registry.updatePreset('P3', { archived: true });
    expect(() => registry.adoptReview('R1')).toThrow(/archived/);
    expect(registry.replaceReviews('vg', [{ kind: 'disable', presetIds: ['P3'] }])).toBe(0);
  });

  it('never proposes a rejected change again, across a restart', async () => {
    const persistence = new MemoryWorkspacePersistence();
    const first = new WorkspaceRegistry({ persistence });
    first.createPreset({ text: 'a' });
    first.createPreset({ text: 'b' });
    first.replaceReviews('vg', [{ kind: 'merge', presetIds: ['P1', 'P2'], text: 'ab' }]);
    first.rejectReview('R1');
    await first.dispose();

    const second = new WorkspaceRegistry({ persistence });
    expect(second.replaceReviews('vg', [{ kind: 'merge', presetIds: ['P2', 'P1'], text: 'ab again' }])).toBe(0);
    expect(second.replaceReviews('vg', [{ kind: 'disable', presetIds: ['P1'] }])).toBe(1);
    expect(second.listReviews()[0]!.id).toBe('R2');
    await second.dispose();
  });
});

describe('POST /api/preset-reviews', () => {
  it('runs a review for one project and adopts or rejects its proposals', async () => {
    const { createScenarioServer } = await import('../scenarioServer.ts');
    const { listen } = await import('./sseTestClient.ts');
    const run = vi.fn(async () => ({
      reviews: [
        { kind: 'disable', presetIds: ['P1'], rationale: 'covered by P2' },
        { kind: 'narrow', presetIds: ['P2'], text: 'b', condition: 'w', rationale: 'too broad' },
      ],
    }));
    const server = createScenarioServer({ intervalMs: 100, extractPresets: (registry) => createPresetExtractor({ registry, run, intervalHours: 0 }) });
    const http = await listen((req, res) => server.middleware(req, res, () => res.writeHead(404).end()));
    const post = (path: string, body: unknown = {}) =>
      fetch(`${http.baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      await post('/api/presets', { text: 'a', projects: ['demo'] });
      await post('/api/presets', { text: 'b' });
      const res = await post('/api/preset-reviews/run', { projectId: 'demo' });
      expect(((await res.json()) as { run: unknown }).run).toMatchObject({ reviewed: 2, proposed: 2 });
      expect((await post('/api/preset-reviews/run', { projectId: 'nope' })).status).toBe(404);

      const listed = (await (await fetch(`${http.baseUrl}/api/presets`)).json()) as { reviews: { id: string }[] };
      expect(listed.reviews.map((r) => r.id)).toEqual(['R1', 'R2']);

      const adopted = (await (await post('/api/preset-reviews/R1/adopt')).json()) as { presets: { id: string; enabled: boolean }[] };
      expect(adopted.presets).toMatchObject([{ id: 'P1', enabled: false }]);
      expect((await post('/api/preset-reviews/R2/reject')).status).toBe(200);
      expect((await post('/api/preset-reviews/R2/adopt')).status).toBe(404);
    } finally {
      await server.dispose();
      await http.close();
    }
  });
});
