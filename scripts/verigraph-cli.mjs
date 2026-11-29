#!/usr/bin/env node
// Verigraph CLI: records an investigation in a running Verigraph via /api/graph/*.
// Zero dependencies; Node 20+. Run `node scripts/verigraph-cli.mjs --help`.

import { readFileSync } from 'node:fs';

const HELP = `Usage: verigraph-cli <command> [options]

Commands:
  get                                   Print the current graph
  reset                                 Clear the graph
  add-symptom    --title T [--id S1] [--severity low|medium|high|critical]
                 [--source ..] [--summary ..] [--query ..] [--snippet ..] [--ref ..]...
  add-hypothesis --title T [--id H1] [--status pending|investigating|validated|invalidated|inconclusive]
                 [--confidence 0..100] [--summary ..] [--query ..] [--snippet ..] [--ref ..]...
                 [--from S1:suggests,H1:derives]   (relation defaults: S* -> suggests, H* -> derives)
  add-evidence   --title T [--id E1] [--source ..] [--summary ..] [--query ..] [--snippet ..]
                 [--supports H1,H5] [--refutes H2] [--ref ..]...
  set-status     --id H1 --status validated [--confidence 92] [--summary ..] [--ref ..]...
  update-node    --id H1 [--title ..] [--summary ..] [--query ..] [--snippet ..]
                 [--confidence ..] [--severity ..] [--source ..] [--ref ..]...
  link           --source S1 --target H1 --relation suggests|derives|supports|refutes [--label ..] [--edge-id ..]
  unlink         --id <edgeId>

References (primary sources: docs, dashboards, PRs, commits, runbooks, status pages):
  --ref "Title=https://..."   Repeatable. Attaches a cited source to the node. On set-status and
                              update-node the list replaces the existing references, so pass every
                              source to keep. For faviconUrl use --json '{"references":[...]}'.

Global options:
  --json '<payload>'   JSON request body merged under the flags (use --json - to read stdin,
                       --json @file.json to read a file). Handy for multi-line query/snippet.
  --url <base>         Verigraph base URL (default: $VERIGRAPH_URL or http://127.0.0.1:5173)
  -h, --help           Show this help

Examples:
  verigraph-cli add-symptom --title "p99 latency 4s on /checkout" --severity high
  verigraph-cli add-hypothesis --title "DB connection pool exhausted" --from S1:suggests,S2:suggests
  verigraph-cli add-evidence --title "pool wait histogram" --supports H1 --refutes H2 \\
    --ref "HikariCP: pool sizing=https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing"
  verigraph-cli set-status --id H1 --status validated --confidence 92
  echo '{"query":"SELECT ...\\nFROM ..."}' | verigraph-cli update-node --id H1 --json -
`;

const COMMANDS = {
  get: { flags: [], method: 'GET', path: () => '' },
  reset: { flags: [], method: 'POST', path: () => '/reset' },
  'add-symptom': {
    flags: ['id', 'title', 'severity', 'source', 'summary', 'query', 'snippet', 'ref'],
    method: 'POST',
    path: () => '/symptoms',
  },
  'add-hypothesis': {
    flags: ['id', 'title', 'status', 'confidence', 'summary', 'query', 'snippet', 'from', 'ref'],
    method: 'POST',
    path: () => '/hypotheses',
  },
  'add-evidence': {
    flags: ['id', 'title', 'source', 'summary', 'query', 'snippet', 'supports', 'refutes', 'ref'],
    method: 'POST',
    path: () => '/evidence',
  },
  'set-status': {
    flags: ['id', 'status', 'confidence', 'summary', 'ref'],
    method: 'PATCH',
    path: (b) => `/hypotheses/${encodeURIComponent(take(b, 'id'))}/status`,
  },
  'update-node': {
    flags: ['id', 'title', 'summary', 'query', 'snippet', 'confidence', 'severity', 'source', 'ref'],
    method: 'PATCH',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}`,
  },
  link: { flags: ['source', 'target', 'relation', 'label', 'edge-id'], method: 'POST', path: () => '/edges' },
  unlink: { flags: ['id'], method: 'DELETE', path: (b) => `/edges/${encodeURIComponent(take(b, 'id'))}` },
};

/** Flags that may be given more than once; their values are collected into an array. */
const REPEATABLE = new Set(['ref']);

class UsageError extends Error {}

/** Removes and returns a required body field (used for path params). */
function take(body, key) {
  const value = body[key];
  if (typeof value !== 'string' || !value) throw new UsageError(`--${key} is required`);
  delete body[key];
  return value;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith('--')) throw new UsageError(`Unexpected argument: ${arg}`);
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
    const value = eq > 0 ? arg.slice(eq + 1) : rest[++i];
    if (value === undefined) throw new UsageError(`--${name} needs a value`);
    if (REPEATABLE.has(name)) flags[name] = [...(flags[name] ?? []), value];
    else flags[name] = value;
  }
  return { command, flags };
}

function readJsonOption(raw) {
  const text = raw === '-' ? readFileSync(0, 'utf8') : raw.startsWith('@') ? readFileSync(raw.slice(1), 'utf8') : raw;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`--json is not valid JSON: ${error.message}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new UsageError('--json must be a JSON object');
  return parsed;
}

function toNumber(name, value) {
  const n = Number(value);
  if (value === '' || !Number.isFinite(n)) throw new UsageError(`--${name} must be a number`);
  return n;
}

const splitList = (value) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function parseFrom(value) {
  return splitList(value).map((entry) => {
    const [fromNodeId, explicit] = entry.split(':');
    const relation = explicit || (/^S/i.test(fromNodeId) ? 'suggests' : /^H/i.test(fromNodeId) ? 'derives' : '');
    if (!relation) throw new UsageError(`--from ${entry}: add ":suggests" or ":derives"`);
    return { fromNodeId, relation };
  });
}

/** Parses `Title=https://...`; the title ends at the first `=` that starts an http(s) URL. */
function parseRef(value) {
  const match = /^(.*?)=(https?:\/\/\S+)$/.exec(value.trim());
  const title = match?.[1].trim();
  if (!match || !title) throw new UsageError(`--ref "${value}": expected "Title=https://..."`);
  return { title, url: match[2] };
}

function buildBody(command, flags) {
  const spec = COMMANDS[command];
  const body = flags.json !== undefined ? readJsonOption(flags.json) : {};
  for (const [name, value] of Object.entries(flags)) {
    if (name === 'json' || name === 'url') continue;
    if (!spec.flags.includes(name)) throw new UsageError(`Unknown option --${name} for ${command}`);
    if (name === 'confidence') body.confidence = toNumber(name, value);
    else if (name === 'from') body.links = [...(body.links ?? []), ...parseFrom(value)];
    else if (name === 'ref') body.references = [...(body.references ?? []), ...value.map(parseRef)];
    else if (name === 'supports' || name === 'refutes') {
      body.evaluations = [...(body.evaluations ?? []), ...splitList(value).map((hypothesisId) => ({ hypothesisId, relation: name }))];
    } else if (name === 'edge-id') body.id = value;
    else body[name] = value;
  }
  return body;
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (!command || command === '-h' || command === '--help' || flags.help) {
    process.stdout.write(HELP);
    return;
  }
  if (!Object.hasOwn(COMMANDS, command)) throw new UsageError(`Unknown command: ${command}`);

  const spec = COMMANDS[command];
  const body = buildBody(command, flags);
  const path = spec.path(body);
  const explicitUrl = flags.url ?? process.env.VERIGRAPH_URL;
  const bases = explicitUrl ? [explicitUrl.replace(/\/+$/, '')] : ['http://127.0.0.1:5173', 'http://localhost:5173'];
  const hasBody = spec.method === 'POST' || spec.method === 'PATCH';

  let res;
  let lastError;
  for (const base of bases) {
    try {
      res = await fetch(`${base}/api/graph${path}`, {
        method: spec.method,
        headers: hasBody ? { 'Content-Type': 'application/json' } : {},
        body: hasBody ? JSON.stringify(body) : undefined,
      });
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!res) {
    process.stderr.write(
      `Verigraph is not reachable at ${bases.join(' or ')} (${lastError?.cause?.code ?? lastError?.message}).\n` +
        'Start it with `npm run dev` (or set VERIGRAPH_URL).\n',
    );
    process.exitCode = 2;
    return;
  }

  const text = await res.text();
  let output = text;
  try {
    output = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // Not JSON; print as is.
  }
  if (res.ok) {
    process.stdout.write(`${output}\n`);
  } else {
    process.stderr.write(`HTTP ${res.status}\n${output}\n`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  if (error instanceof UsageError) {
    process.stderr.write(`${error.message}\nRun with --help for usage.\n`);
    process.exitCode = 64;
  } else {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  }
});
