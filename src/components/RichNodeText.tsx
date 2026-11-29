import { Fragment, useMemo } from 'react';
import { useNodeRefs } from './NodeRefContext';
import { NodeRefTag } from './NodeRefTag';
import type { PreviewPlacement } from './NodePreviewPopover';
import { splitInlineCode, tokenizeNodeRefs } from './nodeRefs';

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
  const { nodeIds } = useNodeRefs();
  const tokens = useMemo(() => tokenizeNodeRefs(text, nodeIds), [text, nodeIds]);
  return (
    <>
      {tokens.map((token, i) =>
        token.type === 'ref' ? (
          <NodeRefTag key={i} id={token.id} placement={placement} showTitle={showTitle} />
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
