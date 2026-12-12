import { RESUME_SESSION_ID_PATTERN } from '../src/domain/workspace.ts';
import { runCommand } from './runCommand.ts';

const run = (bin: string, args: string[]) => runCommand(bin, args, { timeoutMs: 5000, maxBuffer: 4 * 1024 * 1024 });

/**
 * Desktop Herdr does not publish conversation IDs. Only a terminal explicitly
 * labelled by its owner can match. Resolve it on each click, without polling,
 * reading the screen or making it eligible for sends, capture or termination.
 */
export async function findDesktopAgent(conversationId: string, command = run) {
  if (!RESUME_SESSION_ID_PATTERN.test(conversationId)) return;
  try {
    const result = await command('hc', ['ls', '--json', '--label', 'verigraph.conversation=' + conversationId]);
    const { terminals } = JSON.parse(result) as { terminals?: { state: string; address: string }[] };
    const live = terminals?.filter(t => t.state === 'live');
    if (live?.length !== 1 || !/^t[a-z0-9]+$/.test(live[0]!.address)) return;
    const address = live[0]!.address;
    type Pane = { terminal: string; pane: string; app?: string };
    type Space = { machine: string | null; tabs: { terminals: Pane[] }[] };
    const { spaces } = JSON.parse(await command('herdr-app', ['ls'])) as { spaces: Space[] };
    const panes = spaces.filter(s => s.machine === null).flatMap(s => s.tabs.flatMap(t => t.terminals))
      .filter(p => p.terminal === address && p.app && /^p[a-z0-9]+$/.test(p.pane));
    if (panes.length !== 1) return;
    const pane = panes[0]!.pane;
    return { paneId: pane, focus: async () => { await command('herdr-app', ['do', 'pane.focus', '--pane', pane]); } };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}
