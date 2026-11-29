import { Fragment, useMemo, type ReactNode } from 'react';
import type { PreviewPlacement } from './NodePreviewPopover';
import { NodeRefText } from './RichNodeText';
import { parseMarkdown, type Block, type Inline } from './markdown';

interface MarkdownSummaryProps {
  text: string;
  /** Where node-ref previews open. Use `left` inside the Inspector. */
  placement?: PreviewPlacement;
  /**
   * `block` renders the full document with interactive node refs and links.
   * `compact` flattens it into one inline run with no interactive elements,
   * for line-clamped previews inside a tooltip.
   */
  variant?: 'block' | 'compact';
  className?: string;
}

interface InlineContext {
  /** Turn node-ID mentions in text into `NodeRefTag` buttons. */
  refs: boolean;
  /** Render links as `<a>` and line breaks as `<br>`; off in compact previews. */
  interactive: boolean;
  placement?: PreviewPlacement;
}

/**
 * Renders a verification summary as Markdown. The output is built only from
 * React elements and text nodes, so raw HTML in the summary is shown as text.
 */
export function MarkdownSummary({ text, placement, variant = 'block', className = '' }: MarkdownSummaryProps) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);

  if (variant === 'compact') {
    return <p className={`md-summary md-compact ${className}`.trim()}>{renderCompact(blocks)}</p>;
  }
  const ctx: InlineContext = { refs: true, interactive: true, placement };
  return <div className={`md-summary ${className}`.trim()}>{renderBlocks(blocks, ctx)}</div>;
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

function renderInlines(nodes: Inline[], ctx: InlineContext): ReactNode[] {
  return nodes.map((node, i) => renderInline(node, i, ctx));
}

function renderInline(node: Inline, key: number, ctx: InlineContext): ReactNode {
  switch (node.type) {
    case 'text':
      return ctx.refs ? (
        <NodeRefText key={key} text={node.text} placement={ctx.placement} />
      ) : (
        <Fragment key={key}>{node.text}</Fragment>
      );
    case 'code':
      // Code stays literal: node IDs inside it are never turned into tags.
      return (
        <code key={key} className="inline-code">
          {node.text}
        </code>
      );
    case 'break':
      return ctx.interactive ? <br key={key} /> : ' ';
    case 'strong':
      return <strong key={key}>{renderInlines(node.children, ctx)}</strong>;
    case 'em':
      return <em key={key}>{renderInlines(node.children, ctx)}</em>;
    case 'del':
      return <del key={key}>{renderInlines(node.children, ctx)}</del>;
    case 'link': {
      // A `<button>` inside `<a>` is invalid HTML, so link labels never carry node-ref tags.
      const label = renderInlines(node.children, { ...ctx, refs: false });
      if (!ctx.interactive || node.href === null) {
        return (
          <span key={key} className={node.href === null ? 'md-link-blocked' : 'md-link-text'}>
            {label}
          </span>
        );
      }
      return (
        <a key={key} className="md-link" href={node.href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const HEADING_TAGS = ['h4', 'h5', 'h6', 'h6', 'h6', 'h6'] as const;

function renderBlocks(blocks: Block[], ctx: InlineContext): ReactNode[] {
  return blocks.map((block, i) => renderBlock(block, i, ctx));
}

function renderListItem(blocks: Block[], key: number, ctx: InlineContext): ReactNode {
  // A single-paragraph item (the usual tight list) renders its text directly, without a `<p>`.
  const paragraphs = blocks.filter((b) => b.type === 'paragraph').length;
  return (
    <li key={key}>
      {blocks.map((block, i) =>
        block.type === 'paragraph' && paragraphs === 1 ? (
          <Fragment key={i}>{renderInlines(block.children, ctx)}</Fragment>
        ) : (
          renderBlock(block, i, ctx)
        ),
      )}
    </li>
  );
}

function renderBlock(block: Block, key: number, ctx: InlineContext): ReactNode {
  switch (block.type) {
    case 'heading': {
      // The summary already sits under an `h3` section title, so Markdown headings start at `h4`.
      const Tag = HEADING_TAGS[block.level - 1]!;
      return (
        <Tag key={key} className={`md-heading md-h${block.level}`}>
          {renderInlines(block.children, ctx)}
        </Tag>
      );
    }
    case 'paragraph':
      return <p key={key}>{renderInlines(block.children, ctx)}</p>;
    case 'list': {
      const items = block.items.map((item, i) => renderListItem(item, i, ctx));
      return block.ordered ? (
        <ol key={key} start={block.start === 1 ? undefined : block.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case 'blockquote':
      return <blockquote key={key}>{renderBlocks(block.children, ctx)}</blockquote>;
    case 'code':
      return (
        <pre key={key} className="md-code-block" data-lang={block.lang || undefined}>
          <code>{block.text}</code>
        </pre>
      );
    case 'rule':
      return <hr key={key} />;
    case 'table':
      return (
        <div key={key} className="md-table-wrap">
          <table>
            <thead>
              <tr>
                {block.header.map((cell, c) => (
                  <th key={c} style={block.align[c] ? { textAlign: block.align[c]! } : undefined}>
                    {renderInlines(cell, ctx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} style={block.align[c] ? { textAlign: block.align[c]! } : undefined}>
                      {renderInlines(cell, ctx)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

// ---------------------------------------------------------------------------
// Compact (tooltip preview)
// ---------------------------------------------------------------------------

const COMPACT: InlineContext = { refs: false, interactive: false };

/** Flattens blocks into one inline run, keeping inline formatting but no block layout. */
function renderCompact(blocks: Block[]): ReactNode[] {
  const parts: ReactNode[] = [];
  const push = (node: ReactNode) => {
    if (parts.length > 0) parts.push(' ');
    parts.push(node);
  };
  const walk = (list: Block[]) => {
    for (const block of list) {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
          push(<Fragment key={parts.length}>{renderInlines(block.children, COMPACT)}</Fragment>);
          break;
        case 'list':
          block.items.forEach((item, i) => {
            push(
              <span key={parts.length} className="md-compact-marker">
                {block.ordered ? `${block.start + i}.` : '•'}
              </span>,
            );
            walk(item);
          });
          break;
        case 'blockquote':
          walk(block.children);
          break;
        case 'code':
          push(
            <code key={parts.length} className="inline-code">
              {block.text.replace(/\s+/g, ' ').trim()}
            </code>,
          );
          break;
        case 'table':
          for (const row of [block.header, ...block.rows]) {
            push(
              <Fragment key={parts.length}>
                {row.map((cell, c) => (
                  <Fragment key={c}>
                    {c > 0 && ' · '}
                    {renderInlines(cell, COMPACT)}
                  </Fragment>
                ))}
              </Fragment>,
            );
          }
          break;
        case 'rule':
          break;
      }
    }
  };
  walk(blocks);
  return parts;
}
