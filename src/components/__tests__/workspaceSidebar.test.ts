import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../../sse/useWorkspaces.ts';
import { PokeButton } from '../InvestigationRow.tsx';
import { HeaderInbox } from '../HeaderInbox.tsx';
import { Inbox } from '../Inbox.tsx';
import { filterProjects, WorkspaceSidebar } from '../WorkspaceSidebar.tsx';
import { parseLabels } from '../../domain/workspace.ts';
import { modelLabel } from '../InvestigationRow.tsx';

const workspaces = {
  snapshot: null,
  state: 'idle',
  error: null,
  target: null,
  project: null,
  investigation: null,
  actions: {},
} as unknown as WorkspacesResult;

function render(
  props: { pinned?: boolean; open?: boolean; onTogglePin?: (() => void) | null; workspaces?: WorkspacesResult },
  locale: 'ja' | 'en' = 'ja',
): string {
  const sidebar = createElement(WorkspaceSidebar, {
    workspaces: props.workspaces ?? workspaces,
    open: props.open ?? true,
    width: 276,
    onResize: () => {},
    onResetWidth: () => {},
    onCollapse: () => {},
    ...(props.onTogglePin === null ? {} : { onTogglePin: props.onTogglePin ?? (() => {}) }),
    ...(props.pinned === undefined ? {} : { pinned: props.pinned }),
  });
  return renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale, children: sidebar }));
}

/** The `<aside>` opening tag's class attribute. */
const asideClass = (html: string) => /<aside[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '';

describe('WorkspaceSidebar overlay and pinning', () => {
  it('floats as an overlay by default', () => {
    expect(asideClass(render({}))).toBe('ws-sidebar is-overlay is-open');
    expect(asideClass(render({ pinned: false, open: false }))).toBe('ws-sidebar is-overlay');
  });

  it('docks when pinned', () => {
    expect(asideClass(render({ pinned: true }))).toBe('ws-sidebar is-pinned is-open');
  });

  it('keeps docking, grouping and sort order in the view menu as checked items', () => {
    expect(render({ pinned: false })).toMatch(/role="menuitemcheckbox" aria-checked="false"[^>]*>.*?サイドバーを常に表示</);
    expect(render({ pinned: true })).toMatch(/role="menuitemcheckbox" aria-checked="true"[^>]*>.*?サイドバーを常に表示</);
    expect(render({ pinned: true }, 'en')).toMatch(/role="menuitemcheckbox" aria-checked="true"[^>]*>.*?Keep sidebar open</);
    expect(render({})).toMatch(/role="menuitemradio" aria-checked="true"[^>]*>.*?更新順</);
  });

  it('leaves docking out of the view menu when the sidebar cannot be docked', () => {
    expect(render({ onTogglePin: null })).not.toContain('サイドバーを常に表示');
  });
});

describe('WorkspaceSidebar archived investigations', () => {
  const inv = (id: string, status: string) => ({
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
  });
  const withInvestigations = (...investigations: object[]) =>
    ({
      ...workspaces,
      snapshot: {
        projects: [{ id: 'p', name: 'p', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', investigations }],
        defaultTarget: { projectId: 'p', investigationId: 'live' },
      },
    }) as unknown as WorkspacesResult;

  it('offers starting a new agent straight from the menu only where nobody is in charge', () => {
    const linked = { ...withInvestigations(inv('free', 'active'), { ...inv('taken', 'active'), assignee: 'c1' }, inv('old', 'archived')) };
    (linked.snapshot as { linkableAgents?: unknown[] }).linkableAgents = [];
    const html = render({ workspaces: linked });
    const menus = html.match(/<div[^>]*class="ws-inv-menu" role="menu".*?<\/div>/g) ?? [];
    const starting = menus.filter((m) => m.includes('新しいエージェントを起動…'));
    // `free` may also sit in the stalled list above with the same menu.
    expect(starting.length).toBeGreaterThan(0);
    for (const m of starting) {
      expect(m).toContain('aria-label="アーカイブ"');
      expect(m).toContain('既存の herdr エージェントを紐づける…');
    }
    // Without herdr there is nothing to start an agent on.
    expect(render({ workspaces: withInvestigations(inv('free', 'active')) })).not.toContain('新しいエージェントを起動');
  });

  it('moves archived investigations into a collapsed section after the others', () => {
    const html = render({ workspaces: withInvestigations(inv('live', 'active'), inv('old', 'archived')) });
    const [main, archived] = html.split('<details class="ws-archived">');
    expect(main).toContain('title="live');
    expect(main).not.toContain('title="old');
    expect(archived).toContain('アーカイブ済み (1)');
    expect(archived).toContain('title="old');
    expect(archived).toContain('aria-label="アーカイブを解除"');
    // Investigations are only archived, never deleted.
    expect(html).not.toContain('削除');
  });

  it('offers resolve or reopen, and archive, for unarchived investigations', () => {
    const html = render({ workspaces: withInvestigations(inv('a', 'active'), inv('r', 'resolved')) });
    expect(html).not.toContain('ws-archived');
    expect(html).toContain('aria-label="解決済みにする"');
    expect(html).toContain('aria-label="進行中にする"');
    // `a` also sits in the stalled list above with the same menu, so count the tree alone.
    const tree = html.slice(html.indexOf('class="ws-tree-projects"'));
    expect(tree.match(/aria-label="アーカイブ"/g)).toHaveLength(2);
  });

  const headerInbox = (ws: WorkspacesResult) =>
    renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'ja', children: createElement(HeaderInbox, { workspaces: ws, defaultOpen: true }) }));

  it('leaves what waits to the header inbox, which lists the user first, then the agent oldest first, without archived ones', () => {
    const ws = withInvestigations(
      { ...inv('mine', 'active'), awaitingHumanCount: 2 },
      { ...inv('late', 'active'), agentTurnSince: '2026-12-01T02:00:00.000Z' },
      { ...inv('early', 'active'), agentTurnSince: '2026-12-01T01:00:00.000Z' },
      { ...inv('shelved', 'archived'), awaitingHumanCount: 1 },
    );
    const html = render({ workspaces: ws });
    expect(html).not.toContain('class="ws-inbox"');
    const inbox = headerInbox(ws);
    const yourTurn = inbox.indexOf('aria-label="要対応"');
    const agentTurn = inbox.indexOf('aria-label="エージェント待ち"');
    expect(yourTurn).toBeGreaterThan(-1);
    expect(agentTurn).toBeGreaterThan(yourTurn);
    expect(inbox.indexOf('p / mine')).toBeGreaterThan(yourTurn);
    expect(inbox.indexOf('p / early')).toBeLessThan(inbox.indexOf('p / late'));
    expect(inbox.indexOf('p / early')).toBeGreaterThan(agentTurn);
    expect(inbox).not.toContain('shelved');
    expect(inbox).toContain('aria-label="未回答の質問: 2 件"');
    // The tree rows keep their own badges too.
    const tree = html.slice(html.indexOf('class="ws-tree-projects"'));
    expect(tree).toContain('role="img" aria-label="未回答の質問: 2 件"');
    // The row shows its status only as an icon, so the icon carries the name, once.
    expect(tree).toContain('role="img" aria-label="進行中"');
    expect(tree).not.toContain('<span class="visually-hidden">進行中</span>');
    expect(tree.match(/class="ws-agent-turn-pill"/g)).toHaveLength(2);
  });

  it('draws each waiting row with the tree row, so both show the same status, agent and menu', () => {
    const ws = withInvestigations(
      { ...inv('mine', 'active'), awaitingHumanCount: 1 },
      {
        ...inv('theirs', 'resolved'),
        agentTurnSince: '2026-12-01T01:00:00.000Z',
        agents: [{ target: 'session:default', paneId: 'p1', status: 'idle', send: true }],
        turnAgents: [{ target: 'session:default', paneId: 'p1', status: 'idle', send: true }],
      },
    );
    const html = render({ workspaces: ws });
    const inbox = headerInbox(ws);
    const tree = html.slice(html.indexOf('class="ws-tree-projects"'));
    const menus = (part: string) => part.match(/<div[^>]*class="ws-inv-menu" role="menu".*?<\/div>/g)?.map((m) => m.replace(/ id="[^"]*"/, ''));
    expect(menus(inbox)).toHaveLength(2);
    expect(menus(inbox)).toEqual(menus(tree));
    expect(inbox).toContain('エージェントに通知する');
    expect(inbox).toContain('エージェントに質問する');
    // Only the row whose agent can be told gets the notify button outside the menu.
    expect(inbox.match(/aria-label="エージェントに通知する"[^>]*class="icon-button size-sm ws-icon-btn ws-tree-inv-more"/g)).toHaveLength(1);
    // The waiting rows name the project, since they mix projects.
    expect(inbox.match(/class="ws-inv-project"/g)).toHaveLength(2);
    const statusIcons = (part: string) => part.match(/class="inv-status-icon-wrap" role="img" aria-label="[^"]*"/g);
    expect(statusIcons(inbox)).toHaveLength(2);
    expect(statusIcons(inbox)).toEqual(statusIcons(tree));
    const agentLines = (part: string) => part.match(/class="ws-herdr-agent[^"]*" title="[^"]*"/g);
    expect(agentLines(inbox)).toHaveLength(1);
    expect(agentLines(inbox)).toEqual(agentLines(tree));
    expect(tree.match(/aria-label="エージェントに通知する"[^>]*class="icon-button size-sm ws-icon-btn ws-tree-inv-more"/g)).toHaveLength(1);
  });

  it('gives each row a pin button named for what it does', () => {
    const html = render({ workspaces: withInvestigations(inv('mine', 'active')) });
    expect(html).toMatch(/aria-label="ピン留め"[^>]*class="[^"]*ws-tree-inv-pin"/);
  });

  // The sidebar's inbox with pins and with none, each with and without something waiting.
  it.each([
    { pins: ['p/mine'], waiting: true, shows: true },
    { pins: ['p/mine'], waiting: false, shows: true },
    { pins: [], waiting: true, shows: false },
    { pins: [], waiting: false, shows: false },
  ])('lists only the pins in the sidebar: pins $pins, waiting $waiting', ({ pins, waiting }) => {
    const ws = withInvestigations({ ...inv('mine', 'active'), ...(waiting ? { awaitingHumanCount: 1 } : {}) }, inv('other', 'active'));
    const props = {
      projects: ws.snapshot!.projects,
      pinnedKeys: pins,
      currentProjectId: null,
      currentInvestigationId: null,
      handlersFor: () => ({ pinned: true, onTogglePin: () => {}, onSelect: () => {}, onOpenWaitTarget: () => {}, onStatus: () => {}, onRename: () => {}, onAssign: () => {}, onStewardOptOut: () => {} }) as never,
      waiting: false,
    };
    const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'ja', children: createElement(Inbox, props) }));
    expect(html).not.toContain('aria-label="要対応"');
    expect(html.includes('aria-label="ピン留め"')).toBe(pins.length > 0);
    expect(html.includes('p / mine')).toBe(pins.length > 0);
    expect(html).not.toContain('p / other');
  });

  it('narrows to the titles or project names that contain the filter, without reading content', () => {
    const projects = [
      { id: 'a', name: 'Billing', investigations: [inv('Slow login', 'active'), inv('Disk full', 'active')] },
      { id: 'b', name: 'Search', investigations: [inv('Login loop', 'active')] },
      { id: 'c', name: 'Mail', investigations: [inv('Bounce', 'active')] },
    ] as never[];
    const lower = (s: string) => s.toLowerCase();
    const names = (q: string) => filterProjects(projects, q, lower).map((p) => `${p.name}:${p.investigations.map((i) => i.title).join(',')}`);
    expect(names('login')).toEqual(['Billing:Slow login', 'Search:Login loop']);
    expect(names('billing')).toEqual(['Billing:Slow login,Disk full']);
    expect(names('nothing')).toEqual([]);
    expect(filterProjects(projects, '', lower)).toBe(projects);
  });

  it.each([
    { query: '', statuses: [], shows: ['Billing:Slow login,Disk full,Old,Shelved', 'Mail:Bounce'] },
    { query: '', statuses: ['waiting'], shows: ['Billing:Slow login'] },
    { query: '', statuses: ['done', 'archived'], shows: ['Billing:Disk full,Shelved', 'Mail:Bounce'] },
    { query: '', statuses: ['resolved'], shows: ['Billing:Old'] },
    { query: 'billing', statuses: ['active'], shows: ['Billing:Slow login'] },
    { query: 'bounce', statuses: ['active'], shows: [] },
  ] as const)('narrows by status $statuses with the text "$query"', ({ query, statuses, shows }) => {
    const projects = [
      {
        id: 'a',
        name: 'Billing',
        investigations: [
          { ...inv('Slow login', 'active'), awaitingHumanCount: 1 },
          { ...inv('Disk full', 'active'), actionsDone: true },
          inv('Old', 'resolved'),
          inv('Shelved', 'archived'),
        ],
      },
      // An archived project counts all its investigations as archived.
      { id: 'b', name: 'Mail', archived: true, investigations: [inv('Bounce', 'active')] },
    ] as never[];
    const lower = (s: string) => s.toLowerCase();
    expect(filterProjects(projects, query, lower, new Set(statuses)).map((p) => `${p.name}:${p.investigations.map((i) => i.title).join(',')}`)).toEqual(shows);
  });

  it('marks the status filter button only while it narrows', () => {
    const off = render({ workspaces: withInvestigations(inv('mine', 'active')) }, 'en');
    expect(off).toMatch(/aria-label="Filter by status"[^>]*class="icon-button size-sm ws-icon-btn ws-status-filter"/);
    expect(off).not.toContain('ws-status-filter-count');
  });

  it('lists live projects in the header menu, the current one first and New project last', () => {
    const at = '2026-12-01T00:00:00.000Z';
    const project = (id: string, name: string, archived = false) => ({ id, name, archived, createdAt: at, updatedAt: at, investigations: [] });
    const current = project('b', 'Mail');
    const ws = {
      ...workspaces,
      project: current,
      snapshot: { projects: [project('a', 'Billing'), current, project('c', 'Old', true)], defaultTarget: null },
    } as unknown as WorkspacesResult;
    const html = render({ workspaces: ws }, 'en');
    expect(html).toMatch(/aria-label="New investigation"[^>]*class="icon-button size-sm header-icon-btn ws-new-investigation"/);
    const menu = /role="menu" aria-label="New investigation"[^>]*>(.*?)<\/div><\/div>/.exec(html)?.[1] ?? '';
    expect([...menu.matchAll(/role="menuitem"[^>]*>(?:<svg.*?<\/svg>)?([^<]*)</g)].map((m) => m[1])).toEqual(['Mail', 'Billing', 'New project']);
  });

  it('narrows by a label as well as by the title', () => {
    const projects = [{ id: 'a', name: 'Billing', investigations: [{ ...inv('Slow login', 'active'), labels: ['Flaky'] }, inv('Disk full', 'active')] }] as never[];
    const lower = (s: string) => s.toLowerCase();
    expect(filterProjects(projects, 'flak', lower).flatMap((p) => p.investigations.map((i) => i.title))).toEqual(['Slow login']);
  });

  it('shows the labels under the title, and offers them as a filter in the sidebar', () => {
    const html = render({ workspaces: withInvestigations({ ...inv('mine', 'active'), labels: ['auth', 'flaky'] }) });
    expect(html).toContain('<span class="ws-inv-labels">');
    expect(html).toMatch(/class="ws-inv-label is-link"[^>]*title="ラベル「auth」の調査を表示">auth</);
    expect(html).toContain('>flaky</span>');
  });

  it('splits typed labels at commas, keeping each once', () => {
    expect(parseLabels('auth, flaky、Auth,, ')).toEqual(['auth', 'flaky']);
    expect(parseLabels('')).toEqual([]);
    expect(parseLabels('😀'.repeat(40))).toEqual(['😀'.repeat(40)]);
    expect(parseLabels('x'.repeat(41))).toBeNull();
    expect(parseLabels(Array.from({ length: 11 }, (_, i) => `l${i}`).join(','))).toBeNull();
  });

  it('offers no poke or ask for an agent on a herdr session that is only watched', () => {
    const watched = { target: 'session:default', paneId: 'p1', status: 'idle' } as const;
    const html = render({
      workspaces: withInvestigations({
        ...inv('theirs', 'active'),
        agentTurnSince: '2026-12-01T01:00:00.000Z',
        agents: [watched],
        turnAgents: [watched],
      }),
    });
    expect(html).not.toContain('エージェントに通知する');
    expect(html).not.toContain('エージェントに質問する');
    expect(renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'ja', children: createElement(PokeButton, { investigation: { ...inv('theirs', 'active'), agents: [watched] } as never, className: 'x' }) }))).toBe('');
  });

  it('offers a poke to the assignee even with nothing for it to read', () => {
    const html = render({
      workspaces: withInvestigations({ ...inv('mine', 'active'), agents: [{ target: 'session:default', paneId: 'p1', status: 'working', send: true }] }),
    });
    expect(html).toContain('エージェントに通知する');
    const button = createElement(PokeButton, { investigation: { ...inv('mine', 'active'), agents: [{ target: 'session:default', paneId: 'p1', status: 'working', send: true }] } as never, className: 'x' });
    expect(renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'ja', children: button }))).toContain('aria-label="エージェントに通知する"');
  });

  it('offers removing the agent’s herdr workspace only for a resolved or archived investigation whose agent this page may send to', () => {
    const agents = [{ target: 'session:default', paneId: 'p1', status: 'idle', send: true }];
    const offered = (status: 'active' | 'resolved' | 'archived', list: unknown[]) =>
      render({ workspaces: withInvestigations({ ...inv('mine', status), agents: list }) }).includes('herdr ワークスペースを削除');
    expect(offered('resolved', agents)).toBe(true);
    expect(offered('archived', agents)).toBe(true);
    expect(offered('active', agents)).toBe(false);
    expect(offered('resolved', [{ ...agents[0], send: undefined }])).toBe(false);
  });
});

describe('WorkspaceSidebar archived projects', () => {
  const project = (id: string, archived: boolean) => ({
    id,
    name: id,
    ...(archived ? { archived: true } : {}),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    investigations: [],
  });
  const html = render({
    workspaces: {
      ...workspaces,
      snapshot: { projects: [project('kept', false), project('old', true)], defaultTarget: { projectId: 'kept', investigationId: 'x' } },
    } as unknown as WorkspacesResult,
  });
  const projectMenus = html.match(/<div[^>]*class="ws-inv-menu ws-project-menu".*?<\/div>/g) ?? [];

  it('moves archived projects to a collapsed section at the end', () => {
    expect(html).toMatch(/アーカイブ済みのプロジェクト \(1\).*old/);
    expect(html.indexOf('kept')).toBeLessThan(html.indexOf('アーカイブ済みのプロジェクト'));
  });

  it('offers archiving but never deletion from a project’s menu', () => {
    expect(html).not.toContain('ws-tree-delete');
    expect(projectMenus).toHaveLength(2);
    expect(projectMenus[0]).toContain('アーカイブ');
    expect(projectMenus[1]).toContain('アーカイブを解除');
    for (const menu of projectMenus) expect(menu).not.toContain('削除');
  });
});

describe('modelLabel', () => {
  it('names Claude models the way Claude Code does and keeps other ids', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(modelLabel('claude-opus-4-20250514')).toBe('Opus 4');
    expect(modelLabel('gpt-5')).toBe('gpt-5');
  });
});
