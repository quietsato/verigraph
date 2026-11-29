import { Lightbulb, Siren, Terminal, type LucideIcon } from 'lucide-react';
import type { InvestigationPhase } from '../agent/scenarioRunner';
import type { GraphEventType } from '../domain/events';
import type { EdgeRelation, GraphNode, HypothesisStatus, NodeKind, Severity } from '../domain/types';

export const KIND_META: Record<NodeKind, { label: string; icon: LucideIcon; color: string }> = {
  symptom: { label: 'Symptom', icon: Siren, color: '#fb923c' },
  hypothesis: { label: 'Hypothesis', icon: Lightbulb, color: '#a5b4fc' },
  evidence: { label: 'Evidence', icon: Terminal, color: '#2dd4bf' },
};

export const STATUS_META: Record<HypothesisStatus, { label: string; color: string }> = {
  pending: { label: 'Pending', color: '#94a3b8' },
  investigating: { label: 'Investigating', color: '#38bdf8' },
  validated: { label: 'Validated', color: '#34d399' },
  invalidated: { label: 'Invalidated', color: '#64748b' },
  inconclusive: { label: 'Inconclusive', color: '#c084fc' },
};

export const SEVERITY_META: Record<Severity, { label: string; color: string }> = {
  low: { label: 'LOW', color: '#94a3b8' },
  medium: { label: 'MED', color: '#facc15' },
  high: { label: 'HIGH', color: '#fb923c' },
  critical: { label: 'CRIT', color: '#f87171' },
};

export const RELATION_META: Record<
  EdgeRelation,
  { label: string; color: string; dashed: boolean }
> = {
  suggests: { label: 'suggests', color: '#818cf8', dashed: false },
  derives: { label: 'derives', color: '#94a3b8', dashed: false },
  supports: { label: 'supports', color: '#34d399', dashed: false },
  refutes: { label: 'refutes', color: '#f87171', dashed: true },
};

/** Accent color used for the minimap and other node-level chrome. */
export function nodeAccent(node: GraphNode): string {
  return node.kind === 'hypothesis' ? STATUS_META[node.status].color : KIND_META[node.kind].color;
}

export function nodeSource(node: GraphNode): string | undefined {
  return node.kind === 'hypothesis' ? undefined : node.source;
}

export const EVENT_TYPE_META: Record<GraphEventType, { label: string; color: string }> = {
  snapshot: { label: 'snapshot', color: '#a5b4fc' },
  node_added: { label: 'node_added', color: '#2dd4bf' },
  node_updated: { label: 'node_updated', color: '#38bdf8' },
  status_changed: { label: 'status_changed', color: '#facc15' },
  edge_added: { label: 'edge_added', color: '#34d399' },
  edge_removed: { label: 'edge_removed', color: '#f87171' },
};

export const PHASE_META: Record<InvestigationPhase, { letter: string; label: string }> = {
  triage: { letter: 'A', label: 'Triage' },
  hypotheses: { letter: 'B', label: 'Hypotheses' },
  evidence: { letter: 'C', label: 'Evidence' },
  convergence: { letter: 'D', label: 'Convergence' },
  resolution: { letter: 'E', label: 'Resolution' },
};

export function phaseLabel(phase: InvestigationPhase): string {
  const meta = PHASE_META[phase];
  return `Phase ${meta.letter}: ${meta.label}`;
}
