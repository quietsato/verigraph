import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Tile } from '../HeaderKpis.tsx';

const tile = (delta?: { points: number; good: boolean }) =>
  renderToStaticMarkup(createElement(Tile, { title: 'Rate', value: '60%', note: 'note', days: [], delta: delta && { ...delta, label: `${delta.points} points`, onSee: () => {}, onLeave: () => {} } }));

describe('Tile delta', () => {
  it('shows a rise that is good with an up arrow in the good color, and names it for readers', () => {
    const html = tile({ points: 12, good: true });
    expect(html).toContain('class="kpi-delta is-good"');
    expect(html).toContain('aria-label="12 points"');
    expect(html).toContain('lucide-trending-up');
    expect(html).toContain('<span class="kpi-delta-tip" aria-hidden="true">12 points</span>');
  });

  it('shows a fall that is bad with a down arrow in the bad color', () => {
    const html = tile({ points: -8, good: false });
    expect(html).toContain('class="kpi-delta is-bad"');
    expect(html).toContain('lucide-trending-down');
  });

  it('leaves the marker out without a delta', () => {
    expect(tile()).not.toContain('kpi-delta');
  });
});
