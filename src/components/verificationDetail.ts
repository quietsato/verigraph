import type { GraphNode } from '../domain/types.ts';

/**
 * Pure helpers for a node's "Verification details" Markdown (`detail`).
 * No React, no I/O.
 */

type DetailSource = Pick<GraphNode, 'detail'>;

const hasText = (value: string | undefined): value is string => typeof value === 'string' && value.trim().length > 0;

/** True when the node has anything to show in the verification details section. */
export function hasVerificationDetail(node: DetailSource): boolean {
  return hasText(node.detail);
}

/** Normalized Markdown text for the verification details section, or `''` when empty. */
export function verificationDetailText(node: DetailSource): string {
  return hasText(node.detail) ? node.detail.replace(/\s+$/, '') : '';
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
