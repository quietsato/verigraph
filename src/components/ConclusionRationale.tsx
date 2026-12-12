import { useMemo, useState, type ReactNode } from 'react';
import { Copy, FileText } from 'lucide-react';
import { conclusionRationale, rationaleChat, rationaleMarkdown, retractedRelation, type Rationale } from '../domain/rationale.ts';
import type { GraphEdge, GraphNode, HypothesisGraph } from '../domain/types.ts';
import type { SinceChange } from '../graph/changesSince.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { copyTextToClipboard } from './clipboard.ts';
import { ChangedFields } from './FieldDiff.tsx';
import { HeaderFocusAgent } from './HeaderFocusAgent.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';
import { ReferenceList } from './ReferenceList.tsx';

type Scope = { projectId: string; investigationId: string };
interface Props {
  graph: HypothesisGraph;
  id: string;
  changes?: ReadonlyMap<string, SinceChange>;
  scope: Scope | null;
  agent?: Scope;
}

function openInTrial(el: HTMLDetailsElement | null) {
  if (el?.closest('[data-trial]')) el.open = true;
}

/** Keep a decision in its inspector. No synthesis, model call or separate review state. */
export function ConclusionRationale({ graph, id, changes, scope, agent }: Props) {
  const { t, locale } = useI18n();
  const ja = locale === 'ja';
  const r = useMemo(() => conclusionRationale(graph, id), [graph, id]);
  if (!r) return null;
  const changed = r.nodes.flatMap(node => {
    const change = node.id !== id && changes?.get(node.id);
    return change ? [{ node, change }] : [];
  });
  const outgoing = new Map<string, GraphEdge[]>();
  const direct = new Set(r.direct.map(n => n.id));
  for (const edge of r.edges) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, []);
    outgoing.get(edge.source)!.push(edge);
  }
  const stale = r.nodes.filter(n => n.stale);
  const withdrawn = r.evidence.filter(n => n.retracted);
  const refuted = r.evidence.filter(n => !n.retracted && outgoing.get(n.id)?.some(e => e.relation === 'refutes'));
  const attention = new Set([...withdrawn, ...refuted, ...stale]);
  const grounds = [...r.objectives, ...r.symptoms, ...r.hypotheses, ...r.evidence];
  const renderGround = (n: GraphNode) => (
    <Ground key={n.id} node={n} edges={outgoing.get(n.id) ?? []} direct={direct.has(n.id)} />
  );
  const count = (n: number) => ja ? n + '件' : n;
  return (
    <details className="rationale" ref={openInTrial}>
      <summary>
        <strong>{ja ? '結論の根拠' : 'Trace the reasoning'}</strong>
        <span className="rationale-counts">
          {changed.length > 0 && <span className="rationale-updated">{ja ? '更新' : 'Changed'} {count(changed.length)}</span>}
          {stale.length > 0 && <span>{t.stale.badge} {count(stale.length)}</span>}
          {withdrawn.length > 0 && <span>{ja ? '取り下げ' : t.evidence.retracted} {count(withdrawn.length)}</span>}
          {refuted.length > 0 && <span>{t.evidence.refutes} {count(refuted.length)}</span>}
          {!r.evidence.some(n => !n.retracted) && <span>{ja ? '有効な証拠の紐づけなし' : 'No active evidence linked'}</span>}
        </span>
      </summary>
      <div className="rationale-content">
        {changed.length > 0 && (
          <div className="rationale-changes">
            <strong>{ja ? '前回の確認以降の更新' : 'Grounds changed since last review'}</strong>
            {changed.map(({ node, change }) => (
              <div key={node.id}>
                <NodeRefTag id={node.id} placement="left" showTitle />
                {change.kind === 'added' ? <span> {t.since.addedOne}</span> : <ChangedFields node={node} change={change} keep={42} />}
              </div>
            ))}
          </div>
        )}
        {grounds.filter(n => attention.has(n)).map(renderGround)}
        {!r.conclusion.summary?.trim() && !r.conclusion.detail?.trim() &&
          <p className="rationale-warning">{ja ? '選定理由の記録はありません。' : 'No explanation is recorded for this conclusion.'}</p>}
        {r.conclusion.detail && (
          <More explanation label={ja ? '判断の根拠と補足' : 'Rationale and notes'}>
            <MarkdownSummary text={r.conclusion.detail} placement="left" />
          </More>
        )}
        {r.hypotheses.length === 0 && <p>{ja ? '結論に結びついた仮説がありません。' : 'No hypothesis links to this conclusion.'}</p>}
        {grounds.filter(n => !attention.has(n)).map(renderGround)}
        <RationaleActions r={r} scope={scope} agent={agent} />
      </div>
    </details>
  );
}

/** Do not load screenshots or request link previews for hidden verification details. */
function More({ label, children, explanation }: { explanation?: boolean; label: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details ref={explanation ? openInTrial : undefined} onToggle={e => setOpened(e.currentTarget.open)}>
      <summary>{label}</summary>
      {opened && children}
    </details>
  );
}

function Ground({ node, edges, direct }: { node: GraphNode; edges: readonly GraphEdge[]; direct: boolean }) {
  const { t, locale } = useI18n();
  const withdrawn = node.kind === 'evidence' && node.retracted;
  return (
    <div className="rationale-ground">
      <div className="rationale-meta">
        <NodeRefTag id={node.id} placement="left" />
        {node.kind === 'hypothesis' && !direct ? (locale === 'ja' ? '関連仮説' : 'Related hypothesis') : t.kind[node.kind]}
        {node.kind === 'hypothesis' && <span>{node.risk && t.riskLabel + ' · '}{t.status[node.status]}</span>}
        {node.stale && <span className="rationale-warning">{t.stale.badge} · {node.stale.fromNodeIds.join(', ')}</span>}
        {withdrawn && <span className="rationale-warning">{t.evidence.retracted}</span>}
      </div>
      <strong>{node.title}</strong>
      {withdrawn && <p>{node.retractedReason || t.evidence.retractedNoReason}</p>}
      {edges.map(e => (
        <div className="rationale-edge" key={e.id}>
          {withdrawn ? (
            <><NodeRefTag id={e.target} placement="left" /> <span>{retractedRelation(e.relation, locale)}</span></>
          ) : locale === 'ja' && (e.relation === 'supports' || e.relation === 'refutes') ? (
            <><NodeRefTag id={e.target} placement="left" /><b className={'relation-' + e.relation}>{e.relation === 'supports' ? 'を支持' : 'に反証'}</b></>
          ) : (
            <><b className={'relation-' + e.relation}>{t.relation[e.relation]}</b>{' '}<NodeRefTag id={e.target} placement="left" /></>
          )} {e.label}
        </div>
      ))}
      {node.summary && !withdrawn && <MarkdownSummary text={node.summary} placement="left" />}
      {node.kind === 'objective' && node.constraints?.map((c, i) => <p key={i}>{t.objective.constraints} · {c}</p>)}
      {(node.detail || node.references?.length || ('source' in node && node.source)) ? (
        <More label={locale === 'ja' ? '出典・詳細を見る' : 'Details and sources'}>
          {'source' in node && node.source && <p>{node.source}</p>}
          {node.detail && <MarkdownSummary text={node.detail} placement="left" />}
          {!!node.references?.length && <ReferenceList references={node.references} />}
        </More>
      ) : null}
    </div>
  );
}

function RationaleActions({ r, scope, agent }: { r: Rationale; scope: Scope | null; agent?: Scope }) {
  const { locale } = useI18n();
  const ja = locale === 'ja';
  const prompts = ja
    ? ['なぜこの結論か', '別案を見送った理由は何か', 'どの根拠が最も弱いか', '何が分かれば判断を変えるか', '自分の言葉で説明できるか']
    : ['Why this conclusion?', 'Why pass on the alternative?', 'Which evidence is weakest?', 'What could change your mind?', 'Can you explain it yourself?'];
  const [preview, setPreview] = useState<'chat' | 'markdown' | null>(null);
  const [feedback, setFeedback] = useState('');
  const text = !preview ? '' : preview === 'markdown' ? rationaleMarkdown(r, locale, scope ?? {}) : rationaleChat(r, locale, scope ?? {});
  const toggle = (kind: typeof preview) => {
    setPreview(preview === kind ? null : kind);
    setFeedback('');
  };
  return (
    <div className="rationale-actions">
      {agent && <div className="rationale-terminal"><HeaderFocusAgent {...agent} inline /></div>}
      <details className="rationale-check">
        <summary>{ja ? '説明前のセルフチェック' : 'Before explaining your decision'}</summary>
        <ol>{prompts.map(q => <li key={q}>{q}</li>)}</ol>
      </details>
      <button type="button" aria-expanded={preview === 'chat'} onClick={() => toggle('chat')}>
        <Copy size={14} aria-hidden /> {ja ? '参照をプレビュー' : 'Chat reference'}
      </button>
      <button type="button" aria-expanded={preview === 'markdown'} onClick={() => toggle('markdown')}>
        <FileText size={14} aria-hidden /> {ja ? '説明用 Markdown を作成' : 'Markdown brief'}
      </button>
      {preview && (
        <div className="rationale-preview">
          <p>{preview === 'chat'
            ? (ja ? '閲覧権限のある相手に参照先を共有できます。' : 'For someone who can open this investigation.')
            : (ja ? '結論に関連する記録の抜粋です。共有前に内容と出典を確認してください。' : 'Review this excerpt and its sources before sharing.')}</p>
          <textarea readOnly aria-label={ja ? 'コピーする内容' : 'Text to copy'} rows={preview === 'chat' ? 4 : 10} value={text} />
          <button type="button" onClick={async () => {
            const ok = await copyTextToClipboard(text);
            setFeedback(ok ? (ja ? 'コピーしました' : 'Copied') : (ja ? '上の欄から手動でコピーしてください' : 'Copy manually from the field above'));
          }}>{ja ? 'コピー' : 'Copy'}</button>
          <span role="status">{feedback}</span>
        </div>
      )}
    </div>
  );
}
