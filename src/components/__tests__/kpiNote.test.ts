import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Tile } from '../HeaderKpis.tsx';

const tile = (hint?: string, delta = false) =>
  renderToStaticMarkup(
    createElement(Tile, {
      title: 'Rate',
      value: '60%',
      note: 'Of 12 pins, 3 from the row',
      hint,
      days: [],
      delta: delta ? { points: 5, good: true, label: '5 points', onSee: () => {}, onLeave: () => {} } : undefined,
    }),
  );

describe('Tile note help', () => {
  it('keeps the whole note in the tile, and leaves it out of the tip until it is found cut', () => {
    const html = tile();
    expect(html).toContain('<p class="kpi-note">Of 12 pins, 3 from the row</p>');
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`<span class="kpi-help-tip" id="${id}"></span>`);
  });

  it('hides the icon until the tile is laid out', () => {
    expect(tile('Rates as of today')).toMatch(/<span class="kpi-help" hidden=""/);
  });

  it('moves the hint into the tip instead of a title attribute', () => {
    const html = tile('Rates as of today');
    expect(html).toContain('<span class="kpi-help-hint">Rates as of today</span>');
    expect(html).not.toContain('title=');
  });

  it('renders the help icon and the change marker together or apart', () => {
    for (const [hint, delta] of [[undefined, false], ['h', false], [undefined, true], ['h', true]] as const) {
      const html = tile(hint, delta);
      expect(html.includes('kpi-help-hint')).toBe(hint !== undefined);
      expect(html.includes('kpi-delta')).toBe(delta);
    }
  });
});
