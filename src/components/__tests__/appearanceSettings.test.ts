import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { LOCALES } from '../../i18n/locale.ts';
import { MESSAGES } from '../../i18n/messages.ts';
import { DEFAULT_SLOW_MODE_STEP_MS } from '../../layout/panelPrefs.ts';
import { ThemeProvider } from '../../theme/ThemeContext.tsx';
import { SettingsModal } from '../SettingsModal.tsx';

// Render the dialog in place to exercise the default screen without a browser or workspace server.
vi.mock('react-dom', async (original) => ({
  ...(await original<typeof import('react-dom')>()),
  createPortal: (children: ReactNode) => children,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(LOCALES)('makes both languages and themes available first when settings open in %s', (locale) => {
  vi.stubGlobal('document', { body: {} });
  const noop = () => {};
  const dialog = createElement(SettingsModal, {
    fontScale: 1,
    onFontScaleChange: noop,
    fontFamily: { sans: '', mono: '' },
    onFontFamilyChange: noop,
    direction: 'RIGHT',
    onDirectionChange: noop,
    canvasHoverPreview: true,
    onCanvasHoverPreviewChange: noop,
    followLatest: true,
    onFollowLatestChange: noop,
    slowModeStepMs: DEFAULT_SLOW_MODE_STEP_MS,
    onSlowModeStepMsChange: noop,
    codeHighlight: true,
    onCodeHighlightChange: noop,
    onClose: noop,
  });
  const themed = createElement(ThemeProvider, { initialTheme: 'light', children: dialog });
  const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale, children: themed }));
  const s = MESSAGES[locale].settings;
  const groups = [...html.matchAll(/role="group" aria-label="([^"]+)"/g)].map((match) => match[1]);
  expect(groups.slice(0, 2)).toEqual([s.languageLabel, s.themeLabel]);
  expect(html).toMatch(/lang="ja"[^>]*>日本語<\/button>/);
  expect(html).toMatch(/lang="en"[^>]*>English<\/button>/);
  expect(html).toMatch(new RegExp(`lang="${locale}"[^>]*aria-pressed="true"`));
  expect(html).toContain(`aria-pressed="true">${s.theme.light}</button>`);
  expect(html).toContain(`aria-pressed="false">${s.theme.dark}</button>`);
});
