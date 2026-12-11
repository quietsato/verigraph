import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../../sse/useWorkspaces.ts';
import type { LeftoverTree } from '../../domain/workspace.ts';
import { HeaderInbox } from '../HeaderInbox.tsx';
import { HeaderLeftovers } from '../HeaderLeftovers.tsx';

const tree: LeftoverTree = { pid: 20, args: 'node /app/node_modules/.bin/vite', count: 3, rssKb: 204_800, startedAt: 1_000, dir: 'wt-old', deleted: true };
const live: LeftoverTree = { pid: 40, args: 'node server/main.ts', count: 1, rssKb: 102_400, startedAt: 2_000, dir: 'wt-live', deleted: false };
const waiting = { id: 'a', projectId: 'p', title: 'a', status: 'active', createdAt: '', updatedAt: '', nodeCount: 0, edgeCount: 0, graphVersion: 0, activeSessions: [], awaitingHumanCount: 1 };

/** The inbox badge and the leftovers icon side by side, as the header shows them. */
const render = (trees: LeftoverTree[] | undefined, inboxWaiting: boolean, defaultOpen = false) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(
        Fragment,
        null,
        createElement(HeaderInbox, {
          workspaces: { snapshot: { projects: [{ id: 'p', name: 'p', createdAt: '', updatedAt: '', investigations: inboxWaiting ? [waiting] : [] }] }, project: null, investigation: null, actions: {} } as unknown as WorkspacesResult,
        }),
        createElement(HeaderLeftovers, { trees, defaultOpen, now: 1_000 + 2 * 86_400_000 }),
      ),
    }),
  );

it('counts only the trees in deleted worktrees beside the inbox badge, and shows the icon without a count for the rest', () => {
  const both = render([tree, live], true);
  expect(both).toContain('aria-label="Inbox (1 waiting on you)"');
  expect(both).toContain('aria-label="1 process tree left running in deleted worktrees"');
  expect(both.match(/class="header-inbox-badge/g)).toHaveLength(2);

  const onlyLeftovers = render([tree, { ...tree, pid: 30 }], false);
  expect(onlyLeftovers).toContain('aria-label="2 process trees left running in deleted worktrees"');
  expect(onlyLeftovers.match(/class="header-inbox-badge/g)).toHaveLength(1);

  const noneDeleted = render([live], false);
  expect(noneDeleted).toContain('aria-label="1 process tree left running"');
  expect(noneDeleted).not.toContain('is-warning');
  expect(noneDeleted).not.toContain('header-inbox-badge');

  for (const html of [render(undefined, true), render([], false)]) expect(html).not.toContain('left running');
});

it('lists each tree with its worktree, age, memory and pid, and selects only those in deleted worktrees', () => {
  const html = render([tree, live], false, true);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('node <wbr/>/app<wbr/>/node_modules<wbr/>/.bin<wbr/>/vite');
  expect(html).toContain('wt-old · 2 d ago · 200 MB · 3 processes · PID 20');
  expect(html.match(/aria-label="Its worktree was deleted"/g)).toHaveLength(1);
  expect(html.match(/type="checkbox" checked=""/g)).toHaveLength(1);
  expect(html).toContain('Stop 1 process tree');
});
