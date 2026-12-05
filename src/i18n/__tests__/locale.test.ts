import { describe, expect, it } from 'vitest';
import { INC_4127_STEPS, SCENARIO_INCIDENT, ScenarioController } from '../../agent/scenarioRunner.ts';
import { sampleGraph } from '../../data/sampleGraph.ts';
import { applyFilter, createDefaultFilter } from '../../graph/filter.ts';
import { localizeGraph, localizeText, localizedSearchText } from '../demoContent.ts';
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  applyDocumentLocale,
  loadLocale,
  saveLocale,
  type Locale,
  type LocaleStorage,
} from '../locale.ts';
import { MESSAGES } from '../messages.ts';

function memoryStorage(initial: Record<string, string> = {}): LocaleStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? (data[key] ?? null) : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
  };
}

function throwingStorage(): LocaleStorage {
  const fail = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  return { getItem: fail, setItem: fail };
}

describe('loadLocale', () => {
  it('defaults to Japanese', () => {
    expect(DEFAULT_LOCALE).toBe('ja');
  });

  it('returns ja when storage is empty', () => {
    expect(loadLocale(memoryStorage())).toBe('ja');
  });

  it.each(['', 'fr', 'EN', 'ja-JP', 'null'])('returns ja for the invalid stored value %j', (value) => {
    expect(loadLocale(memoryStorage({ [LOCALE_STORAGE_KEY]: value }))).toBe('ja');
  });

  it('returns ja when no storage is available', () => {
    expect(loadLocale(undefined)).toBe('ja');
  });

  it('does not throw in the Node test environment with the default storage', () => {
    expect(() => loadLocale()).not.toThrow();
    expect(() => saveLocale('en')).not.toThrow();
  });
});

describe('saveLocale', () => {
  it.each<Locale>(['en', 'ja'])('round-trips %s', (locale) => {
    const storage = memoryStorage();
    expect(saveLocale(locale, storage)).toBe(true);
    expect(storage.data[LOCALE_STORAGE_KEY]).toBe(locale);
    expect(loadLocale(storage)).toBe(locale);
  });

  it('overwrites a previous choice', () => {
    const storage = memoryStorage();
    saveLocale('en', storage);
    saveLocale('ja', storage);
    expect(loadLocale(storage)).toBe('ja');
  });
});

describe('restricted storage', () => {
  it('falls back to ja when reading throws a SecurityError', () => {
    expect(loadLocale(throwingStorage())).toBe('ja');
  });

  it('reports failure instead of throwing when writing throws', () => {
    expect(saveLocale('en', throwingStorage())).toBe(false);
    expect(saveLocale('en', undefined)).toBe(false);
  });
});

describe('applyDocumentLocale', () => {
  it('sets <html lang>', () => {
    const doc = { documentElement: { lang: 'en' } } as unknown as Document;
    applyDocumentLocale('ja', doc);
    expect(doc.documentElement.lang).toBe('ja');
    applyDocumentLocale('en', doc);
    expect(doc.documentElement.lang).toBe('en');
  });

  it('is a no-op without a document', () => {
    expect(() => applyDocumentLocale('ja', undefined)).not.toThrow();
  });
});

describe('messages', () => {
  it('uses the agreed Japanese labels', () => {
    expect(MESSAGES.ja.relation).toEqual({
      suggests: '示唆',
      derives: '派生',
      supports: '支持',
      refutes: '反証',
      concludes: '結論づけ',
      proposes: '提案',
    });
    expect(MESSAGES.ja.kind).toEqual({
      objective: '目的',
      symptom: '事象',
      hypothesis: '仮説',
      evidence: '証拠',
      conclusion: '結論',
      next_action: 'ネクストアクション',
    });
    expect(MESSAGES.ja.kindPlural.symptom).toBe('事象');
    expect(MESSAGES.ja.inspector.conclusions).toBe('結論');
    expect(MESSAGES.en.kind.conclusion).toBe('Conclusion');
    expect(MESSAGES.en.kindPlural.conclusion).toBe('Conclusions');
    expect(MESSAGES.en.relation.concludes).toBe('concludes');
    expect(MESSAGES.en.inspector.conclusions).toBe('Conclusions');
    expect(MESSAGES.ja.header.brandSub).toBe('仮説 DAG');
    expect(MESSAGES.en.header.brandSub).toBe('Hypothesis DAG');
  });
});

describe('settings messages', () => {
  it('uses the agreed Japanese labels', () => {
    const s = MESSAGES.ja.settings;
    expect(s.title).toBe('設定');
    expect(s.open).toBe('設定');
    expect(s.fontPreset).toEqual({ sm: '小', md: '標準', lg: '大', xl: '特大' });
    expect(s.reset).toBe('リセット');
    expect(s.theme).toEqual({ dark: 'ダーク', light: 'ライト' });
    expect(s.direction).toEqual({ RIGHT: '横方向 (LR)', DOWN: '縦方向 (TB)' });
  });

  it('uses the agreed English labels', () => {
    const s = MESSAGES.en.settings;
    expect(s.title).toBe('Settings');
    expect(s.fontPreset).toEqual({ sm: 'Small', md: 'Default', lg: 'Large', xl: 'Extra large' });
    expect(s.reset).toBe('Reset');
    expect(s.theme).toEqual({ dark: 'Dark', light: 'Light' });
    expect(s.direction).toEqual({ RIGHT: 'Left → Right (LR)', DOWN: 'Top → Bottom (TB)' });
  });

  it('fills every key with a non-empty string in both locales', () => {
    const leaves = (value: unknown, path: string): [string, unknown][] =>
      value !== null && typeof value === 'object'
        ? Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`))
        : [[path, value]];
    const ja = leaves(MESSAGES.ja.settings, 'settings');
    const en = leaves(MESSAGES.en.settings, 'settings');
    expect(ja.map(([k]) => k)).toEqual(en.map(([k]) => k));
    for (const [, v] of [...ja, ...en]) {
      expect(typeof v).toBe('string');
      expect((v as string).trim()).not.toBe('');
    }
  });

  it('never uses 症状', () => {
    expect(JSON.stringify(MESSAGES.ja.settings)).not.toContain('症状');
    expect(JSON.stringify(MESSAGES.en.settings)).not.toContain('症状');
  });
});

describe('follow latest messages', () => {
  it('uses the agreed labels in both locales', () => {
    expect(MESSAGES.ja.follow.label).toBe('自動追従');
    expect(MESSAGES.en.follow.label).toBe('Follow');
    expect(MESSAGES.ja.settings.followLatestLabel).toBe('直近更新ノードへの自動フォーカス');
    expect(MESSAGES.en.settings.followLatestLabel).toBe('Auto-focus latest updated node');
  });

  it('fills the same keys with non-empty strings in both locales', () => {
    expect(Object.keys(MESSAGES.ja.follow)).toEqual(Object.keys(MESSAGES.en.follow));
    for (const value of [...Object.values(MESSAGES.ja.follow), ...Object.values(MESSAGES.en.follow)]) {
      expect(value.trim()).not.toBe('');
    }
  });
});

describe('filter toolbar messages', () => {
  it('uses the agreed Japanese labels', () => {
    const f = MESSAGES.ja.filter;
    expect(f.openFilters).toBe('フィルタ');
    expect(f.kind).toBe('種別');
    expect(f.hypothesisStatus).toBe('仮説ステータス');
    expect(f.session).toBe('セッション');
    expect(f.hideInvalidated).toBe('棄却を隠す');
    expect(f.activeCount(3)).toBe('3 件のフィルタを適用中');
    expect(f.hiddenChip(MESSAGES.ja.kind.symptom)).toBe('事象を非表示');
  });

  it('uses the agreed English labels', () => {
    const f = MESSAGES.en.filter;
    expect(f.openFilters).toBe('Filters');
    expect(f.hypothesisStatus).toBe('Hypothesis status');
    expect(f.hideInvalidated).toBe('Hide invalidated');
    expect(f.activeCount(1)).toBe('1 active filter');
    expect(f.activeCount(2)).toBe('2 active filters');
    expect(f.removeFilter('Evidence')).toBe('Remove filter: Evidence');
  });

  it('defines the same keys with non-empty text in both locales', () => {
    const sample = (v: unknown) => (typeof v === 'function' ? (v as (arg: never) => string)(2 as never) : v);
    const ja = Object.entries(MESSAGES.ja.filter);
    const en = Object.entries(MESSAGES.en.filter);
    expect(ja.map(([k]) => k)).toEqual(en.map(([k]) => k));
    for (const [, v] of [...ja, ...en]) {
      const text = sample(v);
      expect(typeof text).toBe('string');
      expect((text as string).trim()).not.toBe('');
    }
  });

  it('never uses 症状', () => {
    expect(JSON.stringify(Object.values(MESSAGES.ja.filter).map((v) => (typeof v === 'function' ? v('x' as never) : v)))).not.toContain('症状');
  });
});

describe('demo content localization', () => {
  it('translates known demo text in ja and passes it through in en', () => {
    expect(localizeText(SCENARIO_INCIDENT.title, 'ja')).toBe('チェックアウト API レイテンシ悪化');
    expect(localizeText(SCENARIO_INCIDENT.title, 'en')).toBe(SCENARIO_INCIDENT.title);
  });

  it('leaves text from other agents untouched', () => {
    expect(localizeText('Kafka consumer lag on payments', 'ja')).toBe('Kafka consumer lag on payments');
    expect(localizeText(undefined, 'ja')).toBeUndefined();
    expect(localizeText('toString', 'ja')).toBe('toString');
  });

  it('covers every static sample title, summary and edge label', () => {
    const ja = localizeGraph(sampleGraph, 'ja');
    for (const node of Object.values(sampleGraph.nodes)) {
      expect(ja.nodes[node.id]?.title, node.id).not.toBe(node.title);
      if (node.summary) expect(ja.nodes[node.id]?.summary, node.id).not.toBe(node.summary);
    }
    for (const edge of Object.values(sampleGraph.edges)) {
      if (edge.label) expect(ja.edges[edge.id]?.label, edge.id).not.toBe(edge.label);
    }
    expect(localizeGraph(sampleGraph, 'en')).toBe(sampleGraph);
  });

  it('translates every demo reference title and never touches URLs', () => {
    const refs = [
      ...Object.values(sampleGraph.nodes).flatMap((n) => n.references ?? []),
      ...new ScenarioController().runAll().flatMap((r) =>
        r.events.flatMap((e) =>
          e.type === 'node_added' || e.type === 'node_updated'
            ? (e.payload.node.references ?? [])
            : e.type === 'status_changed'
              ? (e.payload.references ?? [])
              : [],
        ),
      ),
    ];
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((r) => localizeText(r.title, 'ja') === r.title).map((r) => r.title)).toEqual([]);

    const ja = localizeGraph(sampleGraph, 'ja');
    for (const node of Object.values(sampleGraph.nodes)) {
      const localized = ja.nodes[node.id]?.references;
      expect(localized?.map((r) => r.url), node.id).toEqual(node.references?.map((r) => r.url));
      if (node.references?.length) expect(localized?.[0]?.title, node.id).not.toBe(node.references[0]?.title);
    }
  });

  it('covers every streamed scenario node, edge label and step title', () => {
    const controller = new ScenarioController();
    const titles = new Set<string>();
    const add = (text: string | undefined) => {
      if (text) titles.add(text);
    };
    for (const result of controller.runAll()) {
      add(result.step.title);
      for (const event of result.events) {
        if (event.type === 'node_added') {
          add(event.payload.node.title);
          add(event.payload.node.summary);
        } else if (event.type === 'node_updated') {
          add(event.payload.node.summary);
        } else if (event.type === 'status_changed') {
          add(event.payload.summary);
        } else if (event.type === 'edge_added') {
          add(event.payload.edge.label);
        }
      }
    }
    expect(titles.size).toBeGreaterThan(INC_4127_STEPS.length);
    const missing = [...titles].filter((text) => localizeText(text, 'ja') === text);
    expect(missing).toEqual([]);
  });
});

describe('localized filter search', () => {
  const search = (term: string, locale: Locale) =>
    applyFilter(sampleGraph, { ...createDefaultFilter(), search: term }, (n) => localizedSearchText(n, locale))
      .nodes.map((n) => n.id)
      .sort();

  it('matches Japanese keywords in ja', () => {
    expect(search('コネクションプール', 'ja')).toEqual(['H1']);
    expect(search('スタンピード', 'ja')).toContain('H2');
  });

  it('still matches the English originals in ja', () => {
    expect(search('connection pool', 'ja')).toEqual(['H1']);
    expect(search('stampede', 'ja')).toContain('H2');
  });

  it('matches English keywords in en and ignores Japanese ones', () => {
    expect(search('connection pool', 'en')).toEqual(['H1']);
    expect(search('コネクションプール', 'en')).toEqual([]);
  });
});

describe('conclusion localization', () => {
  it('translates the C1 title, summary, Markdown detail and edge labels in ja only', () => {
    const c1 = sampleGraph.nodes.C1!;
    const ja = localizeGraph(sampleGraph, 'ja');
    expect(ja.nodes.C1?.title).toBe('決済確定のリトライを DB トランザクションの外へ移す');
    expect(ja.nodes.C1?.summary).toMatch(/H5 が根本原因、H1 が障害メカニズム/);
    expect(ja.nodes.C1?.detail).toMatch(/^\*\*因果関係\*\*/);
    expect(ja.nodes.C1?.detail).toContain('**対処**');
    expect(ja.nodes.C1?.summary).not.toContain('症状');
    expect(localizeGraph(sampleGraph, 'en').nodes.C1).toBe(c1);
    const labels = Object.values(ja.edges)
      .filter((e) => e.relation === 'concludes')
      .map((e) => e.label);
    expect(labels).toEqual(['根本原因', '障害メカニズム']);
  });

  it('translates the streamed conclusion identically to the static one', () => {
    const graph = new ScenarioController();
    graph.runAll();
    const streamed = graph.agent.getSnapshot().nodes.C1!;
    const fixed = sampleGraph.nodes.C1!;
    expect([streamed.title, streamed.summary, streamed.detail]).toEqual([fixed.title, fixed.summary, fixed.detail]);
    expect(localizeText(streamed.detail, 'ja')).not.toBe(streamed.detail);
  });

  it('never uses 症状 for symptoms', () => {
    expect(JSON.stringify(MESSAGES.ja)).not.toContain('症状');
  });
});

describe('next action localization', () => {
  it('uses the agreed labels for next actions and proposes', () => {
    expect(MESSAGES.ja.kindPlural.next_action).toBe('ネクストアクション');
    expect(MESSAGES.ja.inspector.nextActions).toBe('ネクストアクション');
    expect(MESSAGES.ja.inspector.proposedFrom).toBe('提案元');
    expect(MESSAGES.ja.canvas.kindHint.next_action).toBe('結論や仮説から導かれた具体的な対処・確認タスク');
    expect(MESSAGES.ja.canvas.relationHint.proposes).toBe('結論や仮説から次のアクションを提案する');
    expect(MESSAGES.en.kind.next_action).toBe('Next action');
    expect(MESSAGES.en.kindPlural.next_action).toBe('Next actions');
    expect(MESSAGES.en.relation.proposes).toBe('proposes');
    expect(MESSAGES.en.inspector.nextActions).toBe('Next actions');
    expect(MESSAGES.en.inspector.proposedFrom).toBe('Proposed from');
    expect(MESSAGES.en.canvas.kindHint.next_action).toBe(
      'Concrete remediation or follow-up task drawn from a conclusion or hypothesis',
    );
    expect(MESSAGES.en.canvas.relationHint.proposes).toBe('A conclusion or hypothesis proposes a concrete next action');
  });

  it('translates the A1 title, summary, Markdown detail and edge label in ja only', () => {
    const a1 = sampleGraph.nodes.A1!;
    const ja = localizeGraph(sampleGraph, 'ja');
    expect(ja.nodes.A1?.title).toBe('修正 PR を出す: 決済確定リトライの切り離しと HikariCP タイムアウトの短縮');
    expect(ja.nodes.A1?.summary).toMatch(/^C1 の対処を実装する。/);
    expect(ja.nodes.A1?.detail).toMatch(/^\*\*実装\*\*/);
    expect(ja.nodes.A1?.detail).toContain('**ロールアウト時の確認**');
    expect(localizeGraph(sampleGraph, 'en').nodes.A1).toBe(a1);
    const labels = Object.values(ja.edges)
      .filter((e) => e.relation === 'proposes')
      .map((e) => e.label);
    expect(labels).toEqual(['修正 PR']);
  });

  it('translates the streamed next action and its step title identically to the static one', () => {
    const graph = new ScenarioController();
    graph.runAll();
    const streamed = graph.agent.getSnapshot().nodes.A1!;
    const fixed = sampleGraph.nodes.A1!;
    expect([streamed.title, streamed.summary, streamed.detail]).toEqual([fixed.title, fixed.summary, fixed.detail]);
    expect(localizeText(streamed.detail, 'ja')).not.toBe(streamed.detail);
    const step = INC_4127_STEPS.find((s) => s.id === 'propose-next-action')!;
    expect(localizeText(step.title, 'ja')).toBe('ネクストアクションを提案: 修正 PR を出す');
  });
});
