import { describe, expect, it, vi } from 'vitest';
import { createJevSuggestModel, createSuggestModel } from '../modelRouter.ts';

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

describe('createJevSuggestModel', () => {
  const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('returns the choice with its confidence as the reason, sending at most 4000 characters with the key as a bearer token', async () => {
    const fetchImpl = reply({ answers: { model: { choice: 'sonnet', probabilities: { sonnet: 0.874, opus: 0.126 } } } });
    await expect(createJevSuggestModel('test-key', fetchImpl)('x'.repeat(5000), 'ja')).resolves.toEqual({ model: 'sonnet', reason: 'Jev が 87% の確度で選択しました。' });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
    expect(JSON.parse(init.body as string).state).toHaveLength(4000);
  });

  it('throws without the response body on an error status, so the caller falls back', async () => {
    await expect(createJevSuggestModel('k', reply({ error: 'secret detail' }, 401))('x', 'en')).rejects.toThrow(/^Jev answered 401$/);
  });

  it('throws on a choice outside the models', async () => {
    await expect(createJevSuggestModel('k', reply({ answers: { model: { choice: 'haiku' } } }))('x', 'en')).rejects.toThrow();
  });
});
