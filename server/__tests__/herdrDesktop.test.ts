import { expect, it, vi } from 'vitest';
import { findDesktopAgent } from '../herdrDesktop.ts';

const terminal = { address: 't2', state: 'live' };
const pane = { terminal: 't2', pane: 'p123', app: 'codex' };
const mock = (terminals = [terminal], machine: string | null = null, app: string | null = pane.app) =>
  vi.fn(async (bin: string, args: string[]) => {
    if (bin === 'hc') return JSON.stringify({ terminals });
    if (args[0] === 'ls') return JSON.stringify({ spaces: [{ machine, tabs: [{ terminals: [{ ...pane, app }] }] }] });
    return '{}';
  });

it('locates the labelled terminal in the local app and focuses its unique pane', async () => {
  const run = mock();
  const agent = await findDesktopAgent('abc-1', run);
  expect(agent?.paneId).toBe('p123');
  expect(run).toHaveBeenCalledTimes(2);
  await agent!.focus();
  expect(run.mock.calls).toEqual([
    ['hc', ['ls', '--json', '--label', 'verigraph.conversation=abc-1']],
    ['herdr-app', ['ls']],
    ['herdr-app', ['do', 'pane.focus', '--pane', 'p123']],
  ]);
});

it('does not guess from a title, stale terminal, ambiguous label, remote machine or shell', async () => {
  for (const run of [mock([]), mock([{ ...terminal, state: 'finished' }]), mock([terminal, terminal]),
    mock([terminal], 'other'), mock([terminal], null, null), mock([{ ...terminal, address: 't3' }])]) {
    expect(await findDesktopAgent('abc', run)).toBeUndefined();
    expect(run.mock.calls.some(([, args]) => args[0] === 'do')).toBe(false);
  }
  const run = mock();
  expect(await findDesktopAgent('bad=id', run)).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});
