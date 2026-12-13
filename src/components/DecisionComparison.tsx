import { copyTextToClipboard } from './clipboard.ts';
import { OptionSummary } from './OptionSummary.tsx';
import { useState } from 'react';
import { optionStatus, selectedFirst } from '../domain/decision.ts';
import type { DecisionComparison, DecisionNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

export type Focus = { id: string; criterion?: string };

export function comparisonPrompt(d: DecisionNode, focus: Focus, ja: boolean) {
  const option = d.comparison?.options.find(o => o.id === focus.id);
  if (!option) return '';
  const assessments = option.assessments.filter(a => !focus.criterion || a.criterion === focus.criterion);
  return [d.comparison?.question,
    (ja ? '記録時の前提' : 'Recorded inputs') + ' · v' + d.basisVersion,
    (ja ? '優先条件' : 'Priority') + ' · ' + d.priority,
    [option.id, option.title, optionStatus(option.status, ja ? 'ja' : 'en')].join(' · '), option.summary, option.previewUrl, option.reason,
    ...assessments.map(a => [a.criterion, a.text, ...(a.basis ?? [])].join(' · ')),
    ...option.references?.map(r => r.title + ' · ' + r.url) ?? [],
    option.revisit,
    ja ? 'この評価を追試し、反証と限界、評価が変わる条件を示してください。採否は変更しないでください。'
      : 'Retest this assessment. Report counterevidence, limitations and what would change it. Leave the decision unchanged.',
  ].filter(Boolean).join('\n');
}

export function OptionTable({ priority, comparison: c, focus, select, openBasis, openUpdates, basis, changed, prompt }: {
  priority: string; comparison: DecisionComparison; focus?: Focus; select: (focus: Focus | undefined) => void;
  openUpdates?: () => void; openBasis: (id: string) => void; basis: DecisionNode['basis']; changed: Set<string>; prompt: string;
}) {
  const { locale } = useI18n();
  const ja = locale === 'ja';
  const [copied, setCopied] = useState(false);
  const options = selectedFirst(c.options);
  const describe = (option: typeof options[number]) => <OptionSummary option={option} />;
  const current = options.find(o => o.id === focus?.id);
  const active = current?.assessments.filter(a => !focus?.criterion || a.criterion === focus.criterion) ?? [];
  const refs = new Set(active.flatMap(a => a.basis ?? []));
  const hasSummary = options.some(o => o.summary);

  const commonChange = c.options.every(o => o.assessments.length &&
    o.assessments.every(a => a.basis?.some(id => changed.has(id))));
  function toggle(id: string, criterion?: string) {
    setCopied(false);
    select(focus?.id === id && focus.criterion === criterion ? undefined : { id, criterion });
  }
  return <>
    {c.options.length === 1 ? options.map(o => <div key={o.id} className="option-detail">
      <button type="button" title={ja ? '評価の理由を表示' : 'Show rationale'} aria-expanded={current === o} onClick={() => toggle(o.id)}>
        {o.title} · {optionStatus(o.status, locale)}</button>
      {describe(o)}
      {!current && <p>{o.reason}</p>}
      {o.assessments.map(a => <button type="button" key={a.criterion}
        onClick={() => toggle(o.id, a.criterion)}>{a.criterion}　{a.text}</button>)}
    </div>) : <div className="option-scroll" style={{ '--option-columns': options.length } as React.CSSProperties} role="region" aria-label={c.question} tabIndex={0}>
      <table className="option-table">
        <caption className="visually-hidden">{c.question}</caption>
        <thead><tr><th scope="col">{ja ? '比較項目' : 'Criterion'}</th>
          {options.map(o => <th scope="col" key={o.id} data-choice={o.status}>
            <button type="button" title={ja ? '評価の理由を表示' : 'Show rationale'} aria-expanded={current === o && !focus?.criterion} onClick={() => toggle(o.id)}>
              {o.title}<span data-status={o.status}>{optionStatus(o.status, locale)}</span>
            </button>
            {!hasSummary && describe(o)}
          </th>)}
        </tr></thead>
        <tbody>
          {hasSummary && <tr className="option-overviews">
            <th scope="row">{ja ? '案の概要' : 'Option summary'}</th>
            {options.map(o => <td key={o.id} data-choice={o.status}>{o.summary || o.revisit || o.previewUrl || o.references?.length
              ? describe(o) : <small className="option-empty">{ja ? '記録なし' : 'Unrecorded'}</small>}</td>)}
          </tr>}
          {c.criteria.map(criterion => <tr key={criterion}>
            <th scope="row">{criterion}{criterion === priority && <span className="option-priority">{ja ? '優先' : 'Priority'}</span>}</th>
            {options.map(o => {
              const a = o.assessments.find(a => a.criterion === criterion);
              return <td key={o.id} data-choice={o.status}>{a ? <button type="button"
                title={ja ? '評価の理由を表示' : 'Show rationale'} aria-expanded={current === o && focus?.criterion === criterion}
                onClick={() => toggle(o.id, criterion)}>{a.text}
                {!commonChange && a.basis?.some(id => changed.has(id)) && <small>{ja ? '根拠に変更あり' : 'Basis changed'}</small>}
              </button> : <small className="option-empty">{ja ? '記録なし' : 'Unrecorded'}</small>}</td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>}
    {commonChange && <small className="option-update">
      {ja ? 'すべての案で根拠に更新があります。' : 'Inputs for all options have changed.'}
      {openUpdates && <button type="button" onClick={openUpdates}>{ja ? '更新内容を見る' : 'View changes'}</button>}
    </small>}
    {current && <div className="option-detail">
      <strong>{current.title} · {focus?.criterion ?? optionStatus(current.status, locale)}</strong>
      {focus?.criterion && <p>{active[0]?.text}</p>}
      <p className="option-reason"><b>{ja ? '評価の理由' : 'Rationale'}</b>{current.reason}</p>
      {current.revisit && <p>{ja ? '見直す条件' : 'Revisit when'}　{current.revisit}</p>}
      {basis.filter(b => refs.has(b.id)).map(b => <button type="button" key={b.id}
        onClick={() => openBasis(b.id)}>{b.id}　{b.title} ↓</button>)}
      {!refs.size && <small>{ja ? 'この評価に結び付いた結論はありません。' : 'No finding linked to this assessment.'}</small>}
      <details key={prompt}><summary>{ja ? '追試の依頼文' : 'Retest request'}</summary>
        <textarea readOnly rows={6} aria-label={ja ? '依頼内容' : 'Request'} value={prompt}/>
        <button type="button" onClick={async () => setCopied(await copyTextToClipboard(prompt))}>
          {copied ? (ja ? 'コピーしました' : 'Copied') : (ja ? '依頼文をコピー' : 'Copy request')}
        </button>
      </details>
    </div>}
  </>;
}
