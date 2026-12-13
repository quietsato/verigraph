import type { GraphEvent } from './events.ts';
import { graphAtVersion } from './graphReducer.ts';
import type { DecisionNode, DecisionOption, GraphNode, HypothesisGraph } from './types.ts';

export function decisions(graph: HypothesisGraph): DecisionNode[] {
  return Object.values(graph.nodes).filter((n): n is DecisionNode => n.kind === 'decision');
}

export function decisionsFor(graph: HypothesisGraph, conclusionId: string) {
  const all = decisions(graph);
  const replaced = new Set(all.map(d => d.replaces));
  return all.filter(d => !replaced.has(d.id) && d.basis.some(b => b.id === conclusionId));
}

export function decisionFields(d: DecisionNode, locale: 'ja' | 'en'): [string, string][] {
  const ja = locale === 'ja';
  const review = d.comparison?.phase === 'review';
  const actor = d.decider === 'human' ? (ja ? '人間' : 'Human') : d.decider === 'ai' ? 'AI' : (ja ? '不明' : 'Unknown');
  const by = d.createdBy;
  const fields: [string, string | undefined][] = [
    [ja ? '状態' : 'Phase', d.comparison && (review ? (ja ? '検討中・未決定' : 'In review · no decision yet') : (ja ? '決定済み' : 'Decided'))],
    [ja ? '決定者' : 'Decided by', review ? undefined : [actor, d.deciderName].filter(Boolean).join(' · ')],
    [ja ? '判断日時' : 'Decided at', review || d.decidedAt === d.createdAt ? undefined : d.decidedAt],
    [ja ? '記録日時' : 'Recorded at', d.createdAt],
    [ja ? '記録者' : 'Recorded by', by?.label || by?.sessionId || (ja ? '記録なし' : 'Not recorded')],
    [ja ? '委譲の範囲' : 'Delegation', review ? undefined : d.delegation],
    [ja ? (review ? '優先する条件' : '優先した条件') : 'Priority', d.priority],
    [ja ? '受け入れた欠点' : 'Tradeoff', review ? undefined : d.tradeoff],
    [ja ? '見送った案と理由' : 'Rejected options and reasons', d.alternatives],
    [ja ? '判断を保留した案' : 'Deferred options', d.deferred],
    [ja ? '見直し条件' : 'Revisit when', d.revisit],
  ];
  return fields.filter((field): field is [string, string] => !!field[1]);
}

/** Present the outcome first without changing the recorded order of the remaining options. */
export function selectedFirst(options: readonly DecisionOption[]): readonly DecisionOption[] {
  const i = options.findIndex(o => o.status === 'selected');
  return i < 1 ? options : [options[i]!, ...options.slice(0, i), ...options.slice(i + 1)];
}

const statusLabels = {
  selected: { ja: '採用', en: 'Selected' },
  deferred: { ja: '保留', en: 'Deferred' },
  rejected: { ja: '見送り', en: 'Rejected' },
  recommended: { ja: '推奨', en: 'Recommended' },
  considering: { ja: '検討中', en: 'Under consideration' },
};

export function optionStatus(status: DecisionOption['status'], locale: 'ja' | 'en'): string {
  return statusLabels[status][locale];
}

/** Compare only explicit revisions. Shared criteria or conclusions do not establish a revision. */
export function comparisonChanges(d: DecisionNode, prior: DecisionNode | undefined, locale: 'ja' | 'en',
  format: 'full' | 'index' = 'full'): string[] {
  if (!prior?.comparison || !d.comparison || d.replaces !== prior.id) return [];
  const ja = locale === 'ja';
  const lines: string[] = [];
  const change = (field: string, before?: string, after?: string, showValues = false) => {
    if (before !== after) lines.push(format === 'index' && !showValues ? field : `${field} · ${before ?? '—'} → ${after ?? '—'}`);
  };
  change(ja ? '問い' : 'Question', prior.comparison.question, d.comparison.question);
  const oldCriteria = new Set(prior.comparison.criteria);
  for (const criterion of d.comparison.criteria) {
    if (!oldCriteria.delete(criterion)) lines.push(`${ja ? '比較基準を追加' : 'Criterion added'} · ${criterion}`);
  }
  for (const criterion of oldCriteria) lines.push(`${ja ? '比較基準を削除' : 'Criterion removed'} · ${criterion}`);
  const remaining = new Map(prior.comparison.options.map(o => [o.id, o]));
  const assessment = (a?: DecisionOption['assessments'][number]) =>
    a && (a.basis?.length ? `${a.text} [${[...a.basis].sort().join(', ')}]` : a.text);
  for (const option of d.comparison.options) {
    const old = remaining.get(option.id);
    const label = `${option.id} · ${option.title}`;
    if (!old) {
      lines.push(`${ja ? '追加' : 'Added'} · ${label} · ${optionStatus(option.status, locale)}`);
      continue;
    }
    remaining.delete(option.id);
    change(option.id, old.title, option.title, true);
    change(label, optionStatus(old.status, locale), optionStatus(option.status, locale), true);
    change(label + (ja ? ' · 概要' : ' · Summary'), old.summary, option.summary);
    const sources = (o: DecisionOption) => o.references?.map(r => r.title + ' ' + r.url).join(' · ');
    change(label + (ja ? ' · 資料' : ' · Sources'), sources(old), sources(option));
    change(label + (ja ? ' · 画面例' : ' · Preview'), old.previewUrl, option.previewUrl);
    change(label + (ja ? ' · 理由' : ' · Reason'), old.reason, option.reason);
    change(label + (ja ? ' · 見直し条件' : ' · Revisit when'), old.revisit, option.revisit);
    const before = new Map(old.assessments.map(a => [a.criterion, a]));
    const after = new Map(option.assessments.map(a => [a.criterion, a]));
    for (const criterion of new Set([...before.keys(), ...after.keys()])) {
      change(`${label} · ${criterion}`, assessment(before.get(criterion)), assessment(after.get(criterion)));
    }
  }
  for (const old of remaining.values()) {
    lines.push(`${ja ? '比較から除外' : 'Removed from comparison'} · ${old.id} · ${old.title} · ${optionStatus(old.status, locale)}`);
  }
  return lines;
}

/** Inspector events arrive newest first. A partial log cannot stand in for the recorded inputs. */
export function recordedGraph(d: DecisionNode, newest: readonly GraphEvent[]): HypothesisGraph | undefined {
  const events = newest.filter(e => e.version <= d.basisVersion).reverse();
  if (events.at(-1)?.version !== d.basisVersion) return;
  const snapshot = events.map(e => e.type).lastIndexOf('snapshot');
  const history = snapshot < 0 ? events : events.slice(snapshot);
  if (history.some((e, i) => i > 0 && e.seq !== history[i - 1]!.seq + 1)) return;
  const historical = graphAtVersion(history, d.basisVersion);
  if (!historical || !d.basis.every(b => {
    const n = historical.nodes[b.id];
    return n?.kind === 'conclusion' && n.title === b.title && n.summary === b.summary && n.updatedAt === b.updatedAt;
  })) return;
  return historical;
}

/** Trace one recorded action through an observation. Association alone cannot establish causation. */
export function actionDecisions(graph: HypothesisGraph, node: GraphNode) {
  if (node.kind !== 'evidence' && node.kind !== 'next_action') return [];
  const edges = Object.values(graph.edges);
  const actions = node.kind === 'next_action' ? [node.id] :
    edges.filter(e => e.source === node.id && graph.nodes[e.target]?.kind === 'next_action').map(e => e.target);
  return edges.filter(e => actions.includes(e.target) && e.relation === 'proposes' && graph.nodes[e.source]?.kind === 'decision');
}
