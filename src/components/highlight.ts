/**
 * A small regex tokenizer for fenced code blocks. It only colors comments,
 * strings, numbers, keywords and keys; it does not parse. Unknown languages
 * return `null` so the caller renders plain text.
 */

export type TokenType = 'comment' | 'string' | 'number' | 'keyword' | 'property' | 'error' | 'warn';

export interface Token {
  /** `null` for plain text. */
  type: TokenType | null;
  text: string;
}

type Rule = [TokenType | 'word', RegExp];

interface Grammar {
  rules: Rule[];
  keywords?: Set<string>;
  caseInsensitive?: boolean;
}

const words = (list: string) => new Set(list.split(/\s+/));

const LINE_COMMENT = /\/\/[^\n]*/;
const HASH_COMMENT = /#[^\n]*/;
const BLOCK_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/;
const DQ_STRING = /"(?:\\.|[^"\\\n])*"?/;
const SQ_STRING = /'(?:\\.|[^'\\\n])*'?/;
const NUMBER = /\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/;
const WORD = /[A-Za-z_$][\w$]*/;

const JS_KEYWORDS = words(
  'as async await break case catch class const continue default delete do else enum export extends false finally for from function if implements import in instanceof interface let new null of private protected public readonly return satisfies static super switch this throw true try type typeof undefined var void while yield',
);

const GRAMMARS: Record<string, Grammar> = {
  js: {
    rules: [['comment', LINE_COMMENT], ['comment', BLOCK_COMMENT], ['string', DQ_STRING], ['string', SQ_STRING], ['string', /`(?:\\.|[^`\\])*`?/], ['number', NUMBER], ['word', WORD]],
    keywords: JS_KEYWORDS,
  },
  go: {
    rules: [['comment', LINE_COMMENT], ['comment', BLOCK_COMMENT], ['string', DQ_STRING], ['string', /`[^`]*`?/], ['string', SQ_STRING], ['number', NUMBER], ['word', WORD]],
    keywords: words(
      'break case chan const continue default defer else fallthrough false for func go goto if import interface iota map nil package range return select struct switch true type var',
    ),
  },
  python: {
    rules: [['comment', HASH_COMMENT], ['string', /"""[\s\S]*?(?:"""|$)/], ['string', /'''[\s\S]*?(?:'''|$)/], ['string', DQ_STRING], ['string', SQ_STRING], ['number', NUMBER], ['word', WORD]],
    keywords: words(
      'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
    ),
  },
  bash: {
    rules: [['comment', /(?<![\w$])#[^\n]*/], ['string', DQ_STRING], ['string', /'[^']*'?/], ['property', /\$\{[^}\n]*\}?|\$[\w@?#*!$-]/], ['number', NUMBER], ['word', /[A-Za-z_][\w-]*/]],
    keywords: words('case do done elif else esac export fi for function if in local return then until while'),
  },
  yaml: {
    rules: [['comment', /(?<!\S)#[^\n]*/], ['property', /[\w.-]+(?=:(?:\s|$))/], ['string', DQ_STRING], ['string', SQ_STRING], ['number', NUMBER], ['word', WORD]],
    keywords: words('true false null yes no on off'),
  },
  json: {
    rules: [['property', /"(?:\\.|[^"\\\n])*"(?=\s*:)/], ['string', DQ_STRING], ['number', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['word', WORD]],
    keywords: words('true false null'),
  },
  css: {
    // ponytail: a property is a name followed by `:` and a value ending in `;`, so the last declaration without `;` stays plain.
    rules: [['comment', BLOCK_COMMENT], ['string', DQ_STRING], ['string', SQ_STRING], ['property', /--?[\w-]+(?=\s*:[^;{}]*;)|[a-z-]+(?=\s*:[^;{}]*;)/], ['keyword', /@[\w-]+|!important/], ['number', /#[\da-fA-F]{3,8}\b|-?\d*\.?\d+(?:%|[a-z]+)?/], ['word', /[A-Za-z_-][\w-]*/]],
  },
  sql: {
    rules: [['comment', /--[^\n]*/], ['comment', BLOCK_COMMENT], ['string', /'(?:''|[^'])*'?/], ['property', /"[^"\n]*"?/], ['number', NUMBER], ['word', WORD]],
    keywords: words(
      'add all alter and as asc between by case cast count create delete desc distinct drop else end exists false from full group having in index inner insert interval into is join key left like limit not null offset on or order outer over partition primary right select set table then true union update using values when where with',
    ),
    caseInsensitive: true,
  },
  promql: {
    rules: [['comment', HASH_COMMENT], ['string', DQ_STRING], ['string', SQ_STRING], ['string', /`[^`]*`?/], ['number', /\b\d+(?:ms|[smhdwy])(?:\d+(?:ms|[smhdwy]))*\b/], ['number', NUMBER], ['property', /[A-Za-z_]\w*(?=\s*(?:=~|!~|!=|=)(?!=))/], ['word', /[A-Za-z_:][\w:]*/]],
    keywords: words(
      'and or unless by without on ignoring group_left group_right offset bool sum min max avg group stddev stdvar count count_values bottomk topk quantile rate irate increase delta idelta deriv predict_linear histogram_quantile abs absent absent_over_time ceil floor round clamp clamp_min clamp_max label_replace label_join sort sort_desc time vector scalar avg_over_time min_over_time max_over_time sum_over_time count_over_time quantile_over_time last_over_time resets changes',
    ),
  },
  log: {
    rules: [
      ['number', /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?|\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b/],
      ['error', /\b(?:ERROR|ERR|FATAL|PANIC|CRITICAL|error|fatal|panic)\b/],
      ['warn', /\b(?:WARN|WARNING|warn|warning)\b/],
      ['keyword', /\b(?:INFO|DEBUG|TRACE|info|debug|trace)\b/],
      ['property', /[\w.-]+(?==)/],
      ['string', DQ_STRING],
      ['number', NUMBER],
      ['word', WORD],
    ],
  },
};

const ALIASES: Record<string, string> = {
  ts: 'js', tsx: 'js', typescript: 'js', js: 'js', jsx: 'js', javascript: 'js', mjs: 'js', cjs: 'js',
  go: 'go', golang: 'go',
  py: 'python', python: 'python',
  sh: 'bash', bash: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  yaml: 'yaml', yml: 'yaml',
  json: 'json', jsonc: 'json',
  css: 'css',
  sql: 'sql',
  promql: 'promql',
  log: 'log', logs: 'log',
};

const grammarFor = (lang: string): Grammar | undefined => GRAMMARS[ALIASES[lang.toLowerCase()] ?? ''];

export const canHighlight = (lang: string): boolean => grammarFor(lang) !== undefined;

/** Splits `text` into colored tokens, or returns `null` when `lang` is not supported. */
export function tokenize(text: string, lang: string): Token[] | null {
  const grammar = grammarFor(lang);
  if (!grammar) return null;
  const rules = grammar.rules.map(([type, re]) => [type, new RegExp(re.source, 'y')] as const);
  const tokens: Token[] = [];
  const push = (type: TokenType | null, value: string) => {
    const last = tokens[tokens.length - 1];
    if (last && last.type === type) last.text += value;
    else tokens.push({ type, text: value });
  };
  let pos = 0;
  outer: while (pos < text.length) {
    for (const [type, re] of rules) {
      re.lastIndex = pos;
      const m = re.exec(text);
      if (!m || m[0] === '') continue;
      const value = m[0];
      if (type === 'word') {
        const key = grammar.caseInsensitive ? value.toLowerCase() : value;
        push(grammar.keywords?.has(key) ? 'keyword' : null, value);
      } else {
        push(type, value);
      }
      pos += value.length;
      continue outer;
    }
    push(null, text.charAt(pos));
    pos += 1;
  }
  return tokens;
}
