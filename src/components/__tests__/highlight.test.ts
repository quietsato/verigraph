import { describe, expect, it } from 'vitest';
import { canHighlight, tokenize, type Token, type TokenType } from '../highlight.ts';
import { CODE_HIGHLIGHT_KEY, loadCodeHighlight, saveCodeHighlight, type PrefsStorage } from '../../layout/panelPrefs.ts';

const of = (tokens: Token[] | null, type: TokenType) => (tokens ?? []).filter((t) => t.type === type).map((t) => t.text);

describe('tokenize', () => {
  it('round-trips the text exactly for every language', () => {
    const samples: [string, string][] = [
      ['tsx', 'const a = `x ${b}`; // note\n<div className="c">{1.5e3}</div>'],
      ['promql', 'sum by (le) (rate(x{job="api"}[5m]))'],
      ['sql', "SELECT 'it''s' FROM t -- c"],
      ['json', '{"a": [1, -2.5, true, null], "b": "😀"}'],
      ['log', '2026-12-05T10:15:02Z ERROR boom status=503'],
      ['css', '.a:hover { color: #fff; margin: -0.5rem }'],
      ['bash', 'echo "$HOME" # done'],
      ['yaml', 'key: value # c\nlist: [1, 2]'],
      ['go', 'func main() { fmt.Println(`raw`) }'],
      ['python', 'def f(x):\n    return """doc""" if x else None'],
    ];
    for (const [lang, text] of samples) {
      expect(tokenize(text, lang)!.map((t) => t.text).join('')).toBe(text);
    }
  });

  it('returns null for unknown languages so they render plain', () => {
    expect(tokenize('anything', 'brainfuck')).toBeNull();
    expect(tokenize('anything', '')).toBeNull();
    expect(canHighlight('TSX')).toBe(true);
    expect(canHighlight('text')).toBe(false);
  });

  it('colors promql functions, label keys, strings and durations', () => {
    const tokens = tokenize('histogram_quantile(0.99, sum by (le) (rate(req_bucket{job="api", code!~"5.."}[5m])))', 'promql');
    expect(of(tokens, 'keyword')).toEqual(['histogram_quantile', 'sum', 'by', 'rate']);
    expect(of(tokens, 'property')).toEqual(['job', 'code']);
    expect(of(tokens, 'string')).toEqual(['"api"', '"5.."']);
    expect(of(tokens, 'number')).toEqual(['0.99', '5m']);
  });

  it('matches SQL keywords case-insensitively and keeps comments whole', () => {
    const tokens = tokenize("select id FROM t WHERE s = 'x' -- trailing", 'sql');
    expect(of(tokens, 'keyword')).toEqual(['select', 'FROM', 'WHERE']);
    expect(of(tokens, 'string')).toEqual(["'x'"]);
    expect(of(tokens, 'comment')).toEqual(['-- trailing']);
  });

  it('tells JSON keys from string values', () => {
    const tokens = tokenize('{"status": "error", "ok": false}', 'json');
    expect(of(tokens, 'property')).toEqual(['"status"', '"ok"']);
    expect(of(tokens, 'string')).toEqual(['"error"']);
    expect(of(tokens, 'keyword')).toEqual(['false']);
  });

  it('marks log levels and timestamps', () => {
    const tokens = tokenize('2026-12-05T10:15:02.123Z ERROR x\n10:00:01 WARN y INFO z', 'log');
    expect(of(tokens, 'error')).toEqual(['ERROR']);
    expect(of(tokens, 'warn')).toEqual(['WARN']);
    expect(of(tokens, 'number')).toEqual(['2026-12-05T10:15:02.123Z', '10:00:01']);
  });

  it('does not color keywords inside identifiers', () => {
    expect(of(tokenize('const constant = iffy;', 'ts'), 'keyword')).toEqual(['const']);
  });
});

describe('code highlight preference', () => {
  it('defaults to on and round-trips', () => {
    const data: Record<string, string> = {};
    const storage: PrefsStorage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
    expect(CODE_HIGHLIGHT_KEY).toBe('verigraph.codeHighlight');
    expect(loadCodeHighlight(storage)).toBe(true);
    expect(saveCodeHighlight(false, storage)).toBe(true);
    expect(loadCodeHighlight(storage)).toBe(false);
    expect(loadCodeHighlight(undefined)).toBe(true);
  });
});
