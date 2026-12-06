import { describe, expect, it, vi } from 'vitest';
import { createSuggestModel } from '../modelRouter.ts';

describe('createSuggestModel', () => {
  it('returns the judged model and reason, asking for the reason in the locale and sending at most 4000 characters of the task', async () => {
    const run = vi.fn(async () => ({ model: 'opus', reason: '設計の見直し' }));
    await expect(createSuggestModel(run)('x'.repeat(5000), 'ja')).resolves.toEqual({ model: 'opus', reason: '設計の見直し' });
    const prompt = (run.mock.calls[0] as unknown[])[0] as string;
    expect(prompt).toMatch(/^Write reason in Japanese\./);
    expect(prompt).toContain('x'.repeat(4000));
    expect(prompt).not.toContain('x'.repeat(4001));
  });

  it('throws on a model outside the choices, so the caller falls back', async () => {
    await expect(createSuggestModel(async () => ({ model: 'haiku', reason: '' }))('x', 'en')).rejects.toThrow();
  });
});
