import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Bot, UserCheck } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { KpiSection } from '../HeaderKpis.tsx';

const section = (id: 'people' | 'agents', defaultOpen: boolean) =>
  createElement(KpiSection, { id, title: id, icon: id === 'people' ? UserCheck : Bot, defaultOpen, onExpand: () => {}, children: createElement('p', null, `${id} tiles`) });

const render = (...sections: ReturnType<typeof section>[]) => renderToStaticMarkup(createElement('div', null, ...sections));

describe('KpiSection', () => {
  it('opens a section by default only when asked to, and keeps its tiles in the markup either way', () => {
    const html = render(section('people', true), section('agents', false));
    expect(html).toContain('<details class="kpi-section" open="">');
    expect(html.match(/<details class="kpi-section">/g)).toHaveLength(1);
    expect(html).toContain('people tiles');
    expect(html).toContain('agents tiles');
  });

  it('renders each section alone and with none', () => {
    expect(render(section('people', true)).match(/kpi-section/g)).toHaveLength(2);
    expect(render(section('agents', false))).not.toContain('open=""');
    expect(render()).toBe('<div></div>');
  });
});
