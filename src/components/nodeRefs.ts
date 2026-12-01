/** A run of plain text, or a mention of an existing node ID. */
export type NodeRefToken = { type: 'text'; text: string } | { type: 'ref'; id: string };

/** Characters that continue an ASCII identifier. A match must not touch one on either side. */
const WORD_CHAR = 'A-Za-z0-9_';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\\-/]/g, '\\$&');
}

/**
 * Builds a matcher for the given node IDs, or `null` when there is nothing to match.
 * Longer IDs come first so `H10` wins over its prefix `H1`.
 */
export function createNodeRefPattern(nodeIds: Iterable<string>): RegExp | null {
  const ids = [...new Set(nodeIds)].filter((id) => id.length > 0);
  if (ids.length === 0) return null;
  ids.sort((a, b) => b.length - a.length || a.localeCompare(b));
  const alternation = ids.map(escapeRegExp).join('|');
  // Only ASCII identifier characters count as a boundary violation, so Japanese
  // text directly adjacent to an ID (`H1を支持`, `（H5）`) still matches.
  return new RegExp(`(?<![${WORD_CHAR}])(?:${alternation})(?![${WORD_CHAR}])`, 'g');
}

/**
 * Splits `text` into plain text and node-ID mentions. Pure; safe to call on every render.
 *
 * A mention written as `[H1]` drops its brackets, since the tag itself marks the
 * reference. Brackets stay when the ID is unknown (`[Z99]` is never matched) or
 * when `(` follows, which would read as a Markdown link.
 */
export function tokenizeNodeRefs(text: string, nodeIds: Iterable<string>): NodeRefToken[] {
  const pattern = createNodeRefPattern(nodeIds);
  if (!pattern || text.length === 0) return text.length === 0 ? [] : [{ type: 'text', text }];

  const tokens: NodeRefToken[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    let start = match.index;
    let end = start + match[0].length;
    if (start < cursor) continue;
    if (start > cursor && text[start - 1] === '[' && text[end] === ']' && text[end + 1] !== '(') {
      start -= 1;
      end += 1;
    }
    if (start > cursor) tokens.push({ type: 'text', text: text.slice(cursor, start) });
    tokens.push({ type: 'ref', id: match[0] });
    cursor = end;
  }
  if (cursor < text.length) tokens.push({ type: 'text', text: text.slice(cursor) });
  return tokens;
}

/** A run of prose, or a Markdown-style `` `code` `` span. */
export type InlineCodeToken = { type: 'text'; text: string } | { type: 'code'; text: string };

/**
 * Splits out single-backtick code spans. An unmatched or empty pair stays as
 * literal text, so malformed summaries still render every character.
 */
export function splitInlineCode(text: string): InlineCodeToken[] {
  const tokens: InlineCodeToken[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const start = match.index;
    if (start > cursor) tokens.push({ type: 'text', text: text.slice(cursor, start) });
    tokens.push({ type: 'code', text: match[1]! });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) tokens.push({ type: 'text', text: text.slice(cursor) });
  return tokens;
}
