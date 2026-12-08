import { DomainError } from '@virtualism/shared';
import { locateZipEocd } from '../classifier/zip-guard.ts';

const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;
const MAX_UINT32 = 0xffffffff;

export interface ShiftedZipOffsets {
  readonly eocdOffset: number;
  readonly centralDirectoryOffset: number;
  readonly localHeaderOffsets: readonly number[];
}

/**
 * Produces a copy of `zipBytes` with BOTH:
 * 1. every Central Directory entry's `localHeaderOffset` (+42, uint32LE) shifted by `+byteShift`, and
 * 2. EOCD's `centralDirectoryOffset` (+16, uint32LE) shifted by `+byteShift`.
 *
 * This allows concatenating `pngBytes || shiftedZip` into a standards-compliant PNG+ZIP polyglot
 * readable by standard `unzip` and random-access ZIP parsers without stripping the PNG prefix.
 * @throws {DomainError} `ZIP_INVALID_ARCHIVE` | `ZIP_ZIP64_FORBIDDEN` | `ZIP_OFFSET_OVERFLOW`
 */
export function shiftZipOffsets(zipBytes: Uint8Array, byteShift: number): Uint8Array {
  if (!Number.isInteger(byteShift) || byteShift < 0) {
    throw new DomainError(
      'ZIP_INVALID_SHIFT',
      `ZIP offset shift must be a non-negative integer, got ${String(byteShift)}`,
    );
  }

  const shifted = zipBytes.slice();
  const eocd = locateZipEocd(shifted);
  if (eocd === undefined) {
    throw new DomainError('ZIP_INVALID_ARCHIVE', 'Cannot shift offsets: invalid ZIP EOCD');
  }
  if (
    eocd.centralDirectoryOffset === MAX_UINT32 ||
    eocd.centralDirectorySize === MAX_UINT32 ||
    eocd.totalEntries === 0xffff
  ) {
    throw new DomainError('ZIP_ZIP64_FORBIDDEN', 'Cannot shift offsets of a ZIP64 archive');
  }

  const nextCdOffset = eocd.centralDirectoryOffset + byteShift;
  if (nextCdOffset > MAX_UINT32) {
    throw new DomainError(
      'ZIP_OFFSET_OVERFLOW',
      `Shifted central directory offset ${nextCdOffset} overflows 32-bit ZIP header`,
    );
  }

  const view = new DataView(shifted.buffer, shifted.byteOffset, shifted.byteLength);
  let pos = eocd.centralDirectoryOffset;
  const cdEnd = eocd.centralDirectoryOffset + eocd.centralDirectorySize;

  for (let i = 0; i < eocd.totalEntries; i += 1) {
    if (pos + 46 > cdEnd || view.getUint32(pos, true) !== CD_SIGNATURE) {
      throw new DomainError(
        'ZIP_CORRUPT_DIRECTORY',
        `Corrupt Central Directory entry #${i} while shifting ZIP offsets`,
      );
    }

    const origLocalOffset = view.getUint32(pos + 42, true);
    if (origLocalOffset === MAX_UINT32) {
      throw new DomainError('ZIP_ZIP64_FORBIDDEN', 'ZIP64 local header offset cannot be shifted');
    }
    const nextLocalOffset = origLocalOffset + byteShift;
    if (nextLocalOffset > MAX_UINT32) {
      throw new DomainError(
        'ZIP_OFFSET_OVERFLOW',
        `Shifted local header offset ${nextLocalOffset} overflows 32-bit ZIP header`,
      );
    }
    view.setUint32(pos + 42, nextLocalOffset >>> 0, true);

    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    pos += 46 + nameLen + extraLen + commentLen;
  }

  // Shift EOCD centralDirectoryOffset (+16)
  view.setUint32(eocd.eocdOffset + 16, nextCdOffset >>> 0, true);
  return shifted;
}

/**
 * Concatenates a closed PNG prefix with a dual-offset-shifted ZIP payload.
 */
export function appendShiftedZipToPng(pngBytes: Uint8Array, zipBytes: Uint8Array): Uint8Array {
  const shiftedZip = shiftZipOffsets(zipBytes, pngBytes.byteLength);
  const polyglot = new Uint8Array(pngBytes.byteLength + shiftedZip.byteLength);
  polyglot.set(pngBytes, 0);
  polyglot.set(shiftedZip, pngBytes.byteLength);
  return polyglot;
}

/**
 * Inspects EOCD, Central Directory, and every referenced Local File Header signature (`0x04034b50`)
 * to verify whether `bytes` carries a valid intact ZIP or Polyglot PNG+ZIP tail.
 */
export function inspectPolyglotZipOffsets(bytes: Uint8Array): ShiftedZipOffsets | undefined {
  const eocd = locateZipEocd(bytes);
  if (eocd === undefined) {
    return undefined;
  }
  if (
    eocd.totalEntries === 0xffff ||
    eocd.centralDirectoryOffset === MAX_UINT32 ||
    eocd.centralDirectorySize === MAX_UINT32
  ) {
    return undefined;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const localHeaderOffsets: number[] = [];
  let pos = eocd.centralDirectoryOffset;
  const cdEnd = eocd.centralDirectoryOffset + eocd.centralDirectorySize;

  for (let i = 0; i < eocd.totalEntries; i += 1) {
    if (pos + 46 > cdEnd || view.getUint32(pos, true) !== CD_SIGNATURE) {
      return undefined;
    }
    const localOffset = view.getUint32(pos + 42, true);
    if (localOffset + 30 > eocd.centralDirectoryOffset) {
      return undefined;
    }
    if (view.getUint32(localOffset, true) !== LFH_SIGNATURE) {
      return undefined;
    }
    localHeaderOffsets.push(localOffset);

    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    pos += 46 + nameLen + extraLen + commentLen;
  }

  return {
    eocdOffset: eocd.eocdOffset,
    centralDirectoryOffset: eocd.centralDirectoryOffset,
    localHeaderOffsets,
  };
}
