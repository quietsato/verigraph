import { describe, expect, it } from 'vitest';
import { splitInlineCode, tokenizeNodeRefs, type NodeRefToken } from '../nodeRefs.ts';
import { computePopoverPosition } from '../popoverPosition.ts';

const IDS = ['S1', 'H1', 'H2', 'H3', 'H5', 'H10', 'E1', 'E3'];

const refs = (tokens: NodeRefToken[]) => tokens.filter((t) => t.type === 'ref').map((t) => t.id);
const join = (tokens: NodeRefToken[]) => tokens.map((t) => (t.type === 'ref' ? t.id : t.text)).join('');

describe('tokenizeNodeRefs', () => {
  it('matches full-width parentheses in Japanese summaries', () => {
    const text = '接続プールの枯渇が原因と見られる（H5）。';
    const tokens = tokenizeNodeRefs(text, IDS);
    expect(tokens).toEqual([
      { type: 'text', text: '接続プールの枯渇が原因と見られる（' },
      { type: 'ref', id: 'H5' },
      { type: 'text', text: '）。' },
    ]);
  });

  it('matches ASCII parentheses in English summaries', () => {
    const tokens = tokenizeNodeRefs('Pool exhaustion is the likely cause (H5).', IDS);
    expect(refs(tokens)).toEqual(['H5']);
    expect(join(tokens)).toBe('Pool exhaustion is the likely cause (H5).');
  });

  it('matches IDs joined by Japanese punctuation and kana', () => {
    expect(refs(tokenizeNodeRefs('H1・H2', IDS))).toEqual(['H1', 'H2']);
    expect(refs(tokenizeNodeRefs('E1はH1を支持し、H5により説明できる', IDS))).toEqual(['E1', 'H1', 'H5']);
  });

  it('matches both endpoints of event log edges', () => {
    expect(refs(tokenizeNodeRefs('E3 —支持→ H1', IDS))).toEqual(['E3', 'H1']);
    expect(refs(tokenizeNodeRefs('H3 -> H5', IDS))).toEqual(['H3', 'H5']);
    expect(refs(tokenizeNodeRefs('H1 · 検証中 → 立証済み · 92%', IDS))).toEqual(['H1']);
    expect(refs(tokenizeNodeRefs('H1: confirmed', IDS))).toEqual(['H1']);
  });

  it('does not match inside longer ASCII identifiers', () => {
    expect(refs(tokenizeNodeRefs('H10', ['H1']))).toEqual([]);
    expect(refs(tokenizeNodeRefs('SHA1 digest', ['H1', 'A1']))).toEqual([]);
    expect(refs(tokenizeNodeRefs('GH1 path1 H1_x', ['H1']))).toEqual([]);
    expect(refs(tokenizeNodeRefs('deployed v1 to prod', ['H1', 'v']))).toEqual([]);
  });

  it('prefers the longer ID when one ID is a prefix of another', () => {
    expect(tokenizeNodeRefs('H10 and H1', ['H1', 'H10'])).toEqual([
      { type: 'ref', id: 'H10' },
      { type: 'text', text: ' and ' },
      { type: 'ref', id: 'H1' },
    ]);
  });

  it('returns plain text unchanged when nothing can match', () => {
    expect(tokenizeNodeRefs('H1 is here', [])).toEqual([{ type: 'text', text: 'H1 is here' }]);
    expect(tokenizeNodeRefs('no mentions here', IDS)).toEqual([{ type: 'text', text: 'no mentions here' }]);
    expect(tokenizeNodeRefs('', IDS)).toEqual([]);
  });

  it('escapes regex metacharacters in custom node IDs', () => {
    const ids = ['N.1', 'a+b', '(x)', 'q[1]'];
    expect(refs(tokenizeNodeRefs('see N.1, a+b, (x) and q[1]', ids))).toEqual(['N.1', 'a+b', '(x)', 'q[1]']);
    // `.` must not act as a wildcard.
    expect(refs(tokenizeNodeRefs('NX1', ['N.1']))).toEqual([]);
  });

  it('accepts any iterable of IDs, such as a Set', () => {
    expect(refs(tokenizeNodeRefs('S1 → H1', new Set(['S1', 'H1'])))).toEqual(['S1', 'H1']);
  });
});

describe('tokenizeNodeRefs across investigations', () => {
  const PROJECTS = ['demo', 'demo-ops'];
  const cross = (tokens: NodeRefToken[]) =>
    tokens.flatMap((t) => (t.type === 'cross' ? [[t.projectId, t.investigationId, t.nodeId ?? null]] : []));

  it('takes the node after の as the other investigation\'s, not this one\'s', () => {
    const tokens = tokenizeNodeRefs('調査 demo/inc-4127 の H1 で外した', IDS, PROJECTS);
    expect(cross(tokens)).toEqual([['demo', 'inc-4127', 'H1']]);
    expect(refs(tokens)).toEqual([]);
    expect(join(tokens)).toBe('調査 demo/inc-4127 の H1 で外した');
  });

  it('reads the slash form and a bare investigation', () => {
    expect(cross(tokenizeNodeRefs('demo/inc-4127/E3 と demo-ops/db-pool', IDS, PROJECTS))).toEqual([
      ['demo', 'inc-4127', 'E3'],
      ['demo-ops', 'db-pool', null],
    ]);
  });

  it('keeps local refs around a cross ref', () => {
    const tokens = tokenizeNodeRefs('H1 は demo/inc-4127 の H2「接続」を受け、H3 に続く', IDS, PROJECTS);
    expect(refs(tokens)).toEqual(['H1', 'H3']);
    expect(cross(tokens)).toEqual([['demo', 'inc-4127', 'H2']]);
  });

  it('leaves prose after の and unknown projects alone', () => {
    expect(cross(tokenizeNodeRefs('demo/inc-4127 の調査で', IDS, PROJECTS))).toEqual([['demo', 'inc-4127', null]]);
    expect(cross(tokenizeNodeRefs('origin/main の H1', IDS, PROJECTS))).toEqual([]);
    expect(refs(tokenizeNodeRefs('origin/main の H1', IDS, PROJECTS))).toEqual(['H1']);
  });

  it('ignores paths and URLs that contain a project ID', () => {
    for (const text of ['https://example.local/demo/inc-4127', '~/.config/demo/inc-4127', 'mydemo/inc-4127', 'demo/Inc']) {
      expect(cross(tokenizeNodeRefs(text, IDS, PROJECTS))).toEqual([]);
    }
  });
});

describe('splitInlineCode', () => {
  it('extracts backtick spans from a Japanese summary', () => {
    expect(splitInlineCode('Postgres 側でも `idle in transaction` セッションが `orders` を保持')).toEqual([
      { type: 'text', text: 'Postgres 側でも ' },
      { type: 'code', text: 'idle in transaction' },
      { type: 'text', text: ' セッションが ' },
      { type: 'code', text: 'orders' },
      { type: 'text', text: ' を保持' },
    ]);
  });

  it('keeps an unmatched backtick as literal text', () => {
    expect(splitInlineCode('a `b c')).toEqual([{ type: 'text', text: 'a `b c' }]);
  });

  it('keeps empty pairs literal and returns nothing for empty input', () => {
    expect(splitInlineCode('x `` y')).toEqual([{ type: 'text', text: 'x `` y' }]);
    expect(splitInlineCode('')).toEqual([]);
  });

  it('round-trips the visible text', () => {
    const text = 'H5 holds `orders` locks (see `pg_locks`).';
    const joined = splitInlineCode(text)
      .map((t) => (t.type === 'code' ? `\`${t.text}\`` : t.text))
      .join('');
    expect(joined).toBe(text);
  });
});

describe('computePopoverPosition', () => {
  const viewport = { width: 1440, height: 900 };
  const size = { width: 288, height: 160 };
  // An inline H5 tag in the middle of the side panel, which spans x = 1060..1440.
  const anchor = { left: 1200, top: 300, right: 1220, bottom: 318, width: 20, height: 18 };
  const panel = { left: 1060, right: 1440 };

  it('places a left popover next to the anchor without a boundary', () => {
    const pos = computePopoverPosition(anchor, size, viewport, 'left');
    expect(pos.side).toBe('left');
    expect(pos.x).toBe(1200 - 8 - 288);
    // That overlaps the panel, which is the bug the boundary fixes.
    expect(pos.x + size.width).toBeGreaterThan(panel.left);
  });

  it('floats outside the container boundary, vertically centered on the anchor', () => {
    const pos = computePopoverPosition(anchor, size, viewport, 'left', panel);
    expect(pos.side).toBe('left');
    expect(pos.x).toBe(1060 - 12 - 288);
    expect(pos.x + size.width).toBeLessThan(panel.left);
    expect(pos.y).toBe(300 + 9 - 80);
  });

  it('clamps the vertical position into the viewport', () => {
    const low = { ...anchor, top: 880, bottom: 898 };
    const pos = computePopoverPosition(low, size, viewport, 'left', panel);
    expect(pos.y).toBe(900 - 8 - 160);
  });

  it('falls back to another side when the viewport is too narrow', () => {
    const narrow = { width: 400, height: 900 };
    const pos = computePopoverPosition(
      { left: 100, top: 300, right: 120, bottom: 318, width: 20, height: 18 },
      size,
      narrow,
      'left',
      { left: 0, right: 400 },
    );
    expect(pos.side).toBe('bottom');
    expect(pos.x).toBeGreaterThanOrEqual(8);
    expect(pos.x + size.width).toBeLessThanOrEqual(400 - 8);
  });

  it('places a canvas preview to the right of the card', () => {
    const card = { left: 300, top: 200, right: 560, bottom: 300, width: 260, height: 100 };
    const pos = computePopoverPosition(card, size, viewport, 'right');
    expect(pos.side).toBe('right');
    expect(pos.x).toBe(560 + 8);
    expect(pos.y).toBe(250 - 80);
  });

  it('flips a canvas preview left when the space up to the side panel is too narrow', () => {
    // The caller passes the side panel's left edge (1060) as the usable width.
    const card = { left: 700, top: 200, right: 960, bottom: 300, width: 260, height: 100 };
    const pos = computePopoverPosition(card, size, { width: 1060, height: 900 }, 'right');
    expect(pos.side).toBe('left');
    expect(pos.x + size.width).toBeLessThanOrEqual(700);
  });
});
