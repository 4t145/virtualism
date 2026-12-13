import { fetchRemoteBytesSafe, MAX_SINGLE_MEDIA_UPLOAD_BYTES } from '@virtualism/assets';
import {
  type CasAssetUri,
  DomainError,
  type ImageAspectRatio,
  type ImageGenRouteConfig,
  type JsonObject,
} from '@virtualism/shared';
import { comfyUiAdapter } from './adapters/comfyui.ts';
import { dashScopeAsyncAdapter } from './adapters/dashscope-async.ts';
import { googleGeminiAdapter } from './adapters/google-gemini.ts';
import { openAiImagesAdapter } from './adapters/openai-images.ts';
import { sdWebUiAdapter } from './adapters/sd-webui.ts';

export interface ReferenceImageBlob {
  readonly uri: CasAssetUri;
  readonly bytes: Uint8Array;
  readonly mimeType: string;
}

export interface ImageProtocolRequest {
  readonly route: ImageGenRouteConfig;
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly aspectRatio: ImageAspectRatio;
  readonly model: string;
  readonly seed?: number;
  readonly apiKey?: string;
  readonly referenceImages: readonly ReferenceImageBlob[];
  readonly signal: AbortSignal;
  readonly fetchImpl: typeof fetch;
  readonly allowPrivateNetworkForTesting?: boolean;
  readonly pollIntervalMs?: number;
  readonly pollTimeoutMs?: number;
}

export interface ImageProtocolResult {
  readonly bytes: Uint8Array;
  readonly mimeType?: string;
  readonly revisedPrompt?: string;
}

export interface ImageProtocolAdapter {
  readonly protocol: string;
  generate(request: Readonly<ImageProtocolRequest>): Promise<ImageProtocolResult>;
}

export const BUILTIN_IMAGE_PROTOCOL_ADAPTERS: readonly ImageProtocolAdapter[] = Object.freeze([
  openAiImagesAdapter,
  googleGeminiAdapter,
  dashScopeAsyncAdapter,
  sdWebUiAdapter,
  comfyUiAdapter,
]);

const DATA_URI_BASE64_PREFIX = /^data:image\/[a-zA-Z0-9.+-]+;base64,/i;
const MAX_ERROR_BODY_CHARS = 512;

export function createAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  return new DOMException(
    typeof reason === 'string' && reason.length > 0 ? reason : 'Operation aborted',
    'AbortError',
  );
}

/**
 * Cooperatively sleeps for `ms` milliseconds, rejecting immediately if `signal` aborts.
 */
export function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Decodes a raw or `data:image/...;base64,` prefixed base64 image string into bytes.
 * @throws {DomainError} `IMAGE_GEN_INVALID_IMAGE_DATA`
 */
export function decodeImageBase64(raw: string): Uint8Array {
  const stripped = raw.trim().replace(DATA_URI_BASE64_PREFIX, '').replace(/\s+/g, '');
  if (stripped.length === 0) {
    throw new DomainError(
      'IMAGE_GEN_INVALID_IMAGE_DATA',
      'Image provider returned empty base64 payload',
    );
  }
  const buf = Buffer.from(stripped, 'base64');
  if (buf.byteLength === 0) {
    throw new DomainError(
      'IMAGE_GEN_INVALID_IMAGE_DATA',
      'Decoded image provider base64 payload is empty',
    );
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export async function readHttpErrorDetail(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    if (text.length === 0) {
      return `HTTP ${response.status}`;
    }
    return `HTTP ${response.status}: ${text.slice(0, MAX_ERROR_BODY_CHARS)}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export async function readBoundedResponseBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  if (response.body === null) {
    const buf = new Uint8Array(await response.arrayBuffer());
    signal.throwIfAborted();
    if (buf.byteLength === 0) {
      throw new DomainError('IMAGE_GEN_EMPTY_OUTPUT', 'Image download returned an empty body');
    }
    if (buf.byteLength > maxBytes) {
      throw new DomainError(
        'IMAGE_GEN_OUTPUT_TOO_LARGE',
        `Generated image size ${buf.byteLength} exceeds maximum of ${maxBytes} bytes`,
      );
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const step = await reader.read();
      if (step.done) {
        break;
      }
      total += step.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('Generated image exceeds maximum byte limit');
        throw new DomainError(
          'IMAGE_GEN_OUTPUT_TOO_LARGE',
          `Generated image stream exceeded maximum of ${maxBytes} bytes`,
        );
      }
      chunks.push(step.value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    throw new DomainError('IMAGE_GEN_EMPTY_OUTPUT', 'Image download returned an empty body');
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Downloads generated image bytes from a provider-returned URL.
 * Same-origin downloads against the explicitly configured `route.baseUrl` (such as a local proxy
 * or ComfyUI `/view`) are fetched directly with a strict streaming byte cap; cross-origin remote
 * URLs always pass through `@virtualism/assets`'s SSRF-guarded `fetchRemoteBytesSafe`.
 *
 * @throws {DomainError} `IMAGE_GEN_DOWNLOAD_FAILED` | `IMAGE_GEN_OUTPUT_TOO_LARGE` | `IMAGE_GEN_EMPTY_OUTPUT`
 */
export async function downloadGeneratedImageBytes(
  imageUrl: string,
  request: Readonly<ImageProtocolRequest>,
): Promise<Uint8Array> {
  request.signal.throwIfAborted();

  let sameOrigin = false;
  try {
    const target = new URL(imageUrl);
    const routeOrigin = new URL(request.route.baseUrl);
    sameOrigin = target.origin === routeOrigin.origin;
  } catch {
    throw new DomainError(
      'IMAGE_GEN_DOWNLOAD_FAILED',
      `Image provider returned invalid download URL "${imageUrl}"`,
    );
  }

  if (sameOrigin) {
    const headers: Record<string, string> = {};
    if (request.apiKey !== undefined && request.apiKey.length > 0) {
      headers['authorization'] = `Bearer ${request.apiKey}`;
    }
    const response = await request.fetchImpl(imageUrl, {
      method: 'GET',
      headers,
      signal: request.signal,
    });
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response);
      throw new DomainError(
        'IMAGE_GEN_DOWNLOAD_FAILED',
        `Failed to download generated image from "${imageUrl}": ${detail}`,
      );
    }
    return readBoundedResponseBytes(response, MAX_SINGLE_MEDIA_UPLOAD_BYTES, request.signal);
  }

  const fetched = await fetchRemoteBytesSafe(imageUrl, {
    fetchImpl: request.fetchImpl,
    signal: request.signal,
    maxBytes: MAX_SINGLE_MEDIA_UPLOAD_BYTES,
    ...(request.allowPrivateNetworkForTesting !== undefined
      ? { allowPrivateNetworkForTesting: request.allowPrivateNetworkForTesting }
      : {}),
  });
  if (!fetched.ok) {
    throw new DomainError(
      'IMAGE_GEN_DOWNLOAD_FAILED',
      `Failed to download generated image (${fetched.reason.code}): ${fetched.reason.message}`,
    );
  }
  return fetched.bytes;
}

export function readStringExtraParam(
  extraParams: Readonly<JsonObject> | undefined,
  key: string,
): string | undefined {
  const val = extraParams?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

export function readNumberExtraParam(
  extraParams: Readonly<JsonObject> | undefined,
  key: string,
): number | undefined {
  const val = extraParams?.[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export function readBooleanExtraParam(
  extraParams: Readonly<JsonObject> | undefined,
  key: string,
): boolean | undefined {
  const val = extraParams?.[key];
  return typeof val === 'boolean' ? val : undefined;
}

export function toArrayBufferCopy(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

export function mimeTypeToFileExtension(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    default:
      return 'png';
  }
}
