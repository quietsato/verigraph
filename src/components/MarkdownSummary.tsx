import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Highlighter, ImageOff, WrapText, X } from 'lucide-react';
import { DEFAULT_CODE_HIGHLIGHT } from '../layout/panelPrefs.ts';
import { useMessages } from '../i18n/I18nContext.tsx';
import { useCodeWrap } from './CodeWrapContext.tsx';
import type { Messages } from '../i18n/messages.ts';
import type { PreviewPlacement } from './NodePreviewPopover.tsx';
import { NodeRefText } from './RichNodeText.tsx';
import { canHighlight, tokenize } from './highlight.ts';
import { parseMarkdown, type Block, type Inline } from './markdown.ts';

interface MarkdownSummaryProps {
  text: string;
  /** Where node-ref previews open. Use `left` inside the Inspector. */
  placement?: PreviewPlacement;
  /**
   * `block` renders the full document with interactive node refs and links.
   * `compact` flattens it into one inline run with no interactive elements,
   * for one-line previews.
   */
  variant?: 'block' | 'compact';
  /**
   * Leave node-ID mentions as plain text instead of `NodeRefTag` buttons, e.g.
   * inside a node preview where a nested preview would stack popovers.
   */
  plainRefs?: boolean;
  className?: string;
}

interface InlineContext {
  /** Turn node-ID mentions in text into `NodeRefTag` buttons. */
  refs: boolean;
  /** Render links as `<a>` and line breaks as `<br>`; off in compact previews. */
  interactive: boolean;
  /** Inside a link label, where a zoom button would nest interactive elements. */
  inLink?: boolean;
  placement?: PreviewPlacement;
  messages: Messages['markdown'];
}

/**
 * Renders a verification summary as Markdown. The output is built only from
 * React elements and text nodes, so raw HTML in the summary is shown as text.
 * Images are rendered only for sources `sanitizeImageSrc` accepted.
 */
export function MarkdownSummary({ text, placement, variant = 'block', plainRefs = false, className = '' }: MarkdownSummaryProps) {
  const messages = useMessages().markdown;
  const blocks = useMemo(() => parseMarkdown(text), [text]);

  if (variant === 'compact') {
    return <p className={`md-summary md-compact ${className}`.trim()}>{renderCompact(blocks, messages)}</p>;
  }
  const ctx: InlineContext = { refs: !plainRefs, interactive: true, placement, messages };
  return <div className={`md-summary ${className}`.trim()}>{renderBlocks(blocks, ctx)}</div>;
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

interface MarkdownImageProps {
  src: string | null;
  alt: string;
  title?: string;
  /** Standalone images render as a figure with the alt text as caption. */
  figure: boolean;
  messages: Messages['markdown'];
}

function MarkdownImage({ src, alt, title, figure, messages }: MarkdownImageProps) {
  const [broken, setBroken] = useState(false);
  // The document of the clicked image, so the lightbox opens in the window the image is in.
  const [zoomed, setZoomed] = useState<Document | null>(null);

  if (src === null || broken) {
    const label = src === null ? messages.imageBlocked(alt) : alt ? `${messages.imageBroken}: ${alt}` : messages.imageBroken;
    return (
      <span className={`md-image-fallback ${figure ? 'is-block' : ''}`} role="img" aria-label={label} title={title}>
        <ImageOff aria-hidden />
        <span>{label}</span>
      </span>
    );
  }

  const image = (
    <button
      type="button"
      className="md-image-button"
      onClick={(e) => setZoomed(e.currentTarget.ownerDocument)}
      aria-label={alt ? `${messages.zoomImage}: ${alt}` : messages.zoomImage}
      title={title ?? messages.zoomImage}
    >
      <img className="md-image" src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBroken(true)} />
    </button>
  );
  const lightbox = zoomed ? (
    <ImageLightbox doc={zoomed} src={src} alt={alt} title={title} messages={messages} onClose={() => setZoomed(null)} />
  ) : null;

  if (!figure) {
    return (
      <>
        {image}
        {lightbox}
      </>
    );
  }
  const caption = title ?? alt;
  return (
    <figure className="md-figure">
      {image}
      {caption && <figcaption>{caption}</figcaption>}
      {lightbox}
    </figure>
  );
}

function ImageLightbox({
  doc,
  src,
  alt,
  title,
  messages,
  onClose,
}: {
  doc: Document;
  src: string;
  alt: string;
  title?: string;
  messages: Messages['markdown'];
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const view = doc.defaultView ?? window;
    const previous = doc.activeElement instanceof view.HTMLElement ? doc.activeElement : null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    view.addEventListener('keydown', onKey, true);
    return () => {
      view.removeEventListener('keydown', onKey, true);
      previous?.focus();
    };
  }, [doc, onClose]);

  const caption = title ?? alt;
  return createPortal(
    <div className="image-lightbox" role="dialog" aria-modal="true" aria-label={caption || messages.imageViewer} onClick={onClose}>
      <button ref={closeRef} type="button" className="image-lightbox-close" aria-label={messages.closeImage} title={messages.closeImage}>
        <X className="icon-md" />
      </button>
      <figure className="image-lightbox-figure">
        <img src={src} alt={alt} />
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
    </div>,
    doc.body,
  );
}

// ---------------------------------------------------------------------------
// Code blocks
// ---------------------------------------------------------------------------

/** The Settings default for code highlighting; App provides the saved value. */
export const CodeHighlightContext = createContext(DEFAULT_CODE_HIGHLIGHT);

function CodeBlock({ lang, text, messages }: { lang: string; text: string; messages: Messages['markdown'] }) {
  const [copied, setCopied] = useState(false);
  const { codeWrap } = useCodeWrap();
  // null follows the global default; a local toggle pins this block only.
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const wrap = wrapOverride ?? codeWrap;
  // `null` follows the Settings default; a click pins this block only, without saving.
  const [highlightOverride, setHighlightOverride] = useState<boolean | null>(null);
  const highlightDefault = useContext(CodeHighlightContext);
  const highlightable = canHighlight(lang);
  const highlighted = highlightable && (highlightOverride ?? highlightDefault);
  const tokens = useMemo(() => (highlighted ? tokenize(text, lang) : null), [highlighted, text, lang]);
  // Unwrapped lines run past the right edge; the edge fades while more of the line is hidden there.
  const preRef = useRef<HTMLPreElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  useEffect(() => {
    const pre = preRef.current;
    if (!pre || wrap) {
      setMoreRight(false);
      return;
    }
    const update = () => setMoreRight(pre.scrollLeft + pre.clientWidth < pre.scrollWidth - 1);
    update();
    pre.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(pre);
    return () => {
      pre.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [wrap, tokens, text]);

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
    <div className={`md-code ${wrap ? 'is-wrap' : 'is-nowrap'}${moreRight ? ' has-more-right' : ''}`} data-lang={lang || undefined}>
      <div className="md-code-toolbar">
        {lang && <span className="md-code-lang">{lang}</span>}
        {highlightable && (
          <button
            type="button"
            className={`md-code-copy md-code-highlight ${highlighted ? 'is-on' : ''}`}
            onClick={() => setHighlightOverride(!highlighted)}
            aria-pressed={highlighted}
            aria-label={messages.highlightCode}
            title={messages.highlightCode}
          >
            <Highlighter className="icon-xs" aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="md-code-wrap"
          onClick={() => setWrapOverride(!wrap)}
          aria-pressed={wrap}
          aria-label={messages.wrapCode}
          title={messages.wrapCode}
        >
          <WrapText className="icon-xs" aria-hidden />
        </button>
        <button
          type="button"
          className={`md-code-copy ${copied ? 'is-copied' : ''}`}
          onClick={() => void copy()}
          aria-label={messages.copyCodeLabel(lang)}
          title={messages.copyCodeLabel(lang)}
        >
          {copied ? <Check className="icon-xs" aria-hidden /> : <Copy className="icon-xs" aria-hidden />}
          <span>{copied ? messages.copied : messages.copyCode}</span>
        </button>
      </div>
      <pre ref={preRef} className="md-code-block" data-lang={lang || undefined}>
        <code>
          {tokens
            ? tokens.map((tok, i) =>
                tok.type ? (
                  <span key={i} className={`tok-${tok.type}`}>
                    {tok.text}
                  </span>
                ) : (
                  tok.text
                ),
              )
            : text}
        </code>
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

function renderInlines(nodes: Inline[], ctx: InlineContext): ReactNode[] {
  return nodes.map((node, i) =>
    node.type === 'break' && !ctx.interactive
      ? softBreak(inlineEdge(nodes.slice(0, i), 'end'), inlineEdge(nodes.slice(i + 1), 'start'))
      : renderInline(node, i, ctx),
  );
}

// Kana, kanji, CJK punctuation and full-width forms: Japanese text runs on without spaces.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿ー＀-￯]/u;

/**
 * The separator for a line break flattened into one line: nothing when the
 * text on either side is CJK (a space would split a Japanese sentence), a
 * space otherwise.
 */
function softBreak(before: string, after: string): string {
  return CJK.test(before) || CJK.test(after) ? '' : ' ';
}

/** The visible character at the start or end of an inline run, or `''` if there is none. */
function inlineEdge(nodes: Inline[], side: 'start' | 'end'): string {
  const ordered = side === 'start' ? nodes : [...nodes].reverse();
  for (const node of ordered) {
    let ch = '';
    switch (node.type) {
      case 'text':
      case 'code': {
        const text = node.text.trim();
        ch = side === 'start' ? text.slice(0, 1) : text.slice(-1);
        break;
      }
      case 'strong':
      case 'em':
      case 'del':
      case 'link':
        ch = inlineEdge(node.children, side);
        break;
      case 'image':
        // Rendered as an `[Image: …]` placeholder.
        ch = side === 'start' ? '[' : ']';
        break;
      case 'break':
        break;
    }
    if (ch) return ch;
  }
  return '';
}

function renderInline(node: Inline, key: number, ctx: InlineContext): ReactNode {
  switch (node.type) {
    case 'text':
      return ctx.refs ? (
        <NodeRefText key={key} text={node.text} placement={ctx.placement} showTitle />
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
    case 'image':
      if (!ctx.interactive) return <Fragment key={key}>{imagePlaceholder(node.alt, ctx.messages)}</Fragment>;
      // Inside a link the image is the link's content; a zoom button would nest interactive elements.
      if (ctx.inLink && node.src !== null) {
        return <img key={key} className="md-image is-inline" src={node.src} alt={node.alt} title={node.title} loading="lazy" />;
      }
      return <MarkdownImage key={key} src={node.src} alt={node.alt} title={node.title} figure={false} messages={ctx.messages} />;
    case 'link': {
      // A `<button>` inside `<a>` is invalid HTML, so link labels never carry node-ref tags.
      const label = renderInlines(node.children, { ...ctx, refs: false, inLink: true });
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
      return <CodeBlock key={key} lang={block.lang} text={block.text} messages={ctx.messages} />;
    case 'image':
      return <MarkdownImage key={key} src={block.src} alt={block.alt} title={block.title} figure messages={ctx.messages} />;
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
// Compact (one-line preview)
// ---------------------------------------------------------------------------

function imagePlaceholder(alt: string, messages: Messages['markdown']): string {
  return messages.imagePlaceholder(alt || messages.imageUntitled);
}

/** Flattens blocks into one inline run, keeping inline formatting but no block layout. Images become `[Image: alt]`. */
function renderCompact(blocks: Block[], messages: Messages['markdown']): ReactNode[] {
  const COMPACT: InlineContext = { refs: false, interactive: false, messages };
  const parts: ReactNode[] = [];
  let lastChar = '';
  let afterMarker = false;
  // Blocks join like soft breaks: no space next to Japanese text, a space otherwise.
  // List markers always keep a space on both sides so `• 項目` stays readable.
  const push = (node: ReactNode, first: string, last: string, marker = false) => {
    if (parts.length > 0) {
      const sep = marker || afterMarker ? ' ' : softBreak(lastChar, first);
      if (sep) parts.push(sep);
    }
    parts.push(node);
    lastChar = last;
    afterMarker = marker;
  };
  const walk = (list: Block[]) => {
    for (const block of list) {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
          push(
            <Fragment key={parts.length}>{renderInlines(block.children, COMPACT)}</Fragment>,
            inlineEdge(block.children, 'start'),
            inlineEdge(block.children, 'end'),
          );
          break;
        case 'list':
          block.items.forEach((item, i) => {
            const marker = block.ordered ? `${block.start + i}.` : '•';
            push(
              <span key={parts.length} className="md-compact-marker">
                {marker}
              </span>,
              marker,
              marker,
              true,
            );
            walk(item);
          });
          break;
        case 'blockquote':
          walk(block.children);
          break;
        case 'code': {
          const code = block.text.replace(/\s+/g, ' ').trim();
          push(
            <code key={parts.length} className="inline-code">
              {code}
            </code>,
            code.slice(0, 1),
            code.slice(-1),
          );
          break;
        }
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
              inlineEdge(row[0] ?? [], 'start'),
              inlineEdge(row.at(-1) ?? [], 'end'),
            );
          }
          break;
        case 'image': {
          const placeholder = imagePlaceholder(block.alt, messages);
          push(
            <span key={parts.length} className="md-compact-image">
              {placeholder}
            </span>,
            placeholder.slice(0, 1),
            placeholder.slice(-1),
          );
          break;
        }
        case 'rule':
          break;
      }
    }
  };
  walk(blocks);
  return parts;
}
