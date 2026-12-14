import { posix } from 'node:path';
import { compareUtf16, DomainError } from '@virtualism/shared';
import { Inflate } from 'fflate';

export const MAX_ARCHIVE_COMPRESSED_BYTES = 64 * 1024 * 1024;
export const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
export const MAX_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 512;
export const INFLATION_RATIO_THRESHOLD_BYTES = 64 * 1024;
export const MAX_INFLATION_RATIO = 100;

export const FAST_DATA_ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.json',
  '.yaml',
  '.yml',
  '.md',
  '.webp',
  '.png',
  '.jpg',
  '.jpeg',
  '.avif',
  '.svg',
  '.ogg',
  '.mp3',
  '.wav',
]);

export const CODE_TRIGGER_EXTENSIONS: ReadonlySet<string> = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.wasm',
]);

export const WORKSPACE_ARCHIVE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...FAST_DATA_ALLOWED_EXTENSIONS,
  '.gif',
  '.ico',
  '.txt',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
]);

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EXTRA_HEADER_ID = 0x0001;
const MAX_EOCD_SEARCH_WINDOW = 22 + 0xffff;

const COMPRESSION_STORE = 0;
const COMPRESSION_DEFLATE = 8;

const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTED = 0x0040;
const FLAG_UTF8 = 0x0800;

const UNIX_MODE_TYPE_MASK = 0o170000;
const UNIX_MODE_SYMLINK = 0o120000;
const UNIX_MODE_REGULAR = 0o100000;
const UNIX_MODE_DIR = 0o040000;

const CRC32_TABLE = buildCrc32Table();

function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const byte = bytes[i] ?? 0;
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryHeader {
  readonly rawName: string;
  readonly normalizedName: string;
  readonly isDirectory: boolean;
  readonly compressionMethod: number;
  readonly gpFlags: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly versionMadeBy: number;
  readonly externalAttributes: number;
}

export interface ZipStructure {
  readonly eocdOffset: number;
  readonly centralDirectoryOffset: number;
  readonly centralDirectorySize: number;
  readonly entries: readonly ZipEntryHeader[];
  readonly strippedRootPrefix?: string;
}

export interface ZipGuardOptions {
  /**
   * - `'fast-data'` (default): enforces strict 13-extension pure-data whitelist.
   * - `'allow-code-extensions'`: additionally admits `.js/.mjs/.cjs/.ts/.wasm` so the dual-track
   *   classifier can stage code-bearing archives for explicit user trust approval.
   * - `'allow-workspace-extensions'`: admits sandboxed workspace project/module authoring files
   *   (`.yaml/.md/.html/.css/.js` and media assets) while rejecting host binaries/scripts.
   */
  readonly extensionPolicy?: 'fast-data' | 'allow-code-extensions' | 'allow-workspace-extensions';
  /** Allow custom limits in unit tests without needing 128 MiB buffers. */
  readonly maxCompressedBytes?: number;
  readonly maxUncompressedBytes?: number;
  readonly maxEntryUncompressedBytes?: number;
  readonly maxEntries?: number;
  readonly inflationRatioThresholdBytes?: number;
  readonly maxInflationRatio?: number;
}

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function hasZip64ExtraField(bytes: Uint8Array, extraStart: number, extraLength: number): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = extraStart;
  const end = extraStart + extraLength;
  while (pos + 4 <= end) {
    const headerId = readU16(view, pos);
    const dataSize = readU16(view, pos + 2);
    if (headerId === ZIP64_EXTRA_HEADER_ID) {
      return true;
    }
    pos += 4 + dataSize;
  }
  return false;
}

function decodeFilename(rawBytes: Uint8Array, gpFlags: number): string {
  if ((gpFlags & FLAG_UTF8) !== 0) {
    return new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  }
  // Standard UTF-8 decode for ASCII/UTF-8 names; reject invalid byte sequences
  return new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
}

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 0x1f) {
      return true;
    }
  }
  return false;
}

function validateZipEntryPath(rawName: string): {
  readonly normalizedName: string;
  readonly isDirectory: boolean;
} {
  if (rawName.length === 0) {
    throw new DomainError('ZIP_INVALID_PATH', 'ZIP archive contains an empty entry path');
  }
  if (hasAsciiControlChar(rawName)) {
    throw new DomainError('ZIP_INVALID_PATH', `ZIP entry path contains control characters`);
  }
  if (rawName.includes('\\')) {
    throw new DomainError(
      'ZIP_PATH_TRAVERSAL',
      `ZIP entry "${rawName}" contains forbidden backslash separator`,
    );
  }
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
    throw new DomainError(
      'ZIP_PATH_TRAVERSAL',
      `ZIP entry "${rawName}" uses forbidden absolute path`,
    );
  }

  const isDirectory = rawName.endsWith('/');
  const trimmed = isDirectory ? rawName.slice(0, -1) : rawName;
  if (trimmed.length === 0) {
    throw new DomainError('ZIP_INVALID_PATH', `ZIP entry "${rawName}" has no path segments`);
  }

  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new DomainError(
        'ZIP_PATH_TRAVERSAL',
        `ZIP entry "${rawName}" contains forbidden path segment "${segment}"`,
      );
    }
  }

  return {
    normalizedName: segments.join('/'),
    isDirectory,
  };
}

function validateUnixFileMode(
  entryName: string,
  versionMadeBy: number,
  externalAttr: number,
): void {
  const hostOs = (versionMadeBy >>> 8) & 0xff;
  // Unix (3) or macOS / Darwin (19) store POSIX st_mode in the upper 16 bits
  if (hostOs !== 3 && hostOs !== 19) {
    return;
  }
  const unixMode = (externalAttr >>> 16) & 0xffff;
  const fileType = unixMode & UNIX_MODE_TYPE_MASK;
  if (fileType === 0) {
    return;
  }
  if (fileType === UNIX_MODE_SYMLINK) {
    throw new DomainError(
      'ZIP_SYMLINK_FORBIDDEN',
      `ZIP entry "${entryName}" is a symbolic link, which is forbidden`,
    );
  }
  if (fileType !== UNIX_MODE_REGULAR && fileType !== UNIX_MODE_DIR) {
    throw new DomainError(
      'ZIP_UNSUPPORTED_FILE_TYPE',
      `ZIP entry "${entryName}" has unsupported POSIX file type 0o${fileType.toString(8)}`,
    );
  }
}

export function getLowercaseExtension(filePath: string): string {
  const base = posix.basename(filePath);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) {
    return '';
  }
  return base.slice(dot).toLowerCase();
}

export function isCodeTriggerExtension(filePath: string): boolean {
  return CODE_TRIGGER_EXTENSIONS.has(getLowercaseExtension(filePath));
}

export function isFastDataExtension(filePath: string): boolean {
  return FAST_DATA_ALLOWED_EXTENSIONS.has(getLowercaseExtension(filePath));
}

function assertAllowedExtension(
  normalizedName: string,
  policy: 'fast-data' | 'allow-code-extensions' | 'allow-workspace-extensions',
): void {
  const ext = getLowercaseExtension(normalizedName);
  if (FAST_DATA_ALLOWED_EXTENSIONS.has(ext)) {
    return;
  }
  if (policy === 'allow-code-extensions' && CODE_TRIGGER_EXTENSIONS.has(ext)) {
    return;
  }
  if (policy === 'allow-workspace-extensions' && WORKSPACE_ARCHIVE_EXTENSIONS.has(ext)) {
    return;
  }
  throw new DomainError(
    'ZIP_DISALLOWED_EXTENSION',
    `ZIP entry "${normalizedName}" has disallowed extension "${ext || '(none)'}"`,
  );
}

/**
 * Locates the End of Central Directory (EOCD) record from the tail of a ZIP or Polyglot PNG+ZIP.
 * Validates both EOCD bounds and first Central Directory signature `0x02014b50`.
 */
export function locateZipEocd(bytes: Uint8Array):
  | {
      readonly eocdOffset: number;
      readonly diskNumber: number;
      readonly cdStartDisk: number;
      readonly entriesOnDisk: number;
      readonly totalEntries: number;
      readonly centralDirectorySize: number;
      readonly centralDirectoryOffset: number;
    }
  | undefined {
  if (bytes.byteLength < 22) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minOffset = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH_WINDOW);

  for (let pos = bytes.byteLength - 22; pos >= minOffset; pos -= 1) {
    if (readU32(view, pos) !== EOCD_SIGNATURE) {
      continue;
    }
    const commentLength = readU16(view, pos + 20);
    if (pos + 22 + commentLength !== bytes.byteLength) {
      continue;
    }
    const diskNumber = readU16(view, pos + 4);
    const cdStartDisk = readU16(view, pos + 6);
    const entriesOnDisk = readU16(view, pos + 8);
    const totalEntries = readU16(view, pos + 10);
    const centralDirectorySize = readU32(view, pos + 12);
    const centralDirectoryOffset = readU32(view, pos + 16);

    // Reject impossible bounds unless ZIP64 sentinels (handled explicitly by caller)
    const isZip64Sentinel =
      diskNumber === 0xffff ||
      cdStartDisk === 0xffff ||
      entriesOnDisk === 0xffff ||
      totalEntries === 0xffff ||
      centralDirectorySize === 0xffffffff ||
      centralDirectoryOffset === 0xffffffff;

    if (!isZip64Sentinel) {
      if (centralDirectoryOffset + centralDirectorySize > pos) {
        continue;
      }
      if (totalEntries > 0) {
        if (centralDirectoryOffset + 4 > pos) {
          continue;
        }
        if (readU32(view, centralDirectoryOffset) !== CD_SIGNATURE) {
          continue;
        }
      }
    }

    return {
      eocdOffset: pos,
      diskNumber,
      cdStartDisk,
      entriesOnDisk,
      totalEntries,
      centralDirectorySize,
      centralDirectoryOffset,
    };
  }
  return undefined;
}

/**
 * Inspects and validates the Central Directory of a ZIP archive (or shifted Polyglot PNG+ZIP)
 * without decompressing entry payloads yet.
 * @throws {DomainError} on any safety violation (size, count, ratio, encryption, ZIP64, symlink, traversal, extension)
 */
export function inspectZipStructure(
  bytes: Uint8Array,
  options?: Readonly<ZipGuardOptions>,
): ZipStructure {
  const maxCompressedBytes = options?.maxCompressedBytes ?? MAX_ARCHIVE_COMPRESSED_BYTES;
  const maxUncompressedBytes = options?.maxUncompressedBytes ?? MAX_ARCHIVE_UNCOMPRESSED_BYTES;
  const maxEntryUncompressedBytes =
    options?.maxEntryUncompressedBytes ?? MAX_ENTRY_UNCOMPRESSED_BYTES;
  const maxEntries = options?.maxEntries ?? MAX_ARCHIVE_ENTRIES;
  const ratioThreshold = options?.inflationRatioThresholdBytes ?? INFLATION_RATIO_THRESHOLD_BYTES;
  const maxRatio = options?.maxInflationRatio ?? MAX_INFLATION_RATIO;
  const extensionPolicy = options?.extensionPolicy ?? 'fast-data';

  if (bytes.byteLength > maxCompressedBytes) {
    throw new DomainError(
      'ZIP_COMPRESSED_LIMIT_EXCEEDED',
      `Archive size ${bytes.byteLength} exceeds maximum ${maxCompressedBytes} bytes`,
    );
  }

  const eocd = locateZipEocd(bytes);
  if (eocd === undefined) {
    throw new DomainError('ZIP_INVALID_ARCHIVE', 'Could not locate a valid ZIP EOCD record');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Reject ZIP64 markers in EOCD or ZIP64 EOCD locator immediately preceding EOCD
  if (
    eocd.diskNumber === 0xffff ||
    eocd.cdStartDisk === 0xffff ||
    eocd.entriesOnDisk === 0xffff ||
    eocd.totalEntries === 0xffff ||
    eocd.centralDirectorySize === 0xffffffff ||
    eocd.centralDirectoryOffset === 0xffffffff ||
    (eocd.eocdOffset >= 20 && readU32(view, eocd.eocdOffset - 20) === ZIP64_EOCD_LOCATOR_SIGNATURE)
  ) {
    throw new DomainError('ZIP_ZIP64_FORBIDDEN', 'ZIP64 archives are rejected');
  }

  if (eocd.diskNumber !== 0 || eocd.cdStartDisk !== 0 || eocd.entriesOnDisk !== eocd.totalEntries) {
    throw new DomainError('ZIP_MULTIDISK_FORBIDDEN', 'Multi-disk ZIP archives are rejected');
  }

  if (eocd.totalEntries > maxEntries) {
    throw new DomainError(
      'ZIP_ENTRY_COUNT_EXCEEDED',
      `Archive contains ${eocd.totalEntries} entries, exceeding limit of ${maxEntries}`,
    );
  }

  const entries: ZipEntryHeader[] = [];
  const seenPaths = new Set<string>();
  let totalUncompressed = 0;
  let pos = eocd.centralDirectoryOffset;
  const cdEnd = eocd.centralDirectoryOffset + eocd.centralDirectorySize;

  for (let index = 0; index < eocd.totalEntries; index += 1) {
    if (pos + 46 > cdEnd) {
      throw new DomainError('ZIP_CORRUPT_DIRECTORY', 'Truncated ZIP Central Directory entry');
    }
    if (readU32(view, pos) !== CD_SIGNATURE) {
      throw new DomainError('ZIP_CORRUPT_DIRECTORY', 'Invalid ZIP Central Directory signature');
    }

    const versionMadeBy = readU16(view, pos + 4);
    const gpFlags = readU16(view, pos + 8);
    const compressionMethod = readU16(view, pos + 10);
    const entryCrc = readU32(view, pos + 16);
    const compressedSize = readU32(view, pos + 20);
    const uncompressedSize = readU32(view, pos + 24);
    const nameLen = readU16(view, pos + 28);
    const extraLen = readU16(view, pos + 30);
    const commentLen = readU16(view, pos + 32);
    const externalAttributes = readU32(view, pos + 38);
    const localHeaderOffset = readU32(view, pos + 42);

    const headerEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdEnd) {
      throw new DomainError('ZIP_CORRUPT_DIRECTORY', 'ZIP Central Directory entry exceeds bounds');
    }

    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    let rawName: string;
    try {
      rawName = decodeFilename(nameBytes, gpFlags);
    } catch (error) {
      throw new DomainError('ZIP_INVALID_FILENAME', 'ZIP entry filename is not valid UTF-8', {
        cause: error,
      });
    }

    if ((gpFlags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTED)) !== 0) {
      throw new DomainError(
        'ZIP_ENCRYPTED_FORBIDDEN',
        `Encrypted ZIP entry "${rawName}" is rejected`,
      );
    }

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      hasZip64ExtraField(bytes, pos + 46 + nameLen, extraLen)
    ) {
      throw new DomainError('ZIP_ZIP64_FORBIDDEN', `ZIP64 entry "${rawName}" is rejected`);
    }

    const { normalizedName, isDirectory } = validateZipEntryPath(rawName);
    validateUnixFileMode(rawName, versionMadeBy, externalAttributes);

    if (!isDirectory) {
      if (seenPaths.has(normalizedName)) {
        throw new DomainError(
          'ZIP_DUPLICATE_ENTRY',
          `Archive contains duplicate entry path "${normalizedName}"`,
        );
      }
      seenPaths.add(normalizedName);

      assertAllowedExtension(normalizedName, extensionPolicy);

      if (compressionMethod !== COMPRESSION_STORE && compressionMethod !== COMPRESSION_DEFLATE) {
        throw new DomainError(
          'ZIP_UNSUPPORTED_COMPRESSION',
          `Entry "${normalizedName}" uses unsupported compression method ${compressionMethod}`,
        );
      }

      if (uncompressedSize > maxEntryUncompressedBytes) {
        throw new DomainError(
          'ZIP_ENTRY_SIZE_EXCEEDED',
          `Entry "${normalizedName}" uncompressed size ${uncompressedSize} exceeds ${maxEntryUncompressedBytes} bytes`,
        );
      }

      totalUncompressed += uncompressedSize;
      if (totalUncompressed > maxUncompressedBytes) {
        throw new DomainError(
          'ZIP_TOTAL_SIZE_EXCEEDED',
          `Archive total uncompressed size ${totalUncompressed} exceeds ${maxUncompressedBytes} bytes`,
        );
      }

      if (uncompressedSize > ratioThreshold) {
        const denominator = Math.max(compressedSize, 1);
        const ratio = uncompressedSize / denominator;
        if (ratio > maxRatio) {
          throw new DomainError(
            'ZIP_INFLATION_RATIO_EXCEEDED',
            `Entry "${normalizedName}" inflation ratio ${ratio.toFixed(1)}:1 exceeds ${maxRatio}:1`,
          );
        }
      }
    }

    entries.push({
      rawName,
      normalizedName,
      isDirectory,
      compressionMethod,
      gpFlags,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      versionMadeBy,
      externalAttributes,
    });

    pos = headerEnd;
  }

  // Optional single-root wrapper normalization (e.g. "my-pack/package.json" -> "package.json")
  const fileEntries = entries.filter((entry) => !entry.isDirectory);
  let strippedRootPrefix: string | undefined;
  const hasRootManifest = fileEntries.some(
    (entry) =>
      entry.normalizedName === 'package.json' ||
      entry.normalizedName === 'project.yaml' ||
      entry.normalizedName === 'project.yml' ||
      entry.normalizedName === 'layer.yaml' ||
      entry.normalizedName === 'layer.yml',
  );
  if (!hasRootManifest && fileEntries.length > 0) {
    const firstSlash = fileEntries[0]?.normalizedName.indexOf('/') ?? -1;
    if (firstSlash > 0) {
      const candidateSingleDir = fileEntries[0]?.normalizedName.slice(0, firstSlash) ?? '';
      if (candidateSingleDir !== 'projects' && candidateSingleDir !== 'modules') {
        const candidatePrefix = `${candidateSingleDir}/`;
        const allSharePrefix = fileEntries.every((entry) =>
          entry.normalizedName.startsWith(candidatePrefix),
        );
        if (
          allSharePrefix &&
          fileEntries.some(
            (entry) =>
              entry.normalizedName === `${candidatePrefix}package.json` ||
              entry.normalizedName === `${candidatePrefix}project.yaml` ||
              entry.normalizedName === `${candidatePrefix}project.yml` ||
              entry.normalizedName === `${candidatePrefix}layer.yaml` ||
              entry.normalizedName === `${candidatePrefix}layer.yml`,
          )
        ) {
          strippedRootPrefix = candidatePrefix;
        }
      }
    }
  }

  const normalizedEntries =
    strippedRootPrefix === undefined
      ? entries
      : entries
          .filter((entry) => !entry.isDirectory)
          .map((entry) => ({
            ...entry,
            normalizedName: entry.normalizedName.slice(strippedRootPrefix.length),
          }));

  return {
    eocdOffset: eocd.eocdOffset,
    centralDirectoryOffset: eocd.centralDirectoryOffset,
    centralDirectorySize: eocd.centralDirectorySize,
    entries: normalizedEntries,
    ...(strippedRootPrefix !== undefined ? { strippedRootPrefix } : {}),
  };
}

function inflateBounded(
  compressed: Uint8Array,
  entryName: string,
  limits: Readonly<{
    maxEntryBytes: number;
    remainingArchiveBytes: number;
    ratioThreshold: number;
    maxRatio: number;
  }>,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let produced = 0;
  const compressedDenominator = Math.max(compressed.byteLength, 1);

  const inflater = new Inflate((chunk) => {
    produced += chunk.byteLength;
    if (produced > limits.maxEntryBytes) {
      throw new DomainError(
        'ZIP_ENTRY_SIZE_EXCEEDED',
        `Entry "${entryName}" expanded past ${limits.maxEntryBytes} bytes during inflation`,
      );
    }
    if (produced > limits.remainingArchiveBytes) {
      throw new DomainError(
        'ZIP_TOTAL_SIZE_EXCEEDED',
        `Archive expanded past total uncompressed limit while inflating "${entryName}"`,
      );
    }
    if (produced > limits.ratioThreshold && produced / compressedDenominator > limits.maxRatio) {
      throw new DomainError(
        'ZIP_INFLATION_RATIO_EXCEEDED',
        `Entry "${entryName}" exceeded ${limits.maxRatio}:1 inflation ratio during decompression`,
      );
    }
    chunks.push(chunk);
  });

  try {
    inflater.push(compressed, true);
  } catch (error) {
    if (error instanceof DomainError) {
      throw error;
    }
    throw new DomainError(
      'ZIP_DECOMPRESS_FAILED',
      `Failed to decompress ZIP entry "${entryName}"`,
      { cause: error },
    );
  }

  const out = new Uint8Array(produced);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Extracts one validated entry from `bytes` using its Central Directory offset, verifying
 * Local File Header flags, streaming inflation bounds, exact size, and IEEE CRC-32.
 */
export function extractZipEntry(
  bytes: Uint8Array,
  entry: Readonly<ZipEntryHeader>,
  limits: Readonly<{
    maxEntryBytes: number;
    remainingArchiveBytes: number;
    ratioThreshold: number;
    maxRatio: number;
  }>,
): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lfhOffset = entry.localHeaderOffset;

  if (lfhOffset + 30 > bytes.byteLength) {
    throw new DomainError(
      'ZIP_CORRUPT_LOCAL_HEADER',
      `Local header for "${entry.normalizedName}" is out of bounds`,
    );
  }
  if (readU32(view, lfhOffset) !== LFH_SIGNATURE) {
    throw new DomainError(
      'ZIP_CORRUPT_LOCAL_HEADER',
      `Invalid Local File Header signature for "${entry.normalizedName}"`,
    );
  }

  const lfhFlags = readU16(view, lfhOffset + 6);
  if ((lfhFlags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTED)) !== 0) {
    throw new DomainError(
      'ZIP_ENCRYPTED_FORBIDDEN',
      `Encrypted ZIP entry "${entry.normalizedName}" is rejected`,
    );
  }

  const lfhNameLen = readU16(view, lfhOffset + 26);
  const lfhExtraLen = readU16(view, lfhOffset + 28);
  if (
    lfhOffset + 30 + lfhNameLen + lfhExtraLen > bytes.byteLength ||
    hasZip64ExtraField(bytes, lfhOffset + 30 + lfhNameLen, lfhExtraLen)
  ) {
    throw new DomainError(
      'ZIP_ZIP64_FORBIDDEN',
      `Invalid or ZIP64 local header for "${entry.normalizedName}"`,
    );
  }

  const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new DomainError(
      'ZIP_CORRUPT_LOCAL_HEADER',
      `Compressed payload for "${entry.normalizedName}" exceeds archive bounds`,
    );
  }

  const compressedSlice = bytes.subarray(dataStart, dataEnd);
  let output: Uint8Array;
  if (entry.compressionMethod === COMPRESSION_STORE) {
    if (compressedSlice.byteLength > limits.maxEntryBytes) {
      throw new DomainError(
        'ZIP_ENTRY_SIZE_EXCEEDED',
        `Entry "${entry.normalizedName}" exceeds single-entry uncompressed limit`,
      );
    }
    if (compressedSlice.byteLength > limits.remainingArchiveBytes) {
      throw new DomainError(
        'ZIP_TOTAL_SIZE_EXCEEDED',
        `Archive exceeds total uncompressed limit at "${entry.normalizedName}"`,
      );
    }
    output = compressedSlice.slice();
  } else {
    output = inflateBounded(compressedSlice, entry.normalizedName, limits);
  }

  if (output.byteLength !== entry.uncompressedSize) {
    throw new DomainError(
      'ZIP_SIZE_MISMATCH',
      `Entry "${entry.normalizedName}" inflated to ${output.byteLength} bytes, expected ${entry.uncompressedSize}`,
    );
  }

  const actualCrc = crc32(output);
  if (actualCrc !== entry.crc32) {
    throw new DomainError(
      'ZIP_CRC_MISMATCH',
      `CRC-32 mismatch for ZIP entry "${entry.normalizedName}"`,
    );
  }

  return output;
}

/**
 * Safely unpacks all file entries in a ZIP (or shifted Polyglot PNG+ZIP) archive after enforcing
 * all ZIP bomb, encryption, ZIP64, symlink, path traversal, and extension whitelist guards.
 */
export function unpackSafeZip(
  bytes: Uint8Array,
  options?: Readonly<ZipGuardOptions>,
): ReadonlyMap<string, Uint8Array> {
  const structure = inspectZipStructure(bytes, options);
  const maxUncompressedBytes = options?.maxUncompressedBytes ?? MAX_ARCHIVE_UNCOMPRESSED_BYTES;
  const maxEntryUncompressedBytes =
    options?.maxEntryUncompressedBytes ?? MAX_ENTRY_UNCOMPRESSED_BYTES;
  const ratioThreshold = options?.inflationRatioThresholdBytes ?? INFLATION_RATIO_THRESHOLD_BYTES;
  const maxRatio = options?.maxInflationRatio ?? MAX_INFLATION_RATIO;

  const files = new Map<string, Uint8Array>();
  let totalProduced = 0;

  const sortedEntries = [...structure.entries]
    .filter((entry) => !entry.isDirectory)
    .sort((a, b) => compareUtf16(a.normalizedName, b.normalizedName));

  for (const entry of sortedEntries) {
    const remaining = maxUncompressedBytes - totalProduced;
    const data = extractZipEntry(bytes, entry, {
      maxEntryBytes: maxEntryUncompressedBytes,
      remainingArchiveBytes: remaining,
      ratioThreshold,
      maxRatio,
    });
    totalProduced += data.byteLength;
    files.set(entry.normalizedName, data);
  }

  return files;
}
