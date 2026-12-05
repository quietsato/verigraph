import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { MESSAGES } from '../../i18n/messages.ts';
import { FollowLatestControlButton, SlowModeControlButton } from '../DagCanvas.tsx';
import { FollowLatestSettingRow } from '../SettingsModal.tsx';
import { SourceControl } from '../StreamBar.tsx';

const render = (element: ReactElement, locale: 'ja' | 'en' = 'ja') =>
  renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale, children: element }));

const noop = () => {};

/** The `<button …>` opening tag carrying `className`. */
const buttonTag = (html: string, className: string) => new RegExp(`<button[^>]*class="${className}[^"]*"[^>]*>`).exec(html)?.[0];

describe('header', () => {
  it('keeps only the server status button, the toggles live in the canvas controls', () => {
    const html = render(createElement(SourceControl, { connection: 'connected', status: null, error: null, version: 1, lastSeq: 1 }));
    expect(html.match(/<button[^>]*aria-haspopup/g)).toHaveLength(1);
    expect(html).toContain('aria-label="サーバー接続: 接続済み"');
    expect(html).not.toContain('follow-toggle');
  });

  it('shows a disconnected server with a different icon, not only a different color', () => {
    const props = { status: null, error: null, version: 1, lastSeq: 1 };
    expect(render(createElement(SourceControl, { ...props, connection: 'connected' }))).toContain('lucide-server"');
    const off = render(createElement(SourceControl, { ...props, connection: 'disconnected' }), 'en');
    expect(off).toContain('lucide-server-off');
    expect(off).toContain('aria-label="Server connection: Disconnected"');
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

describe('slow mode toggle in the canvas controls', () => {
  it('reflects the state through aria-pressed and is-active', () => {
    const on = buttonTag(render(createElement(SlowModeControlButton, { active: true, onToggle: noop })), '[^"]*slow-control-btn');
    expect(on).toContain('is-active');
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain(`title="${MESSAGES.ja.slowMode.disableTitle}"`);
    const off = buttonTag(render(createElement(SlowModeControlButton, { active: false, onToggle: noop }), 'en'), '[^"]*slow-control-btn');
    expect(off).not.toContain('is-active');
    expect(off).toContain('aria-pressed="false"');
    expect(off).toContain(`aria-label="${MESSAGES.en.slowMode.ariaLabel}"`);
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
