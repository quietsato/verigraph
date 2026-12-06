import { useMemo, type KeyboardEvent, type MouseEvent } from 'react';
import { Archive, ArrowUpRight } from 'lucide-react';
import { isNegativeConclusion, isRiskHypothesis, nextActionStatus } from '../domain/types.ts';
import { localizeNode } from '../i18n/demoContent.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { useForeignGraph } from './foreignGraph.ts';
import { useNodePreview, type PreviewPlacement } from './NodePreviewPopover.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';

/**
 * A `<project>/<investigation>[ の <node>]` mention in free text. It opens that
 * investigation (and node) when the investigation exists; otherwise it stays plain text.
 * A mention of a node becomes a tag like a node of this investigation, led by the
 * investigation ID, once that investigation's graph has loaded, and previews that node on hover.
 */
export function CrossRefLink({
  text,
  projectId,
  investigationId,
  nodeId,
  showTitle = false,
  placement = 'bottom',
}: {
  text: string;
  projectId: string;
  investigationId: string;
  nodeId?: string;
  showTitle?: boolean;
  placement?: PreviewPlacement;
}) {
  const { t, content, locale } = useI18n();
  const { findInvestigation, openTarget } = useNodeRefs();
  const investigation = findInvestigation(projectId, investigationId);
  const graph = useForeignGraph(projectId, investigationId, investigation?.graphVersion, Boolean(investigation && nodeId));
  const archived = investigation?.status === 'archived';
  const foreign = useMemo(() => graph && { graph, investigationId, archived }, [graph, investigationId, archived]);
  const { triggerProps, popover, close } = useNodePreview(nodeId ?? '', placement, foreign);
  if (!investigation) return <>{text}</>;

  const title = [t.crossRef.open(content(investigation.title) || investigationId, nodeId), archived ? t.crossRef.archived : '']
    .filter(Boolean)
    .join('\n');
  const open = (e: MouseEvent | KeyboardEvent) => {
    // Rows that host the link may be clickable themselves; the link wins.
    e.preventDefault();
    e.stopPropagation();
    close();
    openTarget({ projectId, investigationId, ...(nodeId ? { nodeId } : {}) });
  };
  const linkProps = {
    role: 'link',
    tabIndex: 0,
    title,
    onClick: open,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') open(e);
    },
  } as const;

  // While loading, after a failure, or for a mention of the investigation itself: a plain link.
  if (!nodeId || !graph) {
    return (
      <span className="cross-ref-link" {...linkProps}>
        {text}
        <ArrowUpRight className="cross-ref-icon" size={11} strokeWidth={2.5} aria-hidden />
      </span>
    );
  }

  const prefix = <span className="cross-ref-prefix">{investigationId}</span>;
  const raw = graph.nodes[nodeId];
  // A node removed from the other investigation stays readable but inert, like a stale local mention.
  if (!raw) {
    return (
      <span className="node-ref-tag variant-inline is-missing cross-ref-tag">
        {prefix}
        {nodeId}
      </span>
    );
  }

  const node = localizeNode(raw, locale);
  const withTitle = showTitle && Boolean(node.title) && node.title !== nodeId;
  const classes = [
    'node-ref-tag',
    'variant-inline',
    'cross-ref-tag',
    `kind-${node.kind}`,
    node.kind === 'hypothesis' ? `status-${node.status}` : '',
    node.kind === 'next_action' ? `action-status-${nextActionStatus(node)}` : '',
    isNegativeConclusion(node) ? 'polarity-negative' : '',
    isRiskHypothesis(node) ? 'is-risk' : '',
    withTitle ? 'has-title' : '',
    archived ? 'is-archived' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <>
      {/* The preview replaces the native tooltip. */}
      <span className={classes} {...linkProps} title={undefined} {...triggerProps}>
        {archived && <Archive className="cross-ref-archived" size={11} strokeWidth={2.5} aria-hidden />}
        {prefix}
        {withTitle ? (
          <>
            <span className="node-ref-id">{nodeId}</span>
            <span className="node-ref-title">{node.title}</span>
          </>
        ) : (
          nodeId
        )}
        <ArrowUpRight className="cross-ref-icon" size={11} strokeWidth={2.5} aria-hidden />
      </span>
      {popover}
    </>
  );
}
