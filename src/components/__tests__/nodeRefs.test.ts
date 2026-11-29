import { describe, expect, it } from 'vitest';
import { splitInlineCode, tokenizeNodeRefs, type NodeRefToken } from '../nodeRefs';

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
