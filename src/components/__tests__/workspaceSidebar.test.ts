import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../../sse/useWorkspaces.ts';
import { SidebarPinToggle, WorkspaceSidebar } from '../WorkspaceSidebar.tsx';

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
  props: { pinned?: boolean; open?: boolean; onTogglePin?: () => void; workspaces?: WorkspacesResult },
  locale: 'ja' | 'en' = 'ja',
): string {
  const sidebar = createElement(WorkspaceSidebar, {
    workspaces: props.workspaces ?? workspaces,
    open: props.open ?? true,
    width: 276,
    onResize: () => {},
    onResetWidth: () => {},
    onCollapse: () => {},
    onTogglePin: props.onTogglePin ?? (() => {}),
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

  it('renders a pressed-state pin toggle with localized labels', () => {
    const unpinned = render({ pinned: false });
    expect(unpinned).toMatch(/class="ws-icon-btn ws-pin-toggle "[^>]*aria-label="サイドバーを常に表示"[^>]*aria-pressed="false"/);
    const pinned = render({ pinned: true });
    expect(pinned).toMatch(/class="ws-icon-btn ws-pin-toggle is-active"[^>]*aria-label="サイドバーの固定表示を解除"[^>]*aria-pressed="true"/);
    expect(render({ pinned: false }, 'en')).toContain('aria-label="Keep sidebar open"');
    expect(render({ pinned: true }, 'en')).toContain('aria-label="Unpin sidebar"');
  });

  it('calls onTogglePin when the pin toggle is clicked', () => {
    const onToggle = vi.fn();
    const button = SidebarPinToggle({ pinned: false, label: 'pin', onToggle }) as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(onToggle).toHaveBeenCalledTimes(1);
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

  it('moves archived investigations into a collapsed section after the others', () => {
    const html = render({ workspaces: withInvestigations(inv('live', 'active'), inv('old', 'archived')) });
    const [main, archived] = html.split('<details class="ws-archived">');
    expect(main).toContain('title="live');
    expect(main).not.toContain('title="old');
    expect(archived).toContain('アーカイブ済み (1)');
    expect(archived).toContain('title="old');
    expect(archived).toContain('aria-label="アーカイブを解除"');
  });

  it('offers resolve or reopen, and archive, for unarchived investigations', () => {
    const html = render({ workspaces: withInvestigations(inv('a', 'active'), inv('r', 'resolved')) });
    expect(html).not.toContain('ws-archived');
    expect(html).toContain('aria-label="解決済みにする"');
    expect(html).toContain('aria-label="進行中にする"');
    expect(html.match(/aria-label="アーカイブ"/g)).toHaveLength(2);
  });

  it('lists what waits on the user, then on the agent oldest first, above the tree and without archived ones', () => {
    const html = render({
      workspaces: withInvestigations(
        { ...inv('mine', 'active'), awaitingHumanCount: 2 },
        { ...inv('late', 'active'), agentTurnSince: '2026-12-01T02:00:00.000Z' },
        { ...inv('early', 'active'), agentTurnSince: '2026-12-01T01:00:00.000Z' },
        { ...inv('shelved', 'archived'), awaitingHumanCount: 1 },
      ),
    });
    const inbox = html.slice(html.indexOf('class="ws-inbox"'), html.indexOf('class="ws-tree-projects"'));
    const yourTurn = inbox.indexOf('aria-label="要対応"');
    const agentTurn = inbox.indexOf('aria-label="エージェント待ち"');
    expect(yourTurn).toBeGreaterThan(-1);
    expect(agentTurn).toBeGreaterThan(yourTurn);
    expect(inbox.indexOf('p / mine')).toBeGreaterThan(yourTurn);
    expect(inbox.indexOf('p / early')).toBeLessThan(inbox.indexOf('p / late'));
    expect(inbox.indexOf('p / early')).toBeGreaterThan(agentTurn);
    expect(inbox).not.toContain('shelved');
    expect(inbox).toContain('aria-label="未回答の質問: 2件"');
    // The tree rows keep their own badges too.
    const tree = html.slice(html.indexOf('class="ws-tree-projects"'));
    expect(tree).toContain('aria-label="未回答の質問: 2件"');
    expect(tree.match(/class="ws-agent-turn-pill"/g)).toHaveLength(2);
  });
});
