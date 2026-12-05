// Finds the running Verigraph server for the MCP bridge, the CLI and the
// Claude Code hook.
//
// Once it listens, the server writes `$VERIGRAPH_DATA_DIR/server.json`, which
// defaults to `~/.verigraph/server.json`, so clients follow it to whatever port
// it got. The base URL is chosen in this order:
//
//   1. `--url` or `VERIGRAPH_URL`
//   2. server.json, when its pid is alive and `GET /api/instance` returns the
//      same instanceId. A leftover file, or another server that took the port,
//      is ignored.
//   3. the default port
//
// Zero dependencies; Node 20+.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_URLS = ['http://127.0.0.1:5173', 'http://localhost:5173'];

/** `$VERIGRAPH_DATA_DIR`, or `~/.verigraph` (same rule as the server's `resolveDataDir`). */
export function dataDir(env = process.env) {
  const dir = env.VERIGRAPH_DATA_DIR?.trim();
  return dir ? dir : join(homedir(), '.verigraph');
}

export function serverFilePath(env = process.env) {
  return join(dataDir(env), 'server.json');
}

/** The parsed server.json, or null when it is missing or malformed. */
export function readServerFile(path) {
  let info;
  try {
    info = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  const ok =
    info !== null &&
    typeof info === 'object' &&
    typeof info.url === 'string' &&
    Number.isSafeInteger(info.pid) &&
    typeof info.instanceId === 'string';
  return ok ? info : null;
}

export function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error?.code === 'EPERM';
  }
}

/** The instanceId the server at `base` reports, or null when it does not answer like Verigraph. */
export async function fetchInstanceId(base, timeoutMs = 1500) {
  try {
    const res = await fetch(`${base}/api/instance`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.instanceId === 'string' ? body.instanceId : null;
  } catch {
    return null;
  }
}

/** The live server recorded in server.json, or null when the file is missing, stale or points elsewhere. */
export async function findRecordedServer(env = process.env) {
  const info = readServerFile(serverFilePath(env));
  if (!info || !isPidAlive(info.pid)) return null;
  return (await fetchInstanceId(info.url)) === info.instanceId ? info : null;
}

const trimSlash = (url) => url.replace(/\/+$/, '');

/** Base URLs to try, in order. */
export async function locateServer({ explicitUrl, env = process.env } = {}) {
  const url = explicitUrl ?? env.VERIGRAPH_URL;
  if (url?.trim()) return [trimSlash(url.trim())];
  const recorded = await findRecordedServer(env);
  return recorded ? [trimSlash(recorded.url)] : DEFAULT_URLS;
}
