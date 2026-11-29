import { Lightbulb, Siren, Terminal, type LucideIcon } from 'lucide-react';
import type { InvestigationPhase } from '../agent/scenarioRunner';
import type { GraphEventType } from '../domain/events';
import type { EdgeRelation, GraphNode, HypothesisStatus, NodeKind, Severity } from '../domain/types';
import type { Messages } from '../i18n/messages';

// Visual tokens only. Display labels live in `src/i18n/messages.ts`.
//
// Color budget: chrome is monochrome slate. Saturated color is reserved for
// investigation signals — emerald (validated / supports), sky (investigating),
// rose (critical / refutes) and a restrained amber (inconclusive / high).

/** Signal palette. Mirrors the `--sig-*` custom properties in `app.css`. */
export const SIGNAL = {
  emerald: '#34d399',
  sky: '#38bdf8',
  rose: '#fb7185',
  amber: '#f59e0b',
  slate: '#64748b',
  slateLight: '#94a3b8',
} as const;

/** Node kinds are told apart by card form and icon, not by color. */
export const KIND_META: Record<NodeKind, { icon: LucideIcon }> = {
  symptom: { icon: Siren },
  hypothesis: { icon: Lightbulb },
  evidence: { icon: Terminal },
};

export const STATUS_META: Record<HypothesisStatus, { color: string }> = {
  pending: { color: SIGNAL.slateLight },
  investigating: { color: SIGNAL.sky },
  validated: { color: SIGNAL.emerald },
  invalidated: { color: SIGNAL.slate },
  inconclusive: { color: SIGNAL.amber },
};

export const SEVERITY_META: Record<Severity, { color: string }> = {
  low: { color: SIGNAL.slate },
  medium: { color: SIGNAL.slateLight },
  high: { color: SIGNAL.amber },
  critical: { color: SIGNAL.rose },
};

export const RELATION_META: Record<EdgeRelation, { color: string; dashed: boolean }> = {
  suggests: { color: '#5b6b82', dashed: false },
  derives: { color: '#46536a', dashed: false },
  supports: { color: SIGNAL.emerald, dashed: false },
  refutes: { color: SIGNAL.rose, dashed: true },
};

/**
 * MiniMap fill: neutral low-opacity blocks, with only the two hypothesis states
 * that deserve attention tinted.
 */
export function minimapColor(node: GraphNode): string {
  if (node.kind === 'hypothesis') {
    if (node.status === 'validated') return 'rgba(52, 211, 153, 0.75)';
    if (node.status === 'investigating') return 'rgba(56, 189, 248, 0.7)';
    if (node.status === 'invalidated') return 'rgba(148, 163, 184, 0.14)';
  }
  return 'rgba(148, 163, 184, 0.32)';
}

export function nodeSource(node: GraphNode): string | undefined {
  return node.kind === 'hypothesis' ? undefined : node.source;
}

/** Event type names are SSE protocol identifiers, so they are never translated. */
export const EVENT_TYPE_META: Record<GraphEventType, { label: string; color: string }> = {
  snapshot: { label: 'snapshot', color: SIGNAL.slateLight },
  node_added: { label: 'node_added', color: '#cbd5e1' },
  node_updated: { label: 'node_updated', color: SIGNAL.slateLight },
  status_changed: { label: 'status_changed', color: SIGNAL.sky },
  edge_added: { label: 'edge_added', color: SIGNAL.slateLight },
  edge_removed: { label: 'edge_removed', color: SIGNAL.rose },
};

const PHASE_LETTER: Record<InvestigationPhase, string> = {
  triage: 'A',
  hypotheses: 'B',
  evidence: 'C',
  convergence: 'D',
  resolution: 'E',
};

export function phaseLabel(phase: InvestigationPhase, t: Messages): string {
  return t.phaseLabel(PHASE_LETTER[phase], t.phase[phase]);
}
