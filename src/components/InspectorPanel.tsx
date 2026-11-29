import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  EyeOff,
  MousePointerClick,
  ScrollText,
  Workflow,
  X,
} from 'lucide-react';
import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
} from '../domain/types';
import type { GraphStats } from '../graph/filter';
import { ConfidenceBar, SeverityBadge, StatusBadge } from './DagNode';
import { useI18n } from '../i18n/I18nContext';
import { useNodeRefs } from './NodeRefContext';
import { useNodePreview } from './NodePreviewPopover';
import { NodeRefTag } from './NodeRefTag';
import { KIND_META, RELATION_META } from './presentation';
import { RichNodeText } from './RichNodeText';

interface InspectorPanelProps {
  graph: HypothesisGraph;
  stats: GraphStats;
  selectedId: string | null;
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
}

export function InspectorPanel({ graph, stats, selectedId, visibleIds, onSelect }: InspectorPanelProps) {
  const { t } = useI18n();
  const node = selectedId ? graph.nodes[selectedId] : undefined;

  // With a selection the node owns the top of the panel; the global overview
  // only appears when there is nothing more specific to show.
  return (
    <aside className="inspector" aria-label={t.inspector.panel}>
      {node ? (
        <NodeDetails
          key={node.id}
          graph={graph}
          node={node}
          hidden={!visibleIds.has(node.id)}
          visibleIds={visibleIds}
          onSelect={onSelect}
        />
      ) : (
        <>
          <GraphSummary stats={stats} />
          <EmptyState />
        </>
      )}
    </aside>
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
        <Stat label={t.inspector.nodes} value={total} />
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

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

function EmptyState() {
  const { t } = useI18n();
  return (
    <div className="inspector-empty">
      <div className="inspector-empty-prompt">
        <MousePointerClick size={16} />
        <div>
          <p className="inspector-empty-title">{t.inspector.emptyTitle}</p>
          <p className="inspector-empty-hint">{t.inspector.emptyHint}</p>
        </div>
      </div>
      <h3 className="panel-eyebrow">{t.inspector.legend}</h3>
      <ul className="legend">
        {(['supports', 'refutes', 'suggests', 'derives'] as const).map((r) => (
          <li key={r} className={`relation-${r}`}>
            <span className={`legend-line ${RELATION_META[r].dashed ? 'is-dashed' : ''}`} />
            <span>{t.relation[r]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface NodeDetailsProps {
  graph: HypothesisGraph;
  node: GraphNode;
  hidden: boolean;
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
}

function NodeDetails({ graph, node, hidden, visibleIds, onSelect }: NodeDetailsProps) {
  const { t } = useI18n();
  const Icon = KIND_META[node.kind].icon;
  const allEdges = Object.values(graph.edges);
  const incoming = allEdges.filter((e) => e.target === node.id);
  const outgoing = allEdges.filter((e) => e.source === node.id);
  const statusClass = node.kind === 'hypothesis' ? `status-${node.status}` : '';
  const source = node.kind !== 'hypothesis' ? node.source : undefined;
  const severity = node.kind === 'symptom' ? node.severity : undefined;

  return (
    <div className={`inspector-details kind-${node.kind} ${statusClass}`}>
      {/* 1. Header and conclusion */}
      <header className="inspector-hero">
        <div className="inspector-header-row">
          <span className="kind-label">
            <Icon size={12} strokeWidth={2} />
            {t.kind[node.kind]}
          </span>
          <NodeRefTag id={node.id} variant="pill" placement="left" className="inspector-id" />
          <span className="dag-node-spacer" />
          <time className="inspector-time" dateTime={node.updatedAt} title={t.inspector.updated}>
            {formatTime(node.updatedAt)}
          </time>
          <button type="button" className="icon-btn" aria-label={t.inspector.close} onClick={() => onSelect(null)}>
            <X size={14} />
          </button>
        </div>

        <h2 className={`inspector-title ${statusClass}`}>{node.title}</h2>

        {hidden && (
          <p className="hidden-note">
            <EyeOff size={12} /> {t.inspector.hidden}
          </p>
        )}

        {node.kind === 'hypothesis' ? (
          <div className={`conclusion-card status-${node.status}`}>
            <div className="conclusion-row">
              <StatusBadge status={node.status} />
              <span className="conclusion-label">{t.inspector.confidence}</span>
            </div>
            <ConfidenceBar value={node.confidence} size="hero" />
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
            <p className="summary-text">
              <RichNodeText text={node.summary} placement="left" />
            </p>
          </div>
        )}
      </header>

      {/* 2. Why this node exists and what supports or refutes it */}
      <Section icon={<ArrowLeft size={12} />} title={t.inspector.incoming(incoming.length)}>
        <EdgeList edges={incoming} graph={graph} side="source" visibleIds={visibleIds} />
      </Section>
      <Section icon={<ArrowRight size={12} />} title={t.inspector.outgoing(outgoing.length)}>
        <EdgeList edges={outgoing} graph={graph} side="target" visibleIds={visibleIds} />
      </Section>

      {/* 3. Raw technical evidence */}
      {node.query && (
        <Section icon={<Workflow size={12} />} title={t.inspector.query} action={<CopyButton text={node.query} />}>
          <pre className="code-block code-query">
            <code>{node.query}</code>
          </pre>
        </Section>
      )}

      {node.snippet && (
        <Section icon={<ScrollText size={12} />} title={t.inspector.output} action={<CopyButton text={node.snippet} />}>
          <pre className="code-block code-snippet">
            <code>{node.snippet}</code>
          </pre>
        </Section>
      )}
    </div>
  );
}

function Section({
  icon,
  title,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="inspector-section">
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
        return (
          <li key={edge.id}>
            <EdgeItem edge={edge} other={other} hidden={!visibleIds.has(other.id)} />
          </li>
        );
      })}
    </ul>
  );
}

/** A neighbour row: hover or focus previews the neighbour, click jumps to it. */
function EdgeItem({ edge, other, hidden }: { edge: GraphEdge; other: GraphNode; hidden: boolean }) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(other.id, 'left');
  const OtherIcon = KIND_META[other.kind].icon;
  return (
    <>
      <button
        type="button"
        className={`edge-item ${hidden ? 'is-hidden' : ''}`}
        onClick={() => {
          close();
          jumpTo(other.id);
        }}
        {...triggerProps}
      >
        <span className={`relation-badge relation-${edge.relation}`}>{t.relation[edge.relation]}</span>
        <span className={`edge-item-kind kind-${other.kind}`}>
          <OtherIcon size={12} strokeWidth={2} />
        </span>
        <span className="edge-item-body">
          <span className="edge-item-title">
            <code>{other.id}</code> {other.title}
          </span>
          {edge.label && <span className="edge-item-label">“{edge.label}”</span>}
        </span>
        {other.kind === 'hypothesis' && <span className={`status-dot-only status-${other.status}`} />}
      </button>
      {popover}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable (insecure context); fail quietly.
    }
  };

  return (
    <button type="button" className={`copy-btn ${copied ? 'is-copied' : ''}`} onClick={() => void copy()}>
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? t.inspector.copied : t.inspector.copy}
    </button>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
