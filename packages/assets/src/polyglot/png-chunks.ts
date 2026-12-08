import { type CasSha256, casSha256Schema, DomainError } from '@virtualism/shared';
import { unzlibSync } from 'fflate';
import { z } from 'zod';
import { crc32 } from '../classifier/zip-guard.ts';

export const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const VIRTUALISM_ITXT_KEYWORD = 'virtualism.ref' as const;

export interface PngChunk {
  readonly type: string;
  readonly data: Uint8Array;
  readonly crc: number;
}

export interface PolyglotRefMetadata {
  readonly schemaVersion: 1;
  readonly sourceUrl?: string;
  readonly sha256: CasSha256;
}

const polyglotRefMetadataSchema: z.ZodType<PolyglotRefMetadata> = z
  .object({
    schemaVersion: z.literal(1),
    sourceUrl: z.string().url().optional(),
    sha256: casSha256Schema,
  })
  .transform(
    (raw): PolyglotRefMetadata => ({
      schemaVersion: 1,
      ...(raw.sourceUrl !== undefined ? { sourceUrl: raw.sourceUrl } : {}),
      sha256: raw.sha256,
    }),
  );

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIGNATURE.byteLength) {
    return false;
  }
  for (let i = 0; i < PNG_SIGNATURE.byteLength; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return false;
    }
  }
  return true;
}

function readAscii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/**
 * Parses PNG chunks sequentially up to and including `IEND`, ignoring any trailing Polyglot payload
 * appended after `IEND`. Verifies every chunk's CRC-32.
 * @throws {DomainError} `PNG_INVALID`
 */
export function parsePngChunks(bytes: Uint8Array): {
  readonly chunks: readonly PngChunk[];
  readonly pngByteLength: number;
} {
  if (!isPngBytes(bytes)) {
    throw new DomainError('PNG_INVALID', 'Input does not begin with a valid PNG signature');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: PngChunk[] = [];
  let offset = PNG_SIGNATURE.byteLength;

  while (offset + 12 <= bytes.byteLength) {
    const dataLength = view.getUint32(offset, false);
    const typeStart = offset + 4;
    const dataStart = offset + 8;
    const crcStart = dataStart + dataLength;
    const nextOffset = crcStart + 4;

    if (nextOffset > bytes.byteLength) {
      throw new DomainError('PNG_INVALID', `Truncated PNG chunk at offset ${offset}`);
    }

    const type = readAscii4(bytes, typeStart);
    const typeAndData = bytes.subarray(typeStart, crcStart);
    const expectedCrc = view.getUint32(crcStart, false);
    const actualCrc = crc32(typeAndData);
    if (actualCrc !== expectedCrc) {
      throw new DomainError(
        'PNG_INVALID',
        `PNG chunk "${type}" CRC mismatch (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`,
      );
    }

    const data = bytes.subarray(dataStart, crcStart).slice();
    chunks.push({ type, data, crc: expectedCrc });
    offset = nextOffset;

    if (type === 'IEND') {
      if (chunks[0]?.type !== 'IHDR') {
        throw new DomainError('PNG_INVALID', 'PNG stream must start with an IHDR chunk');
      }
      return { chunks, pngByteLength: offset };
    }
  }

  throw new DomainError('PNG_INVALID', 'PNG stream is missing terminating IEND chunk');
}

export function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  if (type.length !== 4) {
    throw new DomainError('PNG_INVALID', `PNG chunk type must be 4 ASCII chars, got "${type}"`);
  }
  const chunk = new Uint8Array(12 + data.byteLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i) & 0xff;
  }
  chunk.set(data, 8);
  const computedCrc = crc32(chunk.subarray(4, 8 + data.byteLength));
  view.setUint32(8 + data.byteLength, computedCrc, false);
  return chunk;
}

/**
 * Encodes an uncompressed UTF-8 PNG `iTXt` chunk payload per ISO/IEC 15948 §11.3.4.3.
 */
export function buildItxtChunkData(keyword: string, text: string): Uint8Array {
  const keyBytes = new TextEncoder().encode(keyword);
  if (keyBytes.byteLength === 0 || keyBytes.byteLength > 79) {
    throw new DomainError('PNG_INVALID', `PNG iTXt keyword "${keyword}" must be 1..79 bytes`);
  }
  const textBytes = new TextEncoder().encode(text);
  // keyword + \0 + compressionFlag(0) + compressionMethod(0) + lang("") + \0 + translated("") + \0 + text
  const out = new Uint8Array(keyBytes.byteLength + 5 + textBytes.byteLength);
  out.set(keyBytes, 0);
  out[keyBytes.byteLength] = 0;
  out[keyBytes.byteLength + 1] = 0; // uncompressed
  out[keyBytes.byteLength + 2] = 0; // compression method 0
  out[keyBytes.byteLength + 3] = 0; // empty language tag terminator
  out[keyBytes.byteLength + 4] = 0; // empty translated keyword terminator
  out.set(textBytes, keyBytes.byteLength + 5);
  return out;
}

/**
 * Decodes a PNG `iTXt` chunk payload (supports both uncompressed and zlib-compressed text).
 */
export function parseItxtChunkData(
  data: Uint8Array,
): { readonly keyword: string; readonly text: string } | undefined {
  const keyNull = data.indexOf(0);
  if (keyNull <= 0 || keyNull + 5 > data.byteLength) {
    return undefined;
  }
  const keyword = new TextDecoder('latin1').decode(data.subarray(0, keyNull));
  const compressionFlag = data[keyNull + 1] ?? 0;
  const compressionMethod = data[keyNull + 2] ?? 0;
  if (compressionMethod !== 0) {
    return undefined;
  }

  const langNull = data.indexOf(0, keyNull + 3);
  if (langNull < 0) {
    return undefined;
  }
  const translatedNull = data.indexOf(0, langNull + 1);
  if (translatedNull < 0) {
    return undefined;
  }

  const rawTextBytes = data.subarray(translatedNull + 1);
  let textBytes: Uint8Array;
  if (compressionFlag === 0) {
    textBytes = rawTextBytes;
  } else if (compressionFlag === 1) {
    try {
      textBytes = unzlibSync(rawTextBytes);
    } catch {
      return undefined;
    }
  } else {
    return undefined;
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(textBytes);
  return { keyword, text };
}

/**
 * Injects a UTF-8 `iTXt` chunk immediately before `IEND` (replacing any prior `iTXt` chunk
 * with the same keyword) and returns a cleanly terminated PNG byte buffer.
 */
export function injectItxtBeforeIend(
  pngBytes: Uint8Array,
  keyword: string,
  text: string,
): Uint8Array {
  const { chunks } = parsePngChunks(pngBytes);
  const itxtChunk = buildPngChunk('iTXt', buildItxtChunkData(keyword, text));

  const rebuiltChunks: Uint8Array[] = [];
  for (const chunk of chunks) {
    if (chunk.type === 'iTXt') {
      const parsed = parseItxtChunkData(chunk.data);
      if (parsed?.keyword === keyword) {
        continue;
      }
    }
    if (chunk.type === 'IEND') {
      rebuiltChunks.push(itxtChunk);
    }
    rebuiltChunks.push(buildPngChunk(chunk.type, chunk.data));
  }

  let totalLength = PNG_SIGNATURE.byteLength;
  for (const part of rebuiltChunks) {
    totalLength += part.byteLength;
  }

  const output = new Uint8Array(totalLength);
  output.set(PNG_SIGNATURE, 0);
  let offset = PNG_SIGNATURE.byteLength;
  for (const part of rebuiltChunks) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

/**
 * Reads and validates the `virtualism.ref` `iTXt` metadata chunk from a PNG (or Polyglot PNG+ZIP).
 * Returns `undefined` when absent or malformed.
 */
export function readVirtualismRefFromPng(bytes: Uint8Array): PolyglotRefMetadata | undefined {
  if (!isPngBytes(bytes)) {
    return undefined;
  }
  let chunks: readonly PngChunk[];
  try {
    chunks = parsePngChunks(bytes).chunks;
  } catch {
    return undefined;
  }

  for (const chunk of chunks) {
    if (chunk.type !== 'iTXt') {
      continue;
    }
    const parsed = parseItxtChunkData(chunk.data);
    if (parsed?.keyword !== VIRTUALISM_ITXT_KEYWORD) {
      continue;
    }
    try {
      const json: unknown = JSON.parse(parsed.text);
      const validated = polyglotRefMetadataSchema.safeParse(json);
      if (validated.success) {
        return validated.data;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}
