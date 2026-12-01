import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  EyeOff,
  Link2,
  MousePointerClick,
  PanelRightClose,
  Pencil,
  RefreshCw,
  Target,
  X,
} from 'lucide-react';
import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  isConclusion,
  isNegativeConclusion,
  isNextAction,
  isRiskHypothesis,
  type ConclusionNode,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisNode,
  type HypothesisStatus,
  type NextActionNode,
} from '../domain/types';
import type { GraphEvent } from '../domain/events';
import type { ActorMeta } from '../domain/workspace';
import { actorLabel, computeEvidenceCounts, evidenceCountsOf, type EvidenceCounts, type GraphStats } from '../graph/filter';
import { EvidenceCountPills, SeverityBadge, StatusBadge } from './DagNode';
import { EventLog } from './EventLog';
import { InlineRenameForm } from './InlineRenameForm';
import { useI18n } from '../i18n/I18nContext';
import { useNodeRefs } from './NodeRefContext';
import { useNodePreview } from './NodePreviewPopover';
import { NodeRefTag } from './NodeRefTag';
import {
  KIND_META,
  isInconclusiveConclusionEdge,
  isInconclusiveOutgoingEdge,
  isNegativeConclusionEdge,
  isRuledOutConclusionEdge,
  isValidatedRiskConclusionEdge,
  nodeIcon,
  nodeKindLabel,
  nodeSource,
} from './presentation';
import { MarkdownSummary } from './MarkdownSummary';
import { ReferenceList } from './ReferenceList';
import { PanelResizeHandle } from './PanelResizeHandle';
import { VerificationDetailSection } from './VerificationDetailSection';

export { composeVerificationDetail } from './verificationDetail';

export type SidePanelTab = 'details' | 'events';

/** Event stream state shown in the events tab; absent for the static sample. */
export interface EventStreamInfo {
  /** Newest first. */
  events: readonly GraphEvent[];
  received: number;
  ignored: number;
  version: number;
  lastSeq: number;
}

interface InspectorPanelProps {
  graph: HypothesisGraph;
  stats: GraphStats;
  selectedId: string | null;
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
  /** Renames a node; resolves to false on failure. Omit to make titles read-only. */
  onRenameNode?: (nodeId: string, title: string) => Promise<boolean>;
  tab: SidePanelTab;
  onTabChange: (tab: SidePanelTab) => void;
  stream: EventStreamInfo | null;
  /** Collapsed panels stay mounted (tab and scroll state survive) but hidden. */
  open: boolean;
  width: number;
  onResize: (width: number, commit: boolean) => void;
  onResetWidth: () => void;
  onCollapse: () => void;
}

/** The right side panel: node details, plus the event stream as a second tab while streaming. */
export function InspectorPanel({
  graph,
  stats,
  selectedId,
  visibleIds,
  onSelect,
  onRenameNode,
  tab,
  onTabChange,
  stream,
  open,
  width,
  onResize,
  onResetWidth,
  onCollapse,
}: InspectorPanelProps) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  const node = selectedId ? graph.nodes[selectedId] : undefined;
  const activeTab: SidePanelTab = stream ? tab : 'details';
  const tabId = (which: SidePanelTab) => `side-panel-tab-${which}`;
  const panelId = (which: SidePanelTab) => `side-panel-${which}`;

  return (
    <aside
      id="side-panel"
      className="side-panel"
      aria-label={t.inspector.panel}
      hidden={!open}
      style={{ '--right-panel-width': `${width}px` } as CSSProperties}
    >
      <PanelResizeHandle width={width} onResize={onResize} onReset={onResetWidth} />
      {stream && (
        <div className="panel-tabs-row">
          <div className="panel-tabs" role="tablist" aria-label={t.panel.tabs}>
            {(['details', 'events'] as const).map((which) => (
              <button
                key={which}
                type="button"
                role="tab"
                id={tabId(which)}
                aria-selected={activeTab === which}
                aria-controls={panelId(which)}
                tabIndex={activeTab === which ? 0 : -1}
                className={`panel-tab ${activeTab === which ? 'is-active' : ''}`}
                onClick={() => onTabChange(which)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    const next = which === 'details' ? 'events' : 'details';
                    onTabChange(next);
                    document.getElementById(tabId(next))?.focus();
                  }
                }}
                title={which === 'events' && stream.ignored > 0 ? t.stream.ignoredTitle(stream.ignored) : undefined}
              >
                {which === 'details' ? t.panel.details : t.panel.events(stream.received)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="panel-collapse-btn"
            aria-label={t.layout.closeRightPanel}
            title={t.layout.closeRightPanel}
            aria-controls="side-panel"
            aria-expanded={open}
            onClick={onCollapse}
          >
            <PanelRightClose size={14} strokeWidth={2} />
          </button>
        </div>
      )}

      {activeTab === 'events' && stream ? (
        <div className="panel-body panel-body-events" role="tabpanel" id={panelId('events')} aria-labelledby={tabId('events')}>
          <EventLog
            events={stream.events}
            received={stream.received}
            ignored={stream.ignored}
            version={stream.version}
            lastSeq={stream.lastSeq}
            selectedId={selectedId}
            onSelectNode={jumpTo}
          />
        </div>
      ) : (
        <div
          className="panel-body inspector"
          {...(stream ? { role: 'tabpanel', id: panelId('details'), 'aria-labelledby': tabId('details') } : {})}
        >
          {/* With a selection the node owns the panel; the overview only appears when there is nothing more specific. */}
          {node ? (
            <NodeDetails
              key={node.id}
              graph={graph}
              node={node}
              hidden={!visibleIds.has(node.id)}
              visibleIds={visibleIds}
              onSelect={onSelect}
              {...(onRenameNode ? { onRename: onRenameNode } : {})}
            />
          ) : (
            <>
              <GraphSummary stats={stats} />
              <KeyTakeaways kind="conclusion" nodes={listConclusions(graph)} visibleIds={visibleIds} />
              <KeyTakeaways kind="next_action" nodes={listNextActions(graph)} visibleIds={visibleIds} />
              <KeyHypotheses graph={graph} visibleIds={visibleIds} />
              <EmptyState />
            </>
          )}
        </div>
      )}
    </aside>
  );
}

const STATUS_PRIORITY: Record<HypothesisStatus, number> = {
  validated: 0,
  investigating: 1,
  inconclusive: 2,
  pending: 3,
  invalidated: 4,
};

const KEY_HYPOTHESES_LIMIT = 5;

export interface RankedHypothesis {
  node: HypothesisNode;
  evidence: EvidenceCounts;
}

/**
 * Visible, still-relevant hypotheses: concluded first, then active, then by
 * the net weight of recorded evidence (supports minus refutes), then by how
 * much support was recorded at all.
 */
export function rankKeyHypotheses(
  graph: HypothesisGraph,
  visibleIds: ReadonlySet<string>,
  limit = KEY_HYPOTHESES_LIMIT,
): RankedHypothesis[] {
  const counts = computeEvidenceCounts(graph);
  return Object.values(graph.nodes)
    .filter((n): n is HypothesisNode => n.kind === 'hypothesis' && n.status !== 'invalidated' && visibleIds.has(n.id))
    .map((node) => ({ node, evidence: evidenceCountsOf(counts, node.id) }))
    .sort(
      (a, b) =>
        STATUS_PRIORITY[a.node.status] - STATUS_PRIORITY[b.node.status] ||
        b.evidence.supports - b.evidence.refutes - (a.evidence.supports - a.evidence.refutes) ||
        b.evidence.supports - a.evidence.supports,
    )
    .slice(0, limit);
}

function KeyHypotheses({ graph, visibleIds }: { graph: HypothesisGraph; visibleIds: ReadonlySet<string> }) {
  const { t } = useI18n();
  const ranked = rankKeyHypotheses(graph, visibleIds);
  return (
    <section className="key-hypotheses" aria-label={t.inspector.keyHypotheses}>
      <h3 className="panel-eyebrow">
        <Target size={11} />
        {t.inspector.keyHypotheses}
      </h3>
      {ranked.length === 0 ? (
        <p className="muted-note">{t.inspector.keyHypothesesEmpty}</p>
      ) : (
        <ol className="key-hypothesis-list">
          {ranked.map(({ node, evidence }) => (
            <li key={node.id}>
              <KeyHypothesisRow node={node} evidence={evidence} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** One ranked hypothesis: hover or focus previews it beside the panel, click jumps to it. */
function KeyHypothesisRow({ node, evidence }: { node: HypothesisNode; evidence: EvidenceCounts }) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(node.id, 'left');
  return (
    <>
      <button
        type="button"
        className={`key-hypothesis status-${node.status}${isRiskHypothesis(node) ? ' is-risk' : ''}`}
        onClick={() => {
          close();
          jumpTo(node.id);
        }}
        title={t.status[node.status]}
        {...triggerProps}
      >
        <span className="status-dot" aria-hidden />
        <span className={`node-ref-tag variant-inline kind-hypothesis status-${node.status}${isRiskHypothesis(node) ? ' is-risk' : ''}`}>
          {node.id}
        </span>
        <span className="key-hypothesis-title">{node.title}</span>
        <span
          className="key-hypothesis-evidence"
          title={t.evidence.evidenceCounts(evidence.supports, evidence.refutes)}
          aria-label={t.evidence.evidenceCounts(evidence.supports, evidence.refutes)}
        >
          {evidence.supports === 0 && evidence.refutes === 0 ? (
            <span className="is-none">—</span>
          ) : (
            <>
              {evidence.supports > 0 && <span className="relation-supports">+{evidence.supports}</span>}
              {evidence.refutes > 0 && <span className="relation-refutes">−{evidence.refutes}</span>}
            </>
          )}
        </span>
      </button>
      {popover}
    </>
  );
}

const byNumericId = (a: GraphNode, b: GraphNode) => a.id.localeCompare(b.id, undefined, { numeric: true });

/** Conclusion nodes in id order (`C1`, `C2`, ...). */
export function listConclusions(graph: HypothesisGraph): ConclusionNode[] {
  return Object.values(graph.nodes).filter(isConclusion).sort(byNumericId);
}

/** Next action nodes in id order (`A1`, `A2`, ...). */
export function listNextActions(graph: HypothesisGraph): NextActionNode[] {
  return Object.values(graph.nodes).filter(isNextAction).sort(byNumericId);
}

/** Nodes awaiting re-verification after an upstream premise change, in id order. */
export function listStaleNodes(graph: HypothesisGraph): GraphNode[] {
  return Object.values(graph.nodes)
    .filter((node) => node.stale !== undefined)
    .sort(byNumericId);
}

type TakeawayKind = 'conclusion' | 'next_action';

/** Class prefix per takeaway kind: `key-conclusion*` in emerald, `key-next-action*` in violet. */
const TAKEAWAY_CLASS: Record<TakeawayKind, string> = { conclusion: 'key-conclusion', next_action: 'key-next-action' };

/**
 * Where the investigation landed (conclusions) and what to do next (next
 * actions); each section appears above the key hypotheses once it has a node.
 */
function KeyTakeaways({
  kind,
  nodes,
  visibleIds,
}: {
  kind: TakeawayKind;
  nodes: readonly (ConclusionNode | NextActionNode)[];
  visibleIds: ReadonlySet<string>;
}) {
  const { t } = useI18n();
  if (nodes.length === 0) return null;
  const Icon = KIND_META[kind].icon;
  const cls = TAKEAWAY_CLASS[kind];
  const title = kind === 'conclusion' ? t.inspector.conclusions : t.inspector.nextActions;
  return (
    <section className={`${cls}s`} aria-label={title}>
      <h3 className="panel-eyebrow">
        <Icon size={11} />
        {title}
      </h3>
      <ol className={`${cls}-list`}>
        {nodes.map((node) => (
          <li key={node.id}>
            <TakeawayRow node={node} cls={cls} hidden={!visibleIds.has(node.id)} />
          </li>
        ))}
      </ol>
    </section>
  );
}

/** One conclusion or next action: hover or focus previews it beside the panel, click jumps to it. */
function TakeawayRow({ node, cls, hidden }: { node: ConclusionNode | NextActionNode; cls: string; hidden: boolean }) {
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(node.id, 'left');
  const negative = isNegativeConclusion(node);
  return (
    <>
      <button
        type="button"
        className={`${cls}${negative ? ' polarity-negative' : ''}${hidden ? ' is-hidden' : ''}`}
        onClick={() => {
          close();
          jumpTo(node.id);
        }}
        {...triggerProps}
      >
        <span className={`${cls}-head`}>
          <span className={`node-ref-tag variant-inline kind-${node.kind}${negative ? ' polarity-negative' : ''}`}>{node.id}</span>
          <span className={`${cls}-title`}>{node.title}</span>
        </span>
        {node.summary && <span className={`${cls}-summary`}>{node.summary}</span>}
      </button>
      {popover}
    </>
  );
}

function GraphSummary({ stats }: { stats: GraphStats }) {
  const { t } = useI18n();
  const total = NODE_KINDS.reduce((sum, k) => sum + stats.kinds[k], 0);
  const hypotheses = stats.kinds.hypothesis || 1;
  return (
    <section className="graph-summary" aria-label={t.inspector.overview}>
      <h3 className="panel-eyebrow">{t.inspector.overview}</h3>
      <div className="summary-stats">
        <Stat label={t.inspector.nodes} value={total} total />
        {NODE_KINDS.map((k) => (
          <Stat key={k} label={t.kindPlural[k]} value={stats.kinds[k]} />
        ))}
        <Stat label={t.inspector.edges} value={stats.edges} />
      </div>
      <div className="status-distribution" aria-label={t.inspector.distribution}>
        {HYPOTHESIS_STATUSES.map((s) =>
          stats.statuses[s] > 0 ? (
            <span
              key={s}
              className={`status-segment status-${s}`}
              style={{ flexGrow: stats.statuses[s] / hypotheses }}
              title={`${t.status[s]}: ${stats.statuses[s]}`}
            />
          ) : null,
        )}
      </div>
      <ul className="status-key">
        {HYPOTHESIS_STATUSES.map((s) => (
          <li key={s} className={`status-${s}`}>
            <span className="status-dot" />
            {t.status[s]}
            <span className="status-key-count">{stats.statuses[s]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `total` spans the full row, so the per-kind and edge tiles below form a clean grid. */
function Stat({ label, value, total = false }: { label: string; value: number; total?: boolean }) {
  return (
    <div className={`stat${total ? ' is-total' : ''}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

function EmptyState() {
  const { t } = useI18n();
  return (
    <div className="inspector-empty">
      <p className="inspector-empty-hint">
        <MousePointerClick size={12} aria-hidden />
        {t.inspector.selectHint}
      </p>
    </div>
  );
}

interface NodeDetailsProps {
  graph: HypothesisGraph;
  node: GraphNode;
  hidden: boolean;
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
  onRename?: (nodeId: string, title: string) => Promise<boolean>;
}

function NodeDetails({ graph, node, hidden, visibleIds, onSelect, onRename }: NodeDetailsProps) {
  const { t } = useI18n();
  const Icon = nodeIcon(node);
  const allEdges = Object.values(graph.edges);
  const incoming = allEdges.filter((e) => e.target === node.id);
  const outgoing = allEdges.filter((e) => e.source === node.id);
  const statusClass = node.kind === 'hypothesis' ? `status-${node.status}` : '';
  const source = nodeSource(node);
  const severity = node.kind === 'symptom' ? node.severity : undefined;
  const risk = isRiskHypothesis(node);

  return (
    <div
      className={`inspector-details kind-${node.kind} ${statusClass}${isNegativeConclusion(node) ? ' polarity-negative' : ''}${risk ? ' is-risk' : ''}`}
    >
      {/* 1. Header and conclusion */}
      <header className="inspector-hero">
        <div className="inspector-header-row">
          <span className="kind-label">
            <Icon size={12} strokeWidth={2} />
            {nodeKindLabel(node, t)}
          </span>
          <NodeRefTag id={node.id} variant="pill" placement="left" className="inspector-id" />
          {node.stale && (
            <span className="stale-pill" title={t.stale.fromNodes(node.stale.fromNodeIds.join(', '))}>
              <RefreshCw size={10} strokeWidth={2.5} aria-hidden />
              {t.stale.badge}
            </span>
          )}
          <span className="dag-node-spacer" />
          <time className="inspector-time" dateTime={node.updatedAt} title={t.inspector.updated}>
            {formatTime(node.updatedAt)}
          </time>
          <button type="button" className="icon-btn" aria-label={t.inspector.close} onClick={() => onSelect(null)}>
            <X size={14} />
          </button>
        </div>

        <NodeTitle node={node} statusClass={statusClass} onRename={onRename} />

        <Contributors createdBy={node.createdBy} updatedBy={node.updatedBy} />

        {hidden && (
          <p className="hidden-note">
            <EyeOff size={12} /> {t.inspector.hidden}
          </p>
        )}

        {node.kind === 'conclusion' ? (
          <ConcludedFrom graph={graph} edges={incoming} />
        ) : node.kind === 'next_action' ? (
          <ProposedFrom graph={graph} edges={incoming} />
        ) : node.kind === 'hypothesis' ? (
          <div className={`conclusion-card status-${node.status}${risk ? ' is-risk' : ''}`}>
            <div className="conclusion-row">
              <StatusBadge status={node.status} risk={risk} />
              <span className="conclusion-label">{t.inspector.evidenceCounts}</span>
            </div>
            <EvidenceCountPills counts={evidenceCountsOf(computeEvidenceCounts(graph), node.id)} size="hero" />
          </div>
        ) : (
          (severity || source) && (
            <div className="meta-row">
              {severity && <SeverityBadge severity={severity} />}
              {source && (
                <span className="source-tag" title={`${t.inspector.source}: ${source}`}>
                  {source}
                </span>
              )}
            </div>
          )
        )}

        {node.summary && (
          <div className="summary-block">
            <h3 className="panel-eyebrow">{t.inspector.summary}</h3>
            <MarkdownSummary text={node.summary} placement="left" className="summary-text" />
          </div>
        )}
      </header>

      {/* 2. Sources a human can open to verify the summary above */}
      <Section
        icon={<Link2 size={12} />}
        title={node.references?.length ? `${t.inspector.references} (${node.references.length})` : t.inspector.references}
        className="inspector-references"
      >
        <ReferenceList references={node.references} />
      </Section>

      {/* 3. Why this node exists and what supports or refutes it */}
      <Section icon={<ArrowLeft size={12} />} title={t.inspector.incoming(incoming.length)}>
        <EdgeList edges={incoming} graph={graph} side="source" visibleIds={visibleIds} />
      </Section>
      <Section icon={<ArrowRight size={12} />} title={t.inspector.outgoing(outgoing.length)}>
        <EdgeList edges={outgoing} graph={graph} side="target" visibleIds={visibleIds} />
      </Section>

      {/* 4. How it was verified: queries, logs, tables and screenshots (detail, plus legacy query/snippet) */}
      <VerificationDetailSection node={node} />
    </div>
  );
}

/** The hypotheses a conclusion is drawn from, via incoming `concludes` edges. */
function ConcludedFrom({ graph, edges }: { graph: HypothesisGraph; edges: readonly GraphEdge[] }) {
  const { t } = useI18n();
  const sources = edges.filter((e) => e.relation === 'concludes' && graph.nodes[e.source]);
  return (
    <div className="concluded-from">
      <h3 className="panel-eyebrow">{t.inspector.concludedFrom}</h3>
      {sources.length === 0 ? (
        <p className="muted-note">{t.inspector.none}</p>
      ) : (
        <ul className="concluded-from-list">
          {sources.map((e) => {
            const sourceNode = graph.nodes[e.source];
            const ruledOut = isRuledOutConclusionEdge(e, sourceNode);
            const inconclusive = isInconclusiveConclusionEdge(e, sourceNode);
            return (
              <li key={e.id}>
                <NodeRefTag id={e.source} placement="left" showTitle />
                {ruledOut && <span className="relation-badge relation-concludes is-ruled-out">{t.relationConcludesRuledOut}</span>}
                {inconclusive && (
                  <span className="relation-badge relation-concludes is-inconclusive">{t.relationConcludesInconclusive}</span>
                )}
                {e.label && <span className="concluded-from-label">{e.label}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The conclusions or hypotheses proposing a next action, via incoming `proposes` edges. */
function ProposedFrom({ graph, edges }: { graph: HypothesisGraph; edges: readonly GraphEdge[] }) {
  const { t } = useI18n();
  const sources = edges.filter((e) => e.relation === 'proposes' && graph.nodes[e.source]);
  return (
    <div className="proposed-from">
      <h3 className="panel-eyebrow">{t.inspector.proposedFrom}</h3>
      {sources.length === 0 ? (
        <p className="muted-note">{t.inspector.none}</p>
      ) : (
        <ul className="proposed-from-list">
          {sources.map((e) => (
            <li key={e.id}>
              <NodeRefTag id={e.source} placement="left" showTitle />
              {e.label && <span className="proposed-from-label">{e.label}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The node title, renamable for every node kind: the pencil button or a
 * double-click swaps the heading for an inline editor.
 */
function NodeTitle({
  node,
  statusClass,
  onRename,
}: {
  node: GraphNode;
  statusClass: string;
  onRename: ((nodeId: string, title: string) => Promise<boolean>) | undefined;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);

  // Another node is another title: never carry an open editor over.
  useEffect(() => {
    setEditing(false);
  }, [node.id]);

  if (editing && onRename) {
    return (
      <div className="inspector-title-row is-editing">
        <InlineRenameForm
          key={node.id}
          size="title"
          initialValue={node.title}
          label={t.rename.nodeInput}
          onCancel={() => setEditing(false)}
          onSubmit={async (title) => {
            const ok = await onRename(node.id, title);
            if (ok) setEditing(false);
            return ok;
          }}
        />
      </div>
    );
  }

  return (
    <div className="inspector-title-row">
      <h2
        className={`inspector-title ${statusClass}`}
        onDoubleClick={onRename ? () => setEditing(true) : undefined}
        title={onRename ? t.rename.hint : undefined}
      >
        {node.title}
      </h2>
      {onRename && (
        <button
          type="button"
          className="inline-rename-trigger"
          aria-label={t.rename.node}
          title={t.rename.node}
          onClick={() => setEditing(true)}
        >
          <Pencil size={12} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}

/** Quiet attribution of the sessions that wrote this node. */
function Contributors({ createdBy, updatedBy }: { createdBy?: ActorMeta; updatedBy?: ActorMeta }) {
  const { t } = useI18n();
  if (!createdBy && !updatedBy) return null;
  const showUpdated = updatedBy && updatedBy.sessionId !== createdBy?.sessionId;
  return (
    <div className="contributor-row" aria-label={t.inspector.contributors}>
      {createdBy && (
        <span className="actor-chip" title={createdBy.sessionId}>
          {t.inspector.createdBy(actorLabel(createdBy))}
        </span>
      )}
      {showUpdated && (
        <span className="actor-chip" title={updatedBy.sessionId}>
          {t.inspector.updatedBy(actorLabel(updatedBy))}
        </span>
      )}
    </div>
  );
}

function Section({
  icon,
  title,
  action,
  className,
  children,
}: {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className ? `inspector-section ${className}` : 'inspector-section'}>
      <div className="section-header">
        <span className="section-title">
          {icon}
          {title}
        </span>
        {action}
      </div>
      {children}
    </section>
  );
}

function EdgeList({
  edges,
  graph,
  side,
  visibleIds,
}: {
  edges: GraphEdge[];
  graph: HypothesisGraph;
  /** Which end of each edge is the *other* node. */
  side: 'source' | 'target';
  visibleIds: ReadonlySet<string>;
}) {
  const { t } = useI18n();
  if (edges.length === 0) return <p className="muted-note">{t.inspector.none}</p>;
  return (
    <ul className="edge-list">
      {edges.map((edge) => {
        const other = graph.nodes[edge[side]];
        if (!other) return null;
        const sourceNode = graph.nodes[edge.source];
        const ruledOut = isRuledOutConclusionEdge(edge, sourceNode);
        const inconclusive = isInconclusiveOutgoingEdge(edge, sourceNode);
        // Violet (inconclusive) wins over rose so the uncertainty warning is never lost.
        // A confirmed risk drives its conclusion in rose even when the conclusion omits `polarity`.
        const negative =
          !inconclusive &&
          (isNegativeConclusionEdge(edge, graph.nodes[edge.target]) || isValidatedRiskConclusionEdge(edge, sourceNode));
        return (
          <li key={edge.id}>
            <EdgeItem
              edge={edge}
              other={other}
              ruledOut={ruledOut}
              inconclusive={inconclusive}
              negative={negative}
              hidden={!visibleIds.has(other.id)}
            />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Row accent: inconclusive outgoing edges stay violet and dashed, `concludes`
 * into a negative conclusion or out of a validated risk rose, `proposes` rows violet; otherwise hypothesis
 * shows its status, evidence its relation, conclusion emerald.
 */
function edgeItemTone(edge: GraphEdge, other: GraphNode, inconclusive: boolean, negative: boolean): string {
  if (inconclusive) return 'tone-inconclusive';
  if (negative) return 'tone-negative-conclusion';
  if (edge.relation === 'proposes') return 'tone-proposes';
  if (other.kind === 'hypothesis') return `status-${other.status}`;
  if (other.kind === 'conclusion') return 'tone-concludes';
  if (other.kind === 'evidence' && (edge.relation === 'supports' || edge.relation === 'refutes')) return `tone-${edge.relation}`;
  return '';
}

/** A neighbour row: hover or focus previews the neighbour, click jumps to it. */
function EdgeItem({
  edge,
  other,
  ruledOut,
  inconclusive,
  negative,
  hidden,
}: {
  edge: GraphEdge;
  other: GraphNode;
  ruledOut: boolean;
  inconclusive: boolean;
  /** `concludes` into a negative conclusion or out of a validated risk (never set together with `inconclusive`). */
  negative: boolean;
  hidden: boolean;
}) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(other.id, 'left');
  const OtherIcon = nodeIcon(other);
  const tone = edgeItemTone(edge, other, inconclusive, negative);
  const otherRisk = isRiskHypothesis(other);
  const badgeLabel = ruledOut
    ? t.relationConcludesRuledOut
    : inconclusive && edge.relation === 'concludes'
      ? t.relationConcludesInconclusive
      : t.relation[edge.relation];
  return (
    <>
      <button
        type="button"
        className={`edge-item kind-${other.kind} ${tone}${otherRisk ? ' is-risk' : ''} ${hidden ? 'is-hidden' : ''}`}
        onClick={() => {
          close();
          jumpTo(other.id);
        }}
        {...triggerProps}
      >
        <span
          className={`relation-badge relation-${edge.relation}${ruledOut ? ' is-ruled-out' : ''}${inconclusive ? ' is-inconclusive' : ''}${negative ? ' is-negative' : ''}`}
        >
          {badgeLabel}
        </span>
        <span className={`edge-item-kind kind-${other.kind}`}>
          <OtherIcon size={12} strokeWidth={2} />
        </span>
        <span className="edge-item-body">
          <span className="edge-item-title">
            <code>{other.id}</code> <span className="edge-item-name">{other.title}</span>
          </span>
          {edge.label && <span className="edge-item-label">“{edge.label}”</span>}
        </span>
        {other.kind === 'hypothesis' && <StatusBadge status={other.status} risk={otherRisk} />}
        {other.kind === 'symptom' && other.severity && <SeverityBadge severity={other.severity} />}
      </button>
      {popover}
    </>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
