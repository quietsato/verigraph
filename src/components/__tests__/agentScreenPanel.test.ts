import { afterEach, describe, expect, it, vi } from 'vitest';
import { readScreen } from '../AgentScreenPanel.tsx';

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const error = (status: number, code: string) => reply(status, { error: { code, message: code } });

afterEach(() => vi.unstubAllGlobals());

describe('readScreen', () => {
  it('maps each answer to what the panel shows', async () => {
    vi.stubGlobal('fetch', reply(200, { paneId: 'w2:p1', text: 'hello\n', readAt: '2026-12-06T00:00:00.000Z' }));
    expect(await readScreen('demo', 'inc-4127')).toMatchObject({ kind: 'screen', screen: { text: 'hello\n' } });

    vi.stubGlobal('fetch', error(403, 'LOCAL_ONLY'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'local-only' });

    vi.stubGlobal('fetch', error(404, 'AGENT_NOT_RUNNING'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'no-agent' });

    vi.stubGlobal('fetch', error(502, 'HERDR_READ_FAILED'));
    expect(await readScreen('demo', 'inc-4127')).toEqual({ kind: 'error', message: 'HERDR_READ_FAILED' });
  });
});
