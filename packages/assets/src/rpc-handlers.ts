import type { Context } from '@deepseek-ai/cordis';
import {
  CAS_SHA256_PATTERN,
  DomainError,
  isAssetUri,
  parseAssetUri,
  parseCasSha256,
  VIRTUALISM_FETCH_ASSET_PATH,
  VIRTUALISM_FETCH_CAS_PATH,
  VIRTUALISM_FETCH_UPLOAD_PATH,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcRegistryFace,
} from '@virtualism/shared';
import { MAX_ARCHIVE_COMPRESSED_BYTES } from './classifier/zip-guard.ts';
import type { VirtualismAssetsService } from './service.ts';

export const CAS_CACHE_CONTROL_HEADER = 'public, max-age=31536000, immutable' as const;
export const WORKSPACE_ASSET_CACHE_CONTROL_HEADER = 'private, no-cache' as const;

const STRICT_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function decodeStrictMediaBase64(raw: string): Uint8Array {
  const compact = raw.replace(/\s+/g, '');
  if (compact.length === 0 || compact.length % 4 !== 0 || !STRICT_BASE64_PATTERN.test(compact)) {
    throw new DomainError('INVALID_MEDIA_BASE64', 'Media upload payload must be valid base64');
  }
  const decoded = Buffer.from(compact, 'base64');
  if (decoded.byteLength === 0) {
    throw new DomainError('INVALID_MEDIA_BASE64', 'Decoded media base64 payload is empty');
  }
  return new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
    },
  });
}

function toArrayBufferViewCopy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

/**
 * Handles `GET` / `HEAD` requests on `/api/virtualism/cas?sha256=<64-hex>`.
 */
export async function handleCasFetchRequest(
  assets: VirtualismAssetsService,
  request: Request,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, {
      ok: false,
      error: { code: 'METHOD_NOT_ALLOWED', message: `Unsupported method ${request.method}` },
    });
  }

  const url = new URL(request.url);
  const rawSha = url.searchParams.get('sha256')?.trim().toLowerCase() ?? '';
  if (!CAS_SHA256_PATTERN.test(rawSha)) {
    return jsonResponse(400, {
      ok: false,
      error: {
        code: 'INVALID_CAS_SHA256',
        message: 'Query parameter "sha256" must be a 64-character lowercase hex digest',
      },
    });
  }

  const sha256 = parseCasSha256(rawSha);
  const asset = await assets.readCasAsset(sha256, request.signal);
  if (asset === undefined) {
    return jsonResponse(404, {
      ok: false,
      error: {
        code: 'CAS_ASSET_NOT_FOUND',
        message: `CAS asset "${sha256}" does not exist`,
      },
    });
  }

  const headers = new Headers({
    'content-type': asset.mimeType,
    'content-length': String(asset.bytes.byteLength),
    'cache-control': CAS_CACHE_CONTROL_HEADER,
    etag: `"${sha256}"`,
    'x-content-type-options': 'nosniff',
  });
  if (asset.mimeType === 'image/svg+xml') {
    headers.set('content-security-policy', "default-src 'none'; sandbox");
  }

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  return new Response(toArrayBufferViewCopy(asset.bytes), { status: 200, headers });
}

/**
 * Handles `GET` / `HEAD` requests on `/api/virtualism/asset?uri=<vt-asset://... | cas://...>`
 * with ETag revalidation (`304 Not Modified`) so overwritten workspace images hot-reload immediately.
 */
export async function handleAssetFetchRequest(
  assets: VirtualismAssetsService,
  request: Request,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, {
      ok: false,
      error: { code: 'METHOD_NOT_ALLOWED', message: `Unsupported method ${request.method}` },
    });
  }

  const url = new URL(request.url);
  const rawUri = url.searchParams.get('uri')?.trim() ?? '';
  if (!isAssetUri(rawUri)) {
    return jsonResponse(400, {
      ok: false,
      error: {
        code: 'INVALID_ASSET_URI',
        message: 'Query parameter "uri" must be a valid vt-asset:// or cas://sha256/ URI',
      },
    });
  }

  const uri = parseAssetUri(rawUri);
  const asset = await assets.readAsset(uri, request.signal);
  if (asset === undefined) {
    return jsonResponse(404, {
      ok: false,
      error: {
        code: 'ASSET_NOT_FOUND',
        message: `Asset "${uri}" does not exist`,
      },
    });
  }

  const headers = new Headers({
    'content-type': asset.mimeType,
    'content-length': String(asset.bytes.byteLength),
    'cache-control':
      asset.immutable === true ? CAS_CACHE_CONTROL_HEADER : WORKSPACE_ASSET_CACHE_CONTROL_HEADER,
    'x-content-type-options': 'nosniff',
  });
  if (asset.etag !== undefined) {
    headers.set('etag', asset.etag);
  }
  if (asset.mimeType === 'image/svg+xml') {
    headers.set('content-security-policy', "default-src 'none'; sandbox");
  }

  const ifNoneMatch = request.headers.get('if-none-match');
  if (asset.etag !== undefined && ifNoneMatch === asset.etag) {
    return new Response(null, { status: 304, headers });
  }

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  return new Response(toArrayBufferViewCopy(asset.bytes), { status: 200, headers });
}

export interface BundleUploadFetchOptions {
  /** Overrides the 64 MiB streaming upload cap (primarily for unit tests). */
  readonly maxUploadBytes?: number;
}

async function readStreamingBodyWithCap(
  request: Request,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly response: Response }
> {
  const declaredLen = request.headers.get('content-length');
  if (declaredLen !== null) {
    const parsedLen = Number.parseInt(declaredLen, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return {
        ok: false,
        response: jsonResponse(413, {
          ok: false,
          error: {
            code: 'UPLOAD_LIMIT_EXCEEDED',
            message: `Upload size ${parsedLen} exceeds limit of ${maxBytes} bytes`,
          },
        }),
      };
    }
  }

  if (request.body === null) {
    return {
      ok: false,
      response: jsonResponse(400, {
        ok: false,
        error: { code: 'EMPTY_UPLOAD', message: 'Request body is empty' },
      }),
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      request.signal.throwIfAborted();
      const step = await reader.read();
      if (step.done) {
        break;
      }
      const chunk = step.value;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Upload byte cap exceeded');
        return {
          ok: false,
          response: jsonResponse(413, {
            ok: false,
            error: {
              code: 'UPLOAD_LIMIT_EXCEEDED',
              message: `Streamed upload exceeded maximum limit of ${maxBytes} bytes`,
            },
          }),
        };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return {
      ok: false,
      response: jsonResponse(400, {
        ok: false,
        error: { code: 'EMPTY_UPLOAD', message: 'Uploaded archive payload is empty' },
      }),
    };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

/**
 * Handles streaming `POST` requests on `/api/virtualism/bundles/upload`, enforcing the 64 MiB
 * streaming byte cap before driving `assets.importArchive(...)`.
 */
export async function handleBundleUploadFetchRequest(
  assets: VirtualismAssetsService,
  request: Request,
  options?: Readonly<BundleUploadFetchOptions>,
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, {
      ok: false,
      error: { code: 'METHOD_NOT_ALLOWED', message: `Unsupported method ${request.method}` },
    });
  }

  const maxUploadBytes = options?.maxUploadBytes ?? MAX_ARCHIVE_COMPRESSED_BYTES;
  const bodyResult = await readStreamingBodyWithCap(request, maxUploadBytes);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const url = new URL(request.url);
  const rawSourceUrl =
    url.searchParams.get('sourceUrl') ??
    request.headers.get('x-virtualism-source-url') ??
    undefined;
  const sourceUrl =
    rawSourceUrl !== undefined && rawSourceUrl.trim().length > 0 ? rawSourceUrl.trim() : undefined;
  const rawTargetFolder =
    url.searchParams.get('targetFolder') ??
    request.headers.get('x-virtualism-target-folder') ??
    undefined;
  const targetFolder =
    rawTargetFolder !== undefined && rawTargetFolder.trim().length > 0
      ? rawTargetFolder.trim()
      : undefined;

  try {
    const outcome = await assets.importArchive(bodyResult.bytes, {
      signal: request.signal,
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      ...(targetFolder !== undefined ? { targetFolder } : {}),
    });

    if (outcome.kind === 'rejected') {
      return jsonResponse(422, { ok: false, outcome });
    }
    if (outcome.kind === 'requires-code-trust') {
      return jsonResponse(202, { ok: true, outcome });
    }
    return jsonResponse(200, { ok: true, outcome });
  } catch (error) {
    if (error instanceof DomainError) {
      return jsonResponse(400, {
        ok: false,
        error: { code: error.code, message: error.message },
      });
    }
    return jsonResponse(500, {
      ok: false,
      error: {
        code: 'UPLOAD_INTERNAL_ERROR',
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }
}

/**
 * Reversibly mounts all `@virtualism/assets` & `workspace/*` endpoints onto `ctx.virtualismRpc`
 * and exact binary Fetch routes onto `ctx.connection.fetch` when `connection` is present.
 */
export function registerAssetsRpcAndFetchRoutes(
  ctx: Context,
  rpc: VirtualismRpcRegistryFace,
  assets: VirtualismAssetsService,
): void {
  ctx.effect(() => {
    const disposers: Array<() => void> = [
      rpc.register(
        'assets/list',
        VIRTUALISM_RPC_SCHEMAS['assets/list'].request,
        VIRTUALISM_RPC_SCHEMAS['assets/list'].response,
        async (_req, signal) => {
          const snapshot = assets.listAssets();
          const media = await assets.listMediaAssets(signal);
          return {
            packages: [...snapshot.packages],
            layers: [...snapshot.layers],
            pendingCodeTrust: [...snapshot.pendingCodeTrust],
            media: [...media],
          };
        },
      ),
      rpc.register(
        'assets/listMedia',
        VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].request,
        VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].response,
        async (req, signal) => ({
          media: [
            ...(await assets.listMediaAssets(
              signal,
              req.projectId !== undefined ? { projectId: req.projectId } : undefined,
            )),
          ],
        }),
      ),
      rpc.register(
        'assets/uploadMedia',
        VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request,
        VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].response,
        async (req, signal) => {
          const bytes = decodeStrictMediaBase64(req.bytesBase64);
          return assets.uploadMediaAsset(
            {
              label: req.label,
              bytes,
              ...(req.mimeType !== undefined ? { expectedMimeType: req.mimeType } : {}),
              ...(req.tags !== undefined ? { tags: req.tags } : {}),
              ...(req.projectId !== undefined ? { projectId: req.projectId } : {}),
              ...(req.relPath !== undefined ? { relPath: req.relPath } : {}),
              ...(req.ownerScope !== undefined ? { ownerScope: req.ownerScope } : {}),
            },
            signal,
          );
        },
      ),
      rpc.register(
        'assets/approveCodeTrust',
        VIRTUALISM_RPC_SCHEMAS['assets/approveCodeTrust'].request,
        VIRTUALISM_RPC_SCHEMAS['assets/approveCodeTrust'].response,
        (req, signal) => assets.approveCodeTrust(req.stagingId, req.approved, signal),
      ),
      rpc.register(
        'assets/exportBundle',
        VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].request,
        VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response,
        (req, signal) => assets.exportBundle(req, signal),
      ),
      rpc.register(
        'assets/importFromUrl',
        VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].request,
        VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].response,
        (req, signal) => assets.importFromUrl(req, signal),
      ),
      rpc.register(
        'layers/list',
        VIRTUALISM_RPC_SCHEMAS['layers/list'].request,
        VIRTUALISM_RPC_SCHEMAS['layers/list'].response,
        () => ({
          layers: [...assets.listLayers()],
        }),
      ),
      rpc.register(
        'layers/save',
        VIRTUALISM_RPC_SCHEMAS['layers/save'].request,
        VIRTUALISM_RPC_SCHEMAS['layers/save'].response,
        (req) => ({
          layer: assets.saveLayer(req.layer),
        }),
      ),
      rpc.register(
        'layers/saveBatch',
        VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request,
        VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].response,
        (req) => ({
          layers: [...assets.saveLayersBatch(req.layers)],
        }),
      ),
      rpc.register(
        'layers/delete',
        VIRTUALISM_RPC_SCHEMAS['layers/delete'].request,
        VIRTUALISM_RPC_SCHEMAS['layers/delete'].response,
        (req) => {
          if (req.cascadeProjectLocal === true) {
            const result = assets.deleteLayerWithOptions(req.layerId, {
              cascadeProjectLocal: true,
            });
            return {
              deleted: result.deleted,
              layerId: req.layerId,
              deletedLocalLayerIds: [...result.deletedLocalLayerIds],
            };
          }
          return {
            deleted: assets.deleteLayer(req.layerId),
            layerId: req.layerId,
          };
        },
      ),
      rpc.register(
        'layers/moveFolder',
        VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].request,
        VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].response,
        (req) => assets.moveFolder(req.layerIds, req.folder),
      ),
      rpc.register(
        'workspace/getRevision',
        VIRTUALISM_RPC_SCHEMAS['workspace/getRevision'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/getRevision'].response,
        () => assets.getWorkspaceRevision(),
      ),
      rpc.register(
        'workspace/getSnapshot',
        VIRTUALISM_RPC_SCHEMAS['workspace/getSnapshot'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/getSnapshot'].response,
        (req) => {
          const snapshot = assets.getWorkspaceSnapshot(req.scope, req.ownerId);
          if (snapshot === undefined) {
            throw new DomainError(
              'WORKSPACE_UNIT_NOT_FOUND',
              `Workspace ${req.scope} "${req.ownerId}" was not found`,
            );
          }
          return {
            snapshot,
            workspaceRevision: assets.getWorkspaceRevision().workspaceRevision,
          };
        },
      ),
      rpc.register(
        'workspace/readFile',
        VIRTUALISM_RPC_SCHEMAS['workspace/readFile'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/readFile'].response,
        (req, signal) => assets.readWorkspaceFile(req.scope, req.ownerId, req.relPath, signal),
      ),
      rpc.register(
        'workspace/writeFile',
        VIRTUALISM_RPC_SCHEMAS['workspace/writeFile'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/writeFile'].response,
        (req, signal) => assets.writeWorkspaceTextFile(req, signal),
      ),
      rpc.register(
        'workspace/uploadBinary',
        VIRTUALISM_RPC_SCHEMAS['workspace/uploadBinary'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/uploadBinary'].response,
        async (req, signal) => {
          const bytes = decodeStrictMediaBase64(req.bytesBase64);
          return assets.uploadWorkspaceBinaryFile(
            {
              scope: req.scope,
              ownerId: req.ownerId,
              relPath: req.relPath,
              bytes,
              ...(req.mimeType !== undefined ? { mimeType: req.mimeType } : {}),
              ...(req.overwrite !== undefined ? { overwrite: req.overwrite } : {}),
            },
            signal,
          );
        },
      ),
      rpc.register(
        'workspace/createDirectory',
        VIRTUALISM_RPC_SCHEMAS['workspace/createDirectory'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/createDirectory'].response,
        (req, signal) =>
          assets.createWorkspaceDirectory(req.scope, req.ownerId, req.relPath, signal),
      ),
      rpc.register(
        'workspace/moveEntry',
        VIRTUALISM_RPC_SCHEMAS['workspace/moveEntry'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/moveEntry'].response,
        (req, signal) => assets.moveWorkspaceEntry(req, signal),
      ),
      rpc.register(
        'workspace/deleteEntry',
        VIRTUALISM_RPC_SCHEMAS['workspace/deleteEntry'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/deleteEntry'].response,
        (req, signal) => assets.deleteWorkspaceEntry(req.scope, req.ownerId, req.relPath, signal),
      ),
      rpc.register(
        'workspace/createUnit',
        VIRTUALISM_RPC_SCHEMAS['workspace/createUnit'].request,
        VIRTUALISM_RPC_SCHEMAS['workspace/createUnit'].response,
        (req, signal) => assets.createWorkspaceUnit(req, signal),
      ),
      rpc.register(
        'workspaceGit/getStatus',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response,
        (req, signal) => assets.getWorkspaceGitStatus(req, signal),
      ),
      rpc.register(
        'workspaceGit/init',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/init'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/init'].response,
        (req, signal) => assets.initWorkspaceGit(req, signal),
      ),
      rpc.register(
        'workspaceGit/commit',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/commit'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/commit'].response,
        (req, signal) => assets.commitWorkspaceGit(req, signal),
      ),
      rpc.register(
        'workspaceGit/getDiff',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/getDiff'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/getDiff'].response,
        (req, signal) => assets.getWorkspaceGitDiff(req, signal),
      ),
      rpc.register(
        'workspaceGit/restore',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/restore'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/restore'].response,
        (req, signal) => assets.restoreWorkspaceGit(req, signal),
      ),
      rpc.register(
        'workspaceGit/discardChanges',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/discardChanges'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/discardChanges'].response,
        (req, signal) => assets.discardWorkspaceGitChanges(req, signal),
      ),
      rpc.register(
        'workspaceGit/checkoutBranch',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/checkoutBranch'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/checkoutBranch'].response,
        (req, signal) => assets.checkoutWorkspaceGitBranch(req, signal),
      ),
      rpc.register(
        'workspaceGit/setRemote',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/setRemote'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/setRemote'].response,
        (req, signal) => assets.setWorkspaceGitRemote(req, signal),
      ),
      rpc.register(
        'workspaceGit/pull',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/pull'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/pull'].response,
        (req, signal) => assets.pullWorkspaceGit(req, signal),
      ),
      rpc.register(
        'workspaceGit/push',
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/push'].request,
        VIRTUALISM_RPC_SCHEMAS['workspaceGit/push'].response,
        (req, signal) => assets.pushWorkspaceGit(req, signal),
      ),
    ];

    return () => {
      while (disposers.length > 0) {
        disposers.pop()?.();
      }
    };
  });

  ctx.inject(['connection'], (connCtx) => {
    connCtx.effect(() =>
      connCtx.connection.fetch.register({
        path: VIRTUALISM_FETCH_CAS_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: (request) => handleCasFetchRequest(assets, request),
      }),
    );

    connCtx.effect(() =>
      connCtx.connection.fetch.register({
        path: VIRTUALISM_FETCH_ASSET_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: (request) => handleAssetFetchRequest(assets, request),
      }),
    );

    connCtx.effect(() =>
      connCtx.connection.fetch.register({
        path: VIRTUALISM_FETCH_UPLOAD_PATH,
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: (request) => handleBundleUploadFetchRequest(assets, request),
      }),
    );
  });
}
