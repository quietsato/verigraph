#!/usr/bin/env node
// Verigraph MCP stdio bridge.
//
// Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout (the MCP stdio
// transport) and forwards every message to the running Verigraph server's
// Streamable HTTP endpoint at `${VERIGRAPH_URL}/mcp`.
//
// Zero dependencies; Node 20+. Logs go to stderr only.
//
//   VERIGRAPH_URL=http://127.0.0.1:5173 node scripts/verigraph-mcp.mjs
//
// Optional environment:
//   VERIGRAPH_SESSION        Session id this process writes as (default: mcp-<random>)
//   VERIGRAPH_ACTOR          Human-readable session label, e.g. "claude-db"
//   VERIGRAPH_PROJECT        Sent as X-Verigraph-Project; fills in projectId if a caller omits it
//   VERIGRAPH_INVESTIGATION  Sent as X-Verigraph-Investigation; fills in investigationId if a caller omits it
//
// The `Mcp-Session-Id` returned by `initialize` is sent on every later
// request (for writer attribution and client label only; the server
// remembers no selected investigation). When the server answers 404 because
// it forgot the session (it restarted), the bridge replays the client's
// `initialize` and retries.

import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const DEFAULT_URLS = ['http://127.0.0.1:5173', 'http://localhost:5173'];
const candidates = process.env.VERIGRAPH_URL ? [process.env.VERIGRAPH_URL.replace(/\/+$/, '')] : DEFAULT_URLS;
let activeBase = candidates[0];
let mcpSessionId = null;
/** The client's `initialize`, replayed when the server has forgotten the session (e.g. it restarted). */
let initializeLine = null;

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
  'Start it with `npm start` in the verigraph repository (or set VERIGRAPH_URL), then retry.';

async function post(base, body) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...fixedHeaders };
  if (mcpSessionId) headers['Mcp-Session-Id'] = mcpSessionId;
  return fetch(`${base}/mcp`, { method: 'POST', headers, body });
}

/** POSTs to the active base URL, falling back to the other candidates on connection errors. */
async function forward(body) {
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

  if (message?.method === 'initialize') initializeLine = line;

  let res;
  try {
    res = await forward(line);
    if (res.status === 404 && mcpSessionId && initializeLine) {
      // The server forgot the session: start a new one as the client did, then retry once.
      log('session not found (server restarted?); starting a new one');
      await res.text();
      mcpSessionId = null;
      const init = await forward(initializeLine);
      mcpSessionId = init.headers.get('mcp-session-id');
      await init.text();
      await (await forward(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).text();
      res = await forward(line);
    }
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
