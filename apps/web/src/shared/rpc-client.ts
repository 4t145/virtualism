import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client';
import {
  type AssetUri,
  CAS_ASSET_URI_PREFIX,
  type CasSha256,
  extractCasSha256,
  type PendingCodeTrustSummary,
  parseCasAssetUri,
  parseCasSha256,
  parseWorkspaceAssetUri,
  VIRTUALISM_FETCH_ASSET_PATH,
  VIRTUALISM_FETCH_CAS_PATH,
  VIRTUALISM_FETCH_UPLOAD_PATH,
  VIRTUALISM_RPC_CHANNEL,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcEndpoint,
  type VirtualismRpcRequestInput,
  type VirtualismRpcResponse,
  WORKSPACE_ASSET_URI_PREFIX,
} from '@virtualism/shared';
import { z } from 'zod';

export interface VirtualismRpcError {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

export type VirtualismRpcCallResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: VirtualismRpcError };

const pendingCodeTrustSchema: z.ZodType<PendingCodeTrustSummary> = z.object({
  stagingId: z.string().min(1),
  packageName: z.string().min(1),
  version: z.string().min(1),
  codeEntries: z.array(z.string()),
  externalCodeDeps: z.array(z.string()),
  createdAtMs: z.number().int().nonnegative(),
});

const importCountsSchema = z.object({
  worlds: z.number().int().nonnegative().default(0),
  characters: z.number().int().nonnegative().default(0),
  scenarios: z.number().int().nonnegative().default(0),
  overlays: z.number().int().nonnegative().default(0),
});

export type BundleUploadOutcome =
  | {
      readonly kind: 'imported-fast';
      readonly packageName: string;
      readonly version: string;
      readonly counts: {
        readonly worlds: number;
        readonly characters: number;
        readonly scenarios: number;
        readonly overlays: number;
      };
      readonly layerCount: number;
    }
  | {
      readonly kind: 'requires-code-trust';
      readonly pending: PendingCodeTrustSummary;
    }
  | {
      readonly kind: 'remote-fallback-needed';
      readonly sourceUrl?: string;
      readonly expectedSha256?: string;
      readonly reason?: string;
    }
  | {
      readonly kind: 'rejected';
      readonly code: string;
      readonly message: string;
    };

const rejectedReasonSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
});

const uploadErrorEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
  }),
});

const uploadOutcomeEnvelopeSchema = z.object({
  ok: z.boolean(),
  outcome: z.unknown(),
});

const bundleUploadOutcomeSchema: z.ZodType<BundleUploadOutcome> = z.union([
  z
    .object({
      kind: z.literal('imported-fast'),
      packageName: z.string().min(1),
      version: z.string().min(1),
      counts: importCountsSchema.optional(),
      layerIds: z.array(z.string()).optional(),
    })
    .transform((raw) => ({
      kind: raw.kind,
      packageName: raw.packageName,
      version: raw.version,
      counts: raw.counts ?? { worlds: 0, characters: 0, scenarios: 0, overlays: 0 },
      layerCount: raw.layerIds?.length ?? 0,
    })),
  z.object({
    kind: z.literal('requires-code-trust'),
    pending: pendingCodeTrustSchema,
  }),
  z
    .object({
      kind: z.literal('remote-fallback-needed'),
      sourceUrl: z.string().min(1).optional(),
      expectedSha256: z.string().min(1).optional(),
      reason: z.string().optional(),
    })
    .transform((raw) => ({
      kind: raw.kind,
      ...(raw.sourceUrl !== undefined ? { sourceUrl: raw.sourceUrl } : {}),
      ...(raw.expectedSha256 !== undefined ? { expectedSha256: raw.expectedSha256 } : {}),
      ...(raw.reason !== undefined ? { reason: raw.reason } : {}),
    })),
  z
    .object({
      kind: z.literal('rejected'),
      reason: rejectedReasonSchema,
    })
    .transform((raw) => ({
      kind: raw.kind,
      code: raw.reason.code,
      message: raw.reason.message,
    })),
  z.object({
    kind: z.literal('rejected'),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
]);

export interface UploadBundleOptions {
  readonly fileName: string;
  readonly mimeType: string;
  readonly signal?: AbortSignal;
}

export interface TavernRpcClient {
  call<E extends VirtualismRpcEndpoint>(
    endpoint: E,
    payload: VirtualismRpcRequestInput<E>,
    signal?: AbortSignal,
  ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>>;
  uploadBundle(
    bytes: Uint8Array,
    options: Readonly<UploadBundleOptions>,
  ): Promise<VirtualismRpcCallResult<BundleUploadOutcome>>;
  resolveCasUrl(uriOrSha256: AssetUri | CasSha256): string;
  resolveAssetUrl(uriOrSha256: AssetUri | CasSha256 | string): string;
}

export interface CreateTavernRpcClientOptions {
  readonly fetchImpl?: typeof fetch;
}

/**
 * Resolves a validated `vt-asset://<scope>/<ownerId>/<relPath>` URI, `cas://sha256/<hex>` URI,
 * or 64-char SHA-256 digest to its authenticated Host Fetch URL.
 */
export function resolveAssetUrl(uriOrSha256: AssetUri | CasSha256 | string): string {
  const trimmed = uriOrSha256.trim();
  if (trimmed.startsWith(WORKSPACE_ASSET_URI_PREFIX)) {
    const parsed = parseWorkspaceAssetUri(trimmed);
    return `${VIRTUALISM_FETCH_ASSET_PATH}?uri=${encodeURIComponent(parsed)}`;
  }
  const sha256 = trimmed.startsWith(CAS_ASSET_URI_PREFIX)
    ? extractCasSha256(parseCasAssetUri(trimmed))
    : parseCasSha256(trimmed);
  return `${VIRTUALISM_FETCH_CAS_PATH}?sha256=${encodeURIComponent(sha256)}`;
}

/**
 * Resolves an asset URI (`vt-asset://...` or `cas://sha256/<hex>`) or 64-char SHA-256 digest.
 */
export function resolveCasAssetUrl(uriOrSha256: AssetUri | CasSha256 | string): string {
  return resolveAssetUrl(uriOrSha256);
}

/**
 * Strongly typed client wrapper around `ctx.connection.rpc.call('/virtualism', ...)`
 * with bidirectional Zod schema validation via `VIRTUALISM_RPC_SCHEMAS`.
 */
export function createTavernRpcClient(
  rpc: ClientConnectionRpc,
  options?: Readonly<CreateTavernRpcClientOptions>,
): TavernRpcClient {
  const fetchFn: typeof fetch = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);

  return {
    async call<E extends VirtualismRpcEndpoint>(
      endpoint: E,
      payload: VirtualismRpcRequestInput<E>,
      signal?: AbortSignal,
    ): Promise<VirtualismRpcCallResult<VirtualismRpcResponse<E>>> {
      signal?.throwIfAborted();
      const entry = VIRTUALISM_RPC_SCHEMAS[endpoint];
      const parsedReq = entry.request.safeParse(payload);
      if (!parsedReq.success) {
        return {
          ok: false,
          error: {
            code: 'INVALID_RPC_REQUEST',
            message: parsedReq.error.message,
            details: parsedReq.error.issues,
          },
        };
      }

      let rawResult: Awaited<ReturnType<ClientConnectionRpc['call']>>;
      try {
        rawResult = await rpc.call(VIRTUALISM_RPC_CHANNEL, endpoint, parsedReq.data, signal);
      } catch (cause) {
        if (
          signal?.aborted === true ||
          (cause instanceof DOMException && cause.name === 'AbortError')
        ) {
          return {
            ok: false,
            error: {
              code: 'RPC_ABORTED',
              message: 'RPC call aborted',
            },
          };
        }
        return {
          ok: false,
          error: {
            code: 'TRANSPORT_ERROR',
            message: cause instanceof Error ? cause.message : String(cause),
          },
        };
      }

      if (!rawResult.ok) {
        return {
          ok: false,
          error: {
            code: rawResult.error.code,
            message: rawResult.error.message,
            details: rawResult.error.details,
          },
        };
      }

      const parsedRes = entry.response.safeParse(rawResult.value);
      if (!parsedRes.success) {
        return {
          ok: false,
          error: {
            code: 'INVALID_RPC_RESPONSE',
            message: parsedRes.error.message,
            details: parsedRes.error.issues,
          },
        };
      }

      return {
        ok: true,
        value: parsedRes.data as VirtualismRpcResponse<E>,
      };
    },

    async uploadBundle(
      bytes: Uint8Array,
      uploadOptions: Readonly<UploadBundleOptions>,
    ): Promise<VirtualismRpcCallResult<BundleUploadOutcome>> {
      uploadOptions.signal?.throwIfAborted();
      const bodyBytes = new Uint8Array(bytes.byteLength);
      bodyBytes.set(bytes);

      let response: Response;
      try {
        response = await fetchFn(VIRTUALISM_FETCH_UPLOAD_PATH, {
          method: 'POST',
          headers: {
            'Content-Type': uploadOptions.mimeType || 'application/octet-stream',
            'X-Virtualism-Filename': encodeURIComponent(uploadOptions.fileName),
          },
          body: bodyBytes.buffer,
          ...(uploadOptions.signal !== undefined ? { signal: uploadOptions.signal } : {}),
        });
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') {
          throw cause;
        }
        return {
          ok: false,
          error: {
            code: 'UPLOAD_NETWORK_ERROR',
            message: cause instanceof Error ? cause.message : String(cause),
          },
        };
      }

      let rawJson: unknown;
      try {
        rawJson = await response.json();
      } catch (cause) {
        return {
          ok: false,
          error: {
            code: 'UPLOAD_INVALID_JSON',
            message: cause instanceof Error ? cause.message : `HTTP ${response.status}`,
          },
        };
      }

      const parsedErrorEnvelope = uploadErrorEnvelopeSchema.safeParse(rawJson);
      if (parsedErrorEnvelope.success) {
        return {
          ok: false,
          error: {
            code: parsedErrorEnvelope.data.error.code,
            message: parsedErrorEnvelope.data.error.message,
            ...(parsedErrorEnvelope.data.error.details !== undefined
              ? { details: parsedErrorEnvelope.data.error.details }
              : {}),
          },
        };
      }

      const parsedOutcomeEnvelope = uploadOutcomeEnvelopeSchema.safeParse(rawJson);
      const outcomePayload =
        parsedOutcomeEnvelope.success && parsedOutcomeEnvelope.data.outcome !== undefined
          ? parsedOutcomeEnvelope.data.outcome
          : rawJson;

      const parsed = bundleUploadOutcomeSchema.safeParse(outcomePayload);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: response.ok ? 'UPLOAD_INVALID_RESPONSE' : `HTTP_${response.status}`,
            message: parsed.error.message,
            details: rawJson,
          },
        };
      }

      return {
        ok: true,
        value: parsed.data,
      };
    },

    resolveCasUrl(uriOrSha256: AssetUri | CasSha256): string {
      return resolveAssetUrl(uriOrSha256);
    },

    resolveAssetUrl(uriOrSha256: AssetUri | CasSha256 | string): string {
      return resolveAssetUrl(uriOrSha256);
    },
  };
}
