import type { Locale } from '../i18n/locale.ts';
import { MESSAGES } from '../i18n/messages.ts';
import { sanitizeLocalAssets, shiftMarkdownHeadings } from './exportMarkdown.ts';
import {
  isEvidence,
  isObjective,
  isSymptom,
  type ConclusionNode,
  type EvidenceNode,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisNode,
  type ObjectiveNode,
  type SymptomNode,
} from './types.ts';

export interface Rationale {
  version: number;
  conclusion: ConclusionNode;
  /** Only hypotheses explicitly linked to the conclusion. */
  direct: HypothesisNode[];
  /** Direct first, then related hypotheses for context, never an inferred verdict. */
  hypotheses: HypothesisNode[];
  objectives: ObjectiveNode[];
  symptoms: SymptomNode[];
  evidence: EvidenceNode[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id, 'en', { numeric: true }) || a.id.localeCompare(b.id, 'en');

/**
 * Follow parent hypotheses for context and children for the checks behind a
 * broader hypothesis. Keep the walks separate: turning around at a parent
 * would pull in unrelated siblings. Shared evidence never expands the scope.
 */
export function conclusionRationale(graph: HypothesisGraph, conclusionId: string): Rationale | undefined {
  const conclusion = graph.nodes[conclusionId];
  if (conclusion?.kind !== 'conclusion') return undefined;

  const edges = Object.values(graph.edges);
  const explicit = new Set<string>();
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const { source, target, relation } of edges) {
    if (relation === 'concludes' && target === conclusionId) explicit.add(source);
    if (relation !== 'derives') continue;
    if (!children.has(source)) children.set(source, []);
    if (!parents.has(target)) parents.set(target, []);
    children.get(source)!.push(target);
    parents.get(target)!.push(source);
  }

  const direct: HypothesisNode[] = [];
  const related: HypothesisNode[] = [];
  const included = new Set<string>([conclusionId]);
  const visit = (links: Map<string, string[]>) => {
    const queue = new Set(explicit);
    for (const id of queue) {
      const node = graph.nodes[id];
      if (node?.kind !== 'hypothesis') continue;
      if (!included.has(id)) {
        included.add(id);
        (explicit.has(id) ? direct : related).push(node);
      }
      for (const next of links.get(id) ?? []) queue.add(next);
    }
  };
  visit(parents);
  visit(children);

  const context = new Set<GraphNode>();
  for (const { source, target, relation } of edges) {
    if (!included.has(target)) continue;
    const node = graph.nodes[source];
    if (relation === 'suggests' && (node?.kind === 'objective' || node?.kind === 'symptom')) context.add(node);
    if ((relation === 'supports' || relation === 'refutes') && node?.kind === 'evidence') context.add(node);
  }
  const roots = [...context].sort(byId);
  for (const node of roots) included.add(node.id);
  const hypotheses = [...direct.sort(byId), ...related.sort(byId)];
  return {
    version: graph.version,
    conclusion,
    direct,
    hypotheses,
    objectives: roots.filter(isObjective),
    symptoms: roots.filter(isSymptom),
    evidence: roots.filter(isEvidence),
    nodes: [conclusion, ...hypotheses, ...roots],
    edges: edges.filter((e) => included.has(e.source) && included.has(e.target)).sort(byId),
  };
}

interface Context {
  projectId?: string;
  investigationId?: string;
}

function origin(r: Rationale, context: Context): string {
  const path = [context.projectId, context.investigationId, r.conclusion.id].filter(Boolean).join('/');
  return `\`${path}\` · v${r.version}`;
}

function conclusionTitle(node: ConclusionNode, locale: Locale) {
  const marker = node.polarity === 'negative' ? (locale === 'ja' ? '【否定的な結論】' : '[Negative conclusion] ') : '';
  return marker + inline(node.title);
}

const inline = (value: string) => value.replace(/\s+/g, ' ').trim();

/** A pointer for a chat with access to the investigation. The user supplies the question. */
export function rationaleChat(r: Rationale, locale: Locale, context: Context = {}): string {
  const ids = (nodes: GraphNode[]) => {
    const first = nodes.slice(0, 8).map((n) => n.id).join(', ');
    return nodes.length > 8 ? `${first} … (+${nodes.length - 8})` : first;
  };
  const t = MESSAGES[locale];
  const stale = r.nodes.filter((n) => n.stale);
  const withdrawn = r.evidence.filter((n) => n.retracted);
  const active = r.evidence.filter((n) => !n.retracted);
  const refuting = new Set(r.edges.filter(e => e.relation === 'refutes').map(e => e.source));
  const objections = active.filter(n => refuting.has(n.id));
  return [
    `Verigraph ${origin(r, context)} — ${conclusionTitle(r.conclusion, locale)}`,
    r.direct.length && `${t.kindPlural.hypothesis} · ${ids(r.direct)}`,
    active.length && `${t.kindPlural.evidence} · ${ids(active)}`,
    objections.length && `${t.evidence.refutes} · ${ids(objections)}`,
    stale.length && `${t.stale.badge} · ${ids(stale)}`,
    withdrawn.length && `${t.evidence.retracted} · ${ids(withdrawn)}`,
  ].filter(Boolean).join('\n');
}

// Report missing fields only. A recorded URL may still require access.
export function recordGap(node: GraphNode, locale: Locale): string | undefined {
  if (node.kind === 'conclusion' && !node.summary?.trim() && !node.detail?.trim()) {
    return locale === 'ja' ? '選定理由の記録はありません。' : 'No explanation is recorded for this conclusion.';
  }
  if (node.kind === 'evidence' && !node.source?.trim() && !node.references?.length) {
    return locale === 'ja' ? '出典の記録はありません。' : 'No source is recorded for this evidence.';
  }
}

export function retractedRelation(relation: GraphEdge['relation'], locale: Locale): string {
  const t = MESSAGES[locale];
  if (relation !== 'supports' && relation !== 'refutes') return t.evidence.retracted;
  return locale === 'ja'
    ? `${t.evidence.retracted}（${t.relation[relation]}）`
    : `${t.evidence.retracted} (${relation === 'supports' ? 'support' : 'refutation'})`;
}

/** Preserve what the author actually recorded, including unresolved and contradictory checks. */
export function rationaleMarkdown(r: Rationale, locale: Locale, context: Context = {}): string {
  const ja = locale === 'ja';
  const t = MESSAGES[locale];
  const lines = [`# ${r.conclusion.id} · ${conclusionTitle(r.conclusion, locale)}`, '', `Verigraph ${origin(r, context)}`];
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of r.edges) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, []);
    outgoing.get(edge.source)!.push(edge);
  }

  for (const n of [r.conclusion, ...r.objectives, ...r.symptoms, ...r.hypotheses, ...r.evidence]) {
    const withdrawn = n.kind === 'evidence' && n.retracted;
    if (n.kind !== 'conclusion') {
      const heading = [n.id, t.kind[n.kind]];
      if (n.kind === 'hypothesis') {
        if (n.risk) heading.push(t.riskLabel);
        heading.push(t.status[n.status]);
      }
      if (withdrawn) heading.push(t.evidence.retracted);
      lines.push('', `## ${heading.join(' · ')} — ${inline(n.title)}`);
    }
    const gap = recordGap(n, locale);
    if (gap) lines.push('', `> ${gap}`);
    if (n.stale) lines.push('', `> **${t.stale.badge}** ${t.stale.fromNodes(n.stale.fromNodeIds.join(', '))}`);
    if (withdrawn) lines.push('', `> ${inline(n.retractedReason || t.evidence.retractedNoReason)}`);
    if (n.summary?.trim()) lines.push('', shiftMarkdownHeadings(n.summary.trim(), 3));
    if (n.kind === 'conclusion') {
      if (n.detail?.trim()) lines.push('', shiftMarkdownHeadings(n.detail.trim(), 3));
      if (!r.direct.length) lines.push('', ja ? '結論に結びついた仮説はありません。' : 'No hypothesis is linked to this conclusion.');
      if (!r.evidence.some((e) => !e.retracted)) {
        lines.push('', ja ? 'この結論につながる有効な証拠はありません。' : 'No active evidence is linked to these hypotheses.');
      }
    }
    if (n.kind === 'objective') {
      if (n.doneWhen) lines.push('', `**${t.objective.doneWhen}** ${n.doneWhen}`);
      for (const c of n.constraints ?? []) lines.push(`- ${t.objective.constraints} · ${inline(c)}`);
    }
    if ((n.kind === 'evidence' || n.kind === 'symptom') && n.source) lines.push('', inline(n.source));
    const links = outgoing.get(n.id) ?? [];
    if (links.length || n.references?.length) lines.push('');
    for (const edge of links) {
      const relation = withdrawn ? retractedRelation(edge.relation, locale) : t.relation[edge.relation];
      lines.push(`- ${n.id} → ${edge.target} · ${relation}${edge.label ? ' — ' + inline(edge.label) : ''}`);
    }
    for (const ref of n.references ?? []) lines.push(`- ${inline(ref.title)} <${ref.url}>`);
  }
  lines.push('', ja
    ? 'この抜粋は結論につながる記録に限ります。各ノードの検証詳細は元の調査で確認してください。'
    : 'This excerpt follows links to one conclusion. See the investigation for individual verification details.');
  return sanitizeLocalAssets(lines.join('\n'));
}
