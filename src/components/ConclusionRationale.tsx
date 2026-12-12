import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Copy, FileText, ListTree } from 'lucide-react';
import { conclusionRationale, rationaleChat, rationaleMarkdown, recordGap, type Rationale } from '../domain/rationale.ts';
import type { GraphEdge, GraphNode, HypothesisGraph } from '../domain/types.ts';
import type { SinceChange } from '../graph/changesSince.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { copyTextToClipboard } from './clipboard.ts';
import { ChangedFields } from './FieldDiff.tsx';
import { HeaderFocusAgent } from './HeaderFocusAgent.tsx';
import { parseMarkdown } from './markdown.ts';
import { inlineText } from './references.ts';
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
  const [tree, setTree] = useState(false);
  const r = useMemo(() => conclusionRationale(graph, id), [graph, id]);
  if (!r) return null;
  const gap = recordGap(r.conclusion, locale);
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
  const stale = r.nodes.flatMap(n => n.stale ? [{ node: n, mark: n.stale }] : []);
  const withdrawn = r.evidence.filter(n => n.retracted);
  const refuted = r.evidence.filter(n => !n.retracted && outgoing.get(n.id)?.some(e => e.relation === 'refutes'));
  const noActive = !r.evidence.some(n => !n.retracted);
  const incoming = new Map<string, GraphEdge[]>();
  const directRefutations = new Set<string>();
  for (const e of r.evidence) {
    if (e.retracted) continue;
    for (const link of outgoing.get(e.id) ?? []) {
      if (link.relation !== 'supports' && link.relation !== 'refutes') continue;
      if (link.relation === 'refutes' && direct.has(link.target)) directRefutations.add(e.id);
      if (!incoming.has(link.target)) incoming.set(link.target, []);
      incoming.get(link.target)!.push(link);
    }
  }
  const related = r.hypotheses.filter(n => !direct.has(n.id) && incoming.get(n.id)?.some(e => e.relation === 'refutes'));
  const highlighted = new Set<GraphNode>([...refuted, ...withdrawn]);
  const grounds = [...r.objectives, ...r.symptoms, ...r.hypotheses, ...r.evidence];
  const renderClaim = (n: Rationale['direct'][number]) => (
    <Claim tree={tree} key={n.id} node={n} edges={incoming.get(n.id) ?? []} graph={graph} directRefutations={directRefutations}
      labels={(outgoing.get(n.id) ?? []).flatMap(e => e.relation === 'concludes' && e.target === id && e.label?.trim() ? [e.label] : [])} />
  );
  const renderGround = (n: GraphNode) => (
    <Ground key={n.id} node={n} edges={outgoing.get(n.id) ?? []} direct={direct.has(n.id)} />
  );
  const count = (n: number) => ja ? n + '件' : n;
  return (
    <details className="rationale" ref={openInTrial}>
      <summary>
        <strong>{ja ? '結論の根拠' : 'Trace the reasoning'}</strong>
        <span className="rationale-counts">
          {changed.length > 0 && <span>{ja ? '更新' : 'Changed'} {count(changed.length)}</span>}
          {noActive && <span>{ja ? '有効な証拠の紐づけなし' : 'No active evidence linked'}</span>}
          {refuted.length > 0 && <span>{t.evidence.refutes} {count(refuted.length)}</span>}
          {withdrawn.length > 0 && <span>{ja ? '取り下げ' : t.evidence.retracted} {count(withdrawn.length)}</span>}
          {stale.length > 0 && <span>{t.stale.badge} {count(stale.length)}</span>}
        </span>
      </summary>
      <div className="rationale-content" key={id}>
        {r.direct.length > 0 && (
          <div className="rationale-mode" role="group" aria-label={ja ? '根拠の表示' : 'Evidence view'}>
            <button type="button" aria-pressed={!tree} onClick={() => setTree(false)}>
              <FileText size={15} aria-hidden />{ja ? '文書' : 'Document'}
            </button>
            <button type="button" aria-pressed={tree} onClick={() => setTree(true)}>
              <ListTree size={15} aria-hidden />{ja ? 'ツリー' : 'Tree'}
            </button>
          </div>
        )}
        {gap && <p className="rationale-warning">{gap}</p>}
        {r.conclusion.detail && <Explanation text={r.conclusion.detail} />}
        {r.hypotheses.length === 0
          ? <p>{ja ? '結論に結びついた仮説がありません。' : 'No hypothesis links to this conclusion.'}</p>
          : noActive && <p className="rationale-warning">{ja ? '有効な証拠の紐づけなし' : 'No active evidence linked'}</p>}
        <div className="rationale-reading" data-tree={tree || undefined}>
          {r.direct.map(renderClaim)}
          {related.length > 0 && (
            <details className="rationale-related">
              <summary>{ja ? '反証のある関連仮説' : 'Related hypotheses with counterevidence'} · {count(related.length)}</summary>
              {related.map(renderClaim)}
            </details>
          )}
          {withdrawn.length > 0 && (
            <section className="rationale-withdrawn">
              <FoldList top expandable={tree} label={ja ? '取り下げた根拠' : 'Withdrawn evidence'} items={withdrawn.map(n => (
                <li key={n.id}>
                  <NodeRefTag id={n.id} placement="left" showTitle />
                  <div>{n.retractedReason || t.evidence.retractedNoReason}</div>
                </li>
              ))} />
            </section>
          )}
        </div>
        {grounds.length > 0 && <details className="rationale-records">
          <summary>{ja ? '検証記録と出典' : 'Records and sources'} <span>{count(grounds.length)}</span></summary>
          {refuted.map(renderGround)}
          {withdrawn.map(renderGround)}
          {grounds.filter(n => !highlighted.has(n)).map(renderGround)}
        </details>}
        {(changed.length > 0 || stale.length > 0) && (
          <details className="rationale-changes">
            <summary>{changed.length ? (ja ? '前回の確認以降の更新' : 'Changes since last review') : (ja ? '再確認が必要な記録' : 'Records to revisit')}
              {changed.length > 0 && <span className="rationale-updated">{count(changed.length)}</span>}
              {stale.length > 0 && <span>{changed.length > 0 && t.stale.badge} {count(stale.length)}</span>}
            </summary>
            {stale.map(({ node, mark }) => (
              <div key={node.id}>
                <NodeRefTag id={node.id} placement="left" showTitle /> · {t.stale.reason[mark.reason]}
                {mark.fromNodeIds.map(from => <NodeRefTag key={from} id={from} placement="left" showTitle />)}
              </div>
            ))}
            {changed.map(({ node, change }) => (
              <div key={node.id}>
                <NodeRefTag id={node.id} placement="left" showTitle />
                {change.kind === 'added' ? <span> {t.since.addedOne}</span> : <ChangedFields node={node} change={change} keep={42} />}
              </div>
            ))}
          </details>
        )}
        <RationaleActions r={r} scope={scope} agent={agent} />
      </div>
    </details>
  );
}

/** Do not load screenshots or request link previews for hidden verification details. */
function Explanation({ text }: { text: string }) {
  const { locale } = useI18n();
  const [opened, setOpened] = useState(false);
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const headings = blocks.flatMap(block =>
    block.type === 'heading' || (block.type === 'paragraph' && block.children.length === 1 && block.children[0]?.type === 'strong')
      ? [inlineText(block.children)] : []);
  if (blocks.length === 1 && blocks[0]?.type === 'paragraph' && text.length <= 140) {
    return <div className="rationale-note"><MarkdownSummary text={text} placement="left" /></div>;
  }
  return (
    <details className="rationale-explanation" onToggle={e => setOpened(e.currentTarget.open)}>
      <summary>
        {locale === 'ja' ? '判断の根拠と補足' : 'Rationale and notes'}
        {!opened && headings.length > 0 && <span>{headings.join(' · ')}</span>}
      </summary>
      {opened && <MarkdownSummary text={text} placement="left" />}
    </details>
  );
}

/** Do not imply a ranking among dozens of checks. Show the total and preserve every row. */
function FoldList({ items, label, top, expandable }: {
  items: ReactNode[]; label: string; top?: boolean; expandable?: boolean;
}) {
  const Heading = top ? 'h3' : 'h4';
  const list = <ul aria-label={label}>{items}</ul>;
  if (!expandable && items.length <= 2) return <><Heading>{label}</Heading>{list}</>;
  return <details className="rationale-many"><summary>{label} ({items.length})</summary>{list}</details>;
}

/** Keep the scope of a challenge explicit. A refutation of an alternative need not oppose the conclusion. */
function Claim({ node, edges, graph, labels, directRefutations, tree }: {
  tree: boolean;
  node: Rationale['direct'][number]; edges: GraphEdge[]; graph: HypothesisGraph; labels: string[];
  directRefutations: ReadonlySet<string>;
}) {
  const { t, locale } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const folded = tree && collapsed;
  const refutations = edges.filter(e => e.relation === 'refutes').length;
  return (
    <section className="rationale-claim">
      <h3 className="rationale-claim-title">
        {tree && edges.length > 0 && (
          <button type="button" className="rationale-branch" aria-expanded={!folded}
            aria-label={locale === 'ja' ? node.id + ' の根拠' : 'Evidence for ' + node.id}
            onClick={() => setCollapsed(v => !v)}>
            <ChevronDown size={16} aria-hidden />
          </button>
        )}
        <strong className={`rationale-status status-${node.status}`}>{t.status[node.status]}</strong>
        <NodeRefTag id={node.id} placement="left" showTitle />
        {node.risk && <small>{t.riskLabel}</small>}
        {folded && <small>{[
          refutations > 0 && t.relation.refutes + ' ' + refutations,
          edges.length > refutations && t.relation.supports + ' ' + (edges.length - refutations),
        ].filter(Boolean).join(' · ')}</small>}
      </h3>
      {labels.map((label, i) => (
        <div className="rationale-inference" key={i}><span aria-hidden="true">→</span>{label}</div>
      ))}
      {(['refutes', 'supports'] as const).map(relation => {
        const links = edges.filter(e => e.relation === relation);
        if (!links.length) return null;
        return (
          <div key={relation} hidden={folded} className={`rationale-basis is-${relation}`}>
            <FoldList label={t.relation[relation]} items={links.map(e => {
              const evidence = graph.nodes[e.source]!;
              // A shared check can support one claim and challenge another. Show its caveat once.
              const gap = relation === 'supports' && directRefutations.has(e.source) ? undefined : recordGap(evidence, locale);
              return (
                <li className="rationale-check-row" key={e.id}>
                  <NodeRefTag id={e.source} placement="left" showTitle />
                  {relation === 'refutes' && evidence.summary && (evidence.summary.length <= 140
                    ? <MarkdownSummary text={evidence.summary} variant="compact" />
                    : <details><summary>{t.inspector.summary}</summary><MarkdownSummary text={evidence.summary} variant="compact" /></details>)}
                  {gap && <small>{gap}</small>}
                </li>
              );
            })} />
          </div>
        );
      })}
    </section>
  );
}

function Ground({ node, edges, direct }: { node: GraphNode; edges: readonly GraphEdge[]; direct: boolean }) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const gap = recordGap(node, locale);
  const withdrawn = node.kind === 'evidence' && node.retracted;
  const source = 'source' in node && node.source;
  const summary = !withdrawn && node.summary;
  const more = summary || source || node.detail || node.references?.length || node.stale ||
    (node.kind !== 'evidence' && edges.length > 0);
  const toggle = (source || node.references?.length
    ? (locale === 'ja' ? '出典・詳細を見る' : 'Details and sources') : t.inspector.detail.title) + ' · ' + node.title;
  return (
    <div className="rationale-ground">
      <div className="rationale-heading">
        <NodeRefTag id={node.id} placement="left" showTitle />
        <span className="rationale-meta">
          {node.kind === 'hypothesis' && !direct ? (locale === 'ja' ? '関連仮説' : 'Related hypothesis') : t.kind[node.kind]}
          {node.kind === 'hypothesis' && <span>{node.risk && t.riskLabel + ' · '}{t.status[node.status]}</span>}
          {node.stale && <span className="rationale-warning">{t.stale.badge}</span>}
          {withdrawn && <span className="rationale-warning">{t.evidence.retracted}</span>}
        </span>
        {!!more && (
          <button type="button" className="rationale-toggle" aria-expanded={expanded} title={toggle}
            aria-label={toggle} onClick={() => setExpanded(!expanded)}>
            <ChevronDown size={16} aria-hidden />
          </button>
        )}
      </div>
      {withdrawn && <p>{node.retractedReason || t.evidence.retractedNoReason}</p>}
      {(node.kind === 'evidence' || expanded) && edges.length > 0 && (
        <div className="rationale-links">
          {edges.map(e => (
            <div className="rationale-edge" key={e.id}>
              <div>
                {withdrawn && <span className="visually-hidden">{t.evidence.retracted}</span>}
                <b className={withdrawn ? 'relation-withdrawn' : 'relation-' + e.relation}>{t.relation[e.relation]}</b>
                <NodeRefTag id={e.target} placement="left" showTitle />
              </div>
              {e.label && <span>{e.label}</span>}
            </div>
          ))}
        </div>
      )}
      {gap && <p className="rationale-warning">{gap}</p>}
      {node.kind === 'objective' && node.doneWhen && <p>{t.objective.doneWhen} · {node.doneWhen}</p>}
      {node.kind === 'objective' && node.constraints?.map((c, i) => <p key={i}>{t.objective.constraints} · {c}</p>)}
      {expanded && (
        <div className="rationale-extra">
          {node.stale?.fromNodeIds.map(id => (
            <div key={id}>{t.stale.badge} · <NodeRefTag id={id} placement="left" showTitle /></div>
          ))}
          {summary && <MarkdownSummary text={summary} placement="left" />}
          {source && <p>{t.inspector.source} · {source}</p>}
          {node.detail && <MarkdownSummary text={node.detail} placement="left" />}
          {!!node.references?.length && <ReferenceList references={node.references} />}
        </div>
      )}
    </div>
  );
}

function RationaleActions({ r, scope, agent }: { r: Rationale; scope: Scope | null; agent?: Scope }) {
  const { locale } = useI18n();
  return <ShareActions version={r.version} agent={agent}
    markdown={() => rationaleMarkdown(r, locale, scope ?? {})}
    chat={() => rationaleChat(r, locale, scope ?? {})} />;
}

export function ShareActions({ version, agent, markdown, chat }: {
  version: number; agent?: Scope; markdown: () => string; chat: () => string;
}) {
  const { locale } = useI18n();
  const ja = locale === 'ja';
  const prompts = ja
    ? ['なぜこの結論か', '別案を見送った理由は何か', 'どの根拠が最も弱いか', '何が分かれば判断を変えるか', '自分の言葉で説明できるか']
    : ['Why this conclusion?', 'Why pass on the alternative?', 'Which evidence is weakest?', 'What could change your mind?', 'Can you explain it yourself?'];
  const [preview, setPreview] = useState<'chat' | 'markdown' | null>(null);
  const [feedback, setFeedback] = useState('');
  // Freeze an edited excerpt across SSE updates. Never persist it in the investigation.
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(null);
  const text = preview === 'markdown' ? draft?.text ?? markdown()
    : preview === 'chat' ? chat() : '';
  const toggle = (kind: typeof preview) => {
    setPreview(preview === kind ? null : kind);
    setFeedback('');
  };
  return (
    <div className="rationale-actions">
      {agent && <div className="rationale-terminal"><HeaderFocusAgent {...agent} inline /></div>}
      <details className="rationale-tools">
        <summary>{ja ? '説明・共有の準備' : 'Prepare to share'}</summary>
        <div className="rationale-tool-content">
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
                : (ja ? '共有前に編集できます。変更は保存されません。' : 'Edit before sharing. Changes are not saved.')}</p>
              {preview === 'markdown' && draft && draft.version !== version && (
                <p className="rationale-warning" role="status">
                  {ja ? '編集中に調査が更新されました。この抜粋は更新前の内容です。' : 'The investigation changed. This excerpt uses the earlier version.'}
                </p>
              )}
              <textarea readOnly={preview === 'chat'} aria-label={ja ? 'コピーする内容' : 'Text to copy'}
                rows={preview === 'chat' ? 4 : 10} value={text} onChange={e => {
                  setDraft({ text: e.target.value, version: draft?.version ?? version });
                  setFeedback('');
                }} />
              <button type="button" disabled={!text.trim()} onClick={async () => {
                const ok = await copyTextToClipboard(text);
                setFeedback(ok ? (ja ? 'コピーしました' : 'Copied') : (ja ? '上の欄から手動でコピーしてください' : 'Copy manually from the field above'));
              }}>{ja ? 'コピー' : 'Copy'}</button>
              {preview === 'markdown' && draft && (
                <button type="button" onClick={() => { setDraft(null); setFeedback(''); }}>
                  {ja ? '編集を破棄して再作成' : 'Discard edits and regenerate'}
                </button>
              )}
              <span role="status">{feedback}</span>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
