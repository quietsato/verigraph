import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { GraphNode, HypothesisNode } from '../domain/types';
import { HANDLE_IDS, type LayoutDirection } from '../graph/direction';
import { useI18n } from '../i18n/I18nContext';
import { KIND_META, nodeSource } from './presentation';

export type DagNodeData = {
  node: GraphNode;
  direction: LayoutDirection;
  /** True when the node is a neighbour of the selected node. */
  related: boolean;
};

export type DagFlowNode = Node<DagNodeData, 'dag'>;

export function StatusBadge({ status }: { status: HypothesisNode['status'] }) {
  const { t } = useI18n();
  return (
    <span className={`status-badge status-${status}`}>
      <span className="status-dot" />
      {t.status[status]}
    </span>
  );
}

export function ConfidenceBar({ value, compact = false }: { value: number; compact?: boolean }) {
  const { t } = useI18n();
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className={`confidence ${compact ? 'confidence-compact' : ''}`} title={t.confidenceTitle(pct)}>
      <div className="confidence-track">
        <div className="confidence-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="confidence-value">{pct}%</span>
    </div>
  );
}

function DagNodeComponent({ data, selected }: NodeProps<DagFlowNode>) {
  const { node, direction, related } = data;
  const { t } = useI18n();
  const meta = KIND_META[node.kind];
  const Icon = meta.icon;
  const source = nodeSource(node);

  const classes = [
    'dag-node',
    `kind-${node.kind}`,
    node.kind === 'hypothesis' ? `status-${node.status}` : '',
    selected ? 'is-selected' : '',
    related ? 'is-related' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleClass = (dir: LayoutDirection) =>
    `dag-handle ${dir === direction ? 'is-active' : 'is-inactive'}`;

  return (
    <div className={classes}>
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
          <Icon size={13} strokeWidth={2.25} />
          {t.kind[node.kind]}
        </span>
        <span className="dag-node-id">{node.id}</span>
        <span className="dag-node-spacer" />
        {node.kind === 'symptom' && node.severity && (
          <span className={`severity-pill severity-${node.severity}`}>
            {t.severity[node.severity]}
          </span>
        )}
        {node.kind === 'hypothesis' && <StatusBadge status={node.status} />}
      </div>

      <div className="dag-node-title" title={node.title}>
        {node.title}
      </div>

      <div className="dag-node-footer">
        {node.kind === 'hypothesis' ? (
          <ConfidenceBar value={node.confidence} compact />
        ) : source ? (
          <span className="source-tag" title={source}>
            {source}
          </span>
        ) : null}
      </div>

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
