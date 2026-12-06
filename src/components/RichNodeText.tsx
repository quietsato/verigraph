import { Fragment, useMemo } from 'react';
import { CrossRefLink } from './CrossRefLink.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';
import type { PreviewPlacement } from './NodePreviewPopover.tsx';
import { splitInlineCode, tokenizeNodeRefs } from './nodeRefs.ts';

/** Renders plain text with every mention of an existing node ID as a `NodeRefTag`. No other syntax. */
export function NodeRefText({
  text,
  placement,
  showTitle = false,
}: {
  text: string;
  placement?: PreviewPlacement;
  showTitle?: boolean;
}) {
  const { nodeIds, projectIds } = useNodeRefs();
  const tokens = useMemo(() => tokenizeNodeRefs(text, nodeIds, projectIds), [text, nodeIds, projectIds]);
  return (
    <>
      {tokens.map((token, i) =>
        token.type === 'ref' ? (
          <NodeRefTag key={i} id={token.id} placement={placement} showTitle={showTitle} />
        ) : token.type === 'cross' ? (
          <CrossRefLink
            key={i}
            text={token.text}
            projectId={token.projectId}
            investigationId={token.investigationId}
            showTitle={showTitle}
            placement={placement}
            {...(token.nodeId ? { nodeId: token.nodeId } : {})}
          />
        ) : (
          <Fragment key={i}>{token.text}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * Renders free text with `` `code` `` spans as `<code>` and every mention of an
 * existing node ID outside them as a `NodeRefTag`.
 */
export function RichNodeText({
  text,
  placement,
  showTitle = false,
}: {
  text: string;
  placement?: PreviewPlacement;
  showTitle?: boolean;
}) {
  const segments = useMemo(() => splitInlineCode(text), [text]);
  return (
    <>
      {segments.map((segment, i) =>
        segment.type === 'code' ? (
          <code key={i} className="inline-code">
            {segment.text}
          </code>
        ) : (
          <NodeRefText key={i} text={segment.text} placement={placement} showTitle={showTitle} />
        ),
      )}
    </>
  );
}
