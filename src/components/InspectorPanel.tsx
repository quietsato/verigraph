import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  EyeOff,
  FileText,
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
import { ConfidenceBar, StatusBadge } from './DagNode';
import { KIND_META, RELATION_META, SEVERITY_META, STATUS_META } from './presentation';

interface InspectorPanelProps {
  graph: HypothesisGraph;
  stats: GraphStats;
  selectedId: string | null;
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
}

export function InspectorPanel({ graph, stats, selectedId, visibleIds, onSelect }: InspectorPanelProps) {
  const node = selectedId ? graph.nodes[selectedId] : undefined;

  return (
    <aside className="inspector" aria-label="Node inspector">
      <GraphSummary stats={stats} />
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
        <EmptyState />
      )}
    </aside>
  );
}

const KIND_PLURAL = {
  symptom: 'Symptoms',
  hypothesis: 'Hypotheses',
  evidence: 'Evidence',
} as const;

function GraphSummary({ stats }: { stats: GraphStats }) {
  const total = NODE_KINDS.reduce((sum, k) => sum + stats.kinds[k], 0);
  const hypotheses = stats.kinds.hypothesis || 1;
  return (
    <section className="graph-summary">
      <div className="summary-stats">
        <Stat label="Nodes" value={total} />
        {NODE_KINDS.map((k) => (
          <Stat key={k} label={KIND_PLURAL[k]} value={stats.kinds[k]} accent={KIND_META[k].color} />
        ))}
        <Stat label="Edges" value={stats.edges} />
      </div>
      <div className="status-distribution" aria-label="Hypothesis status distribution">
        {HYPOTHESIS_STATUSES.map((s) =>
          stats.statuses[s] > 0 ? (
            <span
              key={s}
              className={`status-segment status-${s}`}
              style={{ flexGrow: stats.statuses[s] / hypotheses }}
              title={`${STATUS_META[s].label}: ${stats.statuses[s]}`}
            />
          ) : null,
        )}
      </div>
    </section>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent?: string }) {
  return (
    <div className="stat">
      <span className="stat-value" style={accent ? { color: accent } : undefined}>
        {value}
      </span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="inspector-empty">
      <div className="inspector-empty-icon">
        <MousePointerClick size={22} />
      </div>
      <p className="inspector-empty-title">Select a node to inspect</p>
      <p className="inspector-empty-hint">
        Click any symptom, hypothesis, or evidence node to see its query, raw output, and how it
        connects to the rest of the investigation.
      </p>
      <ul className="legend">
        {(['suggests', 'derives', 'supports', 'refutes'] as const).map((r) => (
          <li key={r}>
            <span
              className={`legend-line ${RELATION_META[r].dashed ? 'is-dashed' : ''}`}
              style={{ borderColor: RELATION_META[r].color }}
            />
            <span style={{ color: RELATION_META[r].color }}>{RELATION_META[r].label}</span>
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
  const meta = KIND_META[node.kind];
  const Icon = meta.icon;
  const allEdges = Object.values(graph.edges);
  const incoming = allEdges.filter((e) => e.target === node.id);
  const outgoing = allEdges.filter((e) => e.source === node.id);

  return (
    <div
      className={`inspector-details kind-${node.kind} ${node.kind === 'hypothesis' ? `status-${node.status}` : ''}`}
    >
      <header className="inspector-header">
        <div className="inspector-header-row">
          <span className={`kind-badge kind-${node.kind}`}>
            <Icon size={12} strokeWidth={2.25} />
            {meta.label}
          </span>
          <code className="inspector-id">{node.id}</code>
          <span className="dag-node-spacer" />
          <button type="button" className="icon-btn" aria-label="Close inspector" onClick={() => onSelect(null)}>
            <X size={14} />
          </button>
        </div>
        <h2 className={`inspector-title ${node.kind === 'hypothesis' ? `status-${node.status}` : ''}`}>
          {node.title}
        </h2>
        {hidden && (
          <p className="hidden-note">
            <EyeOff size={12} /> Hidden by current filters
          </p>
        )}

        <dl className="meta-grid">
          {node.kind === 'hypothesis' && (
            <>
              <dt>Status</dt>
              <dd>
                <StatusBadge status={node.status} />
              </dd>
              <dt>Confidence</dt>
              <dd>
                <ConfidenceBar value={node.confidence} />
              </dd>
            </>
          )}
          {node.kind === 'symptom' && node.severity && (
            <>
              <dt>Severity</dt>
              <dd>
                <span className={`severity-pill severity-${node.severity}`}>
                  {SEVERITY_META[node.severity].label}
                </span>
              </dd>
            </>
          )}
          {node.kind !== 'hypothesis' && node.source && (
            <>
              <dt>Source</dt>
              <dd>
                <span className="source-tag">{node.source}</span>
              </dd>
            </>
          )}
          <dt>Updated</dt>
          <dd className="mono-muted">{formatTime(node.updatedAt)}</dd>
        </dl>
      </header>

      {node.summary && (
        <Section icon={<FileText size={13} />} title="Summary">
          <p className="summary-text">{node.summary}</p>
        </Section>
      )}

      {node.query && (
        <Section icon={<Workflow size={13} />} title="Query" action={<CopyButton text={node.query} />}>
          <pre className="code-block code-query">
            <code>{node.query}</code>
          </pre>
        </Section>
      )}

      {node.snippet && (
        <Section icon={<ScrollText size={13} />} title="Output" action={<CopyButton text={node.snippet} />}>
          <pre className="code-block code-snippet">
            <code>{node.snippet}</code>
          </pre>
        </Section>
      )}

      <Section icon={<ArrowLeft size={13} />} title={`Incoming (${incoming.length})`}>
        <EdgeList edges={incoming} graph={graph} side="source" visibleIds={visibleIds} onSelect={onSelect} />
      </Section>
      <Section icon={<ArrowRight size={13} />} title={`Outgoing (${outgoing.length})`}>
        <EdgeList edges={outgoing} graph={graph} side="target" visibleIds={visibleIds} onSelect={onSelect} />
      </Section>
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
  onSelect,
}: {
  edges: GraphEdge[];
  graph: HypothesisGraph;
  /** Which end of each edge is the *other* node. */
  side: 'source' | 'target';
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
}) {
  if (edges.length === 0) return <p className="muted-note">None</p>;
  return (
    <ul className="edge-list">
      {edges.map((edge) => {
        const other = graph.nodes[edge[side]];
        if (!other) return null;
        const OtherIcon = KIND_META[other.kind].icon;
        return (
          <li key={edge.id}>
            <button
              type="button"
              className={`edge-item ${visibleIds.has(other.id) ? '' : 'is-hidden'}`}
              onClick={() => onSelect(other.id)}
            >
              <span className={`relation-badge relation-${edge.relation}`}>{RELATION_META[edge.relation].label}</span>
              <span className={`edge-item-kind kind-${other.kind}`}>
                <OtherIcon size={12} />
              </span>
              <span className="edge-item-body">
                <span className="edge-item-title">
                  <code>{other.id}</code> {other.title}
                </span>
                {edge.label && <span className="edge-item-label">“{edge.label}”</span>}
              </span>
              {other.kind === 'hypothesis' && <span className={`status-dot-only status-${other.status}`} />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function CopyButton({ text }: { text: string }) {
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
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
