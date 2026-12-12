import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext.tsx';
import { LayoutTrial, TrialSettings } from './LayoutTrial.tsx';

it('shows three layout tabs, with one keyboard entry point and no measurement controls', () => {
  const bar = createElement(LayoutTrial, { layout: 'B', change() {}, graph: false, toggle() {} });
  const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'ja', children: bar }));
  expect(html.match(/role="tab"/g)).toHaveLength(3);
  expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
  expect(html).toMatch(/aria-selected="true"[^>]*>.*?<span>分割<\/span>/);
  expect(html.match(/<span>(グラフ|分割|文書)<\/span>/g)).toHaveLength(3);
  expect(html).not.toMatch(/<select|計測|role="switch"/);
});

it('keeps the totals accessible in settings when measurement is off', () => {
  const settings = createElement(TrialSettings, {
    demo: false, stage: 'checks',
    usage: {
      enabled: false, volatile: false,
      snapshot: { checks: { B: { ms: 62000, picks: 3 } } },
      pick() {}, toggle() {}, clear() {},
    },
  });
  const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'ja', children: settings }));
  expect(html).toContain('role="switch"');
  expect(html).not.toContain('checked=""');
  expect(html).toContain('1:02 / 3回');
});
