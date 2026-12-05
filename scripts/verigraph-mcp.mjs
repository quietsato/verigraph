#!/usr/bin/env node
// Verigraph MCP stdio bridge.
//
// Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout (the MCP stdio
// transport) and forwards every message to the running Verigraph server's
// Streamable HTTP endpoint at `${VERIGRAPH_URL}/mcp`.
//
// Zero dependencies; Node 20+. Logs go to stderr only.
//
//   node scripts/verigraph-mcp.mjs
//
// The server is found through server.json (see serverLocator.mjs); set
// VERIGRAPH_URL to pin it, or VERIGRAPH_DATA_DIR to follow another data directory.
//
// Optional environment:
//   VERIGRAPH_SESSION        Session id this process writes as (default: mcp-<random>)
//   VERIGRAPH_ACTOR          Human-readable session label, e.g. "claude-db"
//   VERIGRAPH_PROJECT        Project to target by default
//   VERIGRAPH_INVESTIGATION  Investigation (within the project) to target by default
//
// The `Mcp-Session-Id` returned by `initialize` is sent on every later
// request, so the investigation chosen with `verigraph_open_investigation`
// stays selected for the life of this process.

import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { locateServer } from './serverLocator.mjs';

// Read again when every candidate fails: the server may have restarted on another port.
let candidates = await locateServer();
let activeBase = candidates[0];
let mcpSessionId = null;

const env = (name) => process.env[name]?.trim() || undefined;
const verigraphSession = env('VERIGRAPH_SESSION') ?? `mcp-${randomUUID().slice(0, 8)}`;
const fixedHeaders = { 'X-Verigraph-Session': verigraphSession };
for (const [name, header] of [
  ['VERIGRAPH_ACTOR', 'X-Verigraph-Actor'],
  ['VERIGRAPH_PROJECT', 'X-Verigraph-Project'],
  ['VERIGRAPH_INVESTIGATION', 'X-Verigraph-Investigation'],
]) {
  const value = env(name);
  // Header values must be Latin-1; the server decodes percent-encoded labels.
  if (value) fixedHeaders[header] = /^[\x20-\x7E]*$/.test(value) ? value : encodeURIComponent(value);
}

const log = (message) => process.stderr.write(`[verigraph-mcp] ${message}\n`);
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const unreachableMessage = () =>
  `Verigraph is not reachable at ${candidates.join(' or ')}. ` +
  'Start it with `npm run dev` in the verigraph repository (or set VERIGRAPH_URL or VERIGRAPH_DATA_DIR), then retry.';

async function post(base, body) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...fixedHeaders };
  if (mcpSessionId) headers['Mcp-Session-Id'] = mcpSessionId;
  return fetch(`${base}/mcp`, { method: 'POST', headers, body });
}

async function tryCandidates(body) {
  const order = [activeBase, ...candidates.filter((c) => c !== activeBase)];
  let lastError;
  for (const base of order) {
    try {
      const res = await post(base, body);
      activeBase = base;
      return res;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * POSTs to the active base URL, falling back to the other candidates on
 * connection errors, then once more after locating the server again.
 */
async function forward(body) {
  try {
    return await tryCandidates(body);
  } catch (error) {
    const relocated = await locateServer();
    if (relocated.join() === candidates.join()) throw error;
    log(`Verigraph moved: ${candidates.join(' or ')} -> ${relocated.join(' or ')}`);
    candidates = relocated;
    activeBase = candidates[0];
    return tryCandidates(body);
  }
}

/** Extracts JSON-RPC messages from an SSE response body. */
function parseSse(text) {
  const out = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data) out.push(JSON.parse(data));
  }
  return out;
}

function errorReplies(message, text) {
  const list = Array.isArray(message) ? message : [message];
  return list
    .filter((m) => m && typeof m === 'object' && 'id' in m && typeof m.method === 'string')
    .map((m) =>
      m.method === 'tools/call'
        ? {
            jsonrpc: '2.0',
            id: m.id,
            result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'VERIGRAPH_UNREACHABLE', message: text } }) }] },
          }
        : { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: text } },
    );
}

async function handleLine(line) {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }

  let res;
  try {
    res = await forward(line);
  } catch (error) {
    log(`request failed: ${error?.cause?.code ?? error?.message ?? error}`);
    for (const reply of errorReplies(message, unreachableMessage())) write(reply);
    return;
  }

  const newSession = res.headers.get('mcp-session-id');
  if (newSession) mcpSessionId = newSession;
  const text = await res.text();
  if (res.status === 202 || !text.trim()) return;

  const type = res.headers.get('content-type') ?? '';
  try {
    const replies = type.includes('text/event-stream') ? parseSse(text) : [JSON.parse(text)];
    for (const reply of replies) write(reply);
  } catch {
    for (const reply of errorReplies(message, `Verigraph returned HTTP ${res.status}: ${text.slice(0, 200)}`)) write(reply);
  }
}

// Messages are forwarded one at a time so replies keep the order of requests.
let queue = Promise.resolve();
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  queue = queue.then(() => handleLine(line)).catch((error) => log(`unexpected error: ${error?.stack ?? error}`));
});
rl.on('close', () => {
  queue.finally(() => process.exit(0));
});
