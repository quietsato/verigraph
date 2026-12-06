import { describe, expect, it } from 'vitest';
import type { LinkableAgent } from '../../domain/workspace.ts';
import { filterAgents, storedModelChoice } from '../AgentPicker.tsx';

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
    expect(storedModelChoice(null)).toBe('auto');
    expect(storedModelChoice('haiku')).toBe('auto');
  });
});
