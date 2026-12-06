import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { HerdrAgent, InvestigationSummary, ProjectSummary } from '../../domain/workspace.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { countAgents, HerdrAgentBadge, isStalled, primaryAgent } from '../HerdrAgentBadge.tsx';

const agent = (status: HerdrAgent['status']): HerdrAgent => ({ target: 'session:default', paneId: `w1:${status}`, status });

describe('primaryAgent', () => {
  it('shows the agent most in need of attention', () => {
    expect(primaryAgent([agent('working'), agent('idle'), agent('blocked')])?.status).toBe('blocked');
    expect(primaryAgent([agent('working'), agent('idle')])?.status).toBe('idle');
    expect(primaryAgent([agent('working')])?.status).toBe('working');
    expect(primaryAgent([])).toBeUndefined();
  });
});

describe('countAgents', () => {
  it('counts the working and blocked agents of open investigations', () => {
    const inv = (status: InvestigationSummary['status'], agents: HerdrAgent[]) => ({ status, agents }) as unknown as InvestigationSummary;
    const project = {
      investigations: [
        inv('active', [agent('working')]),
        inv('active', [agent('done')]),
        inv('resolved', [agent('idle')]),
        inv('active', [agent('blocked')]),
        inv('archived', [agent('working')]),
        inv('active', []),
      ],
    } as unknown as ProjectSummary;
    expect(countAgents(project)).toEqual({ working: 1, blocked: 1 });
  });
});

describe('isStalled', () => {
  it('flags an idle or done agent only while answers or requests wait for it', () => {
    const waiting = (status: HerdrAgent['status']) => ({ agentTurnSince: '2026-12-05T12:00:00.000Z', agents: [agent(status)] });
    expect(isStalled(waiting('idle'))).toBe(true);
    expect(isStalled(waiting('done'))).toBe(true);
    expect(isStalled(waiting('working'))).toBe(false);
    expect(isStalled(waiting('blocked'))).toBe(false);
    expect(isStalled({ agents: [agent('idle')] })).toBe(false);
    expect(isStalled({ agentTurnSince: '2026-12-05T12:00:00.000Z' })).toBe(false);
  });
});

describe('HerdrAgentBadge', () => {
  const render = (investigation: Partial<InvestigationSummary>) =>
    renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: 'en',
        children: createElement(HerdrAgentBadge, { investigation: investigation as InvestigationSummary }),
      }),
    );

  it('renders nothing when herdr reports no agent, so the row looks as before', () => {
    expect(render({})).toBe('');
  });

  it('names the agents and shows only their status, leaving whose turn it is to the pill beside it', () => {
    const html = render({
      agentTurnSince: '2026-12-05T12:00:00.000Z',
      agents: [{ target: 'session:default', paneId: 'w1:p1', status: 'idle', name: 'cart', title: 'Cart errors' }, agent('working')],
    });
    expect(html).toContain('Agent: Idle (2 agents)');
    expect(html).toContain('cart (Idle): Cart errors');
    expect(html).not.toContain('Unread messages');
  });
});
