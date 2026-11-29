import type { MouseEvent, ReactNode } from 'react';
import { useNodeRefs } from './NodeRefContext';
import { useNodePreview, type PreviewPlacement } from './NodePreviewPopover';

interface NodeRefTagProps {
  id: string;
  placement?: PreviewPlacement;
  /** `inline` sits inside running text; `pill` is the larger header badge. */
  variant?: 'inline' | 'pill';
  className?: string;
  children?: ReactNode;
}

/** A clickable node ID: hover or focus previews the node, click jumps to it on the canvas. */
export function NodeRefTag({ id, placement = 'bottom', variant = 'inline', className = '', children }: NodeRefTagProps) {
  const { graph, visibleIds, jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(id, placement);
  const node = graph.nodes[id];

  // A stale mention (e.g. a node removed by Reset) stays readable but inert.
  if (!node) return <span className={`node-ref-tag is-missing ${className}`}>{children ?? id}</span>;

  const handleClick = (e: MouseEvent) => {
    // Rows that host tags may be clickable themselves; the tag wins.
    e.stopPropagation();
    close();
    jumpTo(id);
  };

  const classes = [
    'node-ref-tag',
    `variant-${variant}`,
    `kind-${node.kind}`,
    node.kind === 'hypothesis' ? `status-${node.status}` : '',
    visibleIds.has(id) ? '' : 'is-hidden',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <button type="button" className={classes} onClick={handleClick} {...triggerProps}>
        {children ?? id}
      </button>
      {popover}
    </>
  );
}
