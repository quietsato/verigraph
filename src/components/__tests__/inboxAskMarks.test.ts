import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { InvestigationSummary, ProjectSummary } from '../../domain/workspace.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { Inbox, markAsksSeen } from '../Inbox.tsx';

const T1 = '2026-12-07T06:09:00.000Z';
const T2 = '2026-12-07T06:46:00.000Z';

const inv = (id: string, openAsks: NonNullable<InvestigationSummary['openAsks']>): InvestigationSummary => ({
  id,
  projectId: 'p',
  title: id,
  status: 'active',
  createdAt: T1,
  updatedAt: T1,
  nodeCount: 0,
  edgeCount: 0,
  graphVersion: 0,
  activeSessions: [],
  openAsks,
  awaitingHumanCount: openAsks.length,
});

const render = (...investigations: InvestigationSummary[]) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(Inbox, {
        projects: [{ id: 'p', name: 'p', createdAt: '', updatedAt: '', investigations } as ProjectSummary],
        pinnedKeys: [],
        currentProjectId: null,
        currentInvestigationId: null,
        handlersFor: () => ({ pinned: false, onTogglePin: () => {}, onSelect: () => {}, onOpenWaitTarget: () => {}, onStatus: () => {}, onRename: async () => {} }) as never,
      }),
    }),
  );

const NEW = 'New questions since you marked as seen: 1';
const REPLACED = 'Questions replaced since you marked as seen: 1';
const SEEN_BUTTON = 'aria-label="Mark as seen"';

describe('Inbox marks for unseen questions', () => {
  it('shows no mark and no button while every open question was marked as seen', () => {
    markAsksSeen({ 'p/a/A3': T1 });
    const html = render(inv('a', [{ nodeId: 'A3', requestedAt: T1 }]));
    expect(html).not.toContain('ws-ask-mark');
    expect(html).not.toContain(SEEN_BUTTON);
  });

  it('marks only a new question, only a replaced one, or both, and offers to mark them as seen', () => {
    markAsksSeen({ 'p/a/A3': T1 });
    const onlyNew = render(inv('b', [{ nodeId: 'C1', requestedAt: T2 }]));
    expect(onlyNew).toContain(NEW);
    expect(onlyNew).not.toContain(REPLACED);
    expect(onlyNew).toContain(SEEN_BUTTON);

    const onlyReplaced = render(inv('a', [{ nodeId: 'A3', requestedAt: T2 }]));
    expect(onlyReplaced).toContain(REPLACED);
    expect(onlyReplaced).not.toContain('New questions');
    expect(onlyReplaced).toContain(SEEN_BUTTON);

    const both = render(
      inv('a', [
        { nodeId: 'A3', requestedAt: T2 },
        { nodeId: 'C1', requestedAt: T2 },
      ]),
    );
    expect(both).toContain(NEW);
    expect(both).toContain(REPLACED);
  });
});
