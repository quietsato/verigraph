import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../../sse/useWorkspaces.ts';
import type { LeftoverTree, ProcessUsage, ProjectSummary } from '../../domain/workspace.ts';
import { HeaderInbox } from '../HeaderInbox.tsx';
import { HeaderLeftovers } from '../HeaderLeftovers.tsx';

const tree: LeftoverTree = { pid: 20, args: 'node /app/node_modules/.bin/vite', count: 3, rssKb: 204_800, startedAt: 1_000, dir: 'wt-old', deleted: true };
const live: LeftoverTree = { pid: 40, args: 'node server/main.ts', count: 1, rssKb: 102_400, startedAt: 2_000, dir: 'wt-live', deleted: false };
const waiting = { id: 'a', projectId: 'p', title: 'a', status: 'active', createdAt: '', updatedAt: '', nodeCount: 0, edgeCount: 0, graphVersion: 0, activeSessions: [], awaitingHumanCount: 1 };

/** The inbox badge and the leftovers icon side by side, as the header shows them. */
const usage: ProcessUsage = {
  investigations: [{ projectId: 'p', investigationId: 'a', count: 4, rssKb: 512_000, cpu: 12.5 }],
  unlinked: { count: 1, rssKb: 102_400, cpu: 0 },
  kinds: [
    { kind: 'claude', count: 2, rssKb: 409_600, cpu: 10 },
    { kind: 'other, under an agent', count: 1, rssKb: 10_240, cpu: 0 },
  ],
};
const projects = [{ id: 'p', name: 'p', investigations: [{ ...waiting, title: 'Slow page' }] }] as unknown as ProjectSummary[];

const render = (trees: LeftoverTree[] | undefined, inboxWaiting: boolean, defaultOpen = false, processes?: ProcessUsage) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(
        Fragment,
        null,
        createElement(HeaderInbox, {
          workspaces: { snapshot: { projects: [{ id: 'p', name: 'p', createdAt: '', updatedAt: '', investigations: inboxWaiting ? [waiting] : [] }] }, project: null, investigation: null, actions: {} } as unknown as WorkspacesResult,
        }),
        createElement(HeaderLeftovers, { trees, processes, projects, defaultOpen, now: 1_000 + 2 * 86_400_000 }),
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

  for (const html of [render(undefined, true), render([], false)]) expect(html).not.toContain('aria-label="Processes"');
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

it('shows usage per investigation, the unlinked agents and one line by kind, with the leftovers below only when there are some', () => {
  const usageOnly = render(undefined, false, true, usage);
  expect(usageOnly).toContain('aria-label="Processes"');
  expect(usageOnly).toContain('title="p/a">Slow page</span>');
  expect(usageOnly).toContain('500 MB · 12.5% CPU · 4 processes');
  expect(usageOnly).toContain('Agents not tied to an investigation');
  expect(usageOnly).toContain('By kind: claude 400 MB');
  expect(usageOnly).toContain('other under agents 10 MB');
  expect(usageOnly).not.toContain('Stop ');

  const both = render([tree], false, true, usage);
  expect(both).toContain('Slow page');
  expect(both).toContain('Stop 1 process tree');

  const leftoversOnly = render([tree], false, true);
  expect(leftoversOnly).not.toContain('By kind');
  expect(leftoversOnly).toContain('Stop 1 process tree');

  const allLinked = render(undefined, false, true, { ...usage, unlinked: { count: 0, rssKb: 0, cpu: 0 } });
  expect(allLinked).not.toContain('Agents not tied to an investigation');
});
