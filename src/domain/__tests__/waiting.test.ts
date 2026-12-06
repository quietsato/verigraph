import { describe, expect, it } from 'vitest';
import { STALL_AFTER_MS, listWaiting, waitingOn } from '../waiting.ts';
import type { InvestigationSummary, ProjectSummary } from '../workspace.ts';

const NOW = Date.parse('2026-12-06T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function inv(patch: Partial<InvestigationSummary> = {}): InvestigationSummary {
  return {
    id: 'i',
    projectId: 'p',
    title: 't',
    status: 'active',
    createdAt: ago(STALL_AFTER_MS * 10),
    updatedAt: ago(STALL_AFTER_MS),
    nodeCount: 1,
    edgeCount: 0,
    graphVersion: 1,
    activeSessions: [],
    ...patch,
  };
}

describe('waitingOn', () => {
  it('counts an open investigation as stalled only once nobody has written to it for the threshold', () => {
    expect(waitingOn(inv(), NOW)).toEqual({ kind: 'stalled', since: ago(STALL_AFTER_MS) });
    expect(waitingOn(inv({ updatedAt: ago(STALL_AFTER_MS - 1) }), NOW)).toBeUndefined();
  });

  it('leaves out investigations that are done or have an agent present', () => {
    expect(waitingOn(inv({ status: 'resolved' }), NOW)).toBeUndefined();
    // A request made after resolving still waits on the agent.
    expect(waitingOn(inv({ status: 'resolved', agentTurnSince: ago(0) }), NOW)?.kind).toBe('agent');
    expect(waitingOn(inv({ status: 'archived', awaitingHumanCount: 1 }), NOW)).toBeUndefined();
    expect(waitingOn(inv({ activeSessions: [{ sessionId: 's', lastSeenAt: ago(0), writes: 1 }] }), NOW)).toBeUndefined();
    expect(waitingOn(inv({ agents: [{ target: 'session:default', paneId: 'p', status: 'working' }] }), NOW)).toBeUndefined();
    expect(waitingOn(inv({ agents: [{ target: 'session:default', paneId: 'p', status: 'blocked' }] }), NOW)).toBeUndefined();
    // An idle agent is just as stopped as no agent.
    expect(waitingOn(inv({ agents: [{ target: 'session:default', paneId: 'p', status: 'idle' }] }), NOW)?.kind).toBe('stalled');
  });

  it("puts the user's turn before the agent's, whatever the time", () => {
    const answered = ago(5000);
    expect(waitingOn(inv({ updatedAt: ago(0), awaitingHumanCount: 2, agentTurnSince: answered }), NOW)?.kind).toBe('human');
    // An agent that is present but has not picked the answer up is still the agent's turn.
    const present = [{ sessionId: 's', lastSeenAt: ago(0), writes: 1 }];
    expect(waitingOn(inv({ updatedAt: ago(0), agentTurnSince: answered, activeSessions: present }), NOW)).toEqual({
      kind: 'agent',
      since: answered,
    });
  });
});

describe('listWaiting', () => {
  it("orders the user's turn first, then the longest waits, across projects", () => {
    const projects: ProjectSummary[] = [
      {
        id: 'a',
        name: 'A',
        createdAt: ago(0),
        updatedAt: ago(0),
        investigations: [
          inv({ id: 'stalled-new' }),
          inv({ id: 'moving', updatedAt: ago(0) }),
          inv({ id: 'agent', agentTurnSince: ago(1000) }),
        ],
      },
      {
        id: 'b',
        name: 'B',
        createdAt: ago(0),
        updatedAt: ago(0),
        investigations: [inv({ id: 'stalled-old', updatedAt: ago(STALL_AFTER_MS * 3) }), inv({ id: 'human', awaitingHumanCount: 1 })],
      },
    ];
    expect(listWaiting(projects, NOW).map((w) => `${w.projectName}/${w.investigation.id}`)).toEqual([
      'B/human',
      'A/agent',
      'B/stalled-old',
      'A/stalled-new',
    ]);
  });
});
