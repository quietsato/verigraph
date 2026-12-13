#!/usr/bin/env node
// Verigraph CLI: records an investigation in a running Verigraph via /api/graph/*
// (or /api/projects/:pid/investigations/:iid/graph/* when a target is given).
// Zero dependencies; Node 20+. Run `node scripts/verigraph-cli.mjs --help`.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { serverUrl, unreachable } from './serverUrl.mjs';
import { collect, formatSummary } from './processUsage.mjs';

const HELP = `Usage: verigraph-cli <command> [options]

Workspace commands:
  projects                              List projects and their investigations
  create-project --name N [--id checkout] [--description ..]
  investigations [--project P]          List investigations of a project (all projects if omitted)
  search <query> [--project P] [--limit 20] [--fuzzy | --regex]
                                        Search titles, nodes, and memos across investigations
                                        (demo excluded). All words must match; quote a phrase
                                        as '"connection pool"'. Archived results appear last.
                                        --fuzzy tolerates typos in words of 5+ characters;
                                        --regex treats the query as one case-insensitive regex.
  create-investigation --title T --project P [--id inc-42]
  assign --project P --investigation I --assignee <conversation-id>
                                        Link a running herdr agent to an investigation

Graph commands (target the investigation given by --project and --investigation,
or the default investigation when neither is set):
  get                                   Print the current graph
  export-md [--full] [--no-mermaid] [--since N]  Export the investigation as structured Markdown (default: summary + Mermaid); --since N exports only what changed after graph version N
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
  add-decision   --title T --from C1,C2 --decider human|ai|unknown --summary WHY
                 --priority CRITERION --tradeoff COST [--delegation POLICY] [--replaces D1]
                 [--decider-name NAME] [--decided-at ISO_TIME]
                 [--alternatives TEXT] [--deferred TEXT] [--revisit TEXT]
                 Or --json @file.json with title, summary, priority, links and optional comparison.
                 In the decision summary, explain why the chosen benefit outweighed the cost
                 compared with the alternatives. For a review, describe the tradeoff and uncertainty.
                 comparison has phase (review|decided), question, criteria and options.
                 Each option may include summary (what it does) and references (list of {title, url}).
                 Each option has id, title, status, reason and assessments [{criterion,text,basis?}].
                 basis lists linked conclusion IDs. For review omit decider, deciderName, decidedAt,
                 delegation, tradeoff, alternatives and deferred. Use considering or recommended.
                 For decided include decider and tradeoff, with one selected and others rejected or deferred.
  add-next-action --title T [--id A1] [--status pending|in_progress|finished|obsolete]
                 [--summary ..] [--detail ..] [--ref ..]...
                 [--from C1:fix PR,H3]   (each decision, conclusion or hypothesis --proposes--> the next action;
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
  request-human  --id <nodeId> --ask <markdown> [--option <choice>]... [--multi] [--expected-version N]
                 Flag a node as waiting for a human (on-device check, decision, approval).
                 The status stays as is; the UI lists it under "Waiting on you". --option
                 offers choices as radio buttons; the answer's option holds the pick. Add
                 --multi when the user may pick several: read option for a single pick
                 and options for two or more.
                 The answer shows up in "get" under
                 awaitingHumanNodes[].response; act on it, then run resolve-human.
                 Keep --ask within 600 characters (just the question; put details in
                 a node and reference its ID).
  resolve-human  --id <nodeId> [--expected-version N]
                 Clear the flag once the human has acted.
  pr-gate        --id <nodeId> --commit <hash> --claims <json> [--expected-version N]
                 Report PR-gate checks for a commit before opening a pull request. --claims is
                 a JSON array with one entry per project check:
                 {"check":"tests","result":"pass","evidence":"E3"}, or for an optional check
                 that does not apply {"check":"demo","result":"na","reason":"...","files":["..."]}.
                 On decision "create", you may open the PR without asking the user; on "ask",
                 run request-human first. Report again after any new commit.
  proxy-answer   --id <nodeId> (--option <choice>... | --text <markdown>) --basis <id>[,<id>...]
                 --reason <text> [--expected-version N]
                 Answer an open question in the user's place when the user has delegated
                 decisions to you. Repeat --option only for a --multi question.
                 --basis lists the node IDs the answer rests on. Recorded
                 as your answer, not the user's. Rejected for the asking session.
  resolve-agent  --id <nodeId> [--nodes E1,E2] [--note text] [--expected-version N]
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

Wait commands:
  wait-turn      --watch <project>/<investigation>[,...]... [--since <ISO time>] [--timeout 30m]
                 Block until the turn goes to an agent in one of the watched investigations:
                 a human answered a request (awaitingHuman.response), asked for something
                 (awaitingAgent) or left an open memo, later than --since. Answers wait until
                 no request is still open. Prints one JSON line per turn,
                 {project, investigation, nodeId|memoId, kind: answered|requested|memo, at}, and exits 0.
                 Nodes already waiting are reported at once. Exits 124 on --timeout and 1 when
                 the server goes away. Run it in the background; re-arm with --since set to the
                 largest "at" printed. Reads only: it never counts as a session's activity.

Alert commands:
  alerts                                Print { notifications, speech } as set in Settings
  alerts --check notifications|speech   Exit 0 when that switch is on, 1 when it is off. Prints
                                        nothing. Exits 0 when the server is not reachable, so
                                        scripts keep working even when Verigraph is not running.
                                        Example: verigraph-cli alerts --check speech || exit 0

Resource commands:
  resources [--top 15] [--sort rss|cpu] One sample of CPU and memory (RSS). Prints three tables:
                                        - by kind: claude, antigravity, verigraph-mcp,
                                          verigraph-server, herdr, vitest, vite, other processes
                                          under an agent, and the rest of the system
                                        - by agent: each agent with all its descendants, sorted
                                          by --sort; --top sets how many agents to show
                                        - process trees whose parent exited and that still hold
                                          Verigraph, vite or vitest processes
                                        The agent table overlaps the kind table. CPU is percent of
                                        one core, so totals can exceed 100%. RSS counts shared pages
                                        in every process, so totals are approximate. Reads ps and,
                                        when available, \`herdr pane list\` for pane titles. Needs
                                        no server and stops nothing.

Image commands:
  upload-image <file> [--alt ..]        Upload a PNG/JPEG/WebP/GIF (max 10 MB) and print { url, markdown }.
                                        Paste the markdown into --detail to show the image.

Structure diff:
  structure-diff <base>...<head> [--project P] [--investigation I]
                                        Run inside any git repository. Compares the change with the
                                        built-in Projections extractors that apply to the changed files,
                                        need no setup and do not run the repository's code, uploads an
                                        image of each one that changed and prints Markdown for --detail.
                                        Prints nothing when the project has not turned structure diffs on
                                        in Settings, Projections is not installed or nothing changed.
                                        Each run is recorded for the KPIs.
                                        Check out <head> first: the extractors are chosen from the working tree.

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
  --url <base>           Verigraph base URL (default: $VERIGRAPH_URL, else the URL in $VERIGRAPH_DATA_DIR/server.json)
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
  verigraph-cli search '"connection pool"' --limit 5
  verigraph-cli search 'HTTP 50[23]' --regex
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
  search: {
    api: 'workspace',
    flags: ['limit', 'fuzzy', 'regex'],
    method: 'GET',
    positional: 'query',
    path: (b, t, [query]) => {
      if (!query?.trim()) throw new UsageError('search needs a query');
      const params = new URLSearchParams({ q: query });
      if (t.project) params.set('projectId', t.project);
      if (b.limit !== undefined) params.set('limit', String(b.limit));
      if (b.fuzzy && b.regex) throw new UsageError('--fuzzy and --regex cannot be combined');
      if (b.fuzzy || b.regex) params.set('mode', b.fuzzy ? 'fuzzy' : 'regex');
      return `/api/search?${params}`;
    },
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
  assign: {
    api: 'workspace',
    flags: ['assignee'],
    method: 'PATCH',
    path: (body, t) => {
      if (!t.project || !t.investigation || !body.assignee) throw new UsageError('assign requires --project, --investigation and --assignee');
      return `/api/projects/${encodeURIComponent(t.project)}/investigations/${encodeURIComponent(t.investigation)}`;
    },
  },
  get: { flags: [], method: 'GET', path: () => '' },
  'export-md': {
    flags: ['full', 'no-mermaid', 'since'],
    method: 'GET',
    path: (b) => {
      const params = new URLSearchParams();
      if (b.full) params.set('detail', 'full');
      if (b['no-mermaid']) params.set('mermaid', '0');
      if (b.since !== undefined) params.set('since', String(b.since));
      const qs = params.toString();
      return `/markdown${qs ? `?${qs}` : ''}`;
    },
  },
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
  'add-decision': {
    flags: ['id', 'title', 'summary', 'detail', 'from', 'ref', 'decider', 'priority', 'tradeoff', 'delegation',
      'alternatives', 'deferred', 'revisit', 'replaces', 'decider-name', 'decided-at', 'expected-version'],
    method: 'POST',
    path: () => '/decisions',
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
    flags: ['id', 'ask', 'option', 'multi', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/request-human`,
  },
  'pr-gate': {
    flags: ['id', 'commit', 'claims', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/pr-gate`,
  },
  'proxy-answer': {
    flags: ['id', 'option', 'text', 'basis', 'reason', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/proxy-answer`,
  },
  'resolve-human': {
    flags: ['id', 'expected-version'],
    method: 'POST',
    path: (b) => `/nodes/${encodeURIComponent(take(b, 'id'))}/resolve-human`,
  },
  'resolve-agent': {
    flags: ['id', 'nodes', 'note', 'expected-version'],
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
const REPEATABLE = new Set(['ref', 'option', 'constraint', 'watch']);
/** Flags that take no value. */
const BOOLEAN = new Set(['force', 'risk', 'no-risk', 'fuzzy', 'regex', 'full', 'no-mermaid', 'multi']);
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
  const kind = (id) => (typeof id === 'string' ? (/^([OSHECDA])\d/i.exec(id)?.[1].toUpperCase() ?? '') : '');
  return { 'O>H': 'suggests', 'S>H': 'suggests', 'H>H': 'derives', 'H>C': 'concludes', 'D>A': 'proposes', 'C>A': 'proposes', 'H>A': 'proposes' }[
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
    } else if (name === 'force' || name === 'fuzzy' || name === 'regex') body[name] = value === true || value === 'true';
    else if (name === 'risk' || name === 'no-risk') {
      if (flags.risk !== undefined && flags['no-risk'] !== undefined) throw new UsageError('--risk and --no-risk cannot be combined');
      const enabled = value === true || value === 'true';
      body.risk = name === 'risk' ? enabled : !enabled;
    }
    else if (command === 'link' && (name === 'from' || name === 'to')) body[name === 'from' ? 'source' : 'target'] = value;
    else if (name === 'from') {
      const links =
        command === 'add-decision'
          ? splitList(value).map(fromNodeId => ({ fromNodeId }))
          : command === 'add-conclusion'
          ? parseLabeledFrom(value, 'a hypothesis id such as H5')
          : command === 'add-next-action'
            ? parseLabeledFrom(value, 'a conclusion or hypothesis id such as C1')
            : parseFrom(value);
      body.links = [...(body.links ?? []), ...links];
    }
    else if (name === 'ref') body.references = [...(body.references ?? []), ...value.map(parseRef)];
    else if (name === 'constraint') body.constraints = [...(body.constraints ?? []), ...value];
    else if (name === 'decider-name') body.deciderName = value;
    else if (name === 'decided-at') body.decidedAt = value;
    else if (name === 'done-when') body.doneWhen = value;
    else if (name === 'option' && command === 'proxy-answer') {
      if (value.length === 1) body.option = value[0];
      else body.options = value;
    } else if (name === 'multi') body.multiSelect = value === true || value === 'true';
    else if (name === 'basis') body.basis = splitList(value);
    else if (name === 'claims') {
      try {
        body.claims = JSON.parse(value);
      } catch {
        throw new UsageError('--claims must be a JSON array');
      }
    }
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

function baseUrl(flags) {
  return flags.url?.replace(/\/+$/, '') ?? serverUrl();
}

/** `90`, `30s`, `10m`, `1h` -> milliseconds; a bare number is seconds, as in `gh event listen`. */
function parseDuration(value) {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(String(value).trim());
  if (!match) throw new UsageError(`--timeout ${value}: expected seconds or a duration such as 30s, 10m or 1h`);
  return Number(match[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[match[2] ?? 's'];
}

/**
 * Turns that went to the agent after `since`: a human answered, asked for something, or left a memo.
 * Same rule as WorkspaceRegistry.agentTurns: answers do not count while another ask is still open.
 */
function agentTurns(graph, project, investigation, since) {
  const turns = [];
  const push = (turn) => {
    if (turn.at && (!since || turn.at > since)) turns.push({ project, investigation, ...turn });
  };
  const nodes = Object.values(graph.nodes ?? {});
  const asking = nodes.some((node) => node.awaitingHuman && !node.awaitingHuman.response);
  for (const node of asking ? [] : nodes) {
    push({ nodeId: node.id, kind: 'answered', at: node.awaitingHuman?.response?.respondedAt });
    // A sent request, or the newer request held behind the user's question.
    const r = node.awaitingAgent;
    const held = r?.held && r.held.requestedAt > r.requestedAt ? r.held : undefined;
    push({ nodeId: node.id, kind: 'requested', at: r && !r.answer && !r.draft ? (held ?? r).requestedAt : undefined });
  }
  for (const memo of Object.values(graph.memos ?? {})) {
    if (!memo.resolution) push({ memoId: memo.id, kind: 'memo', at: memo.createdAt });
  }
  return turns;
}

/**
 * `wait-turn`: like `gh event listen`, exits on the first agent turn so a background run wakes
 * the agent that started it. The workspace stream only says which graphs changed (its first
 * frame lists them all, so turns that came before the stream was attached are not missed); the
 * graphs themselves are read without session headers, so waiting does not look like a session
 * reading them.
 */
async function waitTurn(flags, base) {
  for (const name of Object.keys(flags)) {
    if (!['watch', 'since', 'timeout', 'url', 'help'].includes(name)) throw new UsageError(`Unknown option --${name} for wait-turn`);
  }
  const watched = (flags.watch ?? []).flatMap(splitList).map((entry) => {
    const match = /^([a-z0-9_-]+)\/([a-z0-9_-]+)$/.exec(entry);
    if (!match) throw new UsageError(`--watch ${entry}: expected <project>/<investigation>`);
    return { project: match[1], investigation: match[2] };
  });
  if (watched.length === 0) throw new UsageError('wait-turn needs at least one --watch <project>/<investigation>');
  let since;
  if (flags.since !== undefined) {
    const time = Date.parse(flags.since);
    if (Number.isNaN(time)) throw new UsageError(`--since ${flags.since}: expected an ISO time`);
    since = new Date(time).toISOString();
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer =
    flags.timeout === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, parseDuration(flags.timeout));
  let finished = false;
  const finish = (code) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    process.exitCode = code;
    // Leaving the stream loop below cancels the stream; abort what is still connecting or reading.
    controller.abort();
  };

  let res;
  try {
    if (base) res = await fetch(`${base}/api/workspaces/events`, { headers: { Accept: 'text/event-stream' }, signal: controller.signal });
  } catch {
    if (timedOut) return finish(124);
  }
  if (!res || !res.ok || !res.body) {
    process.stderr.write(`${unreachable(base)}${res ? ` (HTTP ${res.status})` : ''}. Start Verigraph or set VERIGRAPH_URL.\n`);
    return finish(1);
  }

  const versions = new Map();
  const checkSnapshot = async (snapshot) => {
    const turns = [];
    for (const { project, investigation } of watched) {
      const summary = snapshot.projects?.find((p) => p.id === project)?.investigations?.find((i) => i.id === investigation);
      if (!summary) throw new Error(`Investigation ${project}/${investigation} does not exist`);
      const key = `${project}/${investigation}`;
      if (versions.get(key) === summary.graphVersion) continue;
      versions.set(key, summary.graphVersion);
      const graphRes = await fetch(
        `${base}/api/projects/${encodeURIComponent(project)}/investigations/${encodeURIComponent(investigation)}/graph`,
        { signal: controller.signal },
      );
      if (!graphRes.ok) throw new Error(`Cannot read ${key}: HTTP ${graphRes.status}`);
      turns.push(...agentTurns((await graphRes.json()).graph ?? {}, project, investigation, since));
    }
    return turns;
  };

  let buffer = '';
  const decoder = new TextDecoder();
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, '\n');
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const lines = frame.split('\n');
        if (!lines.includes('event: workspaces')) continue;
        const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        const turns = await checkSnapshot(JSON.parse(data));
        if (turns.length > 0) {
          process.stdout.write(turns.map((t) => JSON.stringify(t)).join('\n') + '\n');
          return finish(0);
        }
      }
    }
  } catch (error) {
    if (finished) return;
    if (timedOut) return finish(124);
    process.stderr.write(`${error?.message ?? error}\n`);
    return finish(1);
  }
  if (timedOut) return finish(124);
  process.stderr.write('The Verigraph event stream closed.\n');
  return finish(1);
}

async function alerts(flags, base) {
  for (const name of Object.keys(flags)) {
    if (!['check', 'url', 'help'].includes(name)) throw new UsageError(`Unknown option --${name} for alerts`);
  }
  const check = flags.check;
  if (check !== undefined && check !== 'notifications' && check !== 'speech') throw new UsageError('--check must be notifications or speech');
  let info;
  try {
    const res = base ? await fetch(`${base}/api/alerts`, { signal: AbortSignal.timeout(2000) }) : undefined;
    if (res?.ok) info = await res.json();
  } catch {
    // Unreachable: treated as on below.
  }
  if (check) {
    process.exitCode = info?.[check] === false ? 1 : 0;
    return;
  }
  if (!info) {
    process.stderr.write(`${unreachable(base)}.\n`);
    process.exitCode = 2;
    return;
  }
  process.stdout.write(`${JSON.stringify({ notifications: info.notifications, speech: info.speech }, null, 2)}\n`);
}

async function resources(flags) {
  for (const name of Object.keys(flags)) {
    if (!['top', 'sort', 'help'].includes(name)) throw new UsageError(`Unknown option --${name} for resources`);
  }
  const top = flags.top === undefined ? 15 : toNumber('top', flags.top);
  if (!Number.isInteger(top) || top < 0) throw new UsageError('--top must be a non-negative integer');
  const sortBy = flags.sort ?? 'rss';
  if (sortBy !== 'rss' && sortBy !== 'cpu') throw new UsageError('--sort must be rss or cpu');
  process.stdout.write(formatSummary(await collect(sortBy), top, sortBy));
}

async function structureDiff(range, flags, base) {
  if (!range) throw new UsageError('structure-diff needs a range such as main...HEAD');
  for (const name of Object.keys(flags)) {
    if (!['url', 'project', 'investigation'].includes(name)) throw new UsageError(`Unknown option --${name} for structure-diff`);
  }
  const project = flagOrEnv(flags, 'project', 'VERIGRAPH_PROJECT');
  const investigation = flagOrEnv(flags, 'investigation', 'VERIGRAPH_INVESTIGATION');
  if (!project) throw new UsageError('--project (or VERIGRAPH_PROJECT) is required');
  const warn = (message) => process.stderr.write(`structure-diff: ${message}\n`);
  if (!base) {
    warn(`${unreachable(base)}.`);
    process.exitCode = 2;
    return;
  }
  const started = Date.now();
  // Best effort: a server that keeps no KPI records answers 404, and the run goes on without it.
  const record = (outcome, candidates = 0, images = []) =>
    fetch(`${base}/api/kpis/structure-diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: project, ...(investigation ? { investigationId: investigation } : {}), outcome, candidates, images, ms: Date.now() - started }),
    }).catch(() => {});
  const res = await fetch(`${base}/api/projects/${encodeURIComponent(project)}`);
  if (!res.ok) throw new UsageError(`${project}: no such project (HTTP ${res.status})`);
  if ((await res.json()).project?.structureDiff !== true) return record('off');
  // Every run that gets past the switch is counted, including the ones that stop on an error.
  let recorded = false;
  try {
    await drawStructureDiff(range, base, warn, async (...args) => {
      recorded = true;
      await record(...args);
    });
  } catch (error) {
    if (!recorded) await record('failed');
    throw error;
  }
}

async function drawStructureDiff(range, base, warn, record) {
  let structureDiffSections;
  try {
    // Loaded here: node:path matchesGlob needs a newer Node than the rest of the CLI.
    ({ structureDiffSections } = await import('./structureDiff.mjs'));
  } catch (error) {
    await record('failed');
    return warn(`needs Node 22.5 or later (${error.message})`);
  }
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', range.split(/\.{2,3}/)[0] || 'HEAD'], { stdio: 'ignore' });
  } catch {
    throw new UsageError(`${range}: not a revision range in this git repository`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'verigraph-structure-diff-'));
  let images = 0;
  const urls = [];
  try {
    const { outcome, candidates, sections } = await structureDiffSections({
      range,
      // Numbered, not named by id: ids come from the repository under review.
      pngPath: () => join(dir, `${(images += 1)}.png`),
      run: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] }),
      upload: async (file, alt) => {
        const up = await fetch(`${base}/api/assets?alt=${encodeURIComponent(alt)}`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: readFileSync(file) });
        if (!up.ok) throw new Error(`upload failed: HTTP ${up.status}`);
        const asset = await up.json();
        urls.push(asset.url);
        return asset.markdown;
      },
      warn,
    });
    if (sections.length) process.stdout.write(`${sections.join('\n\n')}\n`);
    await record(outcome, candidates, urls);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const { positionals, flags } = parsed;
  const command = Object.hasOwn(ALIASES, parsed.command ?? '') ? ALIASES[parsed.command] : parsed.command;
  if (!command || command === '-h' || command === '--help' || flags.help) {
    process.stdout.write(HELP);
    return;
  }
  if (command === 'wait-turn') return waitTurn(flags, baseUrl(flags));
  if (command === 'alerts') return alerts(flags, baseUrl(flags));
  if (command === 'resources') return resources(flags);
  if (command === 'structure-diff') return structureDiff(positionals[0], flags, baseUrl(flags));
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
      ? spec.path(body, target, positionals)
      : `${graphBase(target)}${spec.path(body, target)}`;
  const base = baseUrl(flags);
  const hasBody = spec.method === 'POST' || spec.method === 'PATCH';
  const headers = upload ? { 'Content-Type': upload.mimeType } : hasBody ? { 'Content-Type': 'application/json' } : {};
  // Header values must be Latin-1; the server decodes percent-encoded labels.
  if (target.session) headers['X-Verigraph-Session'] = headerSafe(target.session);
  if (target.actor) headers['X-Verigraph-Actor'] = headerSafe(target.actor);

  let res;
  let lastError;
  try {
    if (base) {
      res = await fetch(`${base}${path}`, {
        method: spec.method,
        headers,
        body: upload ? upload.data : hasBody ? JSON.stringify(body) : undefined,
      });
    }
  } catch (error) {
    lastError = error;
  }
  if (!res) {
    process.stderr.write(
      `${unreachable(base)}${lastError ? ` (${lastError.cause?.code ?? lastError.message})` : ''}.\n` +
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
    process.stdout.write(output.endsWith('\n') ? output : `${output}\n`);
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
