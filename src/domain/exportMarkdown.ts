import { isUploadedImage } from './optionImages.ts';
import { comparisonChanges, decisionFields, optionStatus, selectedFirst } from './decision.ts';
import {
  isConclusion,
  isEvidence,
  isHypothesis,
  isNextAction,
  nextActionStatus,
  isObjective,
  isSentMemo,
  isSymptom,
  requestAsk,
  sentRequest,
  sentResponse,
  type ConclusionNode,
  type DecisionComparison,
  type DecisionNode,
  type EvidenceNode,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisNode,
  type HypothesisStatus,
  type Memo,
  type NextActionNode,
  type NodeReference,
  type ObjectiveNode,
  type SymptomNode,
  pickedOptions,
} from './types.ts';

const byNumericId = (a: GraphNode, b: GraphNode) => a.id.localeCompare(b.id, undefined, { numeric: true });
const isSettledAction = (node: NextActionNode) => node.status === 'finished' || node.status === 'obsolete';
const sortNextActions = (nodes: readonly NextActionNode[]) =>
  [...nodes].sort((a, b) => Number(isSettledAction(a)) - Number(isSettledAction(b)) || byNumericId(a, b));

/**
 * Deterministic DAG-to-Markdown exporter for sharing an investigation or
 * pasting it into a browser LLM chat (zero LLM calls, zero external deps).
 *
 * Logical reading order:
 * 1. Title & node breakdown
 * 2. Optional Mermaid flowchart skeleton (O/S -> H -> C -> A)
 * 3. Objectives & Symptoms (context)
 * 4. Conclusions & Next Actions (executive summary first)
 * 5. Open Questions & Pending Items (actionable blockers for follow-up)
 * 6. Hypotheses (status-prioritized spanning forest over `derives` edges,
 *    preserving secondary parents and inlining single-target evidence)
 * 7. Shared Evidence (evidence targeting 2+ nodes defined once, no duplication)
 * 8. Unlinked Evidence (any orphan evidence so nothing is silently dropped)
 */

export type MarkdownDetailLevel = 'summary' | 'full';

export interface MarkdownExportOptions {
  /** Top-level heading; defaults to `investigationId` or `'Investigation'`. */
  title?: string;
  projectId?: string;
  investigationId?: string;
  /** `'summary'` (default) omits `detail` blocks to stay compact for LLM chats; `'full'` includes them. */
  detailLevel?: MarkdownDetailLevel;
  /** Include a compact Mermaid `flowchart TD` skeleton of the causal DAG (default `true`). */
  includeMermaid?: boolean;
  /** End with a Request section and how a chat-only agent replies in a JSON block that Verigraph imports (default `false`). */
  replyGuide?: boolean;
}

export interface MarkdownExportResult {
  markdown: string;
  charCount: number;
  nodeCount: number;
  edgeCount: number;
}

const STATUS_PRIORITY: Record<HypothesisStatus, number> = {
  validated: 0,
  investigating: 1,
  inconclusive: 2,
  pending: 3,
  invalidated: 4,
};

const LOCAL_ASSET_MD_IMAGE_RE = /!\[([^\]]*)\]\((?:<(\/api\/assets\/[^>\s]+)>|(\/api\/assets\/[^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g;
const LOCAL_ASSET_HTML_IMAGE_RE = /<img\b[^>]*\bsrc=["'](\/api\/assets\/[^"']+)["'][^>]*>/gi;
const MERMAID_TITLE_LIMIT = 80;
const MERMAID_RESERVED = new Set(['end', 'subgraph', 'graph', 'flowchart', 'style', 'class', 'classdef', 'click', 'direction']);

/**
 * Replaces local server-relative Verigraph image URLs (`/api/assets/...`) that
 * break when pasted into external web chats, while leaving `http(s)://` URLs intact.
 */
export function sanitizeLocalAssets(markdown: string): string {
  const formatOmitted = (alt?: string) => {
    const cleanAlt = (alt ?? '').trim();
    return cleanAlt ? `*(Local image omitted: ${cleanAlt})*` : '*(Local image omitted)*';
  };
  return markdown
    .replace(LOCAL_ASSET_MD_IMAGE_RE, (_match, alt: string) => formatOmitted(alt))
    .replace(LOCAL_ASSET_HTML_IMAGE_RE, (tag) => {
      const altMatch = /\balt=["']([^"']*)["']/i.exec(tag);
      return formatOmitted(altMatch?.[1]);
    });
}

function matchFenceOpen(line: string): { char: '`' | '~'; len: number } | null {
  const bt = /^ {0,3}(`{3,})[^`]*$/.exec(line);
  if (bt) return { char: '`', len: bt[1]!.length };
  const tilde = /^ {0,3}(~{3,})/.exec(line);
  if (tilde) return { char: '~', len: tilde[1]!.length };
  return null;
}

function isFenceClose(line: string, char: '`' | '~', minLen: number): boolean {
  const re = char === '`' ? /^ {0,3}(`{3,})[ \t]*$/ : /^ {0,3}(~{3,})[ \t]*$/;
  const m = re.exec(line);
  return m !== null && m[1]!.length >= minLen;
}

/**
 * Demotes ATX Markdown headings (`#`..`######`) inside an embedded `detail` block
 * so they never collide with the enclosing document's section level, leaving
 * lines inside fenced code blocks untouched.
 */
export function shiftMarkdownHeadings(markdown: string, minLevel: number): string {
  const clampedMin = Math.max(1, Math.min(6, minLevel));
  const lines = markdown.split('\n');
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  // Find the shallowest heading level outside fenced blocks to preserve relative hierarchy.
  let shallowest = 7;
  for (const line of lines) {
    if (!fenceChar) {
      const open = matchFenceOpen(line);
      if (open) {
        fenceChar = open.char;
        fenceLen = open.len;
        continue;
      }
      const heading = /^ {0,3}(#{1,6})[ \t]+/.exec(line);
      if (heading) shallowest = Math.min(shallowest, heading[1]!.length);
    } else if (isFenceClose(line, fenceChar, fenceLen)) {
      fenceChar = null;
      fenceLen = 0;
    }
  }

  if (shallowest > 6) return markdown;
  const delta = Math.max(0, clampedMin - shallowest);
  if (delta === 0) return markdown;

  fenceChar = null;
  fenceLen = 0;
  return lines
    .map((line) => {
      if (!fenceChar) {
        const open = matchFenceOpen(line);
        if (open) {
          fenceChar = open.char;
          fenceLen = open.len;
          return line;
        }
        const heading = /^( {0,3})(#{1,6})([ \t]+.*)$/.exec(line);
        if (!heading) return line;
        const nextLevel = Math.min(6, heading[2]!.length + delta);
        return `${heading[1]!}${'#'.repeat(nextLevel)}${heading[3]!}`;
      }
      if (isFenceClose(line, fenceChar, fenceLen)) {
        fenceChar = null;
        fenceLen = 0;
      }
      return line;
    })
    .join('\n');
}

function cleanText(text: string): string {
  return sanitizeLocalAssets(text).trim();
}

function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function escapeMermaidNodeLabel(text: string): string {
  const flat = singleLine(text).replace(/"/g, "'");
  return flat.length > MERMAID_TITLE_LIMIT ? `${flat.slice(0, MERMAID_TITLE_LIMIT - 1)}…` : flat;
}

function escapeMermaidEdgeLabel(text: string): string {
  const flat = singleLine(text).replace(/\|/g, '/').replace(/"/g, "'");
  return flat.length > 50 ? `${flat.slice(0, 49)}…` : flat;
}

/** Evidence title, marked when the evidence was withdrawn. */
function evidenceTitle(ev: EvidenceNode): string {
  if (ev.retracted !== true) return singleLine(ev.title);
  const reason = ev.retractedReason?.trim();
  return `${singleLine(ev.title)} [RETRACTED${reason ? `: ${singleLine(reason)}` : ''}]`;
}

function formatMdLink(title: string, url: string): string {
  const safeTitle = singleLine(title).replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
  const safeUrl = /[()\s]/.test(url) ? `<${url}>` : url;
  return `[${safeTitle}](${safeUrl})`;
}

function createMermaidIdMapper(): (id: string) => string {
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  return (id: string) => {
    const existing = assigned.get(id);
    if (existing) return existing;
    let base = id.replace(/[^A-Za-z0-9_]/g, '_');
    if (!base || !/^[A-Za-z_]/.test(base) || MERMAID_RESERVED.has(base.toLowerCase())) {
      base = `n_${base}`;
    }
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${base}_${suffix++}`;
    }
    assigned.set(id, candidate);
    used.add(candidate);
    return candidate;
  };
}

function formatReferences(refs?: readonly NodeReference[]): string[] {
  if (!refs || refs.length === 0) return [];
  const lines = ['**References**:'];
  for (const ref of refs) {
    lines.push(`- ${formatMdLink(ref.title, ref.url)}`);
  }
  return lines;
}

function formatDetail(detail: string | undefined, minHeadingLevel: number): string[] {
  if (!detail?.trim()) return [];
  const cleaned = cleanText(detail);
  if (!cleaned) return [];
  return [shiftMarkdownHeadings(cleaned, minHeadingLevel)];
}

interface EvidenceLink {
  evidence: EvidenceNode;
  targetId: string;
  relation: 'supports' | 'refutes';
  label?: string;
}

function buildMetadataLine(nodes: readonly GraphNode[]): string {
  const objectives = nodes.filter(isObjective).length;
  const symptoms = nodes.filter(isSymptom).length;
  const hypotheses = nodes.filter(isHypothesis);
  const evidence = nodes.filter(isEvidence).length;
  const decisions = nodes.filter(n => n.kind === 'decision').length;
  const conclusions = nodes.filter(isConclusion).length;
  const actions = nodes.filter(isNextAction).length;

  const parts: string[] = [];
  if (objectives) parts.push(`${objectives} ${objectives === 1 ? 'objective' : 'objectives'}`);
  if (symptoms) parts.push(`${symptoms} ${symptoms === 1 ? 'symptom' : 'symptoms'}`);
  if (hypotheses.length) {
    const byStatus: Record<HypothesisStatus, number> = {
      validated: 0,
      investigating: 0,
      inconclusive: 0,
      pending: 0,
      invalidated: 0,
    };
    for (const h of hypotheses) byStatus[h.status] += 1;
    const statusSummary = (Object.entries(byStatus) as [HypothesisStatus, number][])
      .filter(([, count]) => count > 0)
      .map(([status, count]) => `${count} ${status}`)
      .join(', ');
    parts.push(`${hypotheses.length} ${hypotheses.length === 1 ? 'hypothesis' : 'hypotheses'} (${statusSummary})`);
  }
  if (evidence) parts.push(`${evidence} evidence`);
  if (conclusions) parts.push(`${conclusions} ${conclusions === 1 ? 'conclusion' : 'conclusions'}`);
  if (decisions) parts.push(`${decisions} ${decisions === 1 ? 'decision' : 'decisions'}`);
  if (actions) parts.push(`${actions} ${actions === 1 ? 'next action' : 'next actions'}`);

  return `- **Nodes**: ${nodes.length}${parts.length ? ` — ${parts.join(', ')}` : ''}`;
}

function buildMermaidSkeleton(graph: HypothesisGraph): string[] {
  const skeletonEdges = Object.values(graph.edges)
    .filter(
      (e) =>
        e.relation !== 'supports' &&
        e.relation !== 'refutes' &&
        graph.nodes[e.source] !== undefined &&
        graph.nodes[e.target] !== undefined,
    )
    .sort(
      (a, b) =>
        a.source.localeCompare(b.source, undefined, { numeric: true }) ||
        a.target.localeCompare(b.target, undefined, { numeric: true }) ||
        a.relation.localeCompare(b.relation),
    );

  if (skeletonEdges.length === 0) return [];

  const referencedIds = new Set<string>();
  for (const e of skeletonEdges) {
    referencedIds.add(e.source);
    referencedIds.add(e.target);
  }
  const orderedNodes = [...referencedIds]
    .map((id) => graph.nodes[id]!)
    .sort(byNumericId);

  const mermaidNodeId = createMermaidIdMapper();
  const lines = ['## Reasoning Graph', '', '```mermaid', 'flowchart TD'];
  for (const node of orderedNodes) {
    const suffix = isHypothesis(node)
      ? ` (${node.status}${node.risk ? ', RISK' : ''})`
      : isConclusion(node) && node.polarity === 'negative'
        ? ' (negative)'
        : isNextAction(node)
          ? ` (${node.status ?? 'pending'})`
          : '';
    const label = escapeMermaidNodeLabel(`${node.id}: ${node.title}${suffix}`);
    lines.push(`  ${mermaidNodeId(node.id)}["${label}"]`);
  }
  for (const edge of skeletonEdges) {
    const rawLabel = edge.label ? `${edge.relation}: ${edge.label}` : edge.relation;
    lines.push(`  ${mermaidNodeId(edge.source)} -->|${escapeMermaidEdgeLabel(rawLabel)}| ${mermaidNodeId(edge.target)}`);
  }
  lines.push('```');
  return lines;
}

function renderObjectives(objectives: readonly ObjectiveNode[], full: boolean): string[] {
  if (objectives.length === 0) return [];
  const lines = ['## Objectives'];
  for (const obj of objectives) {
    lines.push('', `### ${obj.id}: ${singleLine(obj.title)}`);
    if (obj.summary?.trim()) lines.push('', cleanText(obj.summary));
    if (obj.doneWhen?.trim()) lines.push('', `**Done when**: ${cleanText(obj.doneWhen)}`);
    if (obj.constraints && obj.constraints.length > 0) {
      lines.push('', '**Constraints**:');
      for (const c of obj.constraints) lines.push(`- ${cleanText(c)}`);
    }
    if (full) {
      const detail = formatDetail(obj.detail, 4);
      if (detail.length) lines.push('', ...detail);
    }
    const refs = formatReferences(obj.references);
    if (refs.length) lines.push('', ...refs);
  }
  return lines;
}

function renderSymptoms(symptoms: readonly SymptomNode[], full: boolean): string[] {
  if (symptoms.length === 0) return [];
  const lines = ['## Symptoms'];
  for (const s of symptoms) {
    const meta = [s.severity ? `\`${s.severity}\`` : null, s.source ? `source: ${singleLine(s.source)}` : null]
      .filter(Boolean)
      .join(' · ');
    lines.push('', `### ${s.id}: ${singleLine(s.title)}${meta ? ` (${meta})` : ''}`);
    if (s.summary?.trim()) lines.push('', cleanText(s.summary));
    if (full) {
      const detail = formatDetail(s.detail, 4);
      if (detail.length) lines.push('', ...detail);
    }
    const refs = formatReferences(s.references);
    if (refs.length) lines.push('', ...refs);
  }
  return lines;
}

interface DecisionBrief {
  ref?: string;
  prior?: DecisionNode;
  /** Both tables are in the brief. Index changed fields instead of repeating their contents. */
  includesPriorTable?: boolean;
  graph?: HypothesisGraph;
  /** Conclusion ids whose underlying evidence or links changed since recording. */
  changed?: ReadonlySet<string>;
  priorityChange?: string;
  /** One reconstructed rationale per input, or none when the log is incomplete. */
  rationales?: string[];
}

/** Keep criteria in recorded order. An empty cell is not a negative assessment. */
function comparisonTable(c: DecisionComparison, locale: 'ja' | 'en'): string[] {
  const ja = locale === 'ja';
  const options = selectedFirst(c.options);
  const row = (name: string, cells: string[]) => '| ' + [name, ...cells]
    .map(value => singleLine(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).join(' | ') + ' |';
  const rows = [
    row(ja ? '比較基準' : 'Criterion', options.map(o => `${o.id} · ${o.title}`)),
    row('---', options.map(() => '---')),
    row(ja ? '扱い' : 'Status', options.map(o => optionStatus(o.status, locale))),
    ...(options.some(o => o.summary) ? [row(ja ? '概要' : 'Summary', options.map(o => o.summary ?? ''))] : []),
    ...(options.some(o => o.previewUrl) ? [row(ja ? '画面例' : 'Preview', options.map(o => isUploadedImage(o.previewUrl) ? (ja ? 'ローカル画像' : 'Local image') : o.previewUrl ?? ''))] : []),
    ...(options.some(o => o.references?.length) ? [row(ja ? '資料' : 'Sources',
      options.map(o => o.references?.map(r => isUploadedImage(r.url) ? r.title : formatMdLink(r.title, r.url)).join(' · ') ?? ''))] : []),
    ...c.criteria.map(criterion => row(criterion, options.map(o => {
      const a = o.assessments.find(item => item.criterion === criterion);
      if (!a) return ja ? '記録なし' : 'Not recorded';
      return a.basis?.length ? `${a.text} [${a.basis.join(', ')}]` : a.text;
    }))),
    row(ja ? '理由' : 'Reason', options.map(o => o.reason)),
  ];
  if (options.some(o => o.revisit)) rows.push(row(ja ? '見直し条件' : 'Revisit when', options.map(o => o.revisit || '—')));
  return rows;
}

/** Never substitute current conclusions for the stored inputs, even with a partial history. */
function changedInputs(d: DecisionNode, graph: HypothesisGraph, ja: boolean, changed?: ReadonlySet<string>): string[] {
  const lines: string[] = [];
  for (const input of d.basis) {
    const current = graph.nodes[input.id];
    if (current?.kind !== 'conclusion') {
      lines.push(`- ${input.id} · ${ja ? '現在の結論を参照できません' : 'Current finding unavailable'}`);
    } else if (input.title !== current.title || input.summary !== current.summary) {
      lines.push(`- ${input.id} · ${singleLine(current.title)}${current.summary ? ' — ' + singleLine(current.summary) : ''}`);
    } else if (changed?.has(input.id)) {
      lines.push(`- ${input.id} · ${ja ? '結論の根拠に変更あり' : 'Basis changed'}`);
    } else if (current.updatedAt !== input.updatedAt) {
      lines.push(`- ${input.id} · ${ja ? '更新あり。題と要約は同じです。' : 'Updated with unchanged title and summary.'}`);
    } else continue;
    for (const option of d.comparison?.options ?? []) {
      const criteria = option.assessments.filter(a => a.basis?.includes(input.id)).map(a => singleLine(a.criterion));
      if (criteria.length) lines.push(`  - ${option.id} · ${singleLine(option.title)} · ${criteria.join(', ')}`);
    }
  }
  return lines;
}

export function decisionMarkdown(d: DecisionNode, locale: 'ja' | 'en', full = true, brief?: DecisionBrief): string {
  const ja = locale === 'ja';
  const title = `${d.id} · ${singleLine(d.title)}`;
  const heading = brief?.ref ? '##' : '####';
  const lines = brief?.ref ? [`# ${title}`, '', `Verigraph \`${singleLine(brief.ref)}\``] : [`### ${title}`];
  lines.push('', cleanText(d.summary), '');
  const previous = d.replaces ? brief?.prior ?? brief?.graph?.nodes[d.replaces] : undefined;
  const prior = previous?.kind === 'decision' && previous.id === d.replaces ? previous : undefined;
  if (d.replaces) lines.push(`- ${ja ? '以前の記録' : 'Replaces'} · ${d.replaces}`);
  const priorityChange = brief?.priorityChange ?? (prior && prior.priority !== d.priority
    ? `${ja ? '優先条件の変更' : 'Priority changed'} · ${prior.priority} → ${d.priority}` : undefined);
  if (priorityChange) lines.push('- ' + singleLine(priorityChange));
  for (const [key, value] of decisionFields(d, locale)) lines.push(`- **${key}** · ${singleLine(value)}`);
  if (d.comparison) {
    lines.push('', `${heading} ${singleLine(d.comparison.question)}`, '', ...comparisonTable(d.comparison, locale));
    const changes = comparisonChanges(d, prior, locale, brief?.includesPriorTable ? 'index' : 'full');
    if (prior && changes.length) lines.push('', `${heading} ${ja ? '比較の変更' : 'Comparison changes'} · ${prior.id} → ${d.id}`, '',
      ...changes.map(c => '- ' + singleLine(c)));
  }
  if (full && d.detail) lines.push('', ...formatDetail(d.detail, heading.length));
  if (d.references?.length) lines.push('', ...formatReferences(d.references));
  if (d.stale) lines.push('', `> ${ja ? '要再確認' : 'Needs review'} · ${d.stale.fromNodeIds.join(', ')}`);
  lines.push('', `${heading} ${ja ? '記録時の前提' : 'Recorded inputs'} · v${d.basisVersion}`);
  if (d.decidedAt && Date.parse(d.decidedAt) < Date.parse(d.createdAt)) lines.push('', ja
    ? '前提は記録時点のものです。判断日時にさかのぼって復元していません。'
    : 'These inputs reflect the time of recording. They do not reconstruct the earlier decision date.');
  if (brief?.rationales?.length === d.basis.length) {
    for (const rationale of brief.rationales) lines.push('', shiftMarkdownHeadings(rationale, heading.length + 1));
  } else {
    for (const b of d.basis) lines.push('', `- ${b.id} · ${singleLine(b.title)}${b.summary ? ' — ' + singleLine(b.summary) : ''}`);
  }
  if (brief?.graph) {
    if (brief.ref && d.comparison?.phase === 'decided') {
      const graph = brief.graph;
      const actions = Object.values(graph.edges).filter(e => e.source === d.id && e.relation === 'proposes')
        .map(e => graph.nodes[e.target]).filter((n): n is NextActionNode => n?.kind === 'next_action');
      lines.push('', heading + (ja ? ' 現在の実行状況' : ' Current action status'));
      if (!actions.length) lines.push('', ja ? 'この判断に紐づく実行記録はありません。' : 'No action linked to this decision.');
      for (const action of actions) {
        const status = nextActionStatus(action);
        const label = ja ? { pending: '未着手', in_progress: '進行中', finished: '完了', obsolete: '不要' }[status] : status;
        lines.push('- ' + [action.id, label, singleLine(action.title)].join(' · '));
      }
    }
    const current = changedInputs(d, brief.graph, ja, brief.changed);
    if (current.length) lines.push('', `${heading} ${ja ? '変化した前提と参照する案' : 'Changed inputs and referencing options'} · v${brief.graph.version}`, '', ...current);
  }
  return sanitizeLocalAssets(lines.join('\n'));
}

function renderConclusions(conclusions: readonly ConclusionNode[], edges: readonly GraphEdge[], full: boolean): string[] {
  if (conclusions.length === 0) return [];
  const lines = ['## Conclusions'];
  for (const c of conclusions) {
    const tone = c.polarity === 'negative' ? ' (`negative`)' : '';
    lines.push('', `### ${c.id}: ${singleLine(c.title)}${tone}`);
    const from = edges
      .filter((e) => e.target === c.id && e.relation === 'concludes')
      .sort((a, b) => a.source.localeCompare(b.source, undefined, { numeric: true }))
      .map((e) => `${e.source}${e.label ? ` (${singleLine(e.label)})` : ''}`);
    if (from.length) lines.push(`- **Concluded from**: ${from.join(', ')}`);
    if (c.summary?.trim()) lines.push('', cleanText(c.summary));
    if (full) {
      const detail = formatDetail(c.detail, 4);
      if (detail.length) lines.push('', ...detail);
    }
    const refs = formatReferences(c.references);
    if (refs.length) lines.push('', ...refs);
  }
  return lines;
}

function indentLines(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : ''))
    .join('\n');
}

function renderAttachedEvidence(
  links: readonly EvidenceLink[],
  sharedIds: ReadonlySet<string>,
  full: boolean,
  headingLevel: number,
): string[] {
  if (links.length === 0) return [];
  const lines: string[] = [];
  for (let i = 0; i < links.length; i += 1) {
    const item = links[i]!;
    const tag = item.relation === 'supports' ? 'Supports' : 'Refutes';
    const labelPart = item.label ? ` (${singleLine(item.label)})` : '';
    if (sharedIds.has(item.evidence.id)) {
      lines.push(`- **${tag}** — **${item.evidence.id}: ${evidenceTitle(item.evidence)}**${labelPart} *(see Shared Evidence)*`);
      continue;
    }
    const cleanedSummary = item.evidence.summary?.trim() ? cleanText(item.evidence.summary) : '';
    if (!cleanedSummary) {
      lines.push(`- **${tag}** — **${item.evidence.id}: ${evidenceTitle(item.evidence)}**${labelPart}`);
    } else if (!cleanedSummary.includes('\n')) {
      lines.push(`- **${tag}** — **${item.evidence.id}: ${evidenceTitle(item.evidence)}**${labelPart}: ${cleanedSummary}`);
    } else {
      const [first, ...rest] = cleanedSummary.split('\n');
      lines.push(`- **${tag}** — **${item.evidence.id}: ${evidenceTitle(item.evidence)}**${labelPart}: ${first!}`);
      lines.push(indentLines(rest.join('\n'), '  '));
    }
    if (item.evidence.references?.length) {
      const refInline = item.evidence.references.map((r) => formatMdLink(r.title, r.url)).join(', ');
      lines.push(`  - References: ${refInline}`);
    }
    if (full && item.evidence.detail?.trim()) {
      const detail = formatDetail(item.evidence.detail, Math.min(6, headingLevel + 1));
      if (detail.length) {
        lines.push('', indentLines(detail.join('\n'), '  '));
        if (i < links.length - 1) lines.push('');
      }
    }
  }
  return lines;
}

function renderNextActions(
  actions: readonly NextActionNode[],
  edges: readonly GraphEdge[],
  evidenceByTarget: ReadonlyMap<string, EvidenceLink[]>,
  sharedIds: ReadonlySet<string>,
  full: boolean,
): string[] {
  if (actions.length === 0) return [];
  const lines = ['## Next Actions'];
  for (const a of actions) {
    const status = a.status ?? 'pending';
    lines.push('', `### ${a.id}: ${singleLine(a.title)} (\`${status}\`)`);
    const from = edges
      .filter((e) => e.target === a.id && e.relation === 'proposes')
      .sort((a1, a2) => a1.source.localeCompare(a2.source, undefined, { numeric: true }))
      .map((e) => `${e.source}${e.label ? ` (${singleLine(e.label)})` : ''}`);
    if (from.length) lines.push(`- **Proposed by**: ${from.join(', ')}`);
    if (a.summary?.trim()) lines.push('', cleanText(a.summary));
    const attached = evidenceByTarget.get(a.id) ?? [];
    if (attached.length) {
      lines.push('', ...renderAttachedEvidence(attached, sharedIds, full, 3));
    }
    if (full) {
      const detail = formatDetail(a.detail, 4);
      if (detail.length) lines.push('', ...detail);
    }
    const refs = formatReferences(a.references);
    if (refs.length) lines.push('', ...refs);
  }
  return lines;
}

function renderOpenItems(graph: HypothesisGraph, nodes: readonly GraphNode[]): string[] {
  const items: string[] = [];

  for (const node of nodes) {
    if (node.awaitingHuman) {
      const response = sentResponse(node);
      if (!response) {
        const opts = node.awaitingHuman.options?.length
          ? ` Options: ${node.awaitingHuman.options.map((o) => `\`${singleLine(o)}\``).join(' / ')}`
          : '';
        items.push(`- **Waiting on human** (${node.id}: ${singleLine(node.title)}): ${singleLine(cleanText(node.awaitingHuman.ask))}${opts}`);
      } else {
        const answerParts = [
          response.outcome === 'decline' ? 'declined' : null,
          pickedOptions(response).length > 0 ? `picked ${pickedOptions(response).map((o) => `\`${singleLine(o)}\``).join(', ')}` : null,
          response.text ? singleLine(cleanText(response.text)) : null,
        ].filter(Boolean);
        items.push(`- **Human answered (pending agent)** (${node.id}: ${singleLine(node.title)}): ${answerParts.join(' — ') || 'responded'}`);
      }
    }
    const agentAsk = sentRequest(node);
    if (agentAsk) {
      items.push(`- **Waiting on agent** (${node.id}: ${singleLine(node.title)}): ${singleLine(cleanText(requestAsk(agentAsk)))}`);
    }
    if (node.awaitingNode) {
      const t = node.awaitingNode.target;
      const ref = t.nodeId ? `${t.projectId}/${t.investigationId}/${t.nodeId}` : `${t.projectId}/${t.investigationId}`;
      items.push(`- **Waiting on \`${ref}\`** (${node.id}: ${singleLine(node.title)}): ${singleLine(cleanText(node.awaitingNode.reason))}`);
    }
    if (node.stale) {
      items.push(
        `- **Outdated / needs review** (${node.id}: ${singleLine(node.title)}): upstream changed (${node.stale.fromNodeIds.join(', ')}, \`${node.stale.reason}\`)`,
      );
    }
  }

  const pendingMemos: Memo[] = Object.values(graph.memos ?? {})
    .filter(isSentMemo)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  for (const memo of pendingMemos) {
    items.push(`- **Pending memo** (${memo.id}): ${singleLine(cleanText(memo.text))}`);
  }

  if (items.length === 0) return [];
  return ['## Open Questions & Pending Items', '', ...items];
}

function renderHypotheses(
  graph: HypothesisGraph,
  hypotheses: readonly HypothesisNode[],
  edges: readonly GraphEdge[],
  evidenceByTarget: ReadonlyMap<string, EvidenceLink[]>,
  sharedIds: ReadonlySet<string>,
  full: boolean,
): string[] {
  if (hypotheses.length === 0) return [];

  const hypById = new Map(hypotheses.map((h) => [h.id, h]));
  const cmpHyp = (a: HypothesisNode, b: HypothesisNode) =>
    STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] || byNumericId(a, b);

  const derivesIn = new Map<string, GraphEdge[]>();
  const suggestsIn = new Map<string, GraphEdge[]>();

  for (const edge of edges) {
    if (edge.relation === 'derives' && hypById.has(edge.source) && hypById.has(edge.target)) {
      const inList = derivesIn.get(edge.target) ?? [];
      inList.push(edge);
      derivesIn.set(edge.target, inList);
    } else if (edge.relation === 'suggests' && hypById.has(edge.target) && graph.nodes[edge.source]) {
      const list = suggestsIn.get(edge.target) ?? [];
      list.push(edge);
      suggestsIn.set(edge.target, list);
    }
  }

  // Pick a deterministic primary parent for each derived hypothesis to form a spanning forest
  // with zero node duplication while preserving secondary parents explicitly.
  const primaryParent = new Map<string, GraphEdge>();
  for (const h of hypotheses) {
    const incoming = derivesIn.get(h.id);
    if (!incoming || incoming.length === 0) continue;
    const sorted = [...incoming].sort((a, b) => cmpHyp(hypById.get(a.source)!, hypById.get(b.source)!));
    primaryParent.set(h.id, sorted[0]!);
  }

  const primaryChildren = new Map<string, HypothesisNode[]>();
  for (const [childId, edge] of primaryParent.entries()) {
    const list = primaryChildren.get(edge.source) ?? [];
    list.push(hypById.get(childId)!);
    primaryChildren.set(edge.source, list);
  }
  for (const list of primaryChildren.values()) list.sort(cmpHyp);

  const roots = hypotheses.filter((h) => !primaryParent.has(h.id)).sort(cmpHyp);
  const activeRoots = roots.filter((h) => h.status !== 'invalidated');
  const ruledOutRoots = roots.filter((h) => h.status === 'invalidated');

  const lines = ['## Hypotheses'];
  const visited = new Set<string>();

  const emitNode = (h: HypothesisNode, headingLevel: number) => {
    if (visited.has(h.id)) return;
    visited.add(h.id);

    const level = Math.min(6, headingLevel);
    const riskTag = h.risk ? ' [RISK]' : '';
    lines.push('', `${'#'.repeat(level)} ${h.id}: ${singleLine(h.title)} (\`${h.status}\`)${riskTag}`);

    const suggests = (suggestsIn.get(h.id) ?? [])
      .slice()
      .sort((a, b) => a.source.localeCompare(b.source, undefined, { numeric: true }))
      .map((e) => `${e.source}${e.label ? ` (${singleLine(e.label)})` : ''}`);
    if (suggests.length) lines.push(`- **Suggested by**: ${suggests.join(', ')}`);

    const primary = primaryParent.get(h.id);
    if (primary?.label) {
      lines.push(`- **Derived from**: ${primary.source} (${singleLine(primary.label)})`);
    }
    const secondary = (derivesIn.get(h.id) ?? [])
      .filter((e) => e !== primary)
      .sort((a, b) => a.source.localeCompare(b.source, undefined, { numeric: true }))
      .map((e) => `${e.source}${e.label ? ` (${singleLine(e.label)})` : ''}`);
    if (secondary.length) lines.push(`- **Also derived from**: ${secondary.join(', ')}`);

    if (h.summary?.trim()) lines.push('', cleanText(h.summary));

    const attached = evidenceByTarget.get(h.id) ?? [];
    if (attached.length) {
      lines.push('', ...renderAttachedEvidence(attached, sharedIds, full, level));
    }

    if (full) {
      const detail = formatDetail(h.detail, Math.min(6, level + 1));
      if (detail.length) lines.push('', ...detail);
    }

    const refs = formatReferences(h.references);
    if (refs.length) lines.push('', ...refs);

    for (const child of primaryChildren.get(h.id) ?? []) {
      emitNode(child, level + 1);
    }
  };

  for (const root of activeRoots) emitNode(root, 3);

  if (ruledOutRoots.length > 0) {
    if (activeRoots.length > 0) {
      lines.push('', '### Ruled-Out Hypotheses');
      for (const root of ruledOutRoots) emitNode(root, 4);
    } else {
      for (const root of ruledOutRoots) emitNode(root, 3);
    }
  }

  // Fallback for any unvisited hypotheses (defensive guard against cyclic input).
  for (const h of [...hypotheses].sort(cmpHyp)) {
    if (!visited.has(h.id)) emitNode(h, 3);
  }

  return lines;
}

function renderEvidenceSection(
  heading: string,
  evidenceList: readonly EvidenceNode[],
  linksByEvidence: ReadonlyMap<string, EvidenceLink[]>,
  full: boolean,
): string[] {
  if (evidenceList.length === 0) return [];
  const lines = [heading];
  for (const ev of evidenceList) {
    const sourcePart = ev.source ? ` (${singleLine(ev.source)})` : '';
    lines.push('', `### ${ev.id}: ${evidenceTitle(ev)}${sourcePart}`);
    const evals = linksByEvidence.get(ev.id) ?? [];
    if (evals.length) {
      const formatted = evals
        .slice()
        .sort(
          (a, b) =>
            (a.relation === b.relation ? 0 : a.relation === 'supports' ? -1 : 1) ||
            a.targetId.localeCompare(b.targetId, undefined, { numeric: true }),
        )
        .map((e) => `${e.relation} ${e.targetId}${e.label ? ` (${singleLine(e.label)})` : ''}`);
      lines.push(`- **Evaluates**: ${formatted.join(', ')}`);
    }
    if (ev.summary?.trim()) lines.push('', cleanText(ev.summary));
    if (full) {
      const detail = formatDetail(ev.detail, 4);
      if (detail.length) lines.push('', ...detail);
    }
    const refs = formatReferences(ev.references);
    if (refs.length) lines.push('', ...refs);
  }
  return lines;
}

/** Converts a Verigraph `HypothesisGraph` into a structured, deterministic Markdown document. */
export const REQUEST_PLACEHOLDER = '(Write your request here.)';

/** Where the user writes the request, and the reply format `server/replyImport.ts` reads. */
function renderReplyGuide(nodes: readonly GraphNode[]): string[][] {
  const request = ['## Request', ''];
  const questions = nodes.filter((n) => sentRequest(n)?.origin === 'human');
  if (questions.length) {
    request.push('Answer these questions from the user. Put each answer in `answers` on the operation that adds its evidence.', '');
    for (const n of questions) request.push(`- **${n.id}** (${singleLine(n.title)}): ${singleLine(cleanText(requestAsk(sentRequest(n)!)))}`);
    request.push('');
  }
  request.push(REQUEST_PLACEHOLDER);
  const ids = (kind: GraphNode['kind']) => nodes.filter((n) => n.kind === kind).map((n) => n.id).join(', ') || 'none';
  const example = [
      { op: 'add_hypothesis', ref: 'h1', title: 'Short claim', summary: 'Why it may hold.', links: [{ fromNodeId: '<objective or symptom id>', relation: 'suggests' }] },
      { op: 'add_evidence', title: 'What you checked', summary: 'What it showed.', evaluations: [{ targetId: '$h1', relation: 'supports' }] },
      { op: 'update_hypothesis_status', id: '<hypothesis id>', status: 'invalidated', summary: 'Why it no longer holds.' },
      { op: 'add_next_action', title: 'Do this next', summary: 'What to do and why.', links: [{ fromNodeId: '$h1' }] },
  ];
  const reply = [
    '## How to reply',
    '',
    'Write your answer for the user in Markdown first. Then end the reply with a ```json code block in the chat message itself, not in a file or canvas, with nothing after it. It holds the changes to record in this investigation and must be strict JSON: double quotes, no comments, no trailing commas.',
    '',
    '```json',
    `{"operations": [\n${example.map((op) => `  ${JSON.stringify(op)}`).join(',\n')}\n]}`,
    '```',
    '',
    '- `op` is one of `add_hypothesis`, `add_evidence`, `add_next_action`, `update_hypothesis_status`.',
    '- `add_hypothesis` links come from an objective or symptom (`suggests`) or a parent hypothesis (`derives`). `add_evidence` evaluations target a hypothesis or next action (`supports` or `refutes`). `add_next_action` links come from a hypothesis or conclusion.',
    '- `status` of a hypothesis is one of `pending`, `investigating`, `validated`, `invalidated`, `inconclusive`.',
    '- Every new node needs `title` and `summary`.',
    '- To answer a question from the Request section, add `"answers": [{"id": "<question node id>", "note": "one or two sentences"}]` to the `add_evidence` operation that holds the answer.',
    '- Do not set `id` on new nodes. Give a node a `ref` and write `"$ref"` to point at it in a later operation.',
    `- Use only these existing ids. Objectives: ${ids('objective')}. Symptoms: ${ids('symptom')}. Hypotheses: ${ids('hypothesis')}. Conclusions: ${ids('conclusion')}. Next actions: ${ids('next_action')}.`,
    '- `"operations": []` is fine when there is nothing to record. Keep it to 20 operations or fewer.',
  ];
  return [request, reply];
}

export function exportGraphToMarkdown(
  graph: HypothesisGraph,
  options: MarkdownExportOptions = {},
): MarkdownExportResult {
  const detailLevel: MarkdownDetailLevel = options.detailLevel ?? 'summary';
  const full = detailLevel === 'full';
  const includeMermaid = options.includeMermaid ?? true;

  const nodes = Object.values(graph.nodes).sort(byNumericId);
  const edges = Object.values(graph.edges);

  const headingTitle = singleLine(options.title || options.investigationId || 'Investigation');
  const idSuffix =
    options.projectId && options.investigationId
      ? ` (\`${options.projectId}/${options.investigationId}\`)`
      : '';

  const sections: string[][] = [];
  const header = [`# ${headingTitle}${idSuffix}`];
  if (nodes.length === 0) {
    header.push('', 'No nodes recorded yet.');
    const markdown = `${header.join('\n')}\n`;
    return { markdown, charCount: markdown.length, nodeCount: 0, edgeCount: edges.length };
  }

  header.push('', buildMetadataLine(nodes));
  sections.push(header);

  if (includeMermaid) {
    const mermaid = buildMermaidSkeleton(graph);
    if (mermaid.length) sections.push(mermaid);
  }

  // Partition evidence into single-target (inlined), shared (2+ targets, defined once), and unlinked.
  const evidenceByTarget = new Map<string, EvidenceLink[]>();
  const linksByEvidence = new Map<string, EvidenceLink[]>();
  for (const edge of edges) {
    if (edge.relation !== 'supports' && edge.relation !== 'refutes') continue;
    const source = graph.nodes[edge.source];
    const target = graph.nodes[edge.target];
    if (!source || !target || !isEvidence(source) || (!isHypothesis(target) && !isNextAction(target))) continue;
    const link: EvidenceLink = { evidence: source, targetId: target.id, relation: edge.relation, label: edge.label };
    const targetList = evidenceByTarget.get(target.id) ?? [];
    targetList.push(link);
    evidenceByTarget.set(target.id, targetList);
    const evList = linksByEvidence.get(source.id) ?? [];
    evList.push(link);
    linksByEvidence.set(source.id, evList);
  }
  for (const list of evidenceByTarget.values()) {
    list.sort(
      (a, b) =>
        (a.relation === b.relation ? 0 : a.relation === 'supports' ? -1 : 1) ||
        byNumericId(a.evidence, b.evidence),
    );
  }

  const sharedEvidenceIds = new Set<string>();
  const sharedEvidence: EvidenceNode[] = [];
  const unlinkedEvidence: EvidenceNode[] = [];
  for (const ev of nodes.filter(isEvidence)) {
    const links = linksByEvidence.get(ev.id) ?? [];
    const uniqueTargets = new Set(links.map((l) => l.targetId));
    if (uniqueTargets.size >= 2) {
      sharedEvidenceIds.add(ev.id);
      sharedEvidence.push(ev);
    } else if (uniqueTargets.size === 0) {
      unlinkedEvidence.push(ev);
    }
  }

  const objectivesSection = renderObjectives(nodes.filter(isObjective), full);
  if (objectivesSection.length) sections.push(objectivesSection);

  const symptomsSection = renderSymptoms(nodes.filter(isSymptom), full);
  if (symptomsSection.length) sections.push(symptomsSection);

  const conclusionsSection = renderConclusions(nodes.filter(isConclusion), edges, full);
  if (conclusionsSection.length) sections.push(conclusionsSection);

  const choices = nodes.filter((n): n is DecisionNode => n.kind === 'decision');
  if (choices.length) sections.push(['## Decisions', ...choices.flatMap(d => ['', decisionMarkdown(d, 'en', full, { graph })])]);

  const actionsSection = renderNextActions(sortNextActions(nodes.filter(isNextAction)), edges, evidenceByTarget, sharedEvidenceIds, full);
  if (actionsSection.length) sections.push(actionsSection);

  const openSection = renderOpenItems(graph, nodes);
  if (openSection.length) sections.push(openSection);

  const hypothesesSection = renderHypotheses(graph, nodes.filter(isHypothesis), edges, evidenceByTarget, sharedEvidenceIds, full);
  if (hypothesesSection.length) sections.push(hypothesesSection);

  const sharedSection = renderEvidenceSection('## Shared Evidence', sharedEvidence, linksByEvidence, full);
  if (sharedSection.length) sections.push(sharedSection);

  const unlinkedSection = renderEvidenceSection('## Unlinked Evidence', unlinkedEvidence, linksByEvidence, full);
  if (unlinkedSection.length) sections.push(unlinkedSection);

  if (options.replyGuide) sections.push(...renderReplyGuide(nodes));

  const markdown = `${sections.map((s) => s.join('\n')).join('\n\n')}\n`;
  return {
    markdown,
    charCount: markdown.length,
    nodeCount: nodes.length,
    edgeCount: edges.length,
  };
}

/** Node fields whose change a delta export reports. */
const DELTA_FIELDS = ['title', 'summary', 'detail', 'status', 'polarity', 'doneWhen', 'constraints', 'severity', 'source', 'risk', 'references', 'retracted', 'retractedReason'] as const;

const field = (node: GraphNode, key: string): unknown => (node as unknown as Record<string, unknown>)[key];
const isRetracted = (node: GraphNode) => isEvidence(node) && node.retracted === true;

function renderDeltaNode(node: GraphNode, full: boolean, graph: HypothesisGraph, before?: GraphNode): string[] {
  if (node.kind === 'decision') return [decisionMarkdown(node, 'en', full, { graph })];
  const status = field(node, 'status') ?? field(node, 'polarity');
  const previous = before && (field(before, 'status') ?? field(before, 'polarity'));
  const state = status === undefined ? '' : previous !== undefined && previous !== status ? ` (\`${String(previous)} -> ${String(status)}\`)` : ` (\`${String(status)}\`)`;
  const title = isEvidence(node) ? evidenceTitle(node) : singleLine(node.title);
  const severity = field(node, 'severity');
  const lines = [`### ${node.id}: ${title} · ${node.kind}${state}${severity ? ` \`${String(severity)}\`` : ''}`];
  if (node.summary?.trim()) lines.push('', cleanText(node.summary));
  if (isObjective(node)) {
    if (node.doneWhen?.trim()) lines.push('', `**Done when**: ${cleanText(node.doneWhen)}`);
    if (node.constraints?.length) lines.push('', '**Constraints**:', ...node.constraints.map((c) => `- ${cleanText(c)}`));
  }
  if (full) {
    const detail = formatDetail(node.detail, 4);
    if (detail.length) lines.push('', ...detail);
  }
  const refs = formatReferences(node.references);
  if (refs.length) lines.push('', ...refs);
  return lines;
}

export interface MarkdownDeltaResult extends MarkdownExportResult {
  added: number;
  updated: number;
  removed: number;
  /** Whether the open questions and pending items differ, which a reader acts on even when no node content changed. */
  openChanged: boolean;
}

/**
 * Only what changed between `before` and `graph`, for a reader who already has
 * the full export of `before`: added and updated nodes in full, removed or
 * retracted ones as one line, and changed edges as text. Open questions are
 * always listed, since they are what the reader is asked to act on.
 */
export function exportGraphDeltaToMarkdown(
  before: HypothesisGraph,
  graph: HypothesisGraph,
  options: MarkdownExportOptions = {},
): MarkdownDeltaResult {
  const full = options.detailLevel === 'full';
  const nodes = Object.values(graph.nodes).sort(byNumericId);
  const added: GraphNode[] = [];
  const updated: GraphNode[] = [];
  const removed: GraphNode[] = [];
  for (const node of nodes) {
    const prev = before.nodes[node.id];
    if (!prev) {
      if (!isRetracted(node)) added.push(node);
    } else if (isRetracted(node) && !isRetracted(prev)) removed.push(node);
    else if (DELTA_FIELDS.some((k) => JSON.stringify(field(prev, k)) !== JSON.stringify(field(node, k)))) updated.push(node);
  }
  for (const prev of Object.values(before.nodes).sort(byNumericId)) if (!graph.nodes[prev.id]) removed.push(prev);
  // Evidence added and withdrawn in between was never seen by the reader, so its edges are left out too.
  const unseen = (id: string) => !before.nodes[id] && graph.nodes[id] !== undefined && isRetracted(graph.nodes[id]!);

  const edgeLine = (e: GraphEdge) => `- ${e.source} --${e.relation}--> ${e.target}${e.label ? ` (${singleLine(e.label)})` : ''}`;
  const addedEdges = Object.values(graph.edges).filter((e) => !before.edges[e.id] && !unseen(e.source) && !unseen(e.target)).map(edgeLine);
  const removedEdges = Object.values(before.edges).filter((e) => !graph.edges[e.id]).map(edgeLine);

  const headingTitle = singleLine(options.title || options.investigationId || 'Investigation');
  const idSuffix = options.projectId && options.investigationId ? ` (\`${options.projectId}/${options.investigationId}\`)` : '';
  const sections: string[][] = [
    [
      `# ${headingTitle}${idSuffix}: changes since version ${before.version}`,
      '',
      `Changes up to version ${graph.version}: ${added.length} added, ${updated.length} updated, ${removed.length} removed or retracted. Nodes not listed here are unchanged since the earlier export.`,
    ],
  ];
  if (added.length) sections.push(['## Added', ...added.flatMap((n) => ['', ...renderDeltaNode(n, full, graph)])]);
  if (updated.length) sections.push(['## Updated', ...updated.flatMap((n) => ['', ...renderDeltaNode(n, full, graph, before.nodes[n.id])])]);
  if (removed.length) sections.push(['## Removed or retracted', '', ...removed.map((n) => `- ${n.id}: ${singleLine(n.title)}`)]);
  if (addedEdges.length || removedEdges.length) {
    sections.push(['## Edges', ...(addedEdges.length ? ['', 'Added:', ...addedEdges] : []), ...(removedEdges.length ? ['', 'Removed:', ...removedEdges] : [])]);
  }
  const openSection = renderOpenItems(graph, nodes);
  if (openSection.length) sections.push(openSection);
  const openChanged = openSection.join('\n') !== renderOpenItems(before, Object.values(before.nodes).sort(byNumericId)).join('\n');
  if (options.replyGuide) sections.push(...renderReplyGuide(nodes));

  const markdown = `${sections.map((s) => s.join('\n')).join('\n\n')}\n`;
  return {
    markdown,
    charCount: markdown.length,
    nodeCount: added.length + updated.length + removed.length,
    edgeCount: addedEdges.length + removedEdges.length,
    openChanged,
    added: added.length,
    updated: updated.length,
    removed: removed.length,
  };
}
