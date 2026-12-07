import { describe, expect, it } from 'vitest';
import { fillTemplate, matchPrTask, parsePrInput, promptVars, quickTaskVars, type QuickTask } from '../quickTasks.ts';

const task = (id: string, patch: Partial<QuickTask> = {}): QuickTask => ({
  id, name: id, input: 'pr', repo: 'example/shop', prompt: 'p', title: 't', projectId: 'demo',
  target: 'session:default', cwd: '/repos/shop', worktree: true, enabled: true, launches: 0, ...patch,
});

describe('quick tasks', () => {
  it('reads a pull request link or a bare number, and nothing else', () => {
    expect(parsePrInput(' https://github.com/Example/Shop/pull/44/files ')).toEqual({ repo: 'example/shop', number: 44 });
    expect(parsePrInput('#44')).toEqual({ number: 44 });
    expect(parsePrInput('44')).toEqual({ number: 44 });
    expect(parsePrInput('https://github.com/example/shop/issues/44')).toBeNull();
    expect(parsePrInput('https://example.test/example/shop/pull/44')).toBeNull();
    expect(parsePrInput('review 44')).toBeNull();
  });

  it('starts the enabled task of the repository, and takes a bare number only when one task could mean it', () => {
    const shop = task('shop');
    const docs = task('docs', { repo: 'example/docs' });
    const tasks = [shop, docs, task('off', { enabled: false }), task('daily', { input: 'none', repo: '' })];
    expect(matchPrTask(tasks, { repo: 'example/shop', number: 1 })).toEqual({ task: shop, repo: 'example/shop' });
    expect(matchPrTask(tasks, { repo: 'example/other', number: 1 })).toEqual({ error: 'none' });
    expect(matchPrTask(tasks, { number: 1 })).toEqual({ error: 'ambiguous' });
    expect(matchPrTask([shop], { number: 1 })).toEqual({ task: shop, repo: 'example/shop' });
  });

  it('fills the names it knows and leaves a mistyped one visible', () => {
    const vars = quickTaskVars(new Date(2026, 11, 8), { repo: 'example/shop', number: 44, title: 'Cap retries' });
    expect(fillTemplate('Review #{{pr.number}} {{ pr.title }} {{pr.titel}}', vars)).toBe('Review #44 Cap retries {{pr.titel}}');
    expect(fillTemplate('{{pr.url}} on {{date}}', vars)).toBe('https://github.com/example/shop/pull/44 on 12/08');
    expect(fillTemplate('Schedule {{date}}', quickTaskVars(new Date(2026, 0, 5)))).toBe('Schedule 01/05');
  });

  it('flattens and shortens a pull request title, and keeps it out of the request the agent reads', () => {
    const vars = quickTaskVars(new Date(2026, 11, 8), { repo: 'example/shop', number: 44, title: `Cap\nretries\u0007 \u202e${'x'.repeat(200)}` });
    expect(vars['pr.title']).toBe(`Cap retries ${'x'.repeat(108)}`);
    expect(fillTemplate('Review {{pr.url}}: {{pr.title}}', promptVars(vars))).toBe('Review https://github.com/example/shop/pull/44: {{pr.title}}');
  });
});
