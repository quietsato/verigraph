import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { stillAsking, unansweredAsks, type AwaitingHumanInfo, type GraphNode, type HypothesisGraph } from '../../domain/types.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { NodeRefProvider } from '../NodeRefContext.tsx';
import { AwaitingHumanBanner, AwaitingHumanForm } from '../InspectorPanel.tsx';
import { MemoInbox } from '../MemoInbox.tsx';
import { isDraftChord, isSubmitChord } from '../keys.ts';

const at = '2026-12-01T00:00:00.000Z';
const ask: AwaitingHumanInfo = { ask: 'Close the workspace?', options: ['Keep it', 'Close it'], requestedAt: at };

const inEnglish = (children: ReturnType<typeof createElement>, graph: HypothesisGraph = { nodes: {}, edges: {}, version: 1 }) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      initialLocale: 'en',
      children: createElement(NodeRefProvider, { graph, visibleIds: new Set<string>(), jumpTo: () => {}, children }),
    }),
  );

const asking = (id: string, response?: { draft?: true }) =>
  ({ id, kind: 'next_action', title: id, awaitingHuman: { ...ask, ...(response ? { response: { outcome: 'respond', respondedAt: at, ...response } } : {}) } }) as unknown as GraphNode;
const graphOf = (...nodes: GraphNode[]) => ({ nodes: Object.fromEntries(nodes.map((n) => [n.id, n])), edges: {}, version: 1 }) as unknown as HypothesisGraph;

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

describe('unansweredAsks', () => {
  it('counts the other asks with neither an answer nor a draft', () => {
    expect(unansweredAsks(graphOf(asking('A1')), 'A1')).toBe(0);
    expect(unansweredAsks(graphOf(asking('A1'), asking('A2'), asking('A3')), 'A1')).toBe(2);
    expect(unansweredAsks(graphOf(asking('A1'), asking('A2', { draft: true }), asking('A3', {})), 'A1')).toBe(0);
  });
});

describe('answer form by what is left to answer', () => {
  const form = (graph: HypothesisGraph) =>
    inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true, nodeId: 'A1' }), graph);

  it('offers only Add to draft while another question is unanswered', () => {
    const html = form(graphOf(asking('A1'), asking('A2'), asking('A3')));
    expect(html).toContain('Add to draft');
    expect(html).toContain('title="All answers are sent together when you answer the last question"');
    expect(html).toContain('2 more to send all');
    expect(html).not.toContain('Save draft');
    expect(html).not.toContain('>Answer<');
  });

  it('offers Answer and Save draft on the last question, drafts elsewhere or not', () => {
    for (const graph of [graphOf(asking('A1')), graphOf(asking('A1'), asking('A2', { draft: true }))]) {
      const html = form(graph);
      expect(html).toContain('Save draft');
      expect(html).toContain('Answer</button>');
      expect(html).not.toContain('Add to draft');
    }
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

  it('puts a quiet Decline first, before Close silently and the send buttons', () => {
    const html = inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true, onDismiss: async () => true }));
    expect(html).toMatch(/class="awaiting-secondary is-quiet"[^>]*><svg[^>]*lucide-ban[\s\S]*?Decline<\/button>/);
    expect(html.indexOf('Decline')).toBeLessThan(html.indexOf('Close silently'));
    expect(html.indexOf('Close silently')).toBeLessThan(html.indexOf('awaiting-submit-group'));
  });

  it('fills in a draft being edited', () => {
    const html = inEnglish(
      createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true, initial: { option: 'Close it', text: 'after the release' } }),
    );
    expect(html).toContain('after the release</textarea>');
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain('checked=""/><span>Close it');
    expect(html).toContain('type="radio"');
    const both = inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, multiSelect: true, onRespond: async () => true, initial: { options: ['Keep it', 'Close it'] } }));
    expect(both.match(/type="checkbox" checked=""/g)).toHaveLength(2);
    // An answer saved with several picks before the question took one keeps only the first on a radio.
    const legacy = inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true, initial: { options: ['Keep it', 'Close it'] } }));
    expect(legacy.match(/checked=""/g)).toHaveLength(1);
  });

  it('offers radio buttons with a text-only row, and checkboxes only for a multi-choice question', () => {
    const single = inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, onRespond: async () => true }));
    expect(single).toContain('type="radio"');
    expect(single).toContain('Reply in text');
    expect(single).not.toContain('type="checkbox"');
    expect(single).not.toContain('Pick any that apply');
    const multi = inEnglish(createElement(AwaitingHumanForm, { ask: ask.ask, options: ask.options, multiSelect: true, onRespond: async () => true }));
    expect(multi).toContain('type="checkbox"');
    expect(multi).toContain('Pick any that apply');
    expect(multi).not.toContain('type="radio"');
    expect(multi).not.toContain('Reply in text');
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

describe('memo form', () => {
  const form = (graph: HypothesisGraph) =>
    inEnglish(createElement(MemoInbox, { memos: [], onAdd: async () => true, formatTime: (iso: string) => iso }), graph);

  it('offers Send beside Add to draft while no question is unanswered', () => {
    for (const graph of [graphOf(), graphOf(asking('A1', {})), graphOf(asking('A1', { draft: true }))]) {
      const html = form(graph);
      expect(html).toContain('Send</button>');
      expect(html).toContain('Add to draft');
      expect(html).toContain('⌘↵ Send · ⇧⌘↵ Add to draft');
    }
  });

  it('offers only Add to draft while a question is unanswered', () => {
    const html = form(graphOf(asking('A1')));
    expect(html).toContain('Add to draft');
    expect(html).toContain('Sent with your answers');
    expect(html).not.toContain('Send</button>');
  });
});
