import { type CasSha256, DomainError } from '@virtualism/shared';
import { computeSha256 } from './cas.ts';
import {
  injectItxtBeforeIend,
  isPngBytes,
  type PolyglotRefMetadata,
  readVirtualismRefFromPng,
  VIRTUALISM_ITXT_KEYWORD,
} from './polyglot/png-chunks.ts';
import {
  type QrBadgeRenderOptions,
  type RgbaFrame,
  renderQrBadgeOnPng,
  scanQrBadgeFromPng,
  scanQrBadgeFromRgba,
} from './polyglot/qr-badge.ts';
import { appendShiftedZipToPng, inspectPolyglotZipOffsets } from './polyglot/zip-offset.ts';

export type { PolyglotRefMetadata, QrBadgeRenderOptions, RgbaFrame };

export interface EncodePolyglotPosterOptions {
  readonly coverPng: Uint8Array;
  readonly zipArchive: Uint8Array;
  readonly sourceUrl?: string;
  /** Draws a translucent corner QR badge for `sourceUrl` when `true` (default: `true` if `sourceUrl` is provided). */
  readonly embedQrBadge?: boolean;
  readonly qrBadgeOptions?: QrBadgeRenderOptions;
}

export interface EncodePolyglotPosterResult {
  readonly polyglotBytes: Uint8Array;
  readonly pngByteLength: number;
  readonly zipSha256: CasSha256;
}

export interface DecodePolyglotInput {
  readonly bytes?: Uint8Array;
  /** Optional decoded RGBA pixels (e.g., from a lossy re-encoded JPEG/WebP image). */
  readonly rgbaFrame?: RgbaFrame;
}

export type PolyglotDecodeResult =
  | {
      readonly kind: 'polyglot-zip';
      readonly tier: 1;
      readonly archiveBytes: Uint8Array;
      readonly eocdOffset: number;
      readonly centralDirectoryOffset: number;
      readonly metadata?: PolyglotRefMetadata;
    }
  | {
      readonly kind: 'remote-fallback-needed';
      readonly tier: 2;
      readonly sourceUrl: string;
      readonly expectedSha256: CasSha256;
    }
  | {
      readonly kind: 'remote-fallback-needed';
      readonly tier: 3;
      readonly sourceUrl: string;
      readonly expectedSha256?: CasSha256;
    }
  | {
      readonly kind: 'unrecognized';
      readonly reason: string;
    };

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Encodes a Polyglot `PNG + ZIP` poster card:
 * 1. Optionally overlays a translucent pure-JS RGBA QR badge for `sourceUrl` in the bottom-right corner.
 * 2. Injects a UTF-8 `iTXt` chunk (`virtualism.ref`) with `{ schemaVersion: 1, sourceUrl?, sha256 }` before `IEND`.
 * 3. Appends the ZIP archive with BOTH Central Directory `localHeaderOffset` (+42) AND EOCD
 *    `centralDirectoryOffset` (+16) shifted by `+pngBytes.byteLength`.
 * @throws {DomainError} on invalid PNG, invalid/ZIP64 archive, or invalid `sourceUrl`
 */
export function encodePolyglotPoster(
  options: Readonly<EncodePolyglotPosterOptions>,
): EncodePolyglotPosterResult {
  const { coverPng, zipArchive, sourceUrl } = options;

  if (sourceUrl !== undefined && !isHttpOrHttpsUrl(sourceUrl)) {
    throw new DomainError(
      'INVALID_SOURCE_URL',
      `Polyglot sourceUrl must be an http(s) URL, got "${sourceUrl}"`,
    );
  }

  const zipSha256 = computeSha256(zipArchive);
  const shouldEmbedQr = (options.embedQrBadge ?? true) && sourceUrl !== undefined;

  const badgedPng = shouldEmbedQr
    ? renderQrBadgeOnPng(coverPng, sourceUrl, options.qrBadgeOptions)
    : coverPng;

  const refPayload: PolyglotRefMetadata = {
    schemaVersion: 1,
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    sha256: zipSha256,
  };

  const pngWithItxt = injectItxtBeforeIend(
    badgedPng,
    VIRTUALISM_ITXT_KEYWORD,
    JSON.stringify(refPayload),
  );

  const polyglotBytes = appendShiftedZipToPng(pngWithItxt, zipArchive);
  return {
    polyglotBytes,
    pngByteLength: pngWithItxt.byteLength,
    zipSha256,
  };
}

/**
 * Executes the 3-tier Polyglot poster decoding fallback chain:
 * - Tier 1: Intact shifted EOCD + Central Directory (`0x02014b50`) + Local File Headers -> direct offline unpack.
 * - Tier 2: Truncated-tail PNG preserving `virtualism.ref` `iTXt` metadata -> `remote-fallback-needed`.
 * - Tier 3: Lossy re-encoded pixels (or metadata-stripped PNG) -> `jsqr` corner QR scan -> `remote-fallback-needed`.
 */
export function decodePolyglotOrFallback(
  input: Readonly<DecodePolyglotInput>,
): PolyglotDecodeResult {
  const { bytes, rgbaFrame } = input;
  let pngMetadata: PolyglotRefMetadata | undefined;

  if (bytes !== undefined) {
    if (isPngBytes(bytes)) {
      pngMetadata = readVirtualismRefFromPng(bytes);
    }

    // Tier 1: Valid intact ZIP / shifted Polyglot PNG+ZIP tail
    const zipOffsets = inspectPolyglotZipOffsets(bytes);
    if (zipOffsets !== undefined) {
      return {
        kind: 'polyglot-zip',
        tier: 1,
        archiveBytes: bytes,
        eocdOffset: zipOffsets.eocdOffset,
        centralDirectoryOffset: zipOffsets.centralDirectoryOffset,
        ...(pngMetadata !== undefined ? { metadata: pngMetadata } : {}),
      };
    }

    // Tier 2: Truncated-tail PNG with intact `virtualism.ref` iTXt chunk
    if (pngMetadata?.sourceUrl !== undefined && isHttpOrHttpsUrl(pngMetadata.sourceUrl)) {
      return {
        kind: 'remote-fallback-needed',
        tier: 2,
        sourceUrl: pngMetadata.sourceUrl,
        expectedSha256: pngMetadata.sha256,
      };
    }
  }

  // Tier 3: Lossy re-encoded RGBA frame or stripped PNG -> pure-JS `jsqr` corner scan
  const qrText =
    rgbaFrame !== undefined
      ? scanQrBadgeFromRgba(rgbaFrame)
      : bytes !== undefined && isPngBytes(bytes)
        ? scanQrBadgeFromPng(bytes)
        : undefined;

  if (qrText !== undefined && isHttpOrHttpsUrl(qrText)) {
    return {
      kind: 'remote-fallback-needed',
      tier: 3,
      sourceUrl: qrText,
      ...(pngMetadata !== undefined ? { expectedSha256: pngMetadata.sha256 } : {}),
    };
  }

  return {
    kind: 'unrecognized',
    reason: 'Input contains no valid ZIP tail, virtualism.ref PNG metadata, or readable QR badge',
  };
}
