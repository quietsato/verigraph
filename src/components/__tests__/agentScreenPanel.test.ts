import { afterEach, describe, expect, it, vi } from 'vitest';
import { readScreen } from '../AgentScreenPanel.tsx';

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
const error = (status: number, code: string, headers?: Record<string, string>) => reply(status, { error: { code, message: code } }, headers);

afterEach(() => vi.unstubAllGlobals());

describe('readScreen', () => {
  it('sends the password header only when there is one, and maps each answer to what the panel shows', async () => {
    const ok = reply(200, { paneId: 'w2:p1', text: 'hello\n', readAt: '2026-12-06T00:00:00.000Z' });
    vi.stubGlobal('fetch', ok);
    expect(await readScreen('demo', 'inc-4127', 'pw')).toMatchObject({ kind: 'screen', screen: { text: 'hello\n' } });
    expect((ok.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ 'X-Verigraph-Agent-View-Password': 'pw' });

    vi.stubGlobal('fetch', error(401, 'PASSWORD_REQUIRED'));
    expect(await readScreen('demo', 'inc-4127', undefined)).toEqual({ kind: 'password', wrong: false });
    expect(await readScreen('demo', 'inc-4127', 'bad')).toEqual({ kind: 'password', wrong: true });

    vi.stubGlobal('fetch', error(429, 'TOO_MANY_ATTEMPTS', { 'Retry-After': '42' }));
    expect(await readScreen('demo', 'inc-4127', 'pw')).toEqual({ kind: 'locked', retryAfterSec: 42 });

    vi.stubGlobal('fetch', error(404, 'AGENT_SCREEN_DISABLED'));
    expect(await readScreen('demo', 'inc-4127', undefined)).toEqual({ kind: 'disabled' });

    vi.stubGlobal('fetch', error(404, 'AGENT_NOT_RUNNING'));
    expect(await readScreen('demo', 'inc-4127', 'pw')).toEqual({ kind: 'no-agent' });

    vi.stubGlobal('fetch', error(502, 'HERDR_READ_FAILED'));
    expect(await readScreen('demo', 'inc-4127', 'pw')).toEqual({ kind: 'error', message: 'HERDR_READ_FAILED' });
  });
});
