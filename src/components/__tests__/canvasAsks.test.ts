import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GraphNode } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { CanvasAsks } from '../CanvasAsks.tsx';
import { StewardAssistContext } from '../InspectorPanel.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';

const asked = {
  id: 'A1',
  kind: 'next_action',
  title: 'Ship the fix',
  status: 'pending',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  awaitingHuman: { ask: 'Close the workspace?', options: ['Keep it', 'Close it'], requestedAt: '2026-12-01T00:00:00.000Z' },
} as unknown as GraphNode;

const render = (archived: boolean, nodes: GraphNode[], assist = true) =>
  renderToStaticMarkup(
    createElement(StewardAssistContext.Provider, { value: assist, children:
    createElement(I18nProvider, {
      initialLocale: 'ja',
      children: createElement(NodeRefProvider, {
        graph: { nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), edges: {}, version: 1 },
        visibleIds: new Set(nodes.map((n) => n.id)),
        jumpTo: () => {},
        children: createElement(CanvasAsks, { archived, nodes, onRespond: async () => true, onDismiss: async () => true }),
      }),
    }) }),
  );

describe('CanvasAsks', () => {
  it('shows each open question of an archived investigation in full, with its choices to answer', () => {
    const html = render(true, [asked]);
    expect(html).toContain('アーカイブ済みの要対応');
    expect(html).toContain('<span class="needs-review-count">1</span>');
    expect(html).toContain('Ship the fix');
    expect(html).toContain('Close the workspace?');
    expect(html).toContain('Keep it');
    expect(html).toContain('Close it');
  });

  it('shows the open questions of an investigation still in the inbox too, under the plain title', () => {
    const html = render(false, [asked]);
    expect(html).toContain('要対応');
    expect(html).toContain('<span class="needs-review-count">1</span>');
    expect(html).not.toContain('アーカイブ済み');
    expect(html).toContain('Close the workspace?');
    // Beside Decline, a way to close it without telling the agent.
    expect(html).toContain('title="エージェントに知らせずに閉じる"');
    expect(html).toContain('通知せず閉じる');
  });

  it('marks the first option of a merge ask as recommended, without picking it', () => {
    const merge = { ...asked, awaitingHuman: { ...asked.awaitingHuman!, ask: 'PR #3 をマージしてよいですか', options: ['マージする', '待つ'] } } as GraphNode;
    const html = render(false, [merge]);
    expect(html.match(/aria-label="推奨"/g)).toHaveLength(1);
    expect(html.indexOf('aria-label="推奨"')).toBeGreaterThan(html.indexOf('マージする'));
    expect(html.indexOf('aria-label="推奨"')).toBeLessThan(html.indexOf('待つ'));
    expect(html).not.toContain('checked');
    // Other kinds of asks, and investigations with auto-assist off, get no mark.
    expect(render(false, [asked])).not.toContain('推奨');
    expect(render(false, [merge], false)).not.toContain('推奨');
  });

  it('shows nothing when nothing is asked', () => {
    expect(render(true, [])).toBe('');
    expect(render(false, [])).toBe('');
  });
});
