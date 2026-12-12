import { OptionBranches } from '../trial/OptionBranches.tsx';
import { createContext, memo, useContext, type MouseEvent } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { CircleCheck, FilePen, Hand, MessageSquareReply, RefreshCw, Undo2, User } from 'lucide-react';
import { isHumanActor } from '../domain/workspace.ts';
import { AwaitingAgentPill, AwaitingNodePill } from './AgentRequest.tsx';
import type { NodeChangeKind } from '../graph/followLatest.ts';
import {
  isAwaitingHuman,
  isNegativeConclusion,
  isRiskHypothesis,
  nextActionStatus,
  type AwaitingHumanInfo,
  type GraphNode,
  type HypothesisNode,
  type NextActionStatus,
  type NodeStaleInfo,
  type Severity,
  pickedOptions,
} from '../domain/types.ts';
import { HANDLE_IDS, type LayoutDirection } from '../graph/direction.ts';
import type { AttachedEvidence } from '../graph/evidence.ts';
import type { EvidenceCounts } from '../graph/filter.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { RetractedPill } from './RetractedMark.tsx';
import { nodeIcon, nodeKindLabel, nodeSource } from './presentation.ts';

export interface EvidenceInteraction {
  /** Evidence row to emphasize everywhere it appears (hovered, else selected). */
  activeEvidenceId: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

/**
 * Carried via context instead of `node.data` so hovering an attached evidence
 * row never rebuilds React Flow's `nodes` array or triggers re-measurement.
 */
export const EvidenceInteractionContext = createContext<EvidenceInteraction | undefined>(undefined);

/** Opens and closes the canvas node preview. The value is stable, so hovering never re-renders cards. */
export interface CanvasHover {
  /** Whether hovering opens the preview; when it does not, rows fall back to a native tooltip. */
  previews: boolean;
  enter: (nodeId: string, anchor: HTMLElement) => void;
  leave: () => void;
  close: () => void;
}

export const CanvasHoverContext = createContext<CanvasHover | undefined>(undefined);

/** The React Flow wrapper of the card that hosts `el`. */
const hostCard = (el: HTMLElement): HTMLElement | null => el.closest<HTMLElement>('.react-flow__node');

export type DagNodeData = {
  branches?: boolean;
  successor?: string;
  node: GraphNode;
  direction: LayoutDirection;
  /** True when the node is a neighbour of the selected node. */
  related: boolean;
  /** Set briefly after a jump; a new value restarts the focus pulse. */
  pulse?: number;
  /** Set when a streamed write added or changed this card; a new nonce restarts the highlight. */
  change?: { kind: NodeChangeKind; nonce: number; latest?: boolean };
  /** Grounded `supports` / `refutes` counts over the whole graph (hypotheses only). */
  evidence?: EvidenceCounts;
  /** Evidence folded into this hypothesis card, in attached mode. */
  attached?: readonly AttachedEvidence[];
  /** Nodes that changed since the reader's baseline, by id; absent when there are none. */
  since?: ReadonlyMap<string, { kind: 'added' | 'updated' }>;
};

export type DagFlowNode = Node<DagNodeData, 'dag'>;

/** `risk` marks a risk hypothesis, whose `validated` badge turns rose instead of emerald. */
export function StatusBadge({ status, risk = false }: { status: HypothesisNode['status']; risk?: boolean }) {
  const { t } = useI18n();
  return (
    <span className={`status-badge status-${status}${risk ? ' is-risk' : ''}`}>
      <span className="status-dot" />
      {t.status[status]}
    </span>
  );
}

/** Execution status badge for a next action (`finished` shows a quiet violet check, `obsolete` muted). */
export function ActionStatusBadge({ status }: { status: NextActionStatus }) {
  const { t } = useI18n();
  return (
    <span className={`status-badge action-status-${status}`}>
      {status === 'finished' ? <CircleCheck className="status-check" aria-hidden /> : <span className="status-dot" />}
      {t.actionStatus[status]}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { t } = useI18n();
  return (
    <span className={`severity-badge severity-${severity}`}>
      <span className="severity-dot" />
      {t.severity[severity]}
    </span>
  );
}

/**
 * Grounded evidence counts: how many recorded `supports` / `refutes` edges
 * target the hypothesis. Zero counts are omitted; no evidence reads as a quiet note.
 */
export function EvidenceCountPills({ counts, size = 'default' }: { counts: EvidenceCounts; size?: 'default' | 'hero' }) {
  const { t } = useI18n();
  if (counts.supports === 0 && counts.refutes === 0) {
    return <span className={`evidence-counts evidence-counts-${size} is-empty`}>{t.evidence.noEvidence}</span>;
  }
  return (
    <span
      className={`evidence-counts evidence-counts-${size}`}
      title={t.evidence.evidenceCounts(counts.supports, counts.refutes)}
    >
      {counts.supports > 0 && (
        <span className="evidence-count relation-supports">
          <span className="evidence-count-mark" aria-hidden />
          {t.evidence.supportingCount(counts.supports)}
        </span>
      )}
      {counts.refutes > 0 && (
        <span className="evidence-count relation-refutes">
          <span className="evidence-count-mark" aria-hidden />
          {t.evidence.refutingCount(counts.refutes)}
        </span>
      )}
    </span>
  );
}

function AttachedEvidenceList({
  hostId,
  rows,
  interaction,
  since,
}: {
  hostId: string;
  rows: readonly AttachedEvidence[];
  interaction: EvidenceInteraction | undefined;
  since?: DagNodeData['since'];
}) {
  const { t } = useI18n();
  const hover = useContext(CanvasHoverContext);
  return (
    <ul className={`attached-evidence${rows.some((r) => since?.has(r.evidence.id)) ? ' has-since' : ''}`} aria-label={t.evidence.attachedList}>
      {rows.map(({ evidence, relation, hostCount }) => {
        const active = interaction?.activeEvidenceId === evidence.id;
        const selected = interaction?.selectedId === evidence.id;
        const select = (e: MouseEvent) => {
          // The row selects the evidence, not the hosting hypothesis card.
          e.stopPropagation();
          hover?.close();
          interaction?.onSelect(evidence.id);
        };
        return (
          <li key={evidence.id}>
            <button
              type="button"
              className={`attached-evidence-row relation-${relation} ${active ? 'is-active' : ''} ${selected ? 'is-selected' : ''}${evidence.retracted ? ' is-retracted' : ''}${since?.has(evidence.id) ? ` is-since-${since.get(evidence.id)!.kind}` : ''}`}
              onClick={select}
              onMouseEnter={(e) => {
                interaction?.onHover(evidence.id);
                hover?.enter(evidence.id, e.currentTarget);
              }}
              onMouseLeave={(e) => {
                interaction?.onHover(null);
                // Back on the card, its own preview returns; leaving the card too closes it.
                const card = hostCard(e.currentTarget);
                if (card) hover?.enter(hostId, card);
              }}
              onFocus={() => interaction?.onHover(evidence.id)}
              onBlur={() => interaction?.onHover(null)}
              aria-label={`${t.evidence[relation]} ${evidence.id} ${evidence.title}${evidence.retracted ? ` · ${t.evidence.retractedTitle(evidence.retractedReason)}` : ''}`}
              title={evidence.retracted && !hover?.previews ? t.evidence.retractedTitle(evidence.retractedReason) : undefined}
              aria-pressed={selected}
            >
              <span className="attached-evidence-mark" aria-hidden>
                {evidence.retracted ? <Undo2 className="icon-xs" strokeWidth={2.5} /> : relation === 'supports' ? '+' : '−'}
              </span>
              <span className="attached-evidence-id">{evidence.id}</span>
              <span className="attached-evidence-title">{evidence.title}</span>
              {hostCount > 1 && (
                <span className="attached-evidence-shared" title={t.evidence.sharedHypsTitle(hostCount)}>
                  {t.evidence.sharedHyps(hostCount)}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Compact top-right pill indicating an upstream premise changed. */
function OutdatedPill({ stale }: { stale: NodeStaleInfo }) {
  const { t } = useI18n();
  const from = t.stale.fromNodes(stale.fromNodeIds.join(', '));
  return (
    <span className="stale-pill" title={`${from} · ${t.stale.reason[stale.reason]}`}>
      <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
      {t.stale.badge}
    </span>
  );
}

/**
 * Compact pill for a node flagged `awaitingHuman`: solid orange while it is
 * the human's turn, a quiet outline once they answered and the agent has yet
 * to act on it.
 */
export function AwaitingHumanPill({ awaiting }: { awaiting: AwaitingHumanInfo }) {
  const { t } = useI18n();
  if (awaiting.response?.draft) {
    return (
      <span className="draft-badge" title={awaiting.response.text ?? (pickedOptions(awaiting.response).join(', ') || awaiting.ask)}>
        <FilePen className="icon-xs" strokeWidth={2.5} aria-hidden />
        {t.awaitingHuman.draftBadge}
      </span>
    );
  }
  if (awaiting.response) {
    return (
      <span className="answered-pill" title={awaiting.response.text ?? (pickedOptions(awaiting.response).join(', ') || awaiting.ask)}>
        <MessageSquareReply className="icon-xs" strokeWidth={2.5} aria-hidden />
        {t.awaitingHuman.answeredBadge}
      </span>
    );
  }
  return (
    <span className="awaiting-pill" title={awaiting.ask}>
      <Hand className="icon-xs" strokeWidth={2.5} aria-hidden />
      {t.awaitingHuman.badge}
    </span>
  );
}

function DagNodeComponent({ data, selected }: NodeProps<DagFlowNode>) {
  const { node, direction, related, pulse, change, evidence, attached, since } = data;
  const interaction = useContext(EvidenceInteractionContext);
  const { t, locale } = useI18n();
  const Icon = nodeIcon(node);
  const source = nodeSource(node);
  const hostsActive =
    attached !== undefined &&
    interaction?.activeEvidenceId != null &&
    attached.some((a) => a.evidence.id === interaction.activeEvidenceId);

  const classes = [
    'dag-node',
    `kind-${node.kind}`,
    node.kind === 'hypothesis' ? `status-${node.status}` : '',
    node.kind === 'next_action' ? `action-status-${nextActionStatus(node)}` : '',
    node.kind === 'symptom' && node.severity ? `severity-${node.severity}` : '',
    isNegativeConclusion(node) ? 'polarity-negative' : '',
    isRiskHypothesis(node) ? 'is-risk' : '',
    selected ? 'is-selected' : '',
    related ? 'is-related' : '',
    hostsActive ? 'hosts-active-evidence' : '',
    attached && attached.length > 0 ? 'has-attached' : '',
    node.stale ? 'is-stale' : '',
    node.kind === 'evidence' && node.retracted ? 'is-retracted' : '',
    isAwaitingHuman(node) ? 'is-awaiting-human' : '',
    since?.has(node.id) ? `is-since-${since.get(node.id)!.kind}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleClass = (dir: LayoutDirection) => `dag-handle ${dir === direction ? 'is-active' : 'is-inactive'}`;

  return (
    <div className={classes}>
      {pulse !== undefined && <span key={pulse} className="dag-node-pulse" aria-hidden="true" />}
      {change && <span key={change.nonce} className={`dag-node-change is-${change.kind}${change.latest ? ' is-latest' : ''}`} aria-hidden="true" />}
      <Handle
        id={HANDLE_IDS.RIGHT.target}
        type="target"
        position={Position.Left}
        className={handleClass('RIGHT')}
        isConnectable={false}
      />
      <Handle
        id={HANDLE_IDS.DOWN.target}
        type="target"
        position={Position.Top}
        className={handleClass('DOWN')}
        isConnectable={false}
      />

      <div className="dag-node-header">
        <span className="dag-node-kind">
          <Icon className="icon-xs" strokeWidth={2} />
          {nodeKindLabel(node, t)}
        </span>
        <span className="dag-node-id">{node.id}</span>
        <span className="dag-node-spacer" />
        {isHumanActor(node.createdBy) && (
          <span className="by-human-mark" title={t.agentRequest.byHuman} aria-label={t.agentRequest.byHuman}>
            <User size={11} strokeWidth={2.25} aria-hidden />
          </span>
        )}
        {node.awaitingHuman && <AwaitingHumanPill awaiting={node.awaitingHuman} />}
        {node.awaitingAgent && <AwaitingAgentPill awaiting={node.awaitingAgent} />}
        {node.awaitingNode && <AwaitingNodePill awaiting={node.awaitingNode} compact />}
        {data.successor ? <span className="dag-node-id">
          {locale === 'ja' ? '旧版' : 'Superseded'} → {data.successor}
        </span> : node.stale && <OutdatedPill stale={node.stale} />}
        {node.kind === 'evidence' && node.retracted && <RetractedPill evidence={node} />}
        {node.kind === 'symptom' && node.severity && <SeverityBadge severity={node.severity} />}
        {node.kind === 'hypothesis' && <StatusBadge status={node.status} risk={isRiskHypothesis(node)} />}
        {node.kind === 'next_action' && <ActionStatusBadge status={nextActionStatus(node)} />}
      </div>

      {/* The hover preview shows the full title and summary, so no native tooltip here. */}
      <div className="dag-node-title">{node.title}</div>

      {node.kind === 'decision' && data.branches ? <OptionBranches node={node} /> :
        node.kind === 'conclusion' || node.kind === 'decision' || node.kind === 'next_action' ? (
        // Conclusions and next actions are the takeaways, so they read right on the canvas.
        // Compact Markdown keeps `**bold**`, `code` and links readable without leaking raw syntax.
        node.summary && <MarkdownSummary text={node.summary} variant="compact" className="dag-node-summary" />
      ) : (
        <div className="dag-node-footer">
          {node.kind === 'hypothesis' ? (
            <EvidenceCountPills counts={evidence ?? { supports: 0, refutes: 0 }} />
          ) : source ? (
            <span className="source-tag" title={source}>
              {source}
            </span>
          ) : null}
        </div>
      )}

      {attached && attached.length > 0 && <AttachedEvidenceList hostId={node.id} rows={attached} interaction={interaction} since={since} />}

      <Handle
        id={HANDLE_IDS.RIGHT.source}
        type="source"
        position={Position.Right}
        className={handleClass('RIGHT')}
        isConnectable={false}
      />
      <Handle
        id={HANDLE_IDS.DOWN.source}
        type="source"
        position={Position.Bottom}
        className={handleClass('DOWN')}
        isConnectable={false}
      />
    </div>
  );
}

export const DagNode = memo(DagNodeComponent);
