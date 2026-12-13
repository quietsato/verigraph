import { useDecisionNotes } from './DecisionNotes.tsx';
import { useOptionFocus } from './OptionBranches.tsx';
import { ArrowUpRight, Columns2, FileText, GitPullRequest, History } from 'lucide-react';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { AgentRequestComposer } from './AgentRequest.tsx';
import { OptionTable, comparisonPrompt } from './DecisionComparison.tsx';
import { useMemo, useState, useRef } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import { nextActionStatus, type DecisionNode, type GraphNode, type HypothesisGraph } from '../domain/types.ts';
import { comparisonChanges, actionDecisions, decisions, decisionsFor, recordedGraph } from '../domain/decision.ts';
import { decisionMarkdown, sanitizeLocalAssets } from '../domain/exportMarkdown.ts';
import { conclusionRationale, rationaleMarkdown } from '../domain/rationale.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { ShareActions } from './ConclusionRationale.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';

type Scope = { projectId: string; investigationId: string };
const link = (id: string) => <NodeRefTag id={id} placement="left" showTitle />;

export function DecisionLinks({ graph, node }: { graph: HypothesisGraph; node: GraphNode }) {
  const { locale, t } = useI18n();
  const ja = locale === 'ja';
  if (node.kind === 'conclusion') {
    const choices = decisionsFor(graph, node.id);
    return choices.length ? <div className="decision-links conclusion-choices">
      <strong>{ja ? 'この結論に基づく判断' : 'Decisions based on this finding'}</strong>
      {choices.map(d => <div key={d.id}>{d.comparison?.phase === 'review' && <small>{t.reviewLabel} </small>}{link(d.id)}</div>)}
    </div> : null;
  }
  const paths = actionDecisions(graph, node);
  return paths.length ? <div className="decision-links">
    <strong>{ja ? '実行と判断をたどる' : 'Trace the action and decision'}</strong>
    {paths.map(e => <div key={e.id}>{node.kind === 'evidence' && <>{link(e.target)} ← </>}{link(e.source)}</div>)}
    {node.kind === 'evidence' && <small>{ja ? '実行との関連を示しています。因果関係は別途確認してください。' : 'An association does not establish causation.'}</small>}
  </div> : null;
}

export function DecisionRecord({ graph, node: d, events, loadingHistory, scope, agent, onRequest }: {
  onRequest?: (ask: string) => Promise<boolean>;
  graph: HypothesisGraph; node: DecisionNode; loadingHistory?: boolean; events?: readonly GraphEvent[]; scope: Scope | null; agent?: Scope;
}) {
  const { locale, t } = useI18n();
  const ja = locale === 'ja';
  const personal = useDecisionNotes(d, scope);
  const [includePrior, setIncludePrior] = useState(false);
  const [focus, setFocus] = useOptionFocus(d.id);
  const updates = useRef<HTMLDetailsElement>(null);
  const sections = useRef(new Map<string, HTMLDetailsElement>());
  const review = d.comparison?.phase === 'review';
  const old = useMemo(() => recordedGraph(d, events ?? []), [events, d]);
  const successor = decisions(graph).find(n => n.replaces === d.id);
  const prior = d.replaces ? graph.nodes[d.replaces] : undefined;
  const ref = [scope?.projectId, scope?.investigationId, d.id].filter(Boolean).join('/');
  const diffs = comparisonChanges(d, prior?.kind === 'decision' ? prior : undefined, locale);
  const prompt = focus ? [ref, comparisonPrompt(d, focus, ja)].join('\n') : '';
  const inputs = d.basis.map(b => ({ b, then: old && conclusionRationale(old, b.id), now: conclusionRationale(graph, b.id) }));
  const unavailable = ja ? 'この版の検証履歴は復元できません。保存済みの前提のみ表示します。' :
    'Historical verification is unavailable. Only the recorded inputs are shown.';
  const changedInputs = new Set<string>();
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
    const count = changes.size;
    if (b.updatedAt !== now.conclusion.updatedAt || now.nodes.some(n => d.stale?.fromNodeIds.includes(n.id))) changedInputs.add(b.id);
    if (b.title !== now.conclusion.title || b.summary !== now.conclusion.summary) {
      changes.add([b.id, now.conclusion.title, now.conclusion.summary].filter(Boolean).join(' · '));
    }
    if (changes.size > count) changedInputs.add(b.id);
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
    if (changes.size > count || now.nodes.some(n => {
      const previous = before.get(n.id);
      return previous && previous.updatedAt !== n.updatedAt;
    })) changedInputs.add(b.id);
  }
  const markdown = () => {
    const rationales = inputs.flatMap(({ then }) => then ? [rationaleMarkdown(then, locale, scope ?? {})] : []);
    const lines = [decisionMarkdown(d, locale, true, { ref, graph, priorityChange, rationales, changed: changedInputs, includesPriorTable: includePrior })];
    if (!old) lines.push(unavailable);
    if (changes.size || successor) lines.push(ja ? '## 記録後の変更' : '## Changes since recording', ...changes);
    if (successor) lines.push((ja ? review ? '次の記録' : '後の判断' : 'Replaced by') + ' · ' + successor.id + ' ' + successor.title);
    if (includePrior && prior?.kind === 'decision') {
      lines.push(ja ? '## 前回の記録' : '## Previous record',
        decisionMarkdown(prior, locale, true, { graph, ref: [scope?.projectId, scope?.investigationId, prior.id].filter(Boolean).join('/') }));
    }
    return sanitizeLocalAssets(lines.join('\n\n'));
  };
  const actor = review ? (ja ? '検討中・未決定' : 'In review · undecided') : d.decider === 'ai' ? 'AI' : d.decider === 'human' ? (ja ? '人間' : 'Human') : (ja ? '決定者不明' : 'Unknown');
  const writer = d.createdBy?.label || d.createdBy?.sessionId || (ja ? '記録なし' : 'Not recorded');
  const context = [
    [ja ? '見直す条件' : 'Revisit when', d.revisit],
    [ja ? '見送った案' : 'Rejected', d.alternatives],
    [ja ? '保留した案' : 'Deferred', d.deferred],
    [ja ? '委譲の範囲' : 'Delegation', d.delegation],
  ].filter((row): row is [string, string] => !!row[1]);
  const affected = [...(d.stale?.fromNodeIds ?? [])];
  const withdrawn = affected.find(id => {
    const n = graph.nodes[id];
    return n?.kind === 'evidence' && n.retracted;
  });
  const first = withdrawn ?? affected[0];
  const hasUpdates = changes.size > 0 || !!d.stale;
  const hasDiff = diffs.length > 0 || !!(d.comparison && priorityChange);
  function reveal(el?: HTMLDetailsElement | null) {
    if (!el) return;
    el.open = true;
    el.querySelector('summary')?.focus();
    el.scrollIntoView({ block: 'nearest' });
  }
  return <div className="decision-record" key={d.id}>
    <div className="inspector-title-row" data-field="title">
      <h2 className="inspector-title">{personal.title}</h2>
      {personal.editor}
    </div>
    <div className="decision-byline decision-links">
      {personal.changed && <span>{ja ? '自分用の表示' : 'Personal view'}</span>}
      <span className="decision-actor">{!review && d.decider !== 'unknown' && <span>{ja ? '決定者' : 'Decided by'} </span>}{[actor, d.deciderName].filter(Boolean).join(' · ')}</span>
      {successor && <span>{ja ? successor.comparison?.phase === 'review' ? '後続の検討' : review ? '検討後の判断' : '再判断済み' : 'Replaced by'}　{link(successor.id)}</span>}
      {d.replaces && <div className="decision-links decision-history">
        <span>{ja ? prior?.kind === 'decision' && prior.comparison?.phase === 'review' ? '前回の検討' : '前回の判断' : 'Replaces'}</span>　{link(d.replaces)}
      </div>}
    </div>
    <div className="decision-reason decision-part" data-field="summary">
      <span className="visually-hidden">{ja ? '選択の理由' : 'Reason for choosing'}</span>
      <h3><FileText aria-hidden="true" />{review ? (ja ? '検討の要約' : 'Review summary') : (ja ? '判断の要約' : 'Decision summary')}</h3>
      {personal.summary === d.summary
        ? <MarkdownSummary text={d.summary} placement="left" className="summary-text" />
        : <p style={{ whiteSpace: 'pre-wrap' }}>{personal.summary}</p>}
      <dl className="decision-balance">
        <div><dt>{ja ? review ? '優先すること' : '優先したこと' : 'Priority'}</dt>
          <dd>{d.priority}{!d.comparison && priorityChange && prior?.kind === 'decision' &&
            <small>{ja ? prior.id + ' では' : 'Previously (' + prior.id + ')'} {prior.priority}</small>}</dd>
        </div>
        {d.tradeoff && <div><dt>{ja ? '受け入れた欠点' : 'Tradeoff'}</dt><dd>{d.tradeoff}</dd></div>}
      </dl>
    </div>
    {d.comparison && <div className="decision-part decision-comparison">
      <h3><Columns2 aria-hidden="true" />{ja ? '選択肢の比較' : 'Option comparison'}</h3>
      {d.comparison.question !== d.title && <p className="option-question">{d.comparison.question}</p>}
      <OptionTable priority={d.priority} comparison={{ ...d.comparison, options: d.comparison.options.map(personal.option) }} focus={focus} select={setFocus}
        basis={d.basis} changed={changedInputs} prompt={prompt} openBasis={id => reveal(sections.current.get(id))}
        openUpdates={hasUpdates ? () => reveal(updates.current) : undefined} />
    </div>}
    <div className="decision-part decision-basis">
      <h3><GitPullRequest aria-hidden="true" />{ja ? review ? '検討の根拠' : '判断の根拠' : 'Basis'}</h3>
      {first && <div className="decision-impact">
        <span className="stale-banner-reason">{withdrawn ? (ja ? '取り下げた根拠' : 'Withdrawn evidence') :
          d.stale?.reason === 'action_evidence_changed' ? (ja ? '実行後の反証' : 'Counterevidence')
            : (ja ? '根拠の変更' : 'Changed inputs')}</span>
        <span className="stale-banner-from">{link(first)}</span>
      </div>}
      {inputs.map(({ b, then, now }) => {
        const revised = now && (now.conclusion.title !== b.title || now.conclusion.summary !== b.summary);
        return <section key={b.id}>
          <details ref={el => { if (el) sections.current.set(b.id, el); else sections.current.delete(b.id); }}>
            <summary><span>{b.id}</span>{b.title}</summary>
            {b.summary && <p>{b.summary}</p>}
            {!old && <small role="status">{loadingHistory ? (ja ? '履歴を読み込んでいます…' : 'Loading history…') : unavailable}</small>}
            <div className="decision-source" data-revised={revised || undefined}>
              <NodeRefTag id={b.id} placement="left"><span className="visually-hidden">{b.id} </span>{revised ? (ja ? '更新後の結論' : 'Revised finding') : (ja ? '現在の結論' : 'Current finding')} <ArrowUpRight size={14} aria-hidden /></NodeRefTag>
            </div>
            {then?.direct.map(h => <div key={h.id} className="decision-claim">
              <strong><span>{t.status[h.status]}</span> {h.id} {h.title}</strong>
              {then.edges.filter(e => e.source === h.id && e.target === b.id && e.label).map(e => <div className="decision-inference" key={e.id}>{e.label}</div>)}
              {then.edges.filter(e => e.target === h.id && (e.relation === 'supports' || e.relation === 'refutes')).map(e => {
                const evidence = old?.nodes[e.source];
                if (evidence?.kind !== 'evidence') return null;
                return <p key={e.id} className="decision-evidence"><span>{evidence.retracted ? t.evidence.retracted : t.relation[e.relation]} · {e.source}</span> {evidence.title}
                  {evidence.retracted ? ' · ' + (evidence.retractedReason || t.evidence.retractedNoReason) : evidence.summary && ' · ' + evidence.summary}
                  {evidence.source && <small>{evidence.source}</small>}
                </p>;
              })}
            </div>)}
            {then && !then.direct.length && <p>{ja ? '関連付けられた仮説はありません。' : 'No linked hypotheses.'}</p>}
          </details>
        </section>;
      })}
    </div>
    <div className="decision-part decision-timeline">
      <h3><History aria-hidden="true" />{hasDiff || hasUpdates ? (ja ? '記録と変更履歴' : 'Record and changes') : (ja ? '検討の記録' : 'Record')}</h3>
      {hasDiff && <details className="decision-diff">
        <summary>{ja ? '前回からの変更点' : 'Changes from previous comparison'}</summary>
        {priorityChange && <p>{priorityChange}</p>}
        {diffs.map((line, i) => <p key={i}>{line}</p>)}
      </details>}
      {hasUpdates && <details ref={updates} className="decision-changes">
        <summary>{ja ? 'その後の更新' : 'Changes since recording'}{changes.size > 0 && ' (' + changes.size + ')'}</summary>
        {d.stale && <div className="decision-links">
          {t.stale.reason[d.stale.reason]}
          {affected.map(id => <div key={id}>{link(id)}</div>)}
        </div>}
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
      <details className="decision-background">
        <summary>{ja ? '検討の経緯と記録者' : 'Deliberation and record'}</summary>
        <dl className="decision-context">
          {d.comparison?.phase === 'decided' && <div className="decision-links">
            <dt>{ja ? '現在の実行状況' : 'Current actions'}</dt>
            <dd>{!actions.size && (ja ? '関連する実行記録なし' : 'No linked action')}
              {[...actions].map(id => {
                const n = graph.nodes[id];
                return n?.kind === 'next_action' && <div key={id}>{t.actionStatus[nextActionStatus(n)]}　{link(id)}</div>;
              })}</dd>
          </div>}
          {context.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
          <div><dt>{ja ? '記録者' : 'Recorded by'}</dt><dd>{writer}</dd></div>
          <div><dt>{ja ? '記録時の版' : 'Recorded version'}</dt><dd>v{d.basisVersion}</dd></div>
        </dl>
      </details>
    </div>
    <div className="decision-actions">
      {onRequest && <AgentRequestComposer suggestion={prompt} onRequest={onRequest} />}
      {(!loadingHistory || old) && <ShareActions version={graph.version} agent={agent} markdown={markdown}
        sharingOptions={prior?.kind === 'decision' && <label>
          <input type="checkbox" checked={includePrior} onChange={event => setIncludePrior(event.target.checked)} />
          {ja ? '前回の記録も含める' : 'Include previous record'} ({prior.id})
        </label>}
        chat={() => prompt || [ref, d.title, ...d.basis.map(b => b.id + ' · v' + d.basisVersion + ' ' + b.title)].join('\n')} />}
    </div>
  </div>;
}
