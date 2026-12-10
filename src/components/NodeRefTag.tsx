import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { isNegativeConclusion, isRiskHypothesis, nextActionStatus } from '../domain/types.ts';
import { useNodeRefs } from './NodeRefContext.tsx';
import { useNodePreview, type PreviewPlacement } from './NodePreviewPopover.tsx';

interface NodeRefTagProps {
  id: string;
  placement?: PreviewPlacement;
  /** `inline` sits inside running text; `pill` is the larger header badge. */
  variant?: 'inline' | 'pill';
  /** Render the node's title next to its ID inside the inline tag. */
  showTitle?: boolean;
  className?: string;
  children?: ReactNode;
}

/** A clickable node ID: hover or focus previews the node, click jumps to it on the canvas. */
export function NodeRefTag({
  id,
  placement = 'bottom',
  variant = 'inline',
  showTitle = false,
  className = '',
  children,
}: NodeRefTagProps) {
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

  const withTitle = showTitle && children === undefined && Boolean(node.title) && node.title !== id;
  const classes = [
    'node-ref-tag',
    `variant-${variant}`,
    `kind-${node.kind}`,
    node.kind === 'hypothesis' ? `status-${node.status}` : '',
    node.kind === 'next_action' ? `action-status-${nextActionStatus(node)}` : '',
    isNegativeConclusion(node) ? 'polarity-negative' : '',
    isRiskHypothesis(node) ? 'is-risk' : '',
    withTitle ? 'has-title' : '',
    visibleIds.has(id) ? '' : 'is-hidden',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content =
    children !== undefined ? (
      children
    ) : withTitle ? (
      <>
        <span className="node-ref-id">{id}</span>
        <span className="node-ref-title">{node.title}</span>
      </>
    ) : (
      id
    );

  if (variant === 'pill') {
    return (
      <>
        <button type="button" className={classes} data-node-id={id} onClick={handleClick} {...triggerProps}>
          {content}
        </button>
        {popover}
      </>
    );
  }

  // Browsers lay a `<button>` out as an atomic inline-block, so a long title
  // could never wrap mid-tag. A `<span role="button">` is a real inline box
  // that breaks across lines like running text.
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    // Go through the click so the containers that count clicks see the key too.
    (e.currentTarget as HTMLElement).click();
  };

  return (
    <>
      <span
        role="button"
        tabIndex={0}
        className={classes}
        data-node-id={id}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        {...triggerProps}
      >
        {content}
      </span>
      {popover}
    </>
  );
}
