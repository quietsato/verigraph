import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { stillAsking, type AwaitingHumanInfo, type GraphNode, type HypothesisGraph } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';
import { AwaitingHumanBanner, AwaitingHumanForm } from '../InspectorPanel.tsx';
import { isDraftChord, isSubmitChord } from '../keys.ts';

const at = '2026-12-01T00:00:00.000Z';
const ask: AwaitingHumanInfo = { ask: 'Close the workspace?', options: ['Keep it', 'Close it'], requestedAt: at };

const inEnglish = (children: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, { graph: { nodes: {}, edges: {}, version: 1 }, visibleIds: new Set<string>(), jumpTo: () => {}, children }),
    }),
  );

const banner = (awaiting: AwaitingHumanInfo) =>
  inEnglish(createElement(AwaitingHumanBanner, { awaiting, onRespond: async () => true, onDiscard: async () => true, onResolve: async () => true }));

const key = (over: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }>) =>
  ({ key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false }, ...over }) as Parameters<typeof isDraftChord>[0];

describe('answer chords', () => {
  it('sends on Cmd/Ctrl+Enter and keeps a draft only with Shift added', () => {
    expect(isSubmitChord(key({ metaKey: true })) && !isDraftChord(key({ metaKey: true }))).toBe(true);
    expect(isSubmitChord(key({ ctrlKey: true })) && !isDraftChord(key({ ctrlKey: true }))).toBe(true);
    expect(isDraftChord(key({ metaKey: true, shiftKey: true }))).toBe(true);
    expect(isDraftChord(key({ shiftKey: true }))).toBe(false);
    expect(isDraftChord({ ...key({ metaKey: true, shiftKey: true }), keyCode: 229 })).toBe(false);
  });
});

describe('stillAsking', () => {
  const node = (id: string, response?: { draft?: true }) =>
    ({ id, kind: 'next_action', title: id, awaitingHuman: { ...ask, ...(response ? { response: { outcome: 'respond', respondedAt: at, ...response } } : {}) } }) as unknown as GraphNode;
  const graph = (...nodes: GraphNode[]) => ({ nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), edges: {}, version: 1 }) as unknown as HypothesisGraph;

  it('tells the agent only when the answer just sent was the last open ask', () => {
    expect(stillAsking(graph(node('A1')), 'A1')).toBe(false);
    expect(stillAsking(graph(node('A1'), node('A2')), 'A1')).toBe(true);
    expect(stillAsking(graph(node('A1'), node('A2', {})), 'A1')).toBe(false);
    // A draft answer still keeps the agent waiting.
    expect(stillAsking(graph(node('A1'), node('A2', { draft: true })), 'A1')).toBe(true);
    expect(stillAsking(graph(node('A1', { draft: true })))).toBe(true);
  });
});

describe('answer form', () => {
  it('offers Save draft beside Answer, with both chords in the hint', () => {
    const html = inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true }));
    expect(html).toContain('title="Save without notifying the agent"');
    expect(html).toContain('Save draft');
    expect(html).toContain('⌘↵ Answer · ⇧⌘↵ Save draft');
    expect(html.indexOf('Save draft')).toBeLessThan(html.indexOf('>Answer<'));
  });

  it('fills in a draft being edited', () => {
    const html = inEnglish(
      createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true, initial: { option: 'Close it', text: 'after the release' } }),
    );
    expect(html).toContain('after the release</textarea>');
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain('checked=""/><span>Close it');
  });

  it('offers Cancel in place of Close silently while a draft is edited', () => {
    const form = (onCancel?: () => void) =>
      inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true, onDismiss: async () => true, onCancel }));
    expect(form(() => {})).toContain('>Cancel</button>');
    expect(form(() => {})).not.toContain('Close silently');
    expect(form()).toContain('Close silently');
    expect(form()).not.toContain('>Cancel</button>');
  });
});

describe('answer banner', () => {
  const response = { outcome: 'respond' as const, option: 'Keep it', respondedAt: at };

  it('lets a draft be edited or sent on its own', () => {
    const html = banner({ ...ask, response: { ...response, draft: true } });
    expect(html).toContain('Unsent answer');
    expect(html).toContain('Discard draft');
    expect(html).toContain('>Edit</button>');
    expect(html).toContain('>Send</button>');
  });

  it('shows neither on a sent answer, and the form while unanswered', () => {
    const sent = banner({ ...ask, response });
    expect(sent).not.toContain('>Edit</button>');
    expect(sent).not.toContain('>Send</button>');
    expect(sent).toContain('Clear request');
    const open = banner(ask);
    expect(open).toContain('Save draft');
    expect(open).not.toContain('>Edit</button>');
  });
});
