import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import {
  type CasAssetUri,
  type CasSha256,
  DomainError,
  formatCasAssetUri,
  parseCasSha256,
} from '@virtualism/shared';
import { defaultVirtualismRootDir } from './db.ts';

export type SupportedMediaMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'image/gif'
  | 'image/avif'
  | 'image/svg+xml'
  | 'audio/ogg'
  | 'audio/mpeg'
  | 'audio/wav';

const EXT_TO_MIME: Readonly<Record<string, SupportedMediaMime>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const MIME_TO_EXT: Readonly<Record<SupportedMediaMime, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
};

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function matchesBytesAt(bytes: Uint8Array, offset: number, pattern: readonly number[]): boolean {
  if (bytes.byteLength < offset + pattern.length) {
    return false;
  }
  for (let i = 0; i < pattern.length; i += 1) {
    if (bytes[offset + i] !== pattern[i]) {
      return false;
    }
  }
  return true;
}

function readAsciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.byteLength < offset + length) {
    return '';
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function isAvifBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) {
    return false;
  }
  if (readAsciiAt(bytes, 4, 4) !== 'ftyp') {
    return false;
  }
  const majorBrand = readAsciiAt(bytes, 8, 4);
  if (majorBrand === 'avif' || majorBrand === 'avis') {
    return true;
  }
  const boxSize =
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
    0;
  const limit = Math.min(bytes.byteLength, boxSize > 16 ? boxSize : 64);
  for (let offset = 16; offset + 4 <= limit; offset += 4) {
    const compat = readAsciiAt(bytes, offset, 4);
    if (compat === 'avif' || compat === 'avis') {
      return true;
    }
  }
  return false;
}

function isSvgBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.byteLength, 4096);
  const sample = bytes.subarray(0, sampleLen);
  // Reject NUL bytes (binary files masquerading as SVG)
  for (let i = 0; i < sample.byteLength; i += 1) {
    if (sample[i] === 0) {
      return false;
    }
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(sample);
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  if (!trimmed.startsWith('<')) {
    return false;
  }
  return /<svg(?:\s|>|\/)/i.test(trimmed);
}

function isMp3FrameSync(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  const b2 = bytes[2] ?? 0;
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
    return false;
  }
  const versionBits = (b1 >> 3) & 0x03;
  const layerBits = (b1 >> 1) & 0x03;
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  // MPEG version 01 is reserved, layer 00 is reserved, bitrate 1111 and sampleRate 11 are invalid
  return (
    versionBits !== 0x01 && layerBits !== 0x00 && bitrateIdx !== 0x0f && sampleRateIdx !== 0x03
  );
}

/**
 * Sniffs the canonical media MIME type from file magic bytes (or SVG root markup).
 * Returns `undefined` when the payload does not match any supported media format.
 */
export function sniffMediaMimeType(bytes: Uint8Array): SupportedMediaMime | undefined {
  if (bytes.byteLength === 0) {
    return undefined;
  }
  if (matchesBytesAt(bytes, 0, PNG_MAGIC)) {
    return 'image/png';
  }
  if (matchesBytesAt(bytes, 0, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  if (readAsciiAt(bytes, 0, 4) === 'RIFF' && readAsciiAt(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  if (readAsciiAt(bytes, 0, 6) === 'GIF87a' || readAsciiAt(bytes, 0, 6) === 'GIF89a') {
    return 'image/gif';
  }
  if (isAvifBytes(bytes)) {
    return 'image/avif';
  }
  if (readAsciiAt(bytes, 0, 4) === 'OggS') {
    return 'audio/ogg';
  }
  if (readAsciiAt(bytes, 0, 4) === 'RIFF' && readAsciiAt(bytes, 8, 4) === 'WAVE') {
    return 'audio/wav';
  }
  if (readAsciiAt(bytes, 0, 3) === 'ID3' || isMp3FrameSync(bytes)) {
    return 'audio/mpeg';
  }
  if (isSvgBytes(bytes)) {
    return 'image/svg+xml';
  }
  return undefined;
}

export function extensionToMimeType(pathOrExt: string): SupportedMediaMime | undefined {
  const normalized = pathOrExt.startsWith('.')
    ? pathOrExt.toLowerCase()
    : extname(pathOrExt).toLowerCase();
  return Object.hasOwn(EXT_TO_MIME, normalized) ? EXT_TO_MIME[normalized] : undefined;
}

export function mimeTypeToExtension(mimeType: SupportedMediaMime): string {
  return MIME_TO_EXT[mimeType];
}

export function computeSha256(bytes: Uint8Array): CasSha256 {
  const hex = createHash('sha256').update(bytes).digest('hex');
  return parseCasSha256(hex);
}

export interface CasPutOptions {
  readonly expectedMimeType?: SupportedMediaMime;
  readonly signal?: AbortSignal;
}

export interface CasPutResult {
  readonly sha256: CasSha256;
  readonly uri: CasAssetUri;
  readonly mimeType: SupportedMediaMime;
  readonly sizeBytes: number;
  readonly deduplicated: boolean;
}

export interface CasReadResult {
  readonly bytes: Uint8Array;
  readonly mimeType: SupportedMediaMime;
}

export interface CasStoreOptions {
  /** Base Virtualism data directory (defaults to `$DSH_HOME/virtualism`). */
  readonly rootDir?: string;
}

function isErrnoWithCode(error: unknown, code: string): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  return Reflect.get(error, 'code') === code;
}

/**
 * SHA-256 content-addressed media store persisted under
 * `<virtualismRoot>/cas/sha256/<2-char-prefix>/<64-hex>` with atomic rename writes.
 */
export class CasStore {
  readonly rootDir: string;
  readonly casSha256Dir: string;

  constructor(options?: Readonly<CasStoreOptions>) {
    this.rootDir = options?.rootDir ?? defaultVirtualismRootDir();
    this.casSha256Dir = join(this.rootDir, 'cas', 'sha256');
  }

  getAssetPath(sha256: CasSha256): string {
    const validated = parseCasSha256(sha256);
    return join(this.casSha256Dir, validated.slice(0, 2), validated);
  }

  /**
   * Validates media magic bytes, computes SHA-256, and stores bytes atomically with deduplication.
   * @throws {DomainError} `EMPTY_MEDIA_ASSET` | `UNSUPPORTED_MEDIA_TYPE` | `MIME_MISMATCH`
   */
  async putAsset(bytes: Uint8Array, options?: Readonly<CasPutOptions>): Promise<CasPutResult> {
    options?.signal?.throwIfAborted();
    if (bytes.byteLength === 0) {
      throw new DomainError('EMPTY_MEDIA_ASSET', 'Cannot store an empty media asset in CAS');
    }

    const sniffed = sniffMediaMimeType(bytes);
    if (sniffed === undefined) {
      throw new DomainError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Media asset magic bytes do not match any supported image or audio format',
      );
    }
    if (options?.expectedMimeType !== undefined && sniffed !== options.expectedMimeType) {
      throw new DomainError(
        'MIME_MISMATCH',
        `Media asset sniffed as "${sniffed}" but expected "${options.expectedMimeType}"`,
      );
    }

    const sha256 = computeSha256(bytes);
    const uri = formatCasAssetUri(sha256);
    const targetPath = this.getAssetPath(sha256);

    try {
      const existingStat = await stat(targetPath);
      if (existingStat.isFile() && existingStat.size === bytes.byteLength) {
        return {
          sha256,
          uri,
          mimeType: sniffed,
          sizeBytes: bytes.byteLength,
          deduplicated: true,
        };
      }
    } catch (error) {
      if (!isErrnoWithCode(error, 'ENOENT')) {
        throw error;
      }
    }

    options?.signal?.throwIfAborted();
    const bucketDir = dirname(targetPath);
    await mkdir(bucketDir, { recursive: true });

    const tempPath = join(bucketDir, `.${sha256}.${randomBytes(8).toString('hex')}.tmp`);
    try {
      await writeFile(tempPath, bytes);
      options?.signal?.throwIfAborted();
      await rename(tempPath, targetPath);
    } catch (error) {
      try {
        await unlink(tempPath);
      } catch (cleanupError) {
        if (!isErrnoWithCode(cleanupError, 'ENOENT')) {
          throw new DomainError(
            'CAS_WRITE_CLEANUP_FAILED',
            `Failed to remove temp CAS file "${tempPath}"`,
            { cause: cleanupError },
          );
        }
      }
      throw error;
    }

    return {
      sha256,
      uri,
      mimeType: sniffed,
      sizeBytes: bytes.byteLength,
      deduplicated: false,
    };
  }

  async hasAsset(sha256: CasSha256, signal?: AbortSignal): Promise<boolean> {
    signal?.throwIfAborted();
    const targetPath = this.getAssetPath(sha256);
    try {
      const info = await stat(targetPath);
      return info.isFile();
    } catch (error) {
      if (isErrnoWithCode(error, 'ENOENT')) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Reads and integrity-checks a CAS media asset by SHA-256 digest.
   * Returns `undefined` when the asset does not exist.
   * @throws {DomainError} `INVALID_CAS_SHA256` | `CAS_CORRUPT_ASSET`
   */
  async readCasAsset(sha256: CasSha256, signal?: AbortSignal): Promise<CasReadResult | undefined> {
    signal?.throwIfAborted();
    const validated = parseCasSha256(sha256);
    const targetPath = this.getAssetPath(validated);

    let buffer: Buffer;
    try {
      buffer = await readFile(targetPath);
    } catch (error) {
      if (isErrnoWithCode(error, 'ENOENT')) {
        return undefined;
      }
      throw error;
    }

    signal?.throwIfAborted();
    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const actualSha = computeSha256(bytes);
    if (actualSha !== validated) {
      throw new DomainError(
        'CAS_CORRUPT_ASSET',
        `CAS integrity mismatch for "${validated}": got "${actualSha}"`,
      );
    }
    const mimeType = sniffMediaMimeType(bytes);
    if (mimeType === undefined) {
      throw new DomainError(
        'CAS_CORRUPT_ASSET',
        `CAS asset "${validated}" failed media MIME sniffing`,
      );
    }
    return { bytes, mimeType };
  }
}
