import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LinkableAgent } from '../../domain/workspace.ts';
import { filterAgents, launchWithDefaults, storedModelChoice } from '../AgentPicker.tsx';
import { MESSAGES } from '../../i18n/messages.ts';

const agent = (conversationId: string, status: LinkableAgent['status'], name?: string, title?: string): LinkableAgent => ({
  conversationId,
  target: 'session:demo',
  paneId: conversationId,
  status,
  ...(name ? { name } : {}),
  ...(title ? { title } : {}),
});

const agents = [
  agent('a', 'working', 'checkout-latency', 'Checkout API の遅延を調べる'),
  agent('b', 'done', 'db-pool', 'DB の接続プールを見直す'),
  agent('c', 'idle', undefined, 'Checkout のリトライを足す'),
  agent('d', 'blocked', 'cache-warmup'),
];

const ids = (list: LinkableAgent[]) => list.map((a) => a.conversationId);

describe('filterAgents', () => {
  it('lists agents waiting for input before busy ones, keeping the order within each', () => {
    expect(ids(filterAgents(agents, '', 'Unnamed agent'))).toEqual(['b', 'c', 'a', 'd']);
  });

  it('matches every word against the name and the terminal title, ignoring case', () => {
    expect(ids(filterAgents(agents, 'checkout', 'Unnamed agent'))).toEqual(['c', 'a']);
    expect(ids(filterAgents(agents, 'CHECKOUT 遅延', 'Unnamed agent'))).toEqual(['a']);
  });

  it('finds an unnamed agent by the label it is shown with', () => {
    expect(ids(filterAgents(agents, 'unnamed', 'Unnamed agent'))).toEqual(['c']);
  });
});

describe('storedModelChoice', () => {
  it('keeps a known choice and starts from auto otherwise', () => {
    expect(storedModelChoice('opus')).toBe('opus');
    expect(storedModelChoice('fable')).toBe('fable');
    expect(storedModelChoice(null)).toBe('auto');
    expect(storedModelChoice('haiku')).toBe('auto');
  });
});

describe('launchWithDefaults', () => {
  const t = MESSAGES.en;
  const path = '/api/projects/demo/investigations/inc-4127/launch-agent';
  afterEach(() => vi.unstubAllGlobals());

  /** Answers GET with `info` and records each POST body. */
  const serve = (info: unknown, stored: string | null) => {
    const posted: unknown[] = [];
    vi.stubGlobal('localStorage', { getItem: () => stored });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)));
      const body = init?.method === 'POST' ? { name: 'agent-1', paneId: 'p1', blocked: false } : url.endsWith('/model?locale=en') ? { model: 'opus' } : info;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    return posted;
  };

  it('starts on the first server, in a new worktree of the project directory, with the stored model', async () => {
    const posted = serve({ targets: [{ id: 'local' }, { id: 'other' }], cwd: '/repo' }, 'sonnet');
    await expect(launchWithDefaults(path, 'en', t)).resolves.toMatchObject({ name: 'agent-1' });
    expect(posted).toEqual([{ target: 'local', cwd: '/repo', worktree: true, model: 'sonnet' }]);
  });

  it('asks the server for the model when the stored choice is auto', async () => {
    const posted = serve({ targets: [{ id: 'local' }], cwd: '/repo' }, null);
    await launchWithDefaults(path, 'en', t);
    expect(posted).toEqual([{ target: 'local', cwd: '/repo', worktree: true, model: 'opus' }]);
  });

  it('starts nothing and says why when the project has no directory or no server', async () => {
    const posted = serve({ targets: [{ id: 'local' }] }, 'sonnet');
    await expect(launchWithDefaults(path, 'en', t)).rejects.toThrow(t.herdr.launchNoDir);
    serve({ targets: [], cwd: '/repo' }, 'sonnet');
    await expect(launchWithDefaults(path, 'en', t)).rejects.toThrow(t.herdr.launchNoTarget);
    expect(posted).toEqual([]);
  });

  it('starts with the settings chosen in the form, without asking for the defaults', async () => {
    const posted = serve({ targets: [{ id: 'local' }], cwd: '/repo' }, 'sonnet');
    await launchWithDefaults(path, 'en', t, { target: 'other', cwd: ' /work ', worktree: false, model: 'auto' });
    expect(posted).toEqual([{ target: 'other', cwd: '/work', worktree: false, model: 'opus' }]);
    await expect(launchWithDefaults(path, 'en', t, { target: 'other', cwd: 'work', worktree: false, model: 'opus' })).rejects.toThrow(t.herdr.launchNoDir);
    expect(posted).toHaveLength(1);
  });
});
