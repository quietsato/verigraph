import { Fragment, useMemo } from 'react';
import { useNodeRefs } from './NodeRefContext';
import { NodeRefTag } from './NodeRefTag';
import type { PreviewPlacement } from './NodePreviewPopover';
import { splitInlineCode, tokenizeNodeRefs } from './nodeRefs';

/**
 * Renders free text with `` `code` `` spans as `<code>` and every mention of an
 * existing node ID outside them as a `NodeRefTag`.
 */
export function RichNodeText({ text, placement }: { text: string; placement?: PreviewPlacement }) {
  const { nodeIds } = useNodeRefs();
  const segments = useMemo(
    () =>
      splitInlineCode(text).map((segment) =>
        segment.type === 'code' ? segment : { type: 'refs' as const, tokens: tokenizeNodeRefs(segment.text, nodeIds) },
      ),
    [text, nodeIds],
  );
  return (
    <>
      {segments.map((segment, i) =>
        segment.type === 'code' ? (
          <code key={i} className="inline-code">
            {segment.text}
          </code>
        ) : (
          <Fragment key={i}>
            {segment.tokens.map((token, j) =>
              token.type === 'ref' ? (
                <NodeRefTag key={j} id={token.id} placement={placement} />
              ) : (
                <Fragment key={j}>{token.text}</Fragment>
              ),
            )}
          </Fragment>
        ),
      )}
    </>
  );
}

/** Code spans only, for places where nested interactive tags are not allowed (e.g. a tooltip). */
export function InlineCodeText({ text }: { text: string }) {
  const segments = useMemo(() => splitInlineCode(text), [text]);
  return (
    <>
      {segments.map((segment, i) =>
        segment.type === 'code' ? (
          <code key={i} className="inline-code">
            {segment.text}
          </code>
        ) : (
          <Fragment key={i}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}
