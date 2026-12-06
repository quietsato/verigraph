// Where the clients (CLI, MCP bridge, hooks) find the Verigraph server.
//
//   VERIGRAPH_URL       used as is when set, e.g. for a server on another machine
//   VERIGRAPH_DATA_DIR  otherwise the URL comes from server.json here (default ~/.verigraph),
//                       which the running server writes once it listens

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const serverFilePath = (env = process.env) =>
  path.join(env.VERIGRAPH_DATA_DIR?.trim() || path.join(os.homedir(), '.verigraph'), 'server.json');

/** The server's base URL without a trailing slash, or undefined when no server has written server.json. */
export function serverUrl(env = process.env) {
  const explicit = env.VERIGRAPH_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  try {
    const { url } = JSON.parse(readFileSync(serverFilePath(env), 'utf8'));
    return typeof url === 'string' ? url.replace(/\/+$/, '') : undefined;
  } catch {
    return undefined;
  }
}

/** Says why there is nothing to connect to, or which URL refused. */
export const unreachable = (url, env = process.env) =>
  url ? `Verigraph is not reachable at ${url}` : `Verigraph is not running: ${serverFilePath(env)} does not exist`;
