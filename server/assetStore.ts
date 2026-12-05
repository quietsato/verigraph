import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  ASSET_API_PATH,
  ASSET_MIME_TYPES,
  MAX_ASSET_BYTES,
  type AssetMimeType,
  type AssetUploadResponse,
} from '../src/sse/protocol.ts';

/**
 * Local storage for images attached to verification details.
 *
 * Only raster formats are accepted (PNG, JPEG, WebP, GIF); SVG is rejected
 * because it can carry script. Files are named `<uuid>.<ext>` by the server,
 * and every filename read back is checked against `ASSET_FILENAME_PATTERN`,
 * so a request can never reach outside the asset directory.
 */

export { MAX_ASSET_BYTES, ASSET_MIME_TYPES, type AssetMimeType };
export const ASSET_URL_PREFIX = ASSET_API_PATH;
export const ASSET_MIME_TYPE_LIST = Object.keys(ASSET_MIME_TYPES) as AssetMimeType[];

const MIME_BY_EXTENSION: Record<string, AssetMimeType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export const ASSET_FILENAME_PATTERN = /^[a-zA-Z0-9_-]+\.(png|jpg|webp|gif)$/;

export type AssetErrorCode = 'INVALID_INPUT' | 'PAYLOAD_TOO_LARGE' | 'NOT_FOUND';

const ASSET_ERROR_STATUS: Record<AssetErrorCode, number> = { INVALID_INPUT: 400, PAYLOAD_TOO_LARGE: 413, NOT_FOUND: 404 };

export class AssetError extends Error {
  readonly code: AssetErrorCode;
  readonly status: number;

  constructor(code: AssetErrorCode, message: string) {
    super(message);
    this.name = 'AssetError';
    this.code = code;
    this.status = ASSET_ERROR_STATUS[code];
  }
}

export interface StoredAsset {
  /** Filename without extension. */
  id: string;
  filename: string;
  mimeType: AssetMimeType;
  bytes: number;
}

export interface AssetFile {
  data: Buffer;
  mimeType: AssetMimeType;
}

export interface AssetStore {
  /** Validates and stores an image; throws `AssetError` when it is refused. */
  save(data: Buffer, mimeType: string): StoredAsset;
  /** The stored file, or null when the name is invalid or unknown. */
  get(filename: string): AssetFile | null;
}

/** Normalised MIME type (lowercase, parameters dropped) when it is an allowed raster type. */
export function parseAssetMimeType(value: string | undefined): AssetMimeType | null {
  const mime = value?.split(';')[0]?.trim().toLowerCase();
  return mime && Object.hasOwn(ASSET_MIME_TYPES, mime) ? (mime as AssetMimeType) : null;
}

export function isValidAssetFilename(filename: string): boolean {
  return ASSET_FILENAME_PATTERN.test(filename);
}

export function mimeTypeOfFilename(filename: string): AssetMimeType | null {
  if (!isValidAssetFilename(filename)) return null;
  return MIME_BY_EXTENSION[filename.slice(filename.lastIndexOf('.') + 1)] ?? null;
}

const startsWith = (data: Buffer, bytes: readonly number[], offset = 0): boolean =>
  data.length >= offset + bytes.length && bytes.every((b, i) => data[offset + i] === b);

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

/** True when the leading bytes match the declared format. */
export function matchesImageSignature(data: Buffer, mimeType: AssetMimeType): boolean {
  switch (mimeType) {
    case 'image/png':
      return startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/jpeg':
      return startsWith(data, [0xff, 0xd8, 0xff]);
    case 'image/gif':
      return startsWith(data, ascii('GIF87a')) || startsWith(data, ascii('GIF89a'));
    case 'image/webp':
      return startsWith(data, ascii('RIFF')) && startsWith(data, ascii('WEBP'), 8);
  }
}

/** Checks type, size and signature; returns the normalised MIME type. */
export function assertAcceptableImage(data: Buffer, mimeType: string): AssetMimeType {
  const mime = parseAssetMimeType(mimeType);
  if (!mime) {
    throw new AssetError(
      'INVALID_INPUT',
      `Unsupported image type ${JSON.stringify(mimeType)}; allowed: ${ASSET_MIME_TYPE_LIST.join(', ')}`,
    );
  }
  if (data.length === 0) throw new AssetError('INVALID_INPUT', 'Image is empty');
  if (data.length > MAX_ASSET_BYTES) {
    throw new AssetError('PAYLOAD_TOO_LARGE', `Image exceeds ${MAX_ASSET_BYTES} bytes (got ${data.length})`);
  }
  if (!matchesImageSignature(data, mime)) {
    throw new AssetError('INVALID_INPUT', `Image data is not a valid ${mime} file`);
  }
  return mime;
}

const BASE64_PATTERN = /^[A-Za-z0-9+/\s]*={0,2}\s*$/;
const DATA_URL_PREFIX = /^data:([^;,]+);base64,/i;

/**
 * Decodes base64 image data. A `data:<mime>;base64,` prefix is accepted and
 * its MIME type must agree with `mimeType` when both are given.
 */
export function decodeBase64Image(dataBase64: string, mimeType?: string): { data: Buffer; mimeType: string } {
  let payload = dataBase64.trim();
  let mime = mimeType;
  const prefix = DATA_URL_PREFIX.exec(payload);
  if (prefix) {
    const declared = prefix[1]!.toLowerCase();
    if (mime !== undefined && parseAssetMimeType(mime) !== parseAssetMimeType(declared)) {
      throw new AssetError('INVALID_INPUT', `mimeType ${mime} does not match data URL type ${declared}`);
    }
    mime ??= declared;
    payload = payload.slice(prefix[0].length);
  }
  if (mime === undefined) throw new AssetError('INVALID_INPUT', 'mimeType is required');
  if (!BASE64_PATTERN.test(payload)) throw new AssetError('INVALID_INPUT', 'dataBase64 is not valid base64');
  // 4 base64 chars encode 3 bytes; check before decoding a huge payload.
  if (Math.floor((payload.replace(/\s/g, '').length * 3) / 4) > MAX_ASSET_BYTES + 2) {
    throw new AssetError('PAYLOAD_TOO_LARGE', `Image exceeds ${MAX_ASSET_BYTES} bytes`);
  }
  return { data: Buffer.from(payload, 'base64'), mimeType: mime };
}

export function assetUrl(filename: string): string {
  return `${ASSET_URL_PREFIX}/${filename}`;
}

/** Alt text safe to embed in `![alt](url)`: one line, no brackets. */
export function sanitizeAltText(alt: unknown): string {
  if (typeof alt !== 'string') return '';
  return alt
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[[\]\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export type AssetUploadResult = AssetUploadResponse;

export function describeUpload(asset: StoredAsset, alt?: unknown): AssetUploadResult {
  const url = assetUrl(asset.filename);
  return {
    id: asset.id,
    url,
    mimeType: asset.mimeType,
    bytes: asset.bytes,
    markdown: `![${sanitizeAltText(alt)}](${url})`,
  };
}

const newFilename = (mimeType: AssetMimeType): { id: string; filename: string } => {
  const id = randomUUID();
  return { id, filename: `${id}.${ASSET_MIME_TYPES[mimeType]}` };
};

/** In-memory store; the default for `createScenarioServer()` so tests never touch disk. */
export class MemoryAssetStore implements AssetStore {
  readonly #files = new Map<string, AssetFile>();

  save(data: Buffer, mimeType: string): StoredAsset {
    const mime = assertAcceptableImage(data, mimeType);
    const { id, filename } = newFilename(mime);
    this.#files.set(filename, { data: Buffer.from(data), mimeType: mime });
    return { id, filename, mimeType: mime, bytes: data.length };
  }

  get(filename: string): AssetFile | null {
    if (!isValidAssetFilename(filename)) return null;
    return this.#files.get(filename) ?? null;
  }
}

export interface FileAssetStoreOptions {
  /** Directory holding the files, e.g. `path.join(resolveDataDir(), 'assets')`. */
  dir: string;
}

/** Stores each image as `<dir>/<uuid>.<ext>`, written atomically. */
export class FileAssetStore implements AssetStore {
  readonly dir: string;

  constructor(options: FileAssetStoreOptions) {
    this.dir = path.resolve(options.dir);
  }

  save(data: Buffer, mimeType: string): StoredAsset {
    const mime = assertAcceptableImage(data, mimeType);
    const { id, filename } = newFilename(mime);
    mkdirSync(this.dir, { recursive: true });
    const target = path.join(this.dir, filename);
    const temp = `${target}.${process.pid}.tmp`;
    writeFileSync(temp, data, { mode: 0o600 });
    renameSync(temp, target);
    return { id, filename, mimeType: mime, bytes: data.length };
  }

  get(filename: string): AssetFile | null {
    const mimeType = mimeTypeOfFilename(filename);
    if (!mimeType) return null;
    const target = path.join(this.dir, filename);
    if (path.dirname(target) !== this.dir) return null;
    try {
      return { data: readFileSync(target), mimeType };
    } catch {
      return null;
    }
  }
}
