import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_LINE_HEIGHT,
  EVIDENCE_ROW_FONT_SIZE,
  EVIDENCE_TITLE_FONT_SIZE,
  SUMMARY_PREVIEW_HEIGHT,
  TITLE_FONT_SIZE,
  TITLE_LINE_HEIGHT,
} from './elkLayout.ts';

// vitest runs without a DOM, so this reads the declarations rather than computed styles.
const css = (name: string) => readFileSync(new URL(`../styles/${name}`, import.meta.url), 'utf8');

const ROOT_PX = 16;
const tokens = new Map(
  [...css('tokens.css').matchAll(/--(text-[a-z]+):\s*([\d.]+)rem;/g)].map(([, name, rem]) => [name, Number(rem) * ROOT_PX]),
);

/** Font size in px and unitless line height of the rule whose selector is exactly `selector`. */
function textOf(file: string, selector: string): { fontSize: number; lineHeight: number | undefined } {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css(file))?.[1];
  if (body === undefined) throw new Error(`${selector} not found in ${file}`);
  const token = /font-size:\s*var\(--(text-[a-z]+)\)/.exec(body)?.[1];
  const fontSize = token === undefined ? undefined : tokens.get(token);
  if (fontSize === undefined) throw new Error(`${selector} in ${file} does not use a --text-* token`);
  const lineHeight = /line-height:\s*([\d.]+);/.exec(body)?.[1];
  return { fontSize, lineHeight: lineHeight === undefined ? undefined : Number(lineHeight) };
}

describe('elkLayout text constants match the card CSS', () => {
  it('card title', () => {
    const { fontSize, lineHeight } = textOf('dag-node.css', '.dag-node-title');
    expect(fontSize).toBe(TITLE_FONT_SIZE);
    expect(TITLE_LINE_HEIGHT).toBe(Math.ceil(fontSize * lineHeight!));
  });

  it('evidence card title', () => {
    expect(textOf('dag-node.css', '.dag-node.kind-evidence .dag-node-title').fontSize).toBe(EVIDENCE_TITLE_FONT_SIZE);
  });

  it('attached evidence row', () => {
    const { fontSize, lineHeight } = textOf('dag-node-evidence.css', '.attached-evidence-row');
    expect(fontSize).toBe(EVIDENCE_ROW_FONT_SIZE);
    expect(EVIDENCE_LINE_HEIGHT).toBeGreaterThanOrEqual(Math.ceil(fontSize * lineHeight!));
  });

  it('summary excerpt fits two lines', () => {
    const { fontSize, lineHeight } = textOf('dag-node.css', '.dag-node-summary');
    expect(SUMMARY_PREVIEW_HEIGHT).toBeGreaterThanOrEqual(Math.ceil(2 * fontSize * lineHeight!));
  });
});
