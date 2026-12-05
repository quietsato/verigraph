#!/usr/bin/env node
// Verigraph CLI: records an investigation in a running Verigraph via /api/graph/*
// (or /api/projects/:pid/investigations/:iid/graph/* when a target is given).
// Zero dependencies; Node 20+. Run `node scripts/verigraph-cli.mjs --help`.

import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

const HELP = `Usage: verigraph-cli <command> [options]

Workspace commands:
  projects                              List projects and their investigations
  create-project --name N [--id checkout] [--description ..]
  investigations [--project P]          List investigations of a project (all projects if omitted)
  create-investigation --title T --project P [--id inc-42]

Graph commands (target the investigation given by --project and --investigation,
or the default investigation when neither is set):
  get                                   Print the current graph
  reset          [--force]              Clear the graph. Refused while other sessions are active
                                        unless --force (only with the owner's consent).
  add-objective  --title T [--id O1] [--done-when ..] [--constraint ..]...
                 [--summary ..] [--detail ..] [--ref ..]...
                 (the goal of the investigation; --constraint repeats, one condition each)
  add-symptom    --title T [--id S1] [--severity low|medium|high|critical]
                 [--source ..] [--summary ..] [--detail ..] [--ref ..]...
  add-hypothesis --title T [--id H1] [--status pending|investigating|validated|invalidated|inconclusive]
                 [--summary ..] [--detail ..] [--ref ..]...
                 [--risk]   (frames an adverse risk, e.g. a PR review or security concern:
                             shown as RISK, red once validated)
                 [--from S1:suggests,H1:derives]   (relation defaults: O*/S* -> suggests, H* -> derives)
  add-evidence   --title T [--id E1] [--source ..] [--summary ..] [--detail ..]
                 [--supports H1,H5,A1] [--refutes H2] [--ref ..]...
  add-conclusion --title T [--id C1] [--summary ..] [--detail ..] [--ref ..]...
                 [--polarity positive|negative]   (negative renders the conclusion in red;
                                                   default positive)
                 [--from H5:root cause,H1]   (each hypothesis --concludes--> the conclusion;
                                              the optional text after ":" is the edge label)
                 Alias: conclusion
  add-next-action --title T [--id A1] [--status pending|in_progress|finished|obsolete]
                 [--summary ..] [--detail ..] [--ref ..]...
                 [--from C1:fix PR,H3]   (each conclusion or hypothesis --proposes--> the next action;
                                          the optional text after ":" is the edge label)
                 Aliases: next-action, action
  set-status     --id H1 --status validated [--summary ..] [--detail ..] [--ref ..]... [--expected-version N]
  update-node    --id H1 [--title ..] [--summary ..] [--detail ..]
                 [--severity ..] [--source ..] [--polarity positive|negative] [--ref ..]...
                 [--status pending|in_progress|finished|obsolete]   (next actions only)
                 [--risk | --no-risk]   (hypotheses only: mark or unmark as a RISK)
                 [--done-when ..] [--constraint ..]...   (objectives only; constraints replace the list)
                 [--expected-version N]
  link           --source S1 --target H1 [--relation suggests|derives|supports|refutes|concludes|proposes]
                 [--label ..] [--edge-id ..] [--expected-version N]
                 (--from / --to are aliases of --source / --target. Without --relation it is
                 inferred from the ids: O*/S* -> H* suggests, H* -> H* derives, H* -> C* concludes,
                 C* -> A* and H* -> A* proposes)
  unlink         --id <edgeId> [--expected-version N]
  clear-stale    --id <nodeId> [--expected-version N]
                 Acknowledge that a stale node still holds after an upstream premise change.
  request-human  --id <nodeId> --ask <markdown> [--option <choice>]... [--expected-version N]
                 Flag a node as waiting for a human (on-device check, decision, approval).
                 The status stays as is; the UI lists it under "Waiting on you". --option
                 offers choices as buttons. The human's answer shows up in "get" under
                 awaitingHumanNodes[].response; act on it, then run resolve-human.
  resolve-human  --id <nodeId> [--expected-version N]
                 Clear the flag once the human has acted.
  resolve-agent  --id <nodeId> [--expected-version N]
                 Clear a request the user made in the UI (awaitingAgentNodes in "get")
                 once you have acted on it.
  wait-on        --id <nodeId> --target <project>/<investigation>[/<nodeId>] --reason <markdown>
                 Mark a node as waiting on another investigation or a node in one, e.g.
                 when the user answers "wait for X". Once the target settles, the server
                 turns the wait into a request for you (awaitingAgentNodes in "get").
  cancel-wait    --id <nodeId> [--expected-version N]
                 Drop a wait that is no longer needed.
  resolve-memo   --id <memoId> [--nodes H5,E7] [--note ..] [--expected-version N]
                 Archive a memo the user wrote in the UI (memos in "get") once you have
                 turned it into nodes: --nodes lists the nodes you added or updated from it,
                 and the memo stays attached to them.
                 Without --nodes, --note must say why it needs no node.

  Premise changes: update-node, set-status, add-evidence on a settled hypothesis, link and
  unlink mark dependent downstream nodes stale and print them as "staleNodes" with "guidance".
  Review each in order: revise it with update-node / set-status, or run clear-stale if it still
  holds unchanged. "get" lists every node still awaiting review.

  Omit --id on add-* when other sessions share the investigation; the server assigns
  collision-free ids. --expected-version N rejects the write with VERSION_CONFLICT when
  the graph version is no longer N (read it with "get").

Image commands:
  upload-image <file> [--alt ..]        Upload a PNG/JPEG/WebP/GIF (max 10 MB) and print { url, markdown }.
                                        Paste the markdown into --detail to show the image.

Verification details:
  --detail <markdown>  Markdown shown in the node's "Verification details" section: fenced code
                       blocks for queries and logs (\`\`\`promql, \`\`\`sql, \`\`\`log), tables, and
                       images as ![alt](url) (use upload-image for local screenshots). For multi-line
                       Markdown use --json '{"detail":"..."}' or --json @file.json.

References (primary sources: docs, dashboards, PRs, commits, runbooks, status pages):
  --ref "Title=https://..."   Repeatable. Attaches a cited source to the node. On set-status and
                              update-node the list replaces the existing references, so pass every
                              source to keep.

Global options:
  --project <id>         Project to target (default: $VERIGRAPH_PROJECT)
  --investigation <id>   Investigation to target (default: $VERIGRAPH_INVESTIGATION)
  --session <id>         Session id writes are attributed to (default: $VERIGRAPH_SESSION)
  --actor <label>        Human-readable session label (default: $VERIGRAPH_ACTOR)
  --json '<payload>'     JSON request body merged under the flags (use --json - to read stdin,
                         --json @file.json to read a file). Handy for multi-line detail.
  --url <base>           Verigraph base URL (default: $VERIGRAPH_URL or http://127.0.0.1:5173)
  -h, --help             Show this help

Examples:
  verigraph-cli add-symptom --title "p99 latency 4s on /checkout" --severity high
  verigraph-cli add-hypothesis --title "DB connection pool exhausted" --from S1:suggests,S2:suggests
  verigraph-cli add-evidence --title "pool wait histogram" --supports H1 --refutes H2 \\
    --ref "HikariCP: pool sizing=https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing"
  verigraph-cli set-status --id H1 --status validated --summary "Pool saturated during every spike"
  verigraph-cli add-conclusion --title "Move payment retry outside the DB transaction" \\
    --from "H5:root cause,H1:mechanism" --summary "H5 pins connections during retries; fix: ..."
  verigraph-cli add-hypothesis --title "PR leaks the session token into logs" --risk --from S1
  verigraph-cli add-conclusion --title "Block merge: critical vulnerability confirmed" --from H2 --polarity negative
  verigraph-cli link --from H1 --to C1
  verigraph-cli add-next-action --title "Ship fix PR: move capture retry outside the transaction" \\
    --from "C1:fix PR" --summary "Implements C1: ..."
  verigraph-cli create-project --name "Checkout" --id checkout
  verigraph-cli create-investigation --project checkout --title "p99 regression" --id inc-42
  verigraph-cli --project checkout --investigation inc-42 --actor claude-db add-symptom --title "p99 4s"
  echo '{"detail":"\`\`\`sql\\nSELECT ...\\n\`\`\`"}' | verigraph-cli update-node --id H1 --json -
  verigraph-cli upload-image ./p99.png --alt "p99 latency during the incident"
`;

const COMMANDS = {
  projects: { api: 'workspace', flags: [], method: 'GET', path: () => '/api/projects' },
  'create-project': { api: 'workspace', flags: ['name', 'id', 'description'], method: 'POST', path: () => '/api/projects' },
  investigations: {
    api: 'workspace',
    flags: [],
    method: 'GET',
    path: (_b, t) => (t.project ? `/api/projects/${encodeURIComponent(t.project)}/investigations` : '/api/projects'),
  },
  'create-investigation': {
    api: 'workspace',
    flags: ['title', 'id'],
    method: 'POST',
    path: (_b, t) => {
      if (!t.project) throw new UsageError('--project (or VERIGRAPH_PROJECT) is required');
      return `/api/projects/${encodeURIComponent(t.project)}/investigations`;
    },
  },
  get: { flags: [], method: 'GET', path: () => '' },
  reset: { flags: ['force'], method: 'POST', path: () => '/reset' },
  'add-objective': {
    flags: ['id', 'title', 'done-when', 'constraint', 'summary', 'detail', 'ref'],
    method: 'POST',
    path: () => '/objectives',
  },
  'add-symptom': {
    flags: ['id', 'title', 'severity', 'source', 'summary', 'detail', 'ref'],
    method: 'POST',
    path: () => '/symptoms',
  },
  'add-hypothesis': {
    flags: ['id', 'title', 'status', 'risk', 'summary', 'detail', 'from', 'ref'],
    method: 'POST',
    path: () => '/hypotheses',
  },
  'add-evidence': {
    flags: ['id', 'title', 'source', 'summary', 'detail', 'supports', 'refutes', 'ref'],
    method: 'POST',
    path: () => '/evidence',
  },
  'add-conclusion': {
    flags: ['id', 'title', 'summary', 'detail', 'from', 'ref', 'polarity'],
    method: 'POST',
    path: () => '/conclusions',
  },
  'add-next-action': {
    flags: ['id', 'title', 'status', 'summary', 'detail', 'from', 'ref'],
    method: 'POST',
    path: () => '/next-actions',
  },
  'set-status': {
    flags: ['id', 'status', 'summary', 'detail', 'ref', 'expected-version'],
    method: 'PATCH',
    path: (b) => `/hypotheses/${encodeURIComponent(take(b, 'id'))}/status`,
  },
  'update-node': {
    flags: ['id', 'title', 'summary', 'detail', 'done-when', 'constraint', 'risk', 'no-risk', 'severity', 'source', 'polarity', 'status', 'ref', 'expected-version'],
    method: 'PATCH',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}`,
  },
  'upload-image': { api: 'asset', flags: ['alt'], method: 'POST', path: () => '/api/assets', positional: 'file' },
  link: {
    flags: ['source', 'target', 'from', 'to', 'relation', 'label', 'edge-id', 'expected-version'],
    method: 'POST',
    path: () => '/edges',
  },
  unlink: {
    flags: ['id', 'expected-version'],
    method: 'DELETE',
    path: (b) => {
      const edge = `/edges/${encodeURIComponent(take(b, 'id'))}`;
      const guard = b.expectedVersion;
      delete b.expectedVersion;
      return guard === undefined ? edge : `${edge}?expectedVersion=${encodeURIComponent(guard)}`;
    },
  },
  'clear-stale': {
    flags: ['id', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/clear-stale`,
  },
  'request-human': {
    flags: ['id', 'ask', 'option', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/request-human`,
  },
  'resolve-human': {
    flags: ['id', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/resolve-human`,
  },
  'resolve-agent': {
    flags: ['id', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/resolve-agent`,
  },
  'wait-on': {
    flags: ['id', 'target', 'reason', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/wait-on`,
  },
  'cancel-wait': {
    flags: ['id', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/cancel-wait`,
  },
  'resolve-memo': {
    flags: ['id', 'nodes', 'note', 'expected-version'],
    method: 'POST',
    path: (b) => {
      b.nodeIds ??= [];
      return `/memos/${encodeURIComponent(take(b, 'id'))}/resolve`;
    },
  },
};

/** Alternative command names. */
const ALIASES = { conclusion: 'add-conclusion', 'next-action': 'add-next-action', action: 'add-next-action' };

/** Flags that may be given more than once; their values are collected into an array. */
const REPEATABLE = new Set(['ref', 'option', 'constraint']);
/** Flags that take no value. */
const BOOLEAN = new Set(['force', 'risk', 'no-risk']);
/** Flags accepted by every command; they select the target, not the body. */
const GLOBAL = new Set(['json', 'url', 'project', 'investigation', 'session', 'actor']);

class UsageError extends Error {}

/** Removes and returns a required body field (used for path params). */
function take(body, key) {
  const value = body[key];
  if (typeof value !== 'string' || !value) throw new UsageError(`--${key} is required`);
  delete body[key];
  return value;
}

function parseArgs(argv) {
  // Options may come before or after the command: `verigraph-cli --project p get`.
  let command;
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      if (command === undefined) command = arg;
      else positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
    if (BOOLEAN.has(name) && eq < 0) {
      flags[name] = true;
      continue;
    }
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined) throw new UsageError(`--${name} needs a value`);
    if (REPEATABLE.has(name)) flags[name] = [...(flags[name] ?? []), value];
    else flags[name] = value;
  }
  return { command, positionals, flags };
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
    const relation = explicit || (/^[OS]/i.test(fromNodeId) ? 'suggests' : /^H/i.test(fromNodeId) ? 'derives' : '');
    if (!relation) throw new UsageError(`--from ${entry}: add ":suggests" or ":derives"`);
    return { fromNodeId, relation };
  });
}

/**
 * `H5:root cause,H1` -> conclusion links, `C1:fix PR,H3` -> next action links;
 * the text after the first `:` is the edge label.
 */
function parseLabeledFrom(value, expected) {
  return splitList(value).map((entry) => {
    const sep = entry.indexOf(':');
    const fromNodeId = (sep < 0 ? entry : entry.slice(0, sep)).trim();
    const label = sep < 0 ? '' : entry.slice(sep + 1).trim();
    if (!fromNodeId) throw new UsageError(`--from ${entry}: expected ${expected}`);
    return label ? { fromNodeId, label } : { fromNodeId };
  });
}

/** Relation implied by the id prefixes of a link, or undefined when ambiguous (e.g. evidence). */
function inferRelation(source, target) {
  const kind = (id) => (typeof id === 'string' ? (/^([OSHECA])\d/i.exec(id)?.[1].toUpperCase() ?? '') : '');
  return { 'O>H': 'suggests', 'S>H': 'suggests', 'H>H': 'derives', 'H>C': 'concludes', 'C>A': 'proposes', 'H>A': 'proposes' }[
    `${kind(source)}>${kind(target)}`
  ];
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
    if (GLOBAL.has(name)) continue;
    if (!spec.flags.includes(name)) throw new UsageError(`Unknown option --${name} for ${command}`);
    if (name === 'expected-version') {
      const n = toNumber(name, value);
      if (!Number.isInteger(n) || n < 0) throw new UsageError('--expected-version must be a non-negative integer');
      body.expectedVersion = n;
    } else if (name === 'polarity') {
      if (value !== 'positive' && value !== 'negative') throw new UsageError('--polarity must be positive or negative');
      body.polarity = value;
    } else if (name === 'force') body.force = value === true || value === 'true';
    else if (name === 'risk' || name === 'no-risk') {
      if (flags.risk !== undefined && flags['no-risk'] !== undefined) throw new UsageError('--risk and --no-risk cannot be combined');
      const enabled = value === true || value === 'true';
      body.risk = name === 'risk' ? enabled : !enabled;
    }
    else if (command === 'link' && (name === 'from' || name === 'to')) body[name === 'from' ? 'source' : 'target'] = value;
    else if (name === 'from') {
      const links =
        command === 'add-conclusion'
          ? parseLabeledFrom(value, 'a hypothesis id such as H5')
          : command === 'add-next-action'
            ? parseLabeledFrom(value, 'a conclusion or hypothesis id such as C1')
            : parseFrom(value);
      body.links = [...(body.links ?? []), ...links];
    }
    else if (name === 'ref') body.references = [...(body.references ?? []), ...value.map(parseRef)];
    else if (name === 'constraint') body.constraints = [...(body.constraints ?? []), ...value];
    else if (name === 'done-when') body.doneWhen = value;
    else if (name === 'option') body.options = [...(body.options ?? []), ...value];
    else if (name === 'supports' || name === 'refutes') {
      body.evaluations = [...(body.evaluations ?? []), ...splitList(value).map((targetId) => ({ targetId, relation: name }))];
    } else if (name === 'nodes') body.nodeIds = splitList(value);
    else if (name === 'edge-id') body.id = value;
    else body[name] = value;
  }
  if (command === 'link' && body.relation === undefined) {
    const relation = inferRelation(body.source, body.target);
    if (!relation) throw new UsageError('--relation is required unless it can be inferred (O*/S* -> H*, H* -> H*, H* -> C*, C* -> A*, H* -> A*)');
    body.relation = relation;
  }
  return body;
}

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Reads the image given to `upload-image`; the MIME type comes from the extension. */
function readImageUpload(file, flags) {
  if (!file) throw new UsageError('upload-image needs a file path');
  for (const name of Object.keys(flags)) {
    if (!GLOBAL.has(name) && name !== 'alt') throw new UsageError(`Unknown option --${name} for upload-image`);
  }
  const mimeType = IMAGE_TYPES[extname(file).toLowerCase()];
  if (!mimeType) throw new UsageError(`${file}: only .png, .jpg, .jpeg, .webp and .gif images are supported`);
  let data;
  try {
    data = readFileSync(file);
  } catch (error) {
    throw new UsageError(`Cannot read ${file}: ${error.message}`);
  }
  if (data.length > MAX_IMAGE_BYTES) throw new UsageError(`${file} is larger than 10 MB`);
  const alt = typeof flags.alt === 'string' ? flags.alt : undefined;
  return { data, mimeType, alt };
}

function flagOrEnv(flags, name, envName) {
  const value = flags[name] ?? process.env[envName];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const headerSafe = (value) => (/^[\x20-\x7E]*$/.test(value) ? value : encodeURIComponent(value));

/** `/api/graph`, or the scoped graph API when a project and investigation are selected. */
function graphBase(target) {
  if (!target.project && !target.investigation) return '/api/graph';
  if (!target.project || !target.investigation) {
    throw new UsageError(
      'Graph commands need both --project and --investigation (or VERIGRAPH_PROJECT and VERIGRAPH_INVESTIGATION), or neither for the default investigation',
    );
  }
  return `/api/projects/${encodeURIComponent(target.project)}/investigations/${encodeURIComponent(target.investigation)}/graph`;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const { positionals, flags } = parsed;
  const command = Object.hasOwn(ALIASES, parsed.command ?? '') ? ALIASES[parsed.command] : parsed.command;
  if (!command || command === '-h' || command === '--help' || flags.help) {
    process.stdout.write(HELP);
    return;
  }
  if (!Object.hasOwn(COMMANDS, command)) throw new UsageError(`Unknown command: ${command}`);

  const spec = COMMANDS[command];
  const allowedPositionals = spec.positional ? 1 : 0;
  if (positionals.length > allowedPositionals) throw new UsageError(`Unexpected argument: ${positionals[allowedPositionals]}`);
  const target = {
    project: flagOrEnv(flags, 'project', 'VERIGRAPH_PROJECT'),
    investigation: flagOrEnv(flags, 'investigation', 'VERIGRAPH_INVESTIGATION'),
    session: flagOrEnv(flags, 'session', 'VERIGRAPH_SESSION'),
    actor: flagOrEnv(flags, 'actor', 'VERIGRAPH_ACTOR'),
  };
  const upload = spec.api === 'asset' ? readImageUpload(positionals[0], flags) : undefined;
  const body = upload ? {} : buildBody(command, flags);
  const path = upload
    ? `${spec.path()}${upload.alt ? `?alt=${encodeURIComponent(upload.alt)}` : ''}`
    : spec.api === 'workspace'
      ? spec.path(body, target)
      : `${graphBase(target)}${spec.path(body, target)}`;
  const explicitUrl = flags.url ?? process.env.VERIGRAPH_URL;
  const bases = explicitUrl ? [explicitUrl.replace(/\/+$/, '')] : ['http://127.0.0.1:5173', 'http://localhost:5173'];
  const hasBody = spec.method === 'POST' || spec.method === 'PATCH';
  const headers = upload ? { 'Content-Type': upload.mimeType } : hasBody ? { 'Content-Type': 'application/json' } : {};
  // Header values must be Latin-1; the server decodes percent-encoded labels.
  if (target.session) headers['X-Verigraph-Session'] = headerSafe(target.session);
  if (target.actor) headers['X-Verigraph-Actor'] = headerSafe(target.actor);

  let res;
  let lastError;
  for (const base of bases) {
    try {
      res = await fetch(`${base}${path}`, {
        method: spec.method,
        headers,
        body: upload ? upload.data : hasBody ? JSON.stringify(body) : undefined,
      });
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!res) {
    process.stderr.write(
      `Verigraph is not reachable at ${bases.join(' or ')} (${lastError?.cause?.code ?? lastError?.message}).\n` +
        'Start it with `npm start` (or set VERIGRAPH_URL).\n',
    );
    process.exitCode = 2;
    return;
  }

  const text = await res.text();
  let output = text;
  try {
    const parsed = JSON.parse(text);
    output = JSON.stringify(upload && res.ok ? { url: parsed.url, markdown: parsed.markdown } : parsed, null, 2);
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
