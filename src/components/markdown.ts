/**
 * A small, dependency-free Markdown parser for verification summaries.
 *
 * It produces a plain AST instead of HTML, so the React renderer only ever
 * creates text nodes and a fixed set of elements: raw HTML in the source stays
 * literal text and cannot inject markup. Supported syntax is the subset agents
 * actually write in summaries: ATX headings, paragraphs, bullet/ordered lists
 * (nested by indentation), blockquotes, fenced code, thematic breaks, GFM
 * tables, images, and inline code, bold, italic, strikethrough, links and
 * bare URLs.
 *
 * Image sources go through `sanitizeImageSrc`: only http(s) URLs, uploaded
 * `/api/assets/...` files and base64 raster data URIs survive, never SVG.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  /** `href` is `null` when the URL scheme is not allowed; the label is then shown as plain text. */
  | { type: 'link'; href: string | null; children: Inline[] }
  /** `src` is `null` when the image URL is not allowed; the alt text is then shown instead. */
  | { type: 'image'; src: string | null; alt: string; title?: string }
  | { type: 'break' };

export type ImageInline = Extract<Inline, { type: 'image' }>;

export type TableAlign = 'left' | 'center' | 'right' | null;

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'blockquote'; children: Block[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'table'; align: TableAlign[]; header: Inline[][]; rows: Inline[][][] }
  /** An image standing alone in its paragraph; rendered as a figure with a caption. */
  | { type: 'image'; src: string | null; alt: string; title?: string }
  | { type: 'rule' };

/** Nesting limit for lists, quotes and inline emphasis, so hostile input cannot blow the stack. */
const MAX_DEPTH = 12;

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

const SAFE_URL = /^(?:https?:\/\/|mailto:)/i;
// Browsers drop tabs and newlines inside a scheme (`java\tscript:`), so any
// whitespace or control character disqualifies the URL instead of being trimmed.
const UNSAFE_URL_CHAR = /[\u0000- \u007f-\u009f]/;

/** Returns the URL when it uses `http:`, `https:` or `mailto:`, otherwise `null`. */
export function sanitizeHref(raw: string): string | null {
  const url = raw.trim();
  if (url.length === 0 || UNSAFE_URL_CHAR.test(url)) return null;
  return SAFE_URL.test(url) ? url : null;
}

const SAFE_DATA_IMAGE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const HTTP_URL = /^https?:\/\//i;
/** Files served by the local asset API; the name pattern rules out `..` and extra path segments. */
const ASSET_PATH = /^\/api\/assets\/[A-Za-z0-9_-]+\.(png|jpe?g|webp|gif)$/i;

/**
 * Returns an image URL that is safe to put in `<img src>`, otherwise `null`.
 * Allowed: absolute `http:` / `https:` URLs, uploaded `/api/assets/<name>`
 * files and base64 PNG/JPEG/WebP/GIF data URIs. Everything else is refused,
 * including SVG data URIs (which can carry script), `javascript:`, `file:`
 * and other relative paths.
 */
export function sanitizeImageSrc(raw: string): string | null {
  const url = raw.trim();
  if (url.length === 0) return null;
  if (SAFE_DATA_IMAGE.test(url)) return url.replace(/\s+/g, '');
  if (UNSAFE_URL_CHAR.test(url)) return null;
  if (HTTP_URL.test(url)) {
    try {
      return new URL(url).hostname.length > 0 ? url : null;
    } catch {
      return null;
    }
  }
  return ASSET_PATH.test(url) ? url : null;
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const WORD = /[\p{L}\p{N}]/u;
const SPACE = /\s/;
// Bare URLs stop at whitespace and at Japanese brackets/punctuation that commonly follow them.
const AUTOLINK = /https?:\/\/[^\s<>"'`（）「」『』【】、。，．！？]+/iy;

function runLength(src: string, i: number, ch: string): number {
  let n = 0;
  while (src[i + n] === ch) n++;
  return n;
}

/** Matches a code span opening at `i`: a backtick run closed by a run of the same length. */
function matchCodeSpan(src: string, i: number): { text: string; end: number } | null {
  const n = runLength(src, i, '`');
  let j = i + n;
  while (j < src.length) {
    if (src[j] !== '`') {
      j++;
      continue;
    }
    const m = runLength(src, j, '`');
    if (m === n) {
      let text = src.slice(i + n, j).replace(/\n/g, ' ');
      if (text.length > 2 && text.startsWith(' ') && text.endsWith(' ') && text.trim().length > 0) {
        text = text.slice(1, -1);
      }
      return { text, end: j + n };
    }
    j += m;
  }
  return null;
}

/** Matches `[label](url)` or `[label](url "title")` opening at `i`. */
function matchLink(src: string, i: number): { label: string; href: string; title?: string; end: number } | null {
  let depth = 0;
  let j = i;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (ch === '\\') {
      j++;
    } else if (ch === '`') {
      const span = matchCodeSpan(src, j);
      if (span) j = span.end - 1;
      else j += runLength(src, j, '`') - 1;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) break;
    }
  }
  if (depth !== 0 || src[j + 1] !== '(') return null;
  const label = src.slice(i + 1, j);

  let k = j + 2;
  while (src[k] === ' ') k++;
  let href = '';
  if (src[k] === '<') {
    const close = src.indexOf('>', k + 1);
    if (close < 0) return null;
    href = src.slice(k + 1, close);
    k = close + 1;
  } else {
    let parens = 0;
    const start = k;
    for (; k < src.length; k++) {
      const ch = src[k]!;
      if (ch === '\\' && k + 1 < src.length) {
        k++;
      } else if (ch === '(') {
        parens++;
      } else if (ch === ')') {
        if (parens === 0) break;
        parens--;
      } else if (SPACE.test(ch)) {
        break;
      }
    }
    href = src.slice(start, k);
  }
  while (src[k] === ' ') k++;
  // Optional title: rendered for images, accepted but ignored for links.
  let title: string | undefined;
  const quote = src[k];
  if (quote === '"' || quote === "'") {
    const close = src.indexOf(quote, k + 1);
    if (close < 0) return null;
    title = src.slice(k + 1, close);
    k = close + 1;
    while (src[k] === ' ') k++;
  }
  if (src[k] !== ')') return null;
  return {
    label,
    href: href.replace(/\\([!-/:-@[-`{-~])/g, '$1'),
    ...(title ? { title } : {}),
    end: k + 1,
  };
}

/**
 * Finds the closer for an emphasis delimiter `delim` that opens at `start - delim.length`.
 * Returns the content end and the index just past the closer.
 */
function findCloser(src: string, start: number, delim: string): { contentEnd: number; end: number } | null {
  const ch = delim[0]!;
  let j = start;
  while (j < src.length) {
    const c = src[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '`') {
      const span = matchCodeSpan(src, j);
      j = span ? span.end : j + runLength(src, j, '`');
      continue;
    }
    if (c !== ch) {
      j++;
      continue;
    }
    const run = runLength(src, j, ch);
    // A closer must touch the content: `**a **` does not close.
    const canClose = j > start && !SPACE.test(src[j - 1]!);
    // An exact run closes; a longer run of 3+ also closes with its last characters
    // (`*a **b***`), leaving the rest for the nested delimiter.
    const usable = run === delim.length || (run >= 3 && run > delim.length);
    if (canClose && usable) {
      const closerAt = j + run - delim.length;
      const after = src[closerAt + delim.length];
      if (ch !== '_' || after === undefined || !WORD.test(after)) {
        return { contentEnd: closerAt, end: closerAt + delim.length };
      }
    }
    j += run;
  }
  return null;
}

/**
 * `unclosed` records delimiters that found no closer in `src`. A later opener
 * of the same delimiter would scan a suffix of the same text and fail too, so
 * caching keeps runs like `*a *a *a …` linear instead of quadratic.
 */
function matchEmphasis(
  src: string,
  i: number,
  delim: string,
  depth: number,
  unclosed: Set<string>,
): { node: Inline; end: number } | null {
  const ch = delim[0]!;
  const start = i + delim.length;
  const next = src[start];
  if (next === undefined || SPACE.test(next)) return null;
  // `_` never opens inside a word, so identifiers like `snake_case_name` stay literal.
  if (ch === '_' && i > 0 && WORD.test(src[i - 1]!)) return null;
  if (unclosed.has(delim)) return null;
  const closer = findCloser(src, start, delim);
  if (!closer) unclosed.add(delim);
  if (!closer || closer.contentEnd <= start) return null;
  const children = parseInline(src.slice(start, closer.contentEnd), depth + 1);
  let node: Inline;
  if (ch === '~') node = { type: 'del', children };
  else if (delim.length === 3) node = { type: 'strong', children: [{ type: 'em', children }] };
  else if (delim.length === 2) node = { type: 'strong', children };
  else node = { type: 'em', children };
  return { node, end: closer.end };
}

/** Alt text is plain text: emphasis markers and escapes are dropped, whitespace collapsed. */
function plainAlt(label: string): string {
  return label
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimAutolink(url: string): string {
  let out = url.replace(/[.,:;!?*_~]+$/, '');
  // Keep a closing paren only when the URL itself opened one: `(see https://x/y)`.
  while (out.endsWith(')') && (out.match(/\(/g)?.length ?? 0) < (out.match(/\)/g)?.length ?? 0)) {
    out = out.slice(0, -1).replace(/[.,:;!?*_~]+$/, '');
  }
  return out;
}

/**
 * Parses inline Markdown. Newlines, with or without a trailing `\`, become `break` nodes. Inside a link label
 * (`inLink`) nested links and bare URLs are not recognized.
 */
export function parseInline(src: string, depth = 0, inLink = false): Inline[] {
  const out: Inline[] = [];
  const unclosed = new Set<string>();
  let buf = '';
  const flush = () => {
    if (buf) out.push({ type: 'text', text: buf });
    buf = '';
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;

    // CommonMark hard break: a trailing backslash before the newline is not shown.
    if (ch === '\\' && src[i + 1] === '\n') {
      flush();
      out.push({ type: 'break' });
      i += 2;
      continue;
    }

    if (ch === '\\' && i + 1 < src.length && ESCAPABLE.test(src[i + 1]!)) {
      buf += src[i + 1];
      i += 2;
      continue;
    }

    if (ch === '\n') {
      flush();
      out.push({ type: 'break' });
      i++;
      continue;
    }

    if (ch === '`') {
      const span = matchCodeSpan(src, i);
      if (span) {
        flush();
        out.push({ type: 'code', text: span.text });
        i = span.end;
      } else {
        const run = runLength(src, i, '`');
        buf += src.slice(i, i + run);
        i += run;
      }
      continue;
    }

    if (ch === '!' && src[i + 1] === '[' && depth < MAX_DEPTH) {
      const image = matchLink(src, i + 1);
      if (image) {
        flush();
        out.push({
          type: 'image',
          src: sanitizeImageSrc(image.href),
          alt: plainAlt(image.label),
          ...(image.title ? { title: image.title } : {}),
        });
        i = image.end;
        continue;
      }
    }

    if (ch === '[' && !inLink && depth < MAX_DEPTH) {
      const link = matchLink(src, i);
      if (link) {
        flush();
        out.push({ type: 'link', href: sanitizeHref(link.href), children: parseInline(link.label, depth + 1, true) });
        i = link.end;
        continue;
      }
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      const run = runLength(src, i, ch);
      if (depth < MAX_DEPTH) {
        // `~` only strikes through as `~~`; a single tilde is common in ranges like `10~20`.
        const candidates = ch === '~' ? (run === 2 ? ['~~'] : []) : run === 3 ? [ch.repeat(3), ch.repeat(2)] : run <= 2 ? [ch.repeat(run)] : [];
        let matched = false;
        for (const delim of candidates) {
          const em = matchEmphasis(src, i, delim, depth, unclosed);
          if (em) {
            flush();
            out.push(em.node);
            i = em.end;
            matched = true;
            break;
          }
        }
        if (matched) continue;
      }
      buf += src.slice(i, i + run);
      i += run;
      continue;
    }

    if ((ch === 'h' || ch === 'H') && !inLink && (i === 0 || !WORD.test(src[i - 1]!))) {
      AUTOLINK.lastIndex = i;
      const m = AUTOLINK.exec(src);
      const url = m ? trimAutolink(m[0]) : '';
      if (url.length > 'https://'.length) {
        flush();
        out.push({ type: 'link', href: sanitizeHref(url), children: [{ type: 'text', text: url }] });
        i += url.length;
        continue;
      }
    }

    buf += ch;
    i++;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
// Groups: 1 indent, 2 marker, 3 number, 4 gap, 5 content.
const LIST_ITEM = /^( *)([-*+]|(\d{1,9})[.)])(?:([ \t]+)(.*))?$/;
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const isBlank = (line: string) => line.trim().length === 0;
const indentOf = (line: string) => line.length - line.trimStart().length;

function listItem(line: string) {
  if (RULE.test(line)) return null;
  const m = LIST_ITEM.exec(line);
  if (!m) return null;
  return {
    indent: m[1]!.length,
    marker: m[2]!,
    ordered: m[3] !== undefined,
    start: m[3] !== undefined ? Number(m[3]) : 1,
    gap: m[4]?.length ?? 0,
    content: m[5] ?? '',
  };
}

/** Splits a table row on unescaped `|` outside code spans. */
function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < row.length; i++) {
    const ch = row[i]!;
    if (ch === '\\' && i + 1 < row.length) {
      cell += ch + row[i + 1];
      i++;
    } else if (ch === '`') {
      const span = matchCodeSpan(row, i);
      const end = span ? span.end : i + runLength(row, i, '`');
      cell += row.slice(i, end);
      i = end - 1;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function isTableStart(line: string, next: string | undefined): boolean {
  if (next === undefined || !line.includes('|') || !next.includes('|') || !TABLE_DELIM.test(next)) return false;
  return splitRow(line).length === splitRow(next).length;
}

/** Whether `line` starts a block that interrupts a running paragraph. */
function startsBlock(line: string, next: string | undefined): boolean {
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)) return true;
  const item = listItem(line);
  if (item && item.content.trim().length > 0) return true;
  return isTableStart(line, next);
}

function parseAlign(cell: string): TableAlign {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return null;
}

function parseBlocks(lines: string[], depth: number): Block[] {
  if (depth > MAX_DEPTH) {
    const text = lines.map((l) => l.trim()).join('\n').trim();
    return text ? [{ type: 'paragraph', children: parseInline(text, MAX_DEPTH) }] : [];
  }

  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const indent = fence[1]!.length;
      const marker = fence[2]!;
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const l = lines[i]!;
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l);
        i++;
        if (close && close[1]![0] === marker[0] && close[1]!.length >= marker.length) break;
        body.push(l.slice(Math.min(indent, indentOf(l))));
      }
      blocks.push({ type: 'code', lang: fence[3] ?? '', text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: 'heading', level, children: parseInline(heading[2] ?? '', depth) });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        if (QUOTE.test(l)) {
          inner.push(l.replace(QUOTE, ''));
        } else if (!isBlank(l) && !isBlank(inner.at(-1) ?? '') && !startsBlock(l, lines[i + 1])) {
          // Lazy continuation of the quoted paragraph.
          inner.push(l);
        } else {
          break;
        }
        i++;
      }
      blocks.push({ type: 'blockquote', children: parseBlocks(inner, depth + 1) });
      continue;
    }

    const first = listItem(line);
    if (first) {
      const items: Block[][] = [];
      while (i < lines.length) {
        const item = listItem(lines[i]!);
        if (!item || item.ordered !== first.ordered) break;
        const contentIndent = item.indent + item.marker.length + (item.gap > 0 && item.gap <= 4 ? item.gap : 1);
        const itemLines = [item.content];
        i++;
        while (i < lines.length) {
          const l = lines[i]!;
          if (isBlank(l)) {
            let k = i + 1;
            while (k < lines.length && isBlank(lines[k]!)) k++;
            if (k < lines.length && indentOf(lines[k]!) >= contentIndent) {
              for (; i < k; i++) itemLines.push('');
              continue;
            }
            break;
          }
          const ind = indentOf(l);
          if (ind >= contentIndent) {
            itemLines.push(l.slice(contentIndent));
          } else if (listItem(l)) {
            // A marker indented past its parent's marker nests, even if short of the content column.
            if (ind <= item.indent) break;
            itemLines.push(l.slice(ind));
          } else if (startsBlock(l, lines[i + 1])) {
            break;
          } else {
            // Lazy continuation of the item's paragraph.
            itemLines.push(l.trimStart());
          }
          i++;
        }
        items.push(parseBlocks(itemLines, depth + 1));

        let k = i;
        while (k < lines.length && isBlank(lines[k]!)) k++;
        const sibling = k < lines.length ? listItem(lines[k]!) : null;
        if (!sibling || sibling.ordered !== first.ordered) break;
        i = k;
      }
      blocks.push({ type: 'list', ordered: first.ordered, start: first.start, items });
      continue;
    }

    if (isTableStart(line, lines[i + 1])) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]!).map(parseAlign);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]!) && lines[i]!.includes('|')) {
        const cells = splitRow(lines[i]!);
        rows.push(header.map((_, c) => parseInline(cells[c] ?? '', depth)));
        i++;
      }
      blocks.push({ type: 'table', align, header: header.map((cell) => parseInline(cell, depth)), rows });
      continue;
    }

    const para = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]!) && !startsBlock(lines[i]!, lines[i + 1])) {
      para.push(lines[i]!.trim());
      i++;
    }
    const children = parseInline(para.join('\n'), depth);
    const images = standaloneImages(children);
    if (images) blocks.push(...images.map(({ src, alt, title }): Block => ({ type: 'image', src, alt, ...(title ? { title } : {}) })));
    else blocks.push({ type: 'paragraph', children });
  }
  return blocks;
}

/** The images of a paragraph made only of images (and whitespace), otherwise null. */
function standaloneImages(children: Inline[]): ImageInline[] | null {
  const images: ImageInline[] = [];
  for (const child of children) {
    if (child.type === 'image') images.push(child);
    else if (child.type === 'break' || (child.type === 'text' && child.text.trim() === '')) continue;
    else return null;
  }
  return images.length > 0 ? images : null;
}

/** Parses a Markdown document into blocks. Pure; never throws on malformed input. */
export function parseMarkdown(text: string): Block[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\t+/, (tabs) => '    '.repeat(tabs.length)));
  return parseBlocks(lines, 0);
}
