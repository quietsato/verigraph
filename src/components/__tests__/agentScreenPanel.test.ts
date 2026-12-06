import { afterEach, describe, expect, it, vi } from 'vitest';
import { readScreen } from '../AgentScreenPanel.tsx';

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
const error = (status: number, code: string, headers?: Record<string, string>) => reply(status, { error: { code, message: code } }, headers);

afterEach(() => vi.unstubAllGlobals());

describe('readScreen', () => {
  it('maps each answer to what the panel shows', async () => {
    const ok = reply(200, { paneId: 'w2:p1', text: 'hello\n', readAt: '2026-12-06T00:00:00.000Z' });
    vi.stubGlobal('fetch', ok);
    expect(await readScreen('demo', 'inc-4127')).toMatchObject({ kind: 'screen', screen: { text: 'hello\n' } });

    vi.stubGlobal('fetch', error(401, 'PASSWORD_REQUIRED'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'password' });

    vi.stubGlobal('fetch', error(429, 'TOO_MANY_ATTEMPTS', { 'Retry-After': '42' }));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'locked', retryAfterSec: 42 });

    vi.stubGlobal('fetch', error(404, 'AGENT_SCREEN_DISABLED'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'disabled' });

    vi.stubGlobal('fetch', error(404, 'AGENT_NOT_RUNNING'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'no-agent' });

    vi.stubGlobal('fetch', error(502, 'HERDR_READ_FAILED'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'error', message: 'HERDR_READ_FAILED' });
  });
});
