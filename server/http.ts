import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import os from 'node:os';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { HUMAN_ACTOR, type ActorMeta } from '../src/domain/workspace.ts';
import { isInvariantCode, type InvariantCode, type ValidationOptions } from './graphInvariants.ts';

/** Small HTTP helpers shared by the scenario, graph and MCP endpoints. */

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Bytes of HTTP bodies before and after compression since the last KPI record, over the UI files and `sendJson`, and
 * the UI requests answered 304 from the browser's cache. One per process: main.ts records and resets it.
 */
export const httpTraffic = { raw: 0, sent: 0, notModified: 0 };

/** Below this a compressed body saves less than its headers cost. */
const MIN_COMPRESS_BYTES = 1024;

export type Encoding = 'br' | 'gzip';

/** The encoding to send `res` in, or undefined when the client takes neither or the body is too small to gain. */
export function pickEncoding(res: ServerResponse, bytes: number, brotli: boolean): Encoding | undefined {
  if (bytes < MIN_COMPRESS_BYTES) return undefined;
  const accepted = String(res.req?.headers['accept-encoding'] ?? '');
  if (brotli && /\bbr\b/.test(accepted)) return 'br';
  return /\bgzip\b/.test(accepted) ? 'gzip' : undefined;
}

export function compress(body: Buffer, encoding: Encoding): Buffer {
  // Quality 5 compresses the UI bundle in about 20 ms; the default 11 takes over a second and blocks every request meanwhile.
  return encoding === 'br' ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : gzipSync(body);
}

/** Ends `res` with `body`, gzipped when the client takes it, and counts both sizes for the KPIs. */
export function sendBody(res: ServerResponse, status: number, body: Buffer, headers: Record<string, string>): void {
  // Brotli is slower to compress, so only bodies compressed once and reused (the UI files) take it.
  const encoding = pickEncoding(res, body.length, false);
  const sent = encoding ? compress(body, encoding) : body;
  httpTraffic.raw += body.length;
  httpTraffic.sent += sent.length;
  res.writeHead(status, { ...headers, Vary: 'Accept-Encoding', ...(encoding ? { 'Content-Encoding': encoding } : {}) });
  res.end(sent);
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  sendBody(res, status, Buffer.from(JSON.stringify(body)), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}

/** Raw request body; throws `HttpError` 413 once it exceeds `maxBytes`. */
export async function readBodyBuffer(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    // Drain so the client sees the response instead of a reset connection.
    req.resume();
    throw new HttpError(413, 'Request body too large');
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readBodyText(req: IncomingMessage, maxBytes: number): Promise<string> {
  return (await readBodyBuffer(req, maxBytes)).toString('utf8').trim();
}

/** Parses an optional JSON object body; an empty body yields `{}`. */
export async function readJsonObject(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  const text = await readBodyText(req, maxBytes);
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'JSON body must be an object');
  }
  return parsed as Record<string, unknown>;
}

/** First value of a request header, trimmed; undefined when absent or blank. */
export function readHeader(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value ? value : undefined;
}

/** A cookie the request carries; undefined when absent or empty. */
export function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const pair of (req.headers.cookie ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim() || undefined;
  }
  return undefined;
}

/** Query parameter of the request URL, trimmed; undefined when absent or blank. */
export function readQuery(req: IncomingMessage, name: string): string | undefined {
  const value = new URL(req.url ?? '/', 'http://localhost').searchParams.get(name)?.trim();
  return value ? value : undefined;
}

/**
 * Decodes a percent-encoded header value (clients encode non-ASCII labels
 * because header values must be Latin-1); returns other values unchanged.
 */
export function decodeHeaderText(value: string): string {
  if (!/%[0-9A-Fa-f]{2}/.test(value)) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Actor attributed to a REST write: `X-Verigraph-Session` (or `?session=`)
 * and `X-Verigraph-Actor` (or `?actor=`). A label alone doubles as the
 * session id. Undefined when neither is sent, so the write stays
 * unattributed. `X-Verigraph-Human: 1` marks a write the user made in the
 * UI.
 */
export function readActor(req: IncomingMessage): ActorMeta | undefined {
  // The Verigraph UI marks the user's own writes; they are attributed to the human, not a session.
  if (readHeader(req, 'x-verigraph-human') === '1') return HUMAN_ACTOR;
  const sessionId = readHeader(req, 'x-verigraph-session') ?? readQuery(req, 'session');
  const header = readHeader(req, 'x-verigraph-actor');
  const label = header !== undefined ? decodeHeaderText(header) : readQuery(req, 'actor');
  const id = sessionId ?? label;
  if (!id) return undefined;
  return { sessionId: id, ...(label !== undefined ? { label } : {}) };
}

/**
 * Extracts invariant validation options from `X-Verigraph-Human: 1` and optional
 * `overrideReason` / `overrideCodes` (supplied in the JSON body or headers
 * `X-Verigraph-Override-Reason` / `X-Verigraph-Override-Codes`). Returns the
 * body with override keys stripped so operation schemas stay strict.
 */
export function readValidationOptions(
  req: IncomingMessage,
  body: Record<string, unknown>,
): { body: Record<string, unknown>; validation: ValidationOptions } {
  const isHuman = readHeader(req, 'x-verigraph-human') === '1';
  const { overrideReason: rawReason, overrideCodes: rawCodes, ...rest } = body;

  let overrideReason: string | undefined;
  if (rawReason !== undefined) {
    if (typeof rawReason !== 'string') throw new HttpError(400, 'overrideReason must be a string');
    overrideReason = rawReason;
  } else {
    const headerReason = readHeader(req, 'x-verigraph-override-reason');
    if (headerReason !== undefined) overrideReason = decodeHeaderText(headerReason);
  }

  let overrideCodes: InvariantCode[] | undefined;
  if (rawCodes !== undefined) {
    if (!Array.isArray(rawCodes) || !rawCodes.every(isInvariantCode)) {
      throw new HttpError(400, 'overrideCodes must be an array of valid invariant codes');
    }
    overrideCodes = rawCodes;
  } else {
    const headerCodes = readHeader(req, 'x-verigraph-override-codes');
    if (headerCodes !== undefined) {
      const parsed = headerCodes
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      if (!parsed.every(isInvariantCode)) {
        throw new HttpError(400, 'X-Verigraph-Override-Codes contains an unknown invariant code');
      }
      overrideCodes = parsed;
    }
  }

  const validation: ValidationOptions = {
    ...(isHuman ? { isHuman: true } : {}),
    ...(overrideReason !== undefined ? { overrideReason } : {}),
    ...(overrideCodes !== undefined ? { overrideCodes } : {}),
  };
  return { body: rest, validation };
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether a URL hostname (IPv6 in brackets) names this machine. RFC 6761 keeps `*.localhost` on loopback. */
export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost');
}

/**
 * Whether the request came from this machine: from a loopback socket, with no proxy headers. A proxy
 * on this machine, such as `tailscale serve`, connects from loopback on behalf of other machines and
 * names them in these headers. One that adds none, such as Vite's dev server, still passes.
 */
export function isLoopbackRequest(req: IncomingMessage): boolean {
  if (req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers.via) return false;
  const address = req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '';
  return address === '::1' || address.startsWith('127.');
}

/**
 * Names a `Host` header may carry besides IP addresses: localhost, `*.localhost`, this machine's
 * mDNS name and the comma-separated `extra` (`VERIGRAPH_ALLOWED_HOSTS`). A leading dot matches
 * the name and every name under it, as in Vite's `server.allowedHosts`.
 */
export function allowedHostNames(extra = process.env.VERIGRAPH_ALLOWED_HOSTS): string[] {
  const mdns = `${os.hostname().toLowerCase().replace(/\.local$/, '')}.local`;
  const added = (extra ?? '').split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);
  return [...new Set(['localhost', '.localhost', mdns, ...added])];
}

/**
 * Rejects requests whose `Host` is not one this server answers to. A page on another site can
 * point its own hostname at this server (DNS rebinding) and then use the API as same-origin,
 * which the `Origin` check alone does not stop. An IP address cannot be rebound, so any passes.
 */
export function isAllowedHost(req: IncomingMessage, names: readonly string[]): boolean {
  let hostname: string;
  try {
    hostname = new URL(`http://${req.headers.host ?? ''}`).hostname;
  } catch {
    return false;
  }
  if (isIP(hostname.replace(/^\[(.*)\]$/, '$1'))) return true;
  return names.some((name) => (name.startsWith('.') ? hostname === name.slice(1) || hostname.endsWith(name) : hostname === name));
}

/**
 * Rejects browser requests from other sites (CSRF). A page served by this
 * server, under whatever name it was opened (a LAN address, example.local), sends
 * an `Origin` equal to `Host`; a rebound name passes this too, so `isAllowedHost`
 * must stop it first. Requests without an `Origin` header, such as CLI tools and
 * MCP clients, are allowed.
 */
export function isLocalOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin;
  try {
    const url = new URL(origin);
    return isLocalHostname(url.hostname) || url.host === new URL(`http://${req.headers.host ?? ''}`).host;
  } catch {
    return false;
  }
}
