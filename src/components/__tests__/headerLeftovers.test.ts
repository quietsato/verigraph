import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../../sse/useWorkspaces.ts';
import type { LeftoverTree } from '../../domain/workspace.ts';
import { HeaderInbox } from '../HeaderInbox.tsx';
import { HeaderLeftovers } from '../HeaderLeftovers.tsx';

const tree: LeftoverTree = { pid: 20, args: 'node /app/node_modules/.bin/vite', count: 3, rssKb: 204_800 };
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
        createElement(HeaderLeftovers, { trees, defaultOpen }),
      ),
    }),
  );

it('shows the leftovers icon with its count beside the inbox badge, alone, or not at all', () => {
  const both = render([tree], true);
  expect(both).toContain('aria-label="Inbox (1 waiting on you)"');
  expect(both).toContain('aria-label="1 process tree left running"');
  expect(both.match(/class="header-inbox-badge/g)).toHaveLength(2);

  const onlyLeftovers = render([tree, { ...tree, pid: 30 }], false);
  expect(onlyLeftovers).toContain('aria-label="2 process trees left running"');
  expect(onlyLeftovers.match(/class="header-inbox-badge/g)).toHaveLength(1);

  for (const html of [render(undefined, true), render([], false)]) expect(html).not.toContain('left running');
});

it('lists each tree with its memory, process count and pid when opened', () => {
  const html = render([tree], false, true);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('node <wbr/>/app<wbr/>/node_modules<wbr/>/.bin<wbr/>/vite');
  expect(html).toContain('200 MB · 3 processes · PID 20');
});
