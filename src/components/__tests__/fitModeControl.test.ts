import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { FIT_MODE_KEY, loadCanvasFitMode, saveCanvasFitMode, type CanvasFitMode, type PrefsStorage } from '../../layout/panelPrefs.ts';
import { FitModeControl } from '../FitModeControl.tsx';

const render = (mode: CanvasFitMode, locale?: 'ja' | 'en') => {
  const control = createElement(FitModeControl, { mode, onPick: () => {} });
  return renderToStaticMarkup(locale ? createElement(I18nProvider, { initialLocale: locale, children: control }) : control);
};

/** `data-fit-mode` values on the main button and inside the flyout, in document order. */
const modesOf = (html: string) => {
  const main = /fit-control-main" data-fit-mode="(\w+)"/.exec(html)?.[1];
  const flyout = html.slice(html.indexOf('fit-control-flyout'));
  const options = [...flyout.matchAll(/data-fit-mode="(\w+)"/g)].map((m) => m[1]);
  return { main, options };
};

describe('FitModeControl', () => {
  it('shows the active mode on the main button and the other two in the flyout', () => {
    expect(modesOf(render('all'))).toEqual({ main: 'all', options: ['width', 'height'] });
    expect(modesOf(render('width'))).toEqual({ main: 'width', options: ['all', 'height'] });
    expect(modesOf(render('height'))).toEqual({ main: 'height', options: ['all', 'width'] });
  });

  it('labels the flyout options with short Japanese names by default', () => {
    const html = render('all');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="表示範囲の合わせ方"');
    expect(html).toContain('aria-label="全体を表示"');
    expect(html).toContain('>横幅</span>');
    expect(html).toContain('>縦幅</span>');
    expect(html).not.toContain('>全体</span>');
  });

  it('uses English labels in the English locale', () => {
    const html = render('height', 'en');
    expect(html).toContain('aria-label="Fit to height"');
    expect(html).toContain('>Fit all</span>');
    expect(html).toContain('>Fit width</span>');
  });

  it('swaps the main button to the last persisted pick', () => {
    const data: Record<string, string> = {};
    const storage: PrefsStorage = {
      getItem: (key) => data[key] ?? null,
      setItem: (key, value) => {
        data[key] = value;
      },
    };
    expect(modesOf(render(loadCanvasFitMode(storage))).main).toBe('all');
    saveCanvasFitMode('width', storage);
    expect(data[FIT_MODE_KEY]).toBe('width');
    expect(modesOf(render(loadCanvasFitMode(storage)))).toEqual({ main: 'width', options: ['all', 'height'] });
  });
});
