import { ArrowUpRight, Bot, CircleHelp, Scale, Target, UserRound } from 'lucide-react';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { useMemo } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import type { DecisionNode, GraphNode, HypothesisGraph } from '../domain/types.ts';
import { actionDecisions, decisions, decisionsFor, recordedGraph } from '../domain/decision.ts';
import { decisionMarkdown, sanitizeLocalAssets } from '../domain/exportMarkdown.ts';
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
    const changed = node.stale?.fromNodeIds ?? [];
    const withdrawn = changed.filter(id => {
      const source = graph.nodes[id];
      return source?.kind === 'evidence' && source.retracted;
    });
    const first = withdrawn[0] ?? changed[0];
    return <>
      {first && <div className="decision-links conclusion-review">
        <strong>{withdrawn.length ? (ja ? '根拠の取り下げ' : 'Withdrawn evidence') : (ja ? '根拠の変更' : 'Changed inputs')}</strong>
        {link(first)}
        {changed.length > 1 && <small>{ja ? 'ほか' : 'and'} {changed.length - 1} {ja ? '件の変更' : 'other changes'}</small>}
      </div>}
      {choices.length > 0 && <div className="decision-links">
        <strong>{ja ? 'この結論に基づく判断' : 'Decisions based on this finding'}</strong>
        {choices.map(d => <div key={d.id}>{link(d.id)}{d.stale && <small>{ja ? '要再確認' : 'Needs review'}</small>}</div>)}
      </div>}
    </>;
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
  const outcomes = new Map<string, { action: string; observation: string; relation: string }>();
  const actions = new Set(Object.values(graph.edges)
    .filter(e => e.source === d.id && e.relation === 'proposes').map(e => e.target));
  for (const e of Object.values(graph.edges)) {
    if (!actions.has(e.target)) continue;
    const observation = graph.nodes[e.source];
    if (observation?.kind !== 'evidence') continue;
    const outcome = [e.target, graph.nodes[e.target]?.title, observation.retracted ? t.evidence.retracted : t.relation[e.relation],
      observation.id, observation.title, observation.retracted ? observation.retractedReason : observation.summary,
      observation.source, ja ? '実行との因果関係は別途確認してください。' : 'An association does not establish causation.']
      .filter(Boolean).join(' · ');
    outcomes.set(outcome, { action: e.target, observation: observation.id, relation: t.relation[e.relation] });
    changes.add(outcome);
  }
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
    const rationales = inputs.flatMap(({ then }) => then ? [rationaleMarkdown(then, locale, scope ?? {})] : []);
    const lines = [decisionMarkdown(d, locale, true, { ref, priorityChange, rationales })];
    if (!old) lines.push(unavailable);
    if (changes.size || successor) lines.push(ja ? '## 記録後の変更' : '## Changes since recording', ...changes);
    if (successor) lines.push((ja ? '後の判断' : 'Replaced by') + ' · ' + successor.id + ' ' + successor.title);
    return sanitizeLocalAssets(lines.join('\n\n'));
  };
  const ActorIcon = d.decider === 'ai' ? Bot : d.decider === 'human' ? UserRound : CircleHelp;
  const actor = d.decider === 'ai' ? 'AI' : d.decider === 'human' ? (ja ? '人間' : 'Human') : (ja ? '決定者不明' : 'Unknown');
  const writer = d.createdBy?.label || d.createdBy?.sessionId || (ja ? '記録なし' : 'Not recorded');
  const context = [
    [ja ? '見直す条件' : 'Revisit when', d.revisit],
    [ja ? '見送った案' : 'Rejected', d.alternatives],
    [ja ? '保留した案' : 'Deferred', d.deferred],
    [ja ? '委譲の範囲' : 'Delegation', d.delegation],
  ].filter((row): row is [string, string] => !!row[1]);
  const changedNodes = d.stale?.fromNodeIds.map(id => {
    const n = graph.nodes[id];
    const withdrawn = n?.kind === 'evidence' && n.retracted;
    return <div key={id}>{link(id)}{withdrawn && <small>{t.evidence.retracted}</small>}</div>;
  }) ?? [];
  const reviewReason = d.stale?.reason === 'action_evidence_changed'
    ? (ja ? '実行後の反証' : 'Counterevidence about the action')
    : (ja ? '判断の根拠に変更があります' : 'The basis for this decision changed');
  return <div className="decision-record" key={d.id}>
    <div className="decision-byline">
      <strong><span className="visually-hidden">{ja ? '決定者' : 'Decided by'}</span><ActorIcon size={15} aria-hidden />{[actor, d.deciderName].filter(Boolean).join(' · ')}</strong>
      <span>{ja ? '記録者' : 'Recorded by'} <span>{writer}</span></span>
    </div>
    {successor && <div className="decision-links decision-history decision-replaced">
      <div><span>{ja ? '再判断済み' : 'Replaced by'}</span>{link(successor.id)}</div>
      {d.stale && changedNodes.length === 1 && <div className="stale-banner-from">
        <span className="stale-banner-reason">{reviewReason}</span>{changedNodes[0]}
      </div>}
    </div>}
    <div className="decision-reason" data-field="summary">
      {successor
        ? <strong className="decision-original">{ja ? '当時の判断理由' : 'Original rationale'}</strong>
        : <span className="visually-hidden">{ja ? '選択の理由' : 'Reason for choosing'}</span>}
      <MarkdownSummary text={d.summary ?? ''} placement="left" className="summary-text" />
    </div>
    <dl className="decision-balance">
      <div><dt><Target size={15} aria-hidden />{ja ? '優先したこと' : 'Priority'}</dt>
        <dd>{d.priority}{priorityChange && prior?.kind === 'decision' &&
          <small>{ja ? prior.id + ' では' : 'Previously (' + prior.id + ')'} {prior.priority}</small>}</dd>
      </div>
      <div><dt><Scale size={15} aria-hidden />{ja ? '受け入れた欠点' : 'Tradeoff'}</dt><dd>{d.tradeoff}</dd></div>
    </dl>
    {context.length > 0 && <dl className="decision-context">
      {context.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>}
    {d.replaces && <div className="decision-links decision-history">
      <div><span>{ja ? '以前の判断' : 'Replaces'}</span>{link(d.replaces)}</div>
    </div>}
    {(changes.size > 0 || d.stale) && <div className="decision-review">
      {d.stale && (!successor || changedNodes.length !== 1) && <>
        <strong className="stale-banner-reason">{reviewReason}</strong>
        <div className="stale-banner-from">
          {changedNodes.slice(0, 3)}
          {changedNodes.length > 3 && <details><summary>{ja ? 'ほか' : 'More'} {changedNodes.length - 3}</summary>{changedNodes.slice(3)}</details>}
        </div>
      </>}
      {changes.size > 0 && <details className="decision-changes">
        <summary>{ja ? '記録後の変更' : 'Changes since recording'} ({changes.size})</summary>
        {[...changes].map(c => {
          const outcome = outcomes.get(c);
          const observation = outcome && graph.nodes[outcome.observation];
          if (!outcome || observation?.kind !== 'evidence') return <p key={c}>{c}</p>;
          return <div className="decision-outcome" key={c}>
            <div>{ja ? '実行' : 'Action'}　{link(outcome.action)}</div>
            <div>{observation.retracted ? t.evidence.retracted : outcome.relation}　{link(observation.id)}</div>
            <p>{observation.retracted ? observation.retractedReason : observation.summary}</p>
            {observation.source && <small>{observation.source}</small>}
          </div>;
        })}
        {outcomes.size > 0 && <small>{ja ? '実行との因果関係は別途確認してください。' : 'An association does not establish causation.'}</small>}
      </details>}
    </div>}
    <h3>{ja ? '記録時の前提' : 'Recorded inputs'} <small>v{d.basisVersion}</small></h3>
    {!old && <small>{unavailable}</small>}
    {inputs.map(({ b, then, now }) => {
      const revised = now && (now.conclusion.title !== b.title || now.conclusion.summary !== b.summary);
      return <section key={b.id}>
        <strong><span>{b.id}</span>{b.title}</strong>
        {b.summary && <p>{b.summary}</p>}
        <div className="decision-source" data-revised={revised || undefined}>
          <NodeRefTag id={b.id} placement="left"><span className="visually-hidden">{b.id} </span>{revised ? (ja ? '更新後の結論' : 'Revised finding') : (ja ? '現在の結論' : 'Current finding')} <ArrowUpRight size={14} aria-hidden /></NodeRefTag>
        </div>
        {then && <details>
          <summary>{ja ? '当時の仮説と証拠' : 'Hypotheses and evidence at the time'}</summary>
          {then.direct.map(h => <div key={h.id} className="decision-claim">
            <strong>{t.status[h.status]} · {h.id} {h.title}</strong>
            {then.edges.filter(e => e.source === h.id && e.target === b.id && e.label).map(e => <div key={e.id}>→ {e.label}</div>)}
            {then.edges.filter(e => e.target === h.id && (e.relation === 'supports' || e.relation === 'refutes')).map(e => {
              const evidence = old?.nodes[e.source];
              if (evidence?.kind !== 'evidence') return null;
              return <p key={e.id}>{evidence.retracted ? t.evidence.retracted : t.relation[e.relation]} · {e.source} {evidence.title}
                {evidence.retracted ? ' · ' + (evidence.retractedReason || t.evidence.retractedNoReason) : evidence.summary && ' · ' + evidence.summary}
                {evidence.source && <small>{evidence.source}</small>}
              </p>;
            })}
          </div>)}
          {!then.direct.length && <p>{ja ? '関連付けられた仮説はありません。' : 'No linked hypotheses.'}</p>}
        </details>}
      </section>;
    })}
    <ShareActions version={graph.version} agent={agent} markdown={markdown}
      chat={() => [ref, d.title, ...d.basis.map(b => b.id + ' · v' + d.basisVersion + ' ' + b.title)].join('\n')} />
  </div>;
}
