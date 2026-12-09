import { describe, expect, it } from 'vitest';
import { askChangesSince, openAsksOf } from '../askChanges.ts';
import type { InvestigationSummary, ProjectSummary } from '../workspace.ts';

const inv = (id: string, openAsks?: InvestigationSummary['openAsks']): InvestigationSummary => ({
  id,
  projectId: 'p',
  title: id,
  status: 'active',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  nodeCount: 0,
  edgeCount: 0,
  graphVersion: 0,
  activeSessions: [],
  ...(openAsks ? { openAsks, awaitingHumanCount: openAsks.length } : {}),
});
const projects = (...investigations: InvestigationSummary[]): ProjectSummary[] => [
  { id: 'p', name: 'p', createdAt: '', updatedAt: '', investigations } as ProjectSummary,
];
const T1 = '2026-12-07T06:09:00.000Z';
const T2 = '2026-12-07T06:46:00.000Z';

describe('askChangesSince', () => {
  it('reports nothing for questions the reader marked as seen', () => {
    const now = projects(inv('a', [{ nodeId: 'A3', requestedAt: T1 }]), inv('b'));
    expect(askChangesSince(now, openAsksOf(now)).size).toBe(0);
  });

  it('tells a question asked in place of a seen one apart from one on a node that had none', () => {
    const seen = openAsksOf(projects(inv('a', [{ nodeId: 'A3', requestedAt: T1 }])));
    const now = projects(
      inv('a', [
        { nodeId: 'A3', requestedAt: T2 },
        { nodeId: 'C1', requestedAt: T2 },
      ]),
      inv('b', [{ nodeId: 'A3', requestedAt: T1 }]),
      inv('c'),
    );
    expect([...askChangesSince(now, seen)]).toEqual([
      ['p/a', { added: 1, replaced: 1 }],
      ['p/b', { added: 1, replaced: 0 }],
    ]);
  });

  it('counts a question again once it was answered and asked anew after the reader saw it', () => {
    const seen = openAsksOf(projects(inv('a', [{ nodeId: 'A3', requestedAt: T1 }])));
    expect(askChangesSince(projects(inv('a')), seen).size).toBe(0);
    expect(askChangesSince(projects(inv('a', [{ nodeId: 'A3', requestedAt: T2 }])), seen).get('p/a')).toEqual({ added: 0, replaced: 1 });
  });
});
