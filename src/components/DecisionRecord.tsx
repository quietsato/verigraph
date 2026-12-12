import { useMemo } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import type { DecisionNode, GraphNode, HypothesisGraph } from '../domain/types.ts';
import { actionDecisions, decisionFields, decisions, decisionsFor, recordedGraph } from '../domain/decision.ts';
import { decisionMarkdown, sanitizeLocalAssets, shiftMarkdownHeadings } from '../domain/exportMarkdown.ts';
import { conclusionRationale, rationaleMarkdown } from '../domain/rationale.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { ShareActions } from './ConclusionRationale.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';

type Scope = { projectId: string; investigationId: string };
const link = (id: string) => <NodeRefTag id={id} placement="left" showTitle />;

export function DecisionLinks({ graph, node }: { graph: HypothesisGraph; node: GraphNode }) {
  const { locale } = useI18n();
  const ja = locale === 'ja';
  if (node.kind === 'conclusion') {
    const choices = decisionsFor(graph, node.id);
    return choices.length ? <div className="decision-links">
      <strong>{ja ? 'この結論に基づく判断' : 'Decisions based on this finding'}</strong>
      {choices.map(d => <div key={d.id}>{link(d.id)}{d.stale && <small>{ja ? '要再確認' : 'Needs review'}</small>}</div>)}
    </div> : null;
  }
  const paths = actionDecisions(graph, node);
  return paths.length ? <div className="decision-links">
    <strong>{ja ? '実行と判断をたどる' : 'Trace the action and decision'}</strong>
    {paths.map(e => <div key={e.id}>{node.kind === 'evidence' && <>{link(e.target)} ← </>}{link(e.source)}</div>)}
    {node.kind === 'evidence' && <small>{ja ? '実行との関連を示しています。因果関係は別途確認してください。' : 'An association does not establish causation.'}</small>}
  </div> : null;
}

export function DecisionRecord({ graph, node: d, events, scope, agent }: {
  graph: HypothesisGraph; node: DecisionNode; events?: readonly GraphEvent[]; scope: Scope | null; agent?: Scope;
}) {
  const { locale, t } = useI18n();
  const ja = locale === 'ja';
  const old = useMemo(() => recordedGraph(d, events ?? []), [events, d]);
  const successor = decisions(graph).find(n => n.replaces === d.id);
  const prior = d.replaces ? graph.nodes[d.replaces] : undefined;
  const ref = [scope?.projectId, scope?.investigationId, d.id].filter(Boolean).join('/');
  const inputs = d.basis.map(b => ({ b, then: old && conclusionRationale(old, b.id), now: conclusionRationale(graph, b.id) }));
  const unavailable = ja ? 'この版の検証履歴は復元できません。保存済みの前提のみ表示します。' :
    'Historical verification is unavailable. Only the recorded inputs are shown.';
  const changes = new Set<string>();
  const priorityChange = prior?.kind === 'decision' && prior.priority !== d.priority
    ? (ja ? '優先した条件の変更' : 'Priority changed') + ' · ' + prior.priority + ' → ' + d.priority : undefined;
  const actions = new Set(Object.values(graph.edges)
    .filter(e => e.source === d.id && e.relation === 'proposes').map(e => e.target));
  for (const e of Object.values(graph.edges)) {
    if (!actions.has(e.target)) continue;
    const observation = graph.nodes[e.source];
    if (observation?.kind !== 'evidence') continue;
    changes.add([e.target, graph.nodes[e.target]?.title, observation.retracted ? t.evidence.retracted : t.relation[e.relation],
      observation.id, observation.title, observation.retracted ? observation.retractedReason : observation.summary,
      observation.source, ja ? '実行との因果関係は別途確認してください。' : 'An association does not establish causation.']
      .filter(Boolean).join(' · '));
  }
  if (successor) changes.add((ja ? '後の判断' : 'Replaced by') + ' · ' + successor.id + ' ' + successor.title);
  for (const { b, then, now } of inputs) {
    if (!now) continue;
    if (b.title !== now.conclusion.title || b.summary !== now.conclusion.summary) {
      changes.add([b.id, now.conclusion.title, now.conclusion.summary].filter(Boolean).join(' · '));
    }
    if (!then) continue;
    if (then.conclusion.detail !== now.conclusion.detail) {
      changes.add(b.id + (ja ? ' · 検証詳細を変更' : ' · Details changed'));
    }
    const before = new Map(then.nodes.map(n => [n.id, n]));
    for (const n of now.nodes) {
      const prev = before.get(n.id);
      if (n.id === b.id) continue;
      if (prev && n.kind === 'evidence' && n.retracted && prev.kind === 'evidence' && !prev.retracted) {
        changes.add([t.evidence.retracted, n.id, n.title, n.retractedReason].filter(Boolean).join(' · '));
      } else if (!prev || prev.title !== n.title || prev.summary !== n.summary || prev.detail !== n.detail ||
        (n.kind === 'hypothesis' && prev.kind === 'hypothesis' && n.status !== prev.status) ||
        (n.kind === 'evidence' && prev.kind === 'evidence' && (prev.retracted !== n.retracted || prev.source !== n.source || prev.retractedReason !== n.retractedReason))) {
        changes.add([!prev ? (ja ? '追加' : 'Added') : (ja ? '更新' : 'Updated'), n.id, n.title, n.kind === 'hypothesis' && t.status[n.status], n.summary,
          n.kind === 'evidence' && n.source, n.kind === 'evidence' && n.retracted && (n.retractedReason || t.evidence.retracted)].filter(Boolean).join(' · '));
      }
    }
    for (const [mark, from, to] of [[ja ? '関連を追加' : 'Linked', now, then], [ja ? '関連を解除' : 'Unlinked', then, now]] as const) {
      const identity = (e: typeof to.edges[number]) => JSON.stringify([e.source, e.target, e.relation, e.label]);
      const retained = new Set(to.edges.map(identity));
      for (const e of from.edges) if (!retained.has(identity(e))) {
        changes.add([mark, e.source, t.relation[e.relation], e.target, e.label].filter(Boolean).join(' · '));
      }
    }
  }
  const markdown = () => {
    const lines = ['# ' + ref, decisionMarkdown(d, locale)];
    if (priorityChange) lines.push(priorityChange);
    for (const { then } of inputs) {
      if (then) lines.push(shiftMarkdownHeadings(rationaleMarkdown(then, locale, scope ?? {}), 2));
    }
    if (!old) lines.push(unavailable);
    if (changes.size) lines.push(ja ? '## 記録後の変更' : '## Changes since recording', ...changes);
    return sanitizeLocalAssets(lines.join('\n\n'));
  };
  return <div className="decision-record">
    {(d.replaces || successor) && <div className="decision-links">
      {d.replaces && <div>{ja ? '以前の判断' : 'Replaces'} {link(d.replaces)}</div>}
      {priorityChange && <small>{priorityChange}</small>}
      {successor && <div>{ja ? '後の判断' : 'Replaced by'} {link(successor.id)}</div>}
    </div>}
    <dl>{decisionFields(d, locale).map(([name, value]) =>
      <div key={name}><dt>{name}</dt><dd>{value === d.decidedAt
        ? <time dateTime={value}>{new Date(value).toISOString().slice(0, 16).replace('T', ' ')} UTC</time>
        : value}</dd></div>)}</dl>
    <h3>{ja ? '記録時の前提' : 'Recorded inputs'} · v{d.basisVersion}</h3>
    {!old && <small>{unavailable}</small>}
    {inputs.map(({ b, then }) => <section key={b.id}>
      <strong>{b.id}　{b.title}</strong>
      {b.summary && <p>{b.summary}</p>}
      {then && <details>
        <summary>{ja ? '当時の仮説と証拠' : 'Hypotheses and evidence at the time'}</summary>
        {then.direct.map(h => <div key={h.id} className="decision-claim">
          <strong>{t.status[h.status]} · {h.id} {h.title}</strong>
          {then.edges.filter(e => e.source === h.id && e.target === b.id && e.label).map(e => <div key={e.id}>→ {e.label}</div>)}
          {then.edges.filter(e => e.target === h.id && (e.relation === 'supports' || e.relation === 'refutes')).map(e => {
            const evidence = old?.nodes[e.source];
            if (evidence?.kind !== 'evidence') return null;
            return <p key={e.id}>{evidence.retracted ? t.evidence.retracted : t.relation[e.relation]} · {e.source} {evidence.title}
              {evidence.retracted ? ' · ' + (evidence.retractedReason || t.evidence.retractedNoReason) : evidence.summary && ' · ' + evidence.summary}</p>;
          })}
        </div>)}
        {!then.direct.length && <p>{ja ? '関連付けられた仮説はありません。' : 'No linked hypotheses.'}</p>}
      </details>}
      <small>{ja ? '現在の結論' : 'Current finding'} {link(b.id)}</small>
    </section>)}
    {changes.size > 0 && <details className="decision-changes">
      <summary>{ja ? '記録後の変更' : 'Changes since recording'} ({changes.size})</summary>
      {[...changes].map(c => <p key={c}>{c}</p>)}
    </details>}
    <ShareActions version={graph.version} agent={agent} markdown={markdown}
      chat={() => [ref, d.title, ...d.basis.map(b => b.id + ' · v' + d.basisVersion + ' ' + b.title)].join('\n')} />
  </div>;
}
