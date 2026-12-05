import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { readServerFile, type ServerFile } from '../scripts/serverLocator.mjs';

/**
 * `server.json` tells the MCP bridge, the CLI and the hook where this server
 * listens (see `scripts/serverLocator.mjs`, which reads it). One file per data
 * directory, so it doubles as a lock: a second server on the same directory
 * would overwrite the first one's state (`state.json` is saved whole).
 */

/** `http://host:port` for a listening address; wildcard binds are reached through localhost. */
export function serverUrl(address: AddressInfo): string {
  const wildcard = address.address === '::' || address.address === '0.0.0.0';
  const host = wildcard ? 'localhost' : address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return `http://${host}:${address.port}`;
}

/** Writes the file atomically (temp file + rename), readable by the owner only. */
export function writeServerFile(filePath: string, info: ServerFile): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, filePath);
}

/** Removes the file only while it still names this instance; a newer server's file is left alone. */
export function removeServerFile(filePath: string, instanceId: string): void {
  if (readServerFile(filePath)?.instanceId !== instanceId) return;
  rmSync(filePath, { force: true });
}
