import type { ImportFromUrlRequest, VirtualismRpcResponse } from '@virtualism/shared';
import jsQR from 'jsqr';
import type {
  BundleUploadOutcome,
  TavernRpcClient,
  UploadBundleOptions,
  VirtualismRpcCallResult,
} from '../../../shared/rpc-client.ts';

export type ApproveCodeTrustResponse = VirtualismRpcResponse<'assets/approveCodeTrust'>;
export type ImportFromUrlResponse = VirtualismRpcResponse<'assets/importFromUrl'>;

export interface BundleImportApi {
  uploadBundle(
    bytes: Uint8Array,
    options: Readonly<UploadBundleOptions>,
  ): Promise<VirtualismRpcCallResult<BundleUploadOutcome>>;
  approveCodeTrust(
    stagingId: string,
    approved: boolean,
    signal?: AbortSignal,
  ): Promise<VirtualismRpcCallResult<ApproveCodeTrustResponse>>;
  importFromUrl?(
    request: Readonly<ImportFromUrlRequest>,
    signal?: AbortSignal,
  ): Promise<VirtualismRpcCallResult<ImportFromUrlResponse>>;
}

export function createBundleImportApi(rpc: TavernRpcClient): BundleImportApi {
  return {
    uploadBundle(bytes, options) {
      return rpc.uploadBundle(bytes, options);
    },
    approveCodeTrust(stagingId, approved, signal) {
      return rpc.call('assets/approveCodeTrust', { stagingId, approved }, signal);
    },
    importFromUrl(request, signal) {
      return rpc.call('assets/importFromUrl', request, signal);
    },
  };
}

function parseSafeHttpUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return url.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function cropRgbaSubrect(
  rgba: Uint8ClampedArray,
  fullWidth: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const srcOffset = ((y0 + row) * fullWidth + x0) * 4;
    const dstOffset = row * w * 4;
    out.set(rgba.subarray(srcOffset, srcOffset + w * 4), dstOffset);
  }
  return out;
}

type JsQrFn = typeof jsQR.default;

function isJsQrFn(value: unknown): value is JsQrFn {
  return typeof value === 'function';
}

function invokeJsQr(data: Uint8ClampedArray, width: number, height: number): ReturnType<JsQrFn> {
  const fn: JsQrFn = isJsQrFn(jsQR) ? jsQR : jsQR.default;
  return fn(data, width, height, { inversionAttempts: 'attemptBoth' });
}

/**
 * Decodes a visual QR fallback badge from raw RGBA pixels via `jsqr`.
 * Scans the bottom-right poster quadrant first (where Polyglot badges live),
 * then falls back to scanning the full frame, returning only valid `http(s)` URLs.
 */
export function decodeQrSourceUrlFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): string | undefined {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return undefined;
  }

  const cropW = Math.max(1, Math.floor(width / 2));
  const cropH = Math.max(1, Math.floor(height / 2));
  const x0 = width - cropW;
  const y0 = height - cropH;
  const quadrant = cropRgbaSubrect(rgba, width, x0, y0, cropW, cropH);

  const quadrantResult = invokeJsQr(quadrant, cropW, cropH);
  if (quadrantResult !== null) {
    const safeUrl = parseSafeHttpUrl(quadrantResult.data);
    if (safeUrl !== undefined) {
      return safeUrl;
    }
  }

  const fullResult = invokeJsQr(rgba, width, height);
  if (fullResult !== null) {
    return parseSafeHttpUrl(fullResult.data);
  }

  return undefined;
}

/**
 * Browser-side Level 3 fallback: decodes a lossy-reencoded poster image (`Blob`/`File`)
 * into an offscreen 2D canvas and runs `jsqr` to recover the embedded `sourceUrl`.
 */
export async function scanQrSourceUrlFromBlob(blob: Blob): Promise<string | undefined> {
  if (typeof globalThis.createImageBitmap !== 'function' || typeof document === 'undefined') {
    return undefined;
  }
  try {
    const bitmap = await globalThis.createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) {
        return undefined;
      }
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return decodeQrSourceUrlFromRgba(imageData.data, imageData.width, imageData.height);
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
}
