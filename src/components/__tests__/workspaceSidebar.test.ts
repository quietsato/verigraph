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

function render(props: { pinned?: boolean; open?: boolean; onTogglePin?: () => void }, locale: 'ja' | 'en' = 'ja'): string {
  const sidebar = createElement(WorkspaceSidebar, {
    workspaces,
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
