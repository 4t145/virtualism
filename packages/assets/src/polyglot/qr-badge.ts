import { DomainError } from '@virtualism/shared';
import jsQRModule from 'jsqr';
import { PNG } from 'pngjs';
import QRCode from 'qrcode';
import { parsePngChunks } from './png-chunks.ts';

const decodeQrPixels: typeof jsQRModule.default = (data, width, height, providedOptions) => {
  if (typeof jsQRModule.default === 'function') {
    return jsQRModule.default(data, width, height, providedOptions);
  }
  const callable: unknown = jsQRModule;
  if (typeof callable === 'function') {
    return Reflect.apply(callable, undefined, [data, width, height, providedOptions]);
  }
  return null;
};

export interface QrBadgeRenderOptions {
  /** Quiet-zone padding in QR modules around the matrix (default: 4, ISO standard). */
  readonly quietZoneModules?: number;
  /** Safe margin in pixels from the bottom-right edges of the poster (default: 8). */
  readonly cornerMarginPx?: number;
  /** Translucent backdrop opacity in [0.5, 1] (default: 0.92 for high jsQR reliability). */
  readonly backgroundAlpha?: number;
  /** Dark module opacity in [0.7, 1] (default: 0.98). */
  readonly foregroundAlpha?: number;
}

export interface RgbaFrame {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

function blendPixel(
  dst: Uint8Array,
  idx: number,
  srcR: number,
  srcG: number,
  srcB: number,
  alpha: number,
): void {
  const inv = 1 - alpha;
  const dstR = dst[idx] ?? 0;
  const dstG = dst[idx + 1] ?? 0;
  const dstB = dst[idx + 2] ?? 0;
  dst[idx] = Math.round(srcR * alpha + dstR * inv);
  dst[idx + 1] = Math.round(srcG * alpha + dstG * inv);
  dst[idx + 2] = Math.round(srcB * alpha + dstB * inv);
  dst[idx + 3] = 255;
}

/**
 * Draws a pure-JS translucent QR badge encoding `payloadText` into the bottom-right safe margin
 * of a PNG image (zero native canvas dependencies).
 * @throws {DomainError} `PNG_INVALID` | `QR_BADGE_COVER_TOO_SMALL`
 */
export function renderQrBadgeOnPng(
  coverPng: Uint8Array,
  payloadText: string,
  options?: Readonly<QrBadgeRenderOptions>,
): Uint8Array {
  let png: PNG;
  try {
    const { pngByteLength } = parsePngChunks(coverPng);
    png = PNG.sync.read(Buffer.from(coverPng.subarray(0, pngByteLength)));
  } catch (error) {
    throw new DomainError('PNG_INVALID', 'Failed to decode cover PNG for QR badge overlay', {
      cause: error,
    });
  }

  const qr = QRCode.create(payloadText, { errorCorrectionLevel: 'M' });
  const matrixSize = qr.modules.size;
  const quietZone = options?.quietZoneModules ?? 4;
  const totalModules = matrixSize + quietZone * 2;
  const marginPx = options?.cornerMarginPx ?? 8;
  const bgAlpha = Math.min(1, Math.max(0.5, options?.backgroundAlpha ?? 0.92));
  const fgAlpha = Math.min(1, Math.max(0.7, options?.foregroundAlpha ?? 0.98));

  const minSide = Math.min(png.width, png.height);
  const availableSpace = minSide - marginPx * 2;
  if (availableSpace < totalModules) {
    throw new DomainError(
      'QR_BADGE_COVER_TOO_SMALL',
      `Cover PNG (${png.width}x${png.height}) is too small to fit QR badge (${totalModules}px min)`,
    );
  }

  // Target roughly 35% of the shorter edge while guaranteeing crisp integer module scaling
  const preferredBadgePx = Math.floor(minSide * 0.38);
  let modulePx = Math.floor(preferredBadgePx / totalModules);
  if (modulePx < 2 && availableSpace >= totalModules * 2) {
    modulePx = 2;
  }
  if (modulePx < 1) {
    modulePx = 1;
  }
  modulePx = Math.min(modulePx, Math.floor(availableSpace / totalModules), 5);

  const badgeSizePx = totalModules * modulePx;
  const startX = png.width - marginPx - badgeSizePx;
  const startY = png.height - marginPx - badgeSizePx;

  for (let row = 0; row < totalModules; row += 1) {
    for (let col = 0; col < totalModules; col += 1) {
      const mRow = row - quietZone;
      const mCol = col - quietZone;
      const isDark =
        mRow >= 0 &&
        mRow < matrixSize &&
        mCol >= 0 &&
        mCol < matrixSize &&
        qr.modules.get(mRow, mCol) !== 0;

      const srcR = isDark ? 12 : 252;
      const srcG = isDark ? 12 : 252;
      const srcB = isDark ? 16 : 255;
      const alpha = isDark ? fgAlpha : bgAlpha;

      const pyBase = startY + row * modulePx;
      const pxBase = startX + col * modulePx;
      for (let dy = 0; dy < modulePx; dy += 1) {
        const py = pyBase + dy;
        for (let dx = 0; dx < modulePx; dx += 1) {
          const px = pxBase + dx;
          const idx = (py * png.width + px) * 4;
          blendPixel(png.data, idx, srcR, srcG, srcB, alpha);
        }
      }
    }
  }

  const outBuf = PNG.sync.write(png, { colorType: 6 });
  return new Uint8Array(outBuf.buffer, outBuf.byteOffset, outBuf.byteLength);
}

function cropRgbaRegion(
  frame: Readonly<RgbaFrame>,
  x: number,
  y: number,
  cropWidth: number,
  cropHeight: number,
): RgbaFrame {
  const out = new Uint8ClampedArray(cropWidth * cropHeight * 4);
  for (let row = 0; row < cropHeight; row += 1) {
    const srcRowStart = ((y + row) * frame.width + x) * 4;
    const dstRowStart = row * cropWidth * 4;
    out.set(frame.data.subarray(srcRowStart, srcRowStart + cropWidth * 4), dstRowStart);
  }
  return { data: out, width: cropWidth, height: cropHeight };
}

/**
 * Decodes an RGBA frame using pure-JS `jsqr`, prioritizing the bottom-right corner badge region
 * before falling back to a full-frame scan.
 */
export function scanQrBadgeFromRgba(frame: Readonly<RgbaFrame>): string | undefined {
  if (frame.width <= 0 || frame.height <= 0) {
    return undefined;
  }
  if (frame.data.byteLength < frame.width * frame.height * 4) {
    return undefined;
  }

  // First try bottom-right 60% corner crop for fast badge isolation
  const cropW = Math.min(frame.width, Math.max(64, Math.ceil(frame.width * 0.6)));
  const cropH = Math.min(frame.height, Math.max(64, Math.ceil(frame.height * 0.6)));
  if (cropW < frame.width || cropH < frame.height) {
    const crop = cropRgbaRegion(frame, frame.width - cropW, frame.height - cropH, cropW, cropH);
    const cornerHit = decodeQrPixels(crop.data, crop.width, crop.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (cornerHit !== null && cornerHit.data.trim().length > 0) {
      return cornerHit.data.trim();
    }
  }

  const fullHit = decodeQrPixels(frame.data, frame.width, frame.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (fullHit !== null && fullHit.data.trim().length > 0) {
    return fullHit.data.trim();
  }
  return undefined;
}

/**
 * Decodes PNG bytes into an RGBA frame and scans for a visual QR badge.
 */
export function decodePngToRgba(pngBytes: Uint8Array): RgbaFrame | undefined {
  try {
    const { pngByteLength } = parsePngChunks(pngBytes);
    const parsed = PNG.sync.read(Buffer.from(pngBytes.subarray(0, pngByteLength)));
    const data = new Uint8ClampedArray(
      parsed.data.buffer,
      parsed.data.byteOffset,
      parsed.data.byteLength,
    );
    return {
      data,
      width: parsed.width,
      height: parsed.height,
    };
  } catch {
    return undefined;
  }
}

export function scanQrBadgeFromPng(pngBytes: Uint8Array): string | undefined {
  const frame = decodePngToRgba(pngBytes);
  if (frame === undefined) {
    return undefined;
  }
  return scanQrBadgeFromRgba(frame);
}
