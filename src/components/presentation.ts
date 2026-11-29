import { Lightbulb, Siren, Terminal, type LucideIcon } from 'lucide-react';
import type { InvestigationPhase } from '../agent/scenarioRunner';
import type { GraphEventType } from '../domain/events';
import type { EdgeRelation, GraphNode, HypothesisStatus, NodeKind, Severity } from '../domain/types';
import type { Messages } from '../i18n/messages';

// Visual tokens only. Display labels live in `src/i18n/messages.ts`.

export const KIND_META: Record<NodeKind, { icon: LucideIcon; color: string }> = {
  symptom: { icon: Siren, color: '#fb923c' },
  hypothesis: { icon: Lightbulb, color: '#a5b4fc' },
  evidence: { icon: Terminal, color: '#2dd4bf' },
};

export const STATUS_META: Record<HypothesisStatus, { color: string }> = {
  pending: { color: '#94a3b8' },
  investigating: { color: '#38bdf8' },
  validated: { color: '#34d399' },
  invalidated: { color: '#64748b' },
  inconclusive: { color: '#c084fc' },
};

export const SEVERITY_META: Record<Severity, { color: string }> = {
  low: { color: '#94a3b8' },
  medium: { color: '#facc15' },
  high: { color: '#fb923c' },
  critical: { color: '#f87171' },
};

export const RELATION_META: Record<EdgeRelation, { color: string; dashed: boolean }> = {
  suggests: { color: '#818cf8', dashed: false },
  derives: { color: '#94a3b8', dashed: false },
  supports: { color: '#34d399', dashed: false },
  refutes: { color: '#f87171', dashed: true },
};

/** Accent color used for the minimap and other node-level chrome. */
export function nodeAccent(node: GraphNode): string {
  return node.kind === 'hypothesis' ? STATUS_META[node.status].color : KIND_META[node.kind].color;
}

export function nodeSource(node: GraphNode): string | undefined {
  return node.kind === 'hypothesis' ? undefined : node.source;
}

/** Event type names are SSE protocol identifiers, so they are never translated. */
export const EVENT_TYPE_META: Record<GraphEventType, { label: string; color: string }> = {
  snapshot: { label: 'snapshot', color: '#a5b4fc' },
  node_added: { label: 'node_added', color: '#2dd4bf' },
  node_updated: { label: 'node_updated', color: '#38bdf8' },
  status_changed: { label: 'status_changed', color: '#facc15' },
  edge_added: { label: 'edge_added', color: '#34d399' },
  edge_removed: { label: 'edge_removed', color: '#f87171' },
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
