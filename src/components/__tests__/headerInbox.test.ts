import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../../sse/useWorkspaces.ts';
import { HeaderInbox } from '../HeaderInbox.tsx';

const inv = (id: string, status: string, awaitingHumanCount?: number) => ({
  id,
  projectId: 'p',
  title: id,
  status,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  nodeCount: 0,
  edgeCount: 0,
  graphVersion: 0,
  activeSessions: [],
  ...(awaitingHumanCount === undefined ? {} : { awaitingHumanCount }),
});

const render = (investigations: object[], locale: 'ja' | 'en' = 'ja', defaultOpen = false) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: locale,
      children: createElement(HeaderInbox, {
        defaultOpen,
        workspaces: {
          snapshot: { projects: [{ id: 'p', name: 'p', createdAt: '', updatedAt: '', investigations }] },
          project: null,
          investigation: null,
          actions: {},
        } as unknown as WorkspacesResult,
      }),
    }),
  );

describe('HeaderInbox', () => {
  it('badges the number of investigations waiting on the user, not questions, and skips archived ones', () => {
    const html = render([inv('a', 'active', 3), inv('b', 'active', 1), inv('c', 'archived', 2), inv('d', 'active')]);
    expect(html).toContain('aria-label="インボックス (要対応 2 件)"');
    expect(html).toMatch(/class="header-inbox-badge"[^>]*>2</);
    expect(render([inv('a', 'active', 1)], 'en')).toContain('aria-label="Inbox (1 waiting on you)"');
  });

  it('shows a plain icon when nothing waits', () => {
    const html = render([inv('a', 'active')]);
    expect(html).toContain('aria-label="インボックス"');
    expect(html).not.toContain('header-inbox-badge');
  });

  it('opens to the waiting rows, each with the same menu as the sidebar', () => {
    const html = render([inv('a', 'active', 1)], 'ja', true);
    expect(html).toContain('class="header-inbox-popover"');
    expect(html).toMatch(/class="ws-tree-inv-btn"[^>]*title="p \/ a · /);
    expect(html).toMatch(/class="ws-inv-menu" role="menu"/);
  });

  it('lists an investigation whose agent finished with work open under its own heading, with the agent badge the tree shows', () => {
    const finished = { ...inv('a', 'active'), updatedAt: new Date().toISOString(), agents: [{ target: 'session:default', paneId: 'w1:p1', status: 'done' }] };
    const html = render([finished], 'ja', true);
    expect(html).toContain('aria-label="次の指示が必要"');
    expect(html).toMatch(/class="ws-agent-turn-pill is-next"[^>]*title="次の指示が必要: エージェントは手を止めていますが、調査はまだ進行中です/);
    expect(html).toContain('ws-herdr-agent');
    expect(html).not.toContain('止まっている調査');
  });

  it('lists an investigation an agent settled without asking under its own heading, with or without one that waits on the user', () => {
    const settled = { ...inv('a', 'active'), actionsDone: true };
    const alone = render([settled, { ...inv('r', 'resolved'), actionsDone: true }], 'ja', true);
    expect(alone).toContain('aria-label="レビュー待ち"');
    expect(alone).toMatch(/class="ws-tree-inv-btn"[^>]*title="p \/ a · /);
    expect(alone).not.toContain('title="p / r"');
    expect(alone).not.toContain('aria-label="要対応"');
    expect(alone).not.toContain('header-inbox-empty');
    const both = render([settled, inv('b', 'active', 1)], 'ja', true);
    expect(both.indexOf('aria-label="要対応"')).toBeGreaterThan(-1);
    expect(both.indexOf('aria-label="要対応"')).toBeLessThan(both.indexOf('aria-label="レビュー待ち"'));
  });

  it('says nothing waits only when no section has a row, so drafts alone hide the empty line', () => {
    const fresh = { ...inv('a', 'active'), updatedAt: new Date().toISOString() };
    expect(render([fresh], 'ja', true)).toContain('class="header-inbox-empty"');
    const html = render([{ ...fresh, draftCount: 2 }], 'ja', true);
    expect(html).toContain('ws-draft-pill');
    expect(html).not.toContain('header-inbox-empty');
  });
});
