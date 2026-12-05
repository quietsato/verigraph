import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { MESSAGES } from '../../i18n/messages.ts';
import { FollowLatestControlButton } from '../DagCanvas.tsx';
import { FollowLatestSettingRow } from '../SettingsModal.tsx';
import { SourceControl } from '../StreamBar.tsx';

const render = (element: ReactElement, locale: 'ja' | 'en' = 'ja') =>
  renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale, children: element }));

const noop = () => {};

const header = (followLatest: boolean, mode: 'live' | 'mock' | 'static' = 'live', locale: 'ja' | 'en' = 'ja') =>
  render(
    createElement(SourceControl, {
      mode,
      connection: mode === 'static' ? 'static' : 'connected',
      status: null,
      error: null,
      version: 1,
      lastSeq: 1,
      onModeChange: noop,
      followLatest,
      onFollowLatestChange: noop,
    }),
    locale,
  );

/** The `<button …>` opening tag carrying `className`. */
const buttonTag = (html: string, className: string) => new RegExp(`<button[^>]*class="${className}[^"]*"[^>]*>`).exec(html)?.[0];

describe('follow latest toggle in the header', () => {
  it('shows a pressed pill with the Japanese label when on', () => {
    const html = header(true);
    const tag = buttonTag(html, 'follow-toggle');
    expect(tag).toContain('is-active');
    expect(tag).toContain('aria-pressed="true"');
    expect(tag).toContain('aria-label="直近更新ノードを自動追従"');
    expect(html).toContain('>自動追従</span>');
  });

  it('is unpressed when off and uses English in the English locale', () => {
    const tag = buttonTag(header(false, 'mock', 'en'), 'follow-toggle');
    expect(tag).not.toContain('is-active');
    expect(tag).toContain('aria-pressed="false"');
    expect(tag).toContain('aria-label="Auto-follow the latest updated node"');
    expect(header(false, 'mock', 'en')).toContain('>Follow</span>');
  });

  it('is hidden in static mode', () => {
    expect(header(true, 'static')).not.toContain('follow-toggle');
  });
});

describe('follow latest toggle in the canvas controls', () => {
  it('reflects the state through aria-pressed and is-active', () => {
    const on = buttonTag(render(createElement(FollowLatestControlButton, { active: true, onToggle: noop })), '[^"]*follow-control-btn');
    expect(on).toContain('is-active');
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain(`title="${MESSAGES.ja.follow.disableTitle}"`);
    const off = buttonTag(
      render(createElement(FollowLatestControlButton, { active: false, onToggle: noop }), 'en'),
      '[^"]*follow-control-btn',
    );
    expect(off).not.toContain('is-active');
    expect(off).toContain('aria-pressed="false"');
    expect(off).toContain('aria-label="Auto-follow the latest updated node"');
  });
});

describe('follow latest row in the settings', () => {
  it('labels the row and presses the current choice', () => {
    const html = render(createElement(FollowLatestSettingRow, { enabled: true, onChange: noop }));
    expect(html).toContain('直近更新ノードへの自動フォーカス');
    expect(html).toMatch(/aria-pressed="false"[^>]*>オフ</);
    expect(html).toMatch(/class="is-on" aria-pressed="true"[^>]*>オン</);
  });

  it('uses English labels in the English locale', () => {
    const html = render(createElement(FollowLatestSettingRow, { enabled: false, onChange: noop }), 'en');
    expect(html).toContain('Auto-focus latest updated node');
    expect(html).toMatch(/class="is-on" aria-pressed="true"[^>]*>Off</);
  });
});
