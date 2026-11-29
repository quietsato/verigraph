import type { GraphNode } from '../domain/types';

/**
 * Builds the Markdown shown in a node's unified "Verification details"
 * section. Pure: no React, no I/O.
 *
 * `detail` is the primary field. Older and demo nodes only carry the legacy
 * `query` / `snippet` fields; those are turned into headed fenced code blocks
 * so they render inside the same Markdown view. A legacy field already
 * contained in `detail` (e.g. after the user saved the composed text once) is
 * not repeated.
 */

export interface VerificationDetailLabels {
  inspector: { query: string; output: string };
}

type DetailSource = Pick<GraphNode, 'detail' | 'query' | 'snippet'>;

/** A fence longer than any backtick run inside `text`, so the content cannot close it early. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

export function fencedSection(heading: string, body: string, lang = ''): string {
  const fence = fenceFor(body);
  return `#### ${heading}\n${fence}${lang}\n${body.replace(/\s+$/, '')}\n${fence}`;
}

const hasText = (value: string | undefined): value is string => typeof value === 'string' && value.trim().length > 0;

/** True when the node has anything to show in the verification details section. */
export function hasVerificationDetail(node: DetailSource): boolean {
  return hasText(node.detail) || hasText(node.query) || hasText(node.snippet);
}

export function composeVerificationDetail(node: DetailSource, t: VerificationDetailLabels): string {
  const detail = hasText(node.detail) ? node.detail.replace(/\s+$/, '') : '';
  const legacy: string[] = [];
  for (const [value, heading] of [
    [node.query, t.inspector.query],
    [node.snippet, t.inspector.output],
  ] as const) {
    if (hasText(value) && !detail.includes(value.trim())) legacy.push(fencedSection(heading, value));
  }
  if (legacy.length === 0) return detail;
  return [detail, ...legacy].filter(Boolean).join('\n\n');
}

/** Appends a Markdown block (e.g. an image) to existing details with one blank line between them. */
export function appendMarkdownBlock(base: string, block: string): string {
  const trimmed = base.replace(/\s+$/, '');
  return trimmed ? `${trimmed}\n\n${block}` : block;
}

/**
 * Inserts an image line at the textarea selection, on its own paragraph.
 * Returns the next text and the caret position just after the inserted image.
 */
export function insertMarkdownAt(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  markdown: string,
): { text: string; caret: number } {
  const before = text.slice(0, selectionStart);
  const after = text.slice(selectionEnd);
  const lead = before.length === 0 || before.endsWith('\n') ? '' : '\n';
  const inserted = `${lead}\n${markdown}\n`;
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}
