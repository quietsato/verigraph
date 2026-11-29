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

import { createInterface } from 'node:readline';

const DEFAULT_URLS = ['http://127.0.0.1:5173', 'http://localhost:5173'];
const candidates = process.env.VERIGRAPH_URL ? [process.env.VERIGRAPH_URL.replace(/\/+$/, '')] : DEFAULT_URLS;
let activeBase = candidates[0];
let sessionId = null;

const log = (message) => process.stderr.write(`[verigraph-mcp] ${message}\n`);
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const unreachableMessage = () =>
  `Verigraph is not reachable at ${candidates.join(' or ')}. ` +
  'Start it with `npm run dev` in the verigraph repository (or set VERIGRAPH_URL), then retry.';

async function post(base, body) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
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

  let res;
  try {
    res = await forward(line);
  } catch (error) {
    log(`request failed: ${error?.cause?.code ?? error?.message ?? error}`);
    for (const reply of errorReplies(message, unreachableMessage())) write(reply);
    return;
  }

  const newSession = res.headers.get('mcp-session-id');
  if (newSession) sessionId = newSession;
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
