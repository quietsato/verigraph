import {
  Archive,
  Scale,
  Camera,
  CircleArrowRight,
  CircleCheck,
  CirclePlus,
  CircleX,
  Lightbulb,
  Link2,
  Link2Off,
  ListTodo,
  Pencil,
  Send,
  ShieldAlert,
  Siren,
  StickyNote,
  Target,
  Terminal,
  type LucideIcon,
  Bot,
  BotCheck,
  BotOff,
  Hand,
  Hourglass,
  MessageSquareCheck,
  MessageSquareDashed,
  MessageSquareOff,
  MessageSquareReply,
  MessageSquareX,
  Check,
  Undo2,
} from 'lucide-react';
import type { InvestigationPhase } from '../agent/scenarioRunner.ts';
import type { GraphEventType } from '../domain/events.ts';
import {
  isNegativeConclusion,
  isObsoleteNextAction,
  isRiskHypothesis,
  isValidatedRisk,
  type EdgeRelation,
  type GraphEdge,
  type GraphNode,
  type HypothesisStatus,
  type NextActionStatus,
  type NodeKind,
  type Severity,
} from '../domain/types.ts';
import type { Messages } from '../i18n/messages.ts';
import type { RequestKind } from './eventSummary.ts';
import type { Theme } from '../theme/theme.ts';

// Visual tokens only. Display labels live in `src/i18n/messages.ts`.
//
// Color budget: chrome is monochrome slate. Saturated color is reserved for
// investigation signals — emerald (validated / supports), sky (investigating),
// rose (critical / refutes) and a restrained amber (inconclusive / high).
// Conclusions borrow emerald: they are where validated reasoning lands.
// Next actions are violet: the forward-looking work a conclusion proposes.

/** Signal palette. Mirrors the `--sig-*` custom properties in `styles/tokens.css`. */
export const SIGNAL = {
  emerald: '#34d399',
  sky: '#38bdf8',
  rose: '#fb7185',
  amber: '#f59e0b',
  violet: '#a78bfa',
  slate: '#64748b',
  slateLight: '#94a3b8',
} as const;

/** Node kinds are told apart by card form and icon, not by color. */
export const KIND_META: Record<NodeKind, { icon: LucideIcon }> = {
  objective: { icon: Target },
  symptom: { icon: Siren },
  hypothesis: { icon: Lightbulb },
  evidence: { icon: Terminal },
  decision: { icon: Scale },
  conclusion: { icon: CircleCheck },
  next_action: { icon: ListTodo },
};

/** Kind icon for one node: negative conclusions swap the check for a cross, risk hypotheses use a shield. */
export function nodeIcon(node: GraphNode): LucideIcon {
  if (isNegativeConclusion(node)) return CircleX;
  if (isRiskHypothesis(node)) return ShieldAlert;
  return KIND_META[node.kind].icon;
}

/** Kind label for one node: risk hypotheses read as `RISK` instead of the plain hypothesis label. */
export function nodeKindLabel(node: GraphNode, t: Messages): string {
  if (node.kind === 'decision' && node.comparison?.phase === 'review') return t.reviewLabel;
  return isRiskHypothesis(node) ? t.riskLabel : t.kind[node.kind];
}

export const STATUS_META: Record<HypothesisStatus, { color: string }> = {
  pending: { color: SIGNAL.slateLight },
  investigating: { color: SIGNAL.sky },
  validated: { color: SIGNAL.emerald },
  invalidated: { color: SIGNAL.slate },
  inconclusive: { color: SIGNAL.violet },
};

export const ACTION_STATUS_META: Record<NextActionStatus, { color: string }> = {
  pending: { color: SIGNAL.slateLight },
  in_progress: { color: SIGNAL.sky },
  finished: { color: SIGNAL.violet },
  obsolete: { color: SIGNAL.slate },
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
  concludes: { color: SIGNAL.emerald, dashed: false },
  informs: { color: SIGNAL.violet, dashed: false },
  proposes: { color: SIGNAL.violet, dashed: false },
};

/**
 * Colors the canvas draws through React Flow props rather than CSS, per theme.
 * Light-mode signals are the deeper 600 shades so they hold contrast on white.
 */
export interface CanvasPalette {
  relation: Record<EdgeRelation, string>;
  /** Stroke for outgoing `concludes` / `derives` / `proposes` edges from an `inconclusive` hypothesis. */
  inconclusiveEdge: string;
  /** Stroke for `concludes` edges into a negative conclusion. */
  negativeConclusion: string;
  /** Stroke of a selected neutral edge. */
  edgeHighlight: string;
  labelText: string;
  labelTextStrong: string;
  labelBg: string;
  labelBgOpacity: number;
  labelBgStrong: string;
  labelBorderStrong: string;
  gridDot: string;
  minimapBg: string;
  minimapMask: string;
  minimapMaskStroke: string;
  minimap: {
    validated: string;
    /** A validated risk hypothesis: a real risk was found. */
    validatedRisk: string;
    investigating: string;
    invalidated: string;
    conclusion: string;
    negativeConclusion: string;
    nextAction: string;
    other: string;
  };
}

export const CANVAS_PALETTE: Record<Theme, CanvasPalette> = {
  dark: {
    relation: {
      suggests: '#5b6b82',
      derives: '#46536a',
      supports: SIGNAL.emerald,
      refutes: SIGNAL.rose,
      concludes: SIGNAL.emerald,
      informs: SIGNAL.violet,
      proposes: SIGNAL.violet,
    },
    inconclusiveEdge: SIGNAL.violet,
    negativeConclusion: SIGNAL.rose,
    edgeHighlight: '#94a3b8',
    labelText: '#7c8aa0',
    labelTextStrong: '#e2e8f0',
    labelBg: '#090c12',
    labelBgOpacity: 0.72,
    labelBgStrong: '#0e131c',
    labelBorderStrong: 'rgba(255,255,255,0.16)',
    gridDot: '#1a2130',
    minimapBg: '#0b0f17',
    minimapMask: 'rgba(9, 12, 18, 0.62)',
    minimapMaskStroke: 'rgba(255, 255, 255, 0.14)',
    minimap: {
      validated: 'rgba(52, 211, 153, 0.75)',
      validatedRisk: 'rgba(251, 113, 133, 0.8)',
      investigating: 'rgba(56, 189, 248, 0.7)',
      invalidated: 'rgba(148, 163, 184, 0.14)',
      conclusion: SIGNAL.emerald,
      negativeConclusion: SIGNAL.rose,
      nextAction: SIGNAL.violet,
      other: 'rgba(148, 163, 184, 0.32)',
    },
  },
  light: {
    relation: {
      suggests: '#94a3b8',
      derives: '#b4bfcd',
      supports: '#059669',
      refutes: '#e11d48',
      concludes: '#059669',
      informs: '#7c3aed',
      proposes: '#7c3aed',
    },
    inconclusiveEdge: '#7c3aed',
    negativeConclusion: '#e11d48',
    edgeHighlight: '#475569',
    labelText: '#64748b',
    labelTextStrong: '#0f172a',
    labelBg: '#f4f6f9',
    labelBgOpacity: 0.86,
    labelBgStrong: '#ffffff',
    labelBorderStrong: 'rgba(15,23,42,0.14)',
    gridDot: '#d3d9e2',
    minimapBg: '#ffffff',
    minimapMask: 'rgba(241, 245, 249, 0.68)',
    minimapMaskStroke: 'rgba(15, 23, 42, 0.16)',
    minimap: {
      validated: 'rgba(5, 150, 105, 0.7)',
      validatedRisk: 'rgba(225, 29, 72, 0.72)',
      investigating: 'rgba(2, 132, 199, 0.62)',
      invalidated: 'rgba(100, 116, 139, 0.16)',
      conclusion: '#059669',
      negativeConclusion: '#e11d48',
      nextAction: '#7c3aed',
      other: 'rgba(100, 116, 139, 0.32)',
    },
  },
};

/**
 * MiniMap fill: neutral low-opacity blocks, with only the two hypothesis states
 * that deserve attention tinted, conclusions in solid emerald (rose when
 * negative), validated risks in rose and next actions in solid violet.
 */
export function minimapColor(node: GraphNode, theme: Theme = 'dark'): string {
  const colors = CANVAS_PALETTE[theme].minimap;
  if (isValidatedRisk(node)) return colors.validatedRisk;
  if (node.kind === 'conclusion') return isNegativeConclusion(node) ? colors.negativeConclusion : colors.conclusion;
  if (node.kind === 'next_action') return isObsoleteNextAction(node) ? colors.invalidated : colors.nextAction;
  if (node.kind === 'hypothesis') {
    if (node.status === 'validated') return colors.validated;
    if (node.status === 'investigating') return colors.investigating;
    if (node.status === 'invalidated') return colors.invalidated;
  }
  return colors.other;
}

export function nodeSource(node: GraphNode): string | undefined {
  return node.kind === 'symptom' || node.kind === 'evidence' ? node.source : undefined;
}

/**
 * True when a `concludes` edge originates from an `invalidated` hypothesis:
 * ruling out a risk or candidate cause is itself positive support for the
 * conclusion (common in PR reviews and security/regression checks).
 */
export function isRuledOutConclusionEdge(
  edge: Pick<GraphEdge, 'relation' | 'source'>,
  sourceNode: GraphNode | undefined,
): boolean {
  return edge.relation === 'concludes' && sourceNode?.kind === 'hypothesis' && sourceNode.status === 'invalidated';
}

/**
 * True when an outgoing edge (`concludes`, `derives` or `proposes`) leaves an `inconclusive`
 * hypothesis. Painted violet instead of emerald/slate so uncertain reasoning is
 * never mistaken for an affirmative confirmation.
 */
export function isInconclusiveOutgoingEdge(
  edge: Pick<GraphEdge, 'relation' | 'source'>,
  sourceNode: GraphNode | undefined,
): boolean {
  return (
    (edge.relation === 'concludes' || edge.relation === 'derives' || edge.relation === 'proposes') &&
    sourceNode?.kind === 'hypothesis' &&
    sourceNode.status === 'inconclusive'
  );
}

/** True when a `concludes` edge leaves a validated risk hypothesis, i.e. a confirmed risk drives the conclusion. */
export function isValidatedRiskConclusionEdge(
  edge: Pick<GraphEdge, 'relation' | 'source'>,
  sourceNode: GraphNode | undefined,
): boolean {
  return edge.relation === 'concludes' && isValidatedRisk(sourceNode);
}

/** True when a `concludes` edge points into a conclusion marked `polarity: 'negative'`. */
export function isNegativeConclusionEdge(
  edge: Pick<GraphEdge, 'relation' | 'target'>,
  targetNode: GraphNode | undefined,
): boolean {
  return edge.relation === 'concludes' && isNegativeConclusion(targetNode);
}

/** True when a `proposes` edge points into a next action marked `status: 'obsolete'`. */
export function isObsoleteNextActionEdge(
  edge: Pick<GraphEdge, 'relation' | 'target'>,
  targetNode: GraphNode | undefined,
): boolean {
  return edge.relation === 'proposes' && isObsoleteNextAction(targetNode);
}

/** True when a `concludes` edge originates from an `inconclusive` hypothesis. */
export function isInconclusiveConclusionEdge(
  edge: Pick<GraphEdge, 'relation' | 'source'>,
  sourceNode: GraphNode | undefined,
): boolean {
  return edge.relation === 'concludes' && sourceNode?.kind === 'hypothesis' && sourceNode.status === 'inconclusive';
}

/**
 * Label rendered on a canvas edge. Makes ruled-out (`invalidated`) and
 * uncertain (`inconclusive`) `concludes` edges explicit so their polarity is
 * unmistakable at a glance.
 */
export function formatCanvasEdgeLabel(
  edge: Pick<GraphEdge, 'relation' | 'source' | 'label'>,
  sourceNode: GraphNode | undefined,
  t: Messages,
): string {
  if (isRuledOutConclusionEdge(edge, sourceNode)) {
    return edge.label ? t.relationConcludesRuledOutWithLabel(edge.label) : t.relationConcludesRuledOut;
  }
  if (isInconclusiveConclusionEdge(edge, sourceNode)) {
    return edge.label ? t.relationConcludesInconclusiveWithLabel(edge.label) : t.relationConcludesInconclusive;
  }
  return edge.label ?? t.relation[edge.relation];
}

/** Event type names are SSE protocol identifiers, so they are never translated. */
/** Icon and tone per event type; the type's name goes in the tooltip. Tones map to theme-aware colours in event-log.css. */
export const EVENT_TYPE_META: Record<GraphEventType, { icon: LucideIcon; tone: 'muted' | 'sky' | 'emerald' | 'rose' }> = {
  snapshot: { icon: Camera, tone: 'muted' },
  node_added: { icon: CirclePlus, tone: 'emerald' },
  node_updated: { icon: Pencil, tone: 'muted' },
  status_changed: { icon: CircleArrowRight, tone: 'sky' },
  edge_added: { icon: Link2, tone: 'muted' },
  edge_removed: { icon: Link2Off, tone: 'rose' },
  memo_added: { icon: StickyNote, tone: 'muted' },
  memo_resolved: { icon: Archive, tone: 'muted' },
  drafts_sent: { icon: Send, tone: 'muted' },
};

/** Icon and tone per request row, standing in for the generic update pencil. `human` is the colour of a turn waiting on a person. */
export const REQUEST_KIND_META: Record<RequestKind, { icon: LucideIcon; tone: 'muted' | 'sky' | 'emerald' | 'rose' | 'human' }> = {
  human_asked: { icon: Hand, tone: 'human' },
  human_answered: { icon: MessageSquareReply, tone: 'emerald' },
  human_declined: { icon: MessageSquareX, tone: 'muted' },
  answer_drafted: { icon: MessageSquareDashed, tone: 'muted' },
  answer_discarded: { icon: MessageSquareOff, tone: 'muted' },
  human_closed: { icon: MessageSquareCheck, tone: 'muted' },
  agent_asked: { icon: Bot, tone: 'sky' },
  agent_drafted: { icon: Bot, tone: 'muted' },
  agent_draft_discarded: { icon: BotOff, tone: 'muted' },
  agent_closed: { icon: BotCheck, tone: 'muted' },
  agent_answered: { icon: MessageSquareCheck, tone: 'human' },
  answer_settled: { icon: Check, tone: 'emerald' },
  answer_sent_back: { icon: Undo2, tone: 'sky' },
  request_held: { icon: Hourglass, tone: 'sky' },
  wait_started: { icon: Hourglass, tone: 'muted' },
  wait_released: { icon: Bot, tone: 'sky' },
  wait_cancelled: { icon: Hourglass, tone: 'muted' },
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
