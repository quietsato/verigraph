import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import type { WriterUsage } from '../../sse/protocol.ts';
import { WriterCostList } from '../HeaderKpis.tsx';

const row = (n: number, costUsd: number, unpricedTokens = 0) => ({ investigationId: `inv-${n}`, tokens: 100, costUsd, unpricedTokens });

function render(byInvestigation: WriterUsage['byInvestigation'], uiUse = { open: 3, use: 1 }): string {
  const costUsd = byInvestigation.reduce((sum, r) => sum + r.costUsd, 0);
  const writers: WriterUsage = { tokens: 0, costUsd, unpricedTokens: 0, sessions: 1, agentWrites: 1, measuredWrites: 1, byInvestigation };
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(WriterCostList, { writers, uiUse, titles: new Map([['inv-1', 'Checkout latency regression']]), onOpen: () => {} }),
    }),
  );
}

describe('WriterCostList', () => {
  it('lists the five costliest investigations by title and sums the rest in one row', () => {
    const html = render([row(1, 40, 5), row(2, 20), row(3, 10), row(4, 10), row(5, 10), row(6, 6), row(7, 4, 9)]);
    expect(html).toContain('Checkout latency regression');
    expect(html.match(/class="kpi-writer-open"/g)).toHaveLength(5);
    expect(html).toContain('2 other investigations');
    expect(html).toContain('$10.00</td><td>10%');
    expect(html.match(/role="img"/g)).toHaveLength(2);
    expect(html).toContain('Opened from this list 1 time · list shown 3 times');
  });

  it('renders nothing without a counted investigation', () => {
    expect(render([])).toBe('');
  });

  it('leaves out the use note until the list has been shown once', () => {
    expect(render([row(1, 1)], { open: 0, use: 0 })).not.toContain('Opened from this list');
  });
});
