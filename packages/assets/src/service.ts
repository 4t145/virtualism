import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { type Context, Service } from '@deepseek-ai/cordis';
import {
  type AssetCatalogSnapshot,
  type AssetUri,
  CAS_ASSET_URI_PREFIX,
  type CasSha256,
  type CreateWorkspaceUnitInput,
  compareUtf16,
  DomainError,
  type ExportBundleRequest,
  type ExportBundleResponse,
  extractCasSha256,
  type FinalizeStudioTurnGitSnapshotInput,
  type FinalizeStudioTurnGitSnapshotOutput,
  type ImportFromUrlOutcome,
  type ImportFromUrlRequest,
  type InstalledPackageSummary,
  isCasAssetUri,
  isPlainObject,
  isWorkspaceAssetUri,
  type JsonValue,
  type LayerId,
  type MediaAssetSummary,
  type MoveLayersFolderResponse,
  type MoveWorkspaceEntryInput,
  normalizeFolderPath,
  normalizeLayerTags,
  type PendingCodeTrustSummary,
  type PrepareStudioTurnGitGuardInput,
  type PrepareStudioTurnGitGuardOutput,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  parseWorkspaceRelPath,
  SLUG_ID_PATTERN,
  tryParseWorkspaceRelPath,
  type UploadMediaAssetInput,
  type UploadWorkspaceBinaryFileInput,
  type UploadWorkspaceBinaryFileOutput,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
  type WorkspaceGitCheckoutBranchInput,
  type WorkspaceGitCheckoutBranchOutput,
  type WorkspaceGitCommitInput,
  type WorkspaceGitCommitOutput,
  type WorkspaceGitDiffSnapshot,
  type WorkspaceGitDiscardChangesInput,
  type WorkspaceGitDiscardChangesOutput,
  type WorkspaceGitGetDiffInput,
  type WorkspaceGitGetStatusInput,
  type WorkspaceGitInitInput,
  type WorkspaceGitInitOutput,
  type WorkspaceGitPullInput,
  type WorkspaceGitPullOutput,
  type WorkspaceGitPushInput,
  type WorkspaceGitPushOutput,
  type WorkspaceGitRestoreInput,
  type WorkspaceGitRestoreOutput,
  type WorkspaceGitSetRemoteInput,
  type WorkspaceGitSetRemoteOutput,
  type WorkspaceGitStatusSnapshot,
  type WorkspaceReadFileResult,
  type WorkspaceRelPath,
  type WorkspaceRevisionSnapshot,
  type WorkspaceScope,
  type WorkspaceUnitSnapshot,
  type WriteWorkspaceTextFileInput,
  type WriteWorkspaceTextFileOutput,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { CasStore, computeSha256, mimeTypeToExtension, sniffMediaMimeType } from './cas.ts';
import { sanitizeSvgBytes } from './classifier/svg-sanitizer.ts';
import { parseSafeStructuredText } from './classifier/yaml-loader.ts';
import {
  inspectZipStructure,
  unpackSafeZip,
  type ZipGuardOptions,
} from './classifier/zip-guard.ts';
import { BundleImportFlow, type SecurityViolation } from './classifier.ts';
import { defaultVirtualismRootDir } from './db.ts';
import { WorkspaceGitService } from './git.ts';
import {
  fetchRemoteBytesSafe,
  MAX_REMOTE_INPUT_DEPTH,
  validateRemoteFetchUrl,
} from './net-guard.ts';
import { isPngBytes } from './polyglot/png-chunks.ts';
import { decodePolyglotOrFallback, encodePolyglotPoster } from './polyglot.ts';
import { serializeCleanYaml } from './workspace/frontmatter.ts';
import { type DeleteLayerOptions, type DeleteLayerResult, WorkspaceStore } from './workspace.ts';

export type { DeleteLayerOptions, DeleteLayerResult };

export const MAX_SINGLE_MEDIA_UPLOAD_BYTES = 16 * 1024 * 1024;

const MAX_MEDIA_LABEL_LENGTH = 160;

export type ArchiveImportOutcome =
  | {
      readonly kind: 'imported-fast';
      readonly packageId: string;
      readonly packageName: string;
      readonly version: string;
      readonly archiveSha256: CasSha256;
      readonly layerIds: readonly LayerId[];
      readonly ingestedMediaCount: number;
    }
  | {
      readonly kind: 'requires-code-trust';
      readonly pending: PendingCodeTrustSummary;
    }
  | {
      readonly kind: 'remote-fallback-needed';
      readonly tier: 2 | 3;
      readonly sourceUrl: string;
      readonly expectedSha256?: CasSha256;
    }
  | {
      readonly kind: 'rejected';
      readonly reason: SecurityViolation;
    };

export interface ImportArchiveOptions {
  readonly sourceUrl?: string;
  readonly targetFolder?: string;
  readonly signal: AbortSignal;
  readonly zipGuardOptions?: ZipGuardOptions;
}

export interface VirtualismAssetsServiceOptions {
  readonly db: VirtualismDbServiceFace;
  readonly rootDir?: string;
  readonly workspaceRoot?: string;
  readonly watchWorkspace?: boolean;
  readonly cas?: CasStore;
  readonly fetchImpl?: typeof fetch;
  readonly allowPrivateNetworkForTesting?: boolean;
  readonly gitBinary?: string;
  readonly allowLocalRemotePathsForTesting?: boolean;
}

const EXECUTABLE_PKG_FIELDS = [
  'main',
  'module',
  'browser',
  'bin',
  'scripts',
  'exports',
  'imports',
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

function hasExecutablePackageFields(pkg: Readonly<Record<string, unknown>>): boolean {
  for (const field of EXECUTABLE_PKG_FIELDS) {
    const val = pkg[field];
    if (val === undefined || val === null) continue;
    if (typeof val === 'string' && val.trim().length > 0) return true;
    if (Array.isArray(val) && val.length > 0) return true;
    if (isPlainObject(val) && Object.keys(val).length > 0) return true;
  }
  return false;
}

function normalizeMediaLabel(raw: string | undefined, sha256: CasSha256): string {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) {
    return `asset-${sha256.slice(0, 8)}`;
  }
  return trimmed.slice(0, MAX_MEDIA_LABEL_LENGTH);
}

function collectNormalizedProjectIds(
  projectId?: LayerId,
  projectIds?: readonly LayerId[],
): readonly LayerId[] {
  const seen = new Set<LayerId>();
  const out: LayerId[] = [];
  const addId = (raw: LayerId): void => {
    const parsed = parseLayerId(raw);
    if (!seen.has(parsed)) {
      seen.add(parsed);
      out.push(parsed);
    }
  };
  if (projectId !== undefined) {
    addId(projectId);
  }
  if (projectIds !== undefined) {
    for (const id of projectIds) {
      addId(id);
    }
  }
  return out;
}

function isZipMagicBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function startsWithJsonObjectByte(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0 || isPngBytes(bytes) || isZipMagicBytes(bytes)) {
    return false;
  }
  let offset = 0;
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  while (offset < bytes.byteLength) {
    const byte = bytes[offset];
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
      offset += 1;
      continue;
    }
    return byte === 0x7b;
  }
  return false;
}

function applyTargetFolderIfUnset(
  layer: PromptLayerDef,
  normalizedTargetFolder: string | undefined,
): PromptLayerDef {
  if (normalizedTargetFolder === undefined || layer.folder !== undefined) {
    return layer;
  }
  return {
    ...layer,
    folder: normalizedTargetFolder,
  };
}

function isErrnoWithCode(error: unknown, code: string): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  return Reflect.get(error, 'code') === code;
}

function requireRowString(row: Record<string, unknown>, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new DomainError('ASSETS_ROW_CORRUPT', `Expected string column "${column}" in SQLite row`);
  }
  return value;
}

function requireRowNumber(row: Record<string, unknown>, column: string): number {
  const value = row[column];
  if (typeof value !== 'number') {
    throw new DomainError('ASSETS_ROW_CORRUPT', `Expected number column "${column}" in SQLite row`);
  }
  return value;
}

function requireRowTrack(
  row: Record<string, unknown>,
  column: string,
): 'fast-data' | 'full-cordis' {
  const value = requireRowString(row, column);
  if (value !== 'fast-data' && value !== 'full-cordis') {
    throw new DomainError(
      'ASSETS_ROW_CORRUPT',
      `Unexpected package track "${value}" in SQLite row`,
    );
  }
  return value;
}

function parseStringArrayJson(rawJson: string, label: string): readonly string[] {
  const parsed: unknown = JSON.parse(rawJson);
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
    throw new DomainError('ASSETS_ROW_CORRUPT', `Expected JSON string array for "${label}"`);
  }
  return parsed;
}

function createDefaultPosterCoverPng(): Uint8Array {
  const width = 320;
  const height = 320;
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      png.data[idx] = 28 + Math.floor((x / width) * 32);
      png.data[idx + 1] = 32 + Math.floor((y / height) * 36);
      png.data[idx + 2] = 54;
      png.data[idx + 3] = 255;
    }
  }
  const buf = PNG.sync.write(png, { colorType: 6 });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function replaceCasUrisInValue(
  value: JsonValue,
  uriRewrites: ReadonlyMap<string, AssetUri>,
): JsonValue {
  if (typeof value === 'string') {
    let out = value;
    for (const [oldUri, nextUri] of uriRewrites.entries()) {
      if (out.includes(oldUri)) {
        out = out.replaceAll(oldUri, nextUri);
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceCasUrisInValue(item, uriRewrites));
  }
  if (isPlainObject(value)) {
    const nextObj: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(value)) {
      if (Object.hasOwn(value, k) && v !== undefined) {
        nextObj[k] = replaceCasUrisInValue(v, uriRewrites);
      }
    }
    return nextObj;
  }
  return value;
}

/**
 * Unified facade for Virtualism File-First Workspace authoring (`projects/` & `modules/`),
 * dual-track bundle import/staging, media serving, and directory-native `.vrecipe` / `.vlayer` /
 * Polyglot PNG+ZIP export.
 */
export class VirtualismAssetsService extends Service implements VirtualismAssetsServiceFace {
  readonly rootDir: string;
  readonly cas: CasStore;
  readonly workspace: WorkspaceStore;
  readonly git: WorkspaceGitService;
  private readonly database: VirtualismDbServiceFace;
  private readonly stagingDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly allowPrivateNetworkForTesting: boolean;
  /** In-memory session-lifetime index strictly for runtime/unattached `cas://` media blobs. */
  private readonly ephemeralCasMedia = new Map<CasSha256, MediaAssetSummary>();

  constructor(ctx: Context, options: Readonly<VirtualismAssetsServiceOptions>) {
    super(ctx, 'virtualismAssets');
    this.database = options.db;
    this.rootDir = options.rootDir ?? defaultVirtualismRootDir();
    this.cas = options.cas ?? new CasStore({ rootDir: this.rootDir });
    this.workspace = new WorkspaceStore({
      workspaceRoot: options.workspaceRoot ?? join(this.rootDir, 'workspace'),
      ...(options.watchWorkspace !== undefined ? { watchFs: options.watchWorkspace } : {}),
    });
    this.git = new WorkspaceGitService({
      workspace: this.workspace,
      ...(options.gitBinary !== undefined ? { gitBinary: options.gitBinary } : {}),
      ...(options.allowLocalRemotePathsForTesting !== undefined
        ? { allowLocalRemotePathsForTesting: options.allowLocalRemotePathsForTesting }
        : {}),
    });
    this.stagingDir = join(this.rootDir, 'staging');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.allowPrivateNetworkForTesting = options.allowPrivateNetworkForTesting === true;

    ctx.effect(() => () => {
      this.workspace.close();
    });
  }

  private listInstalledPackages(): readonly InstalledPackageSummary[] {
    const rows = this.database.db
      .prepare(
        `SELECT package_id, package_name, version, track, archive_sha256, source_url, installed_at_ms
         FROM asset_packages
         ORDER BY installed_at_ms ASC, package_id ASC`,
      )
      .all();

    return rows.map((row): InstalledPackageSummary => {
      const rawSource = row['source_url'];
      const sourceUrl =
        typeof rawSource === 'string' && rawSource.trim().length > 0 ? rawSource : undefined;
      return {
        packageId: requireRowString(row, 'package_id'),
        packageName: requireRowString(row, 'package_name'),
        version: requireRowString(row, 'version'),
        track: requireRowTrack(row, 'track'),
        archiveSha256: parseCasSha256(requireRowString(row, 'archive_sha256')),
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
        installedAtMs: requireRowNumber(row, 'installed_at_ms'),
      };
    });
  }

  listAssets(): AssetCatalogSnapshot {
    const pendingRows = this.database.db
      .prepare(
        `SELECT staging_id, package_name, version, code_entries_json, external_code_deps_json, created_at_ms
         FROM staged_code_bundles
         WHERE status = 'pending'
         ORDER BY created_at_ms ASC, staging_id ASC`,
      )
      .all();

    const packages = this.listInstalledPackages();
    const layers = this.workspace.listLayers();
    const pendingCodeTrust: PendingCodeTrustSummary[] = pendingRows.map((row) => ({
      stagingId: requireRowString(row, 'staging_id'),
      packageName: requireRowString(row, 'package_name'),
      version: requireRowString(row, 'version'),
      codeEntries: parseStringArrayJson(
        requireRowString(row, 'code_entries_json'),
        'code_entries_json',
      ),
      externalCodeDeps: parseStringArrayJson(
        requireRowString(row, 'external_code_deps_json'),
        'external_code_deps_json',
      ),
      createdAtMs: requireRowNumber(row, 'created_at_ms'),
    }));

    return {
      packages,
      layers,
      pendingCodeTrust,
    };
  }

  listLayers(): readonly PromptLayerDef[] {
    return this.workspace.listLayers();
  }

  getLayer(id: LayerId): PromptLayerDef | undefined {
    return this.workspace.getLayer(id);
  }

  saveLayer(layer: Readonly<PromptLayerDef>): PromptLayerDef {
    return this.workspace.saveLayer(layer);
  }

  saveLayersBatch(layers: readonly PromptLayerDef[]): readonly PromptLayerDef[] {
    return this.workspace.saveLayersBatch(layers);
  }

  deleteLayer(id: LayerId): boolean {
    return this.workspace.deleteLayer(id);
  }

  deleteLayerWithOptions(id: LayerId, options?: Readonly<DeleteLayerOptions>): DeleteLayerResult {
    return this.workspace.deleteLayerWithOptions(id, options);
  }

  moveFolder(layerIds: readonly LayerId[], folder: string): MoveLayersFolderResponse {
    return this.workspace.moveFolder(layerIds, folder);
  }

  getWorkspaceRevision(): WorkspaceRevisionSnapshot {
    return this.workspace.getRevisionSnapshot();
  }

  getWorkspaceSnapshot(scope: WorkspaceScope, ownerId: LayerId): WorkspaceUnitSnapshot | undefined {
    return this.workspace.getUnitSnapshot(scope, ownerId);
  }

  async readWorkspaceFile(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<WorkspaceReadFileResult> {
    signal?.throwIfAborted();
    return this.workspace.readFile(scope, ownerId, relPath);
  }

  async writeWorkspaceTextFile(
    input: Readonly<WriteWorkspaceTextFileInput>,
    signal?: AbortSignal,
  ): Promise<WriteWorkspaceTextFileOutput> {
    signal?.throwIfAborted();
    return this.workspace.writeTextFile(input);
  }

  async uploadWorkspaceBinaryFile(
    input: Readonly<UploadWorkspaceBinaryFileInput>,
    signal?: AbortSignal,
  ): Promise<UploadWorkspaceBinaryFileOutput> {
    signal?.throwIfAborted();
    return this.workspace.uploadBinaryFile(input);
  }

  async createWorkspaceDirectory(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<{ readonly relPath: WorkspaceRelPath; readonly snapshot: WorkspaceUnitSnapshot }> {
    signal?.throwIfAborted();
    return this.workspace.createDirectory(scope, ownerId, relPath);
  }

  async moveWorkspaceEntry(
    input: Readonly<MoveWorkspaceEntryInput>,
    signal?: AbortSignal,
  ): Promise<{
    readonly fromPath: WorkspaceRelPath;
    readonly toPath: WorkspaceRelPath;
    readonly snapshot: WorkspaceUnitSnapshot;
  }> {
    signal?.throwIfAborted();
    return this.workspace.moveEntry(input);
  }

  async deleteWorkspaceEntry(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<{ readonly deleted: boolean; readonly snapshot: WorkspaceUnitSnapshot }> {
    signal?.throwIfAborted();
    return this.workspace.deleteEntry(scope, ownerId, relPath);
  }

  async createWorkspaceUnit(
    input: Readonly<CreateWorkspaceUnitInput>,
    signal?: AbortSignal,
  ): Promise<{ readonly layer: PromptLayerDef; readonly snapshot: WorkspaceUnitSnapshot }> {
    signal?.throwIfAborted();
    return this.workspace.createUnit(input);
  }

  getWorkspaceGitStatus(
    input: Readonly<WorkspaceGitGetStatusInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitStatusSnapshot> {
    return this.git.getStatus(input, signal);
  }

  initWorkspaceGit(
    input: Readonly<WorkspaceGitInitInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitInitOutput> {
    return this.git.init(input, signal);
  }

  commitWorkspaceGit(
    input: Readonly<WorkspaceGitCommitInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitCommitOutput> {
    return this.git.commit(input, signal);
  }

  getWorkspaceGitDiff(
    input: Readonly<WorkspaceGitGetDiffInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitDiffSnapshot> {
    return this.git.getDiff(input, signal);
  }

  restoreWorkspaceGit(
    input: Readonly<WorkspaceGitRestoreInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitRestoreOutput> {
    return this.git.restore(input, signal);
  }

  discardWorkspaceGitChanges(
    input: Readonly<WorkspaceGitDiscardChangesInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitDiscardChangesOutput> {
    return this.git.discardChanges(input, signal);
  }

  checkoutWorkspaceGitBranch(
    input: Readonly<WorkspaceGitCheckoutBranchInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitCheckoutBranchOutput> {
    return this.git.checkoutBranch(input, signal);
  }

  setWorkspaceGitRemote(
    input: Readonly<WorkspaceGitSetRemoteInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitSetRemoteOutput> {
    return this.git.setRemote(input, signal);
  }

  pullWorkspaceGit(
    input: Readonly<WorkspaceGitPullInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitPullOutput> {
    return this.git.pull(input, signal);
  }

  pushWorkspaceGit(
    input: Readonly<WorkspaceGitPushInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitPushOutput> {
    return this.git.push(input, signal);
  }

  prepareStudioTurnGitGuard(
    input: Readonly<PrepareStudioTurnGitGuardInput>,
    signal?: AbortSignal,
  ): Promise<PrepareStudioTurnGitGuardOutput> {
    return this.git.prepareStudioTurnGuard(input, signal);
  }

  finalizeStudioTurnGitSnapshot(
    input: Readonly<FinalizeStudioTurnGitSnapshotInput>,
    signal?: AbortSignal,
  ): Promise<FinalizeStudioTurnGitSnapshotOutput> {
    return this.git.finalizeStudioTurnSnapshot(input, signal);
  }

  async readCasAsset(
    sha256: CasSha256,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string } | undefined> {
    return this.cas.readCasAsset(sha256, signal);
  }

  async readAsset(
    uri: AssetUri,
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly bytes: Uint8Array;
        readonly mimeType: string;
        readonly etag?: string;
        readonly immutable?: boolean;
      }
    | undefined
  > {
    signal?.throwIfAborted();
    if (isWorkspaceAssetUri(uri)) {
      const found = this.workspace.readWorkspaceAssetUri(uri);
      if (found === undefined) {
        return undefined;
      }
      return {
        bytes: found.bytes,
        mimeType: found.mimeType,
        etag: found.etag,
        immutable: false,
      };
    }
    if (isCasAssetUri(uri)) {
      const sha256 = extractCasSha256(uri);
      const casRes = await this.cas.readCasAsset(sha256, signal);
      if (casRes === undefined) {
        return undefined;
      }
      return {
        bytes: casRes.bytes,
        mimeType: casRes.mimeType,
        etag: `"${sha256}"`,
        immutable: true,
      };
    }
    return undefined;
  }

  /**
   * Persists uploaded or generated media directly as a real file inside the target workspace unit
   * (`workspace/projects/<projectId>/<relPath>`) when `projectId` resolves to an existing workspace
   * unit (or `relPath` is explicitly specified). Falls back to immutable `CasStore` only for
   * ephemeral runtime/story-turn illustrations without a workspace target.
   */
  async uploadMediaAsset(
    input: Readonly<UploadMediaAssetInput>,
    signal?: AbortSignal,
  ): Promise<{ readonly asset: MediaAssetSummary; readonly deduplicated: boolean }> {
    signal?.throwIfAborted();
    if (input.bytes.byteLength === 0) {
      throw new DomainError('EMPTY_MEDIA_ASSET', 'Cannot upload an empty media asset');
    }
    if (input.bytes.byteLength > MAX_SINGLE_MEDIA_UPLOAD_BYTES) {
      throw new DomainError(
        'MEDIA_TOO_LARGE',
        `Media upload size ${input.bytes.byteLength} exceeds maximum of ${MAX_SINGLE_MEDIA_UPLOAD_BYTES} bytes`,
      );
    }

    const normalizedProjectIds = collectNormalizedProjectIds(input.projectId, input.projectIds);
    const sniffed = sniffMediaMimeType(input.bytes);
    if (sniffed === undefined) {
      throw new DomainError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Uploaded media payload does not match any supported media magic bytes',
      );
    }
    const normalizedTags = normalizeLayerTags(input.tags) ?? [];

    const primaryOwnerCandidate = input.projectId ?? normalizedProjectIds[0];
    if (primaryOwnerCandidate !== undefined) {
      const existingOwner = this.workspace.findLayerOwner(primaryOwnerCandidate);
      const targetScope: WorkspaceScope = input.ownerScope ?? existingOwner?.scope ?? 'project';
      const targetOwnerId: LayerId = existingOwner?.ownerId ?? primaryOwnerCandidate;
      const unitExists = this.workspace.getUnitSnapshot(targetScope, targetOwnerId) !== undefined;

      if (unitExists) {
        const relPath =
          input.relPath ??
          this.workspace.allocateMediaRelPath(
            targetScope,
            targetOwnerId,
            input.label,
            sniffed,
            'assets',
          );
        const uploaded = this.workspace.uploadBinaryFile({
          scope: targetScope,
          ownerId: targetOwnerId,
          relPath,
          bytes: input.bytes,
          overwrite: true,
        });
        const asset: MediaAssetSummary = {
          ...uploaded.asset,
          label:
            input.relPath !== undefined
              ? posix.basename(input.relPath)
              : normalizeMediaLabel(input.label, uploaded.asset.sha256),
          tags: normalizedTags,
          projectIds:
            normalizedProjectIds.length > 0
              ? normalizedProjectIds
              : (uploaded.asset.projectIds ?? []),
        };
        return {
          asset,
          deduplicated: false,
        };
      }
    }

    // Ephemeral / runtime fallback (e.g. live story-turn illustrations or unattached unit-test fixtures)
    const bytesToStore =
      sniffed === 'image/svg+xml' ? sanitizeSvgBytes(input.bytes).bytes : input.bytes;
    const putRes = await this.cas.putAsset(
      bytesToStore,
      signal !== undefined ? { signal } : undefined,
    );
    signal?.throwIfAborted();

    const prevEphemeral = this.ephemeralCasMedia.get(putRes.sha256);
    const mergedProjectIds = [
      ...new Set([...(prevEphemeral?.projectIds ?? []), ...normalizedProjectIds]),
    ].sort(compareUtf16);
    const summary: MediaAssetSummary = {
      sha256: putRes.sha256,
      uri: putRes.uri,
      mimeType: putRes.mimeType,
      sizeBytes: putRes.sizeBytes,
      label: normalizeMediaLabel(input.label, putRes.sha256),
      tags: normalizedTags,
      createdAtMs: prevEphemeral?.createdAtMs ?? Date.now(),
      projectIds: mergedProjectIds,
    };
    this.ephemeralCasMedia.set(putRes.sha256, summary);

    return {
      asset: summary,
      deduplicated: putRes.deduplicated,
    };
  }

  async listMediaAssets(
    signal?: AbortSignal,
    options?: Readonly<{ readonly projectId?: LayerId }>,
  ): Promise<readonly MediaAssetSummary[]> {
    signal?.throwIfAborted();
    const filterProjectId =
      options?.projectId !== undefined ? parseLayerId(options.projectId) : undefined;
    const diskAssets = this.workspace.listMediaAssets(filterProjectId);

    const ephemeralList: MediaAssetSummary[] = [];
    for (const item of this.ephemeralCasMedia.values()) {
      if (filterProjectId === undefined || item.projectIds?.includes(filterProjectId) === true) {
        ephemeralList.push(item);
      }
    }
    if (ephemeralList.length === 0) {
      return diskAssets;
    }

    const combined = [...diskAssets, ...ephemeralList];
    combined.sort((a, b) => {
      if (b.createdAtMs !== a.createdAtMs) {
        return b.createdAtMs - a.createdAtMs;
      }
      return compareUtf16(a.uri, b.uri);
    });
    return combined;
  }

  private recordInstalledFastPackage(
    packageName: string,
    version: string,
    archiveSha256: CasSha256,
    sourceUrl: string | undefined,
    manifestObj: unknown,
  ): string {
    const packageId = `${packageName}@${version}:${archiveSha256.slice(0, 12)}`;
    const nowMs = Date.now();
    this.database.withTransaction((txDb) => {
      txDb
        .prepare(
          `INSERT INTO asset_packages
             (package_id, package_name, version, track, archive_sha256, source_url, manifest_json, installed_at_ms)
           VALUES (?, ?, ?, 'fast-data', ?, ?, ?, ?)
           ON CONFLICT(package_id) DO UPDATE SET
             archive_sha256 = excluded.archive_sha256,
             source_url = excluded.source_url,
             manifest_json = excluded.manifest_json,
             installed_at_ms = excluded.installed_at_ms`,
        )
        .run(
          packageId,
          packageName,
          version,
          archiveSha256,
          sourceUrl ?? null,
          JSON.stringify(manifestObj),
          nowMs,
        );
    });
    return packageId;
  }

  /**
   * Detects and imports a Directory-Native Workspace ZIP archive (`projects/<id>/...` & `modules/<id>/...`,
   * or a single zipped project/module folder containing `project.yaml` / `layer.yaml`).
   * Returns `undefined` when the ZIP is a classic `package.json#virtualism.layers` or full-Cordis plugin archive.
   */
  private tryImportWorkspaceDirectoryArchive(
    archiveBytes: Uint8Array,
    options: Readonly<ImportArchiveOptions>,
    normalizedTargetFolder: string | undefined,
  ): ArchiveImportOutcome | undefined {
    let structure: ReturnType<typeof inspectZipStructure>;
    try {
      structure = inspectZipStructure(archiveBytes, {
        ...options.zipGuardOptions,
        extensionPolicy: 'allow-workspace-extensions',
      });
    } catch {
      return undefined;
    }

    const entryNames = structure.entries.filter((e) => !e.isDirectory).map((e) => e.normalizedName);

    const hasMultiUnitLayout = entryNames.some((p) =>
      /^(?:projects|modules)\/[a-z0-9][a-z0-9._-]{0,63}\/(?:project|layer)\.ya?ml$/i.test(p),
    );
    const rootProjectManifest = entryNames.find((p) => p === 'project.yaml' || p === 'project.yml');
    const rootLayerManifest = entryNames.find((p) => p === 'layer.yaml' || p === 'layer.yml');

    if (
      !hasMultiUnitLayout &&
      rootProjectManifest === undefined &&
      rootLayerManifest === undefined
    ) {
      return undefined;
    }

    const files = unpackSafeZip(archiveBytes, {
      ...options.zipGuardOptions,
      extensionPolicy: 'allow-workspace-extensions',
    });

    // Ensure `package.json` (if present) does NOT declare executable Node Cordis host entrypoints.
    let pkgName = '@virtualism-workspace/bundle';
    let pkgVersion = '1.0.0';
    const pkgBytes = files.get('package.json');
    if (pkgBytes !== undefined) {
      const pkgRaw = parseSafeStructuredText(
        'package.json',
        new TextDecoder('utf-8', { fatal: true }).decode(pkgBytes),
      );
      if (isPlainObject(pkgRaw)) {
        if (hasExecutablePackageFields(pkgRaw)) {
          return undefined;
        }
        if (typeof pkgRaw['name'] === 'string' && pkgRaw['name'].trim().length > 0) {
          pkgName = pkgRaw['name'].trim();
        }
        if (typeof pkgRaw['version'] === 'string' && pkgRaw['version'].trim().length > 0) {
          pkgVersion = pkgRaw['version'].trim();
        }
      }
    }

    const unitsToImport = new Map<
      string,
      {
        readonly scope: WorkspaceScope;
        readonly ownerId: LayerId;
        readonly files: Map<WorkspaceRelPath, Uint8Array>;
      }
    >();

    if (hasMultiUnitLayout) {
      for (const [entryPath, entryBytes] of files.entries()) {
        if (entryPath === 'package.json') continue;
        const match = /^(projects|modules)\/([a-z0-9][a-z0-9._-]{0,63})\/(.+)$/.exec(entryPath);
        if (match === null) continue;
        const scope: WorkspaceScope = match[1] === 'projects' ? 'project' : 'module';
        const ownerId = parseLayerId(match[2] ?? '');
        const relPath = tryParseWorkspaceRelPath(match[3] ?? '');
        if (relPath === undefined) continue;
        const key = `${scope}:${ownerId}`;
        let bucket = unitsToImport.get(key);
        if (bucket === undefined) {
          bucket = { scope, ownerId, files: new Map() };
          unitsToImport.set(key, bucket);
        }
        bucket.files.set(relPath, entryBytes);
      }
    } else {
      const manifestName = (rootProjectManifest ?? rootLayerManifest) as string;
      const manifestBytes = files.get(manifestName);
      if (manifestBytes === undefined) {
        return undefined;
      }
      const parsedManifest = parseSafeStructuredText(
        manifestName,
        new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes),
      );
      if (!isPlainObject(parsedManifest)) {
        return {
          kind: 'rejected',
          reason: {
            code: 'INVALID_WORKSPACE_MANIFEST',
            message: `"${manifestName}" must be a valid YAML mapping`,
          },
        };
      }
      const rawId =
        typeof parsedManifest['id'] === 'string' &&
        SLUG_ID_PATTERN.test(parsedManifest['id'].trim())
          ? parsedManifest['id'].trim()
          : (structure.strippedRootPrefix?.replace(/\/+$/, '') ?? '');
      if (!SLUG_ID_PATTERN.test(rawId)) {
        return {
          kind: 'rejected',
          reason: {
            code: 'INVALID_LAYER_ID',
            message: `"${manifestName}" must declare a valid lowercase slug "id"`,
          },
        };
      }
      const ownerId = parseLayerId(rawId);
      const rawKind = parsedManifest['kind'];
      const scope: WorkspaceScope =
        rawKind === 'vrecipe'
          ? 'project'
          : rawKind === 'vlayer'
            ? 'module'
            : rootProjectManifest !== undefined
              ? 'project'
              : 'module';

      if (pkgBytes === undefined) {
        pkgName = `@virtualism-workspace/${ownerId}`;
        if (
          typeof parsedManifest['version'] === 'string' &&
          parsedManifest['version'].trim().length > 0
        ) {
          pkgVersion = parsedManifest['version'].trim();
        }
      }

      const unitFiles = new Map<WorkspaceRelPath, Uint8Array>();
      for (const [entryPath, entryBytes] of files.entries()) {
        if (entryPath === 'package.json') continue;
        const relPath = tryParseWorkspaceRelPath(entryPath);
        if (relPath !== undefined) {
          unitFiles.set(relPath, entryBytes);
        }
      }
      unitsToImport.set(`${scope}:${ownerId}`, { scope, ownerId, files: unitFiles });
    }

    const importedLayerIds: LayerId[] = [];
    let ingestedMediaCount = 0;

    // Import modules first, then projects
    const orderedUnits = [...unitsToImport.values()].sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === 'module' ? -1 : 1;
      return compareUtf16(a.ownerId, b.ownerId);
    });

    for (const unit of orderedUnits) {
      for (const rel of unit.files.keys()) {
        if (/\.(?:webp|png|jpe?g|gif|avif|svg)$/i.test(rel)) {
          ingestedMediaCount += 1;
        }
      }
      const snap = this.workspace.importUnitRawFiles(unit.scope, unit.ownerId, unit.files, {
        cleanExisting: true,
      });
      for (const compiled of snap.compiledLayers) {
        if (normalizedTargetFolder !== undefined && compiled.folder === undefined) {
          this.workspace.saveLayer({ ...compiled, folder: normalizedTargetFolder });
        }
        importedLayerIds.push(compiled.id);
      }
    }

    const archiveSha256 = computeSha256(archiveBytes);
    const packageId = this.recordInstalledFastPackage(
      pkgName,
      pkgVersion,
      archiveSha256,
      options.sourceUrl,
      {
        schemaVersion: 1,
        workspaceFormat: 1,
        layers: importedLayerIds,
        ...(options.sourceUrl !== undefined ? { sourceUrl: options.sourceUrl } : {}),
      },
    );

    return {
      kind: 'imported-fast',
      packageId,
      packageName: pkgName,
      version: pkgVersion,
      archiveSha256,
      layerIds: importedLayerIds,
      ingestedMediaCount,
    };
  }

  /**
   * Imports a raw JSON single-file layer/bundle, directory-native `.vpack`/`.vrecipe`/`.vlayer` ZIP,
   * classic `.vtavern` ZIP, or Polyglot `PNG + ZIP` poster into the File-First Workspace.
   */
  async importArchive(
    bytes: Uint8Array,
    options: Readonly<ImportArchiveOptions>,
  ): Promise<ArchiveImportOutcome> {
    options.signal.throwIfAborted();

    let normalizedTargetFolder: string | undefined;
    if (options.targetFolder !== undefined) {
      try {
        normalizedTargetFolder = normalizeFolderPath(options.targetFolder);
      } catch (error) {
        return {
          kind: 'rejected',
          reason: {
            code: error instanceof DomainError ? error.code : 'INVALID_FOLDER_PATH',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    if (startsWithJsonObjectByte(bytes)) {
      return this.importRawJsonLayers(bytes, options.sourceUrl, normalizedTargetFolder);
    }

    let archiveBytes = bytes;
    let resolvedSourceUrl = options.sourceUrl;

    if (isPngBytes(bytes)) {
      const decoded = decodePolyglotOrFallback({ bytes });
      if (decoded.kind === 'remote-fallback-needed') {
        return {
          kind: 'remote-fallback-needed',
          tier: decoded.tier,
          sourceUrl: decoded.sourceUrl,
          ...(decoded.expectedSha256 !== undefined
            ? { expectedSha256: decoded.expectedSha256 }
            : {}),
        };
      }
      if (decoded.kind === 'unrecognized') {
        return {
          kind: 'rejected',
          reason: {
            code: 'UNRECOGNIZED_POSTER',
            message: decoded.reason,
          },
        };
      }
      archiveBytes = decoded.archiveBytes;
      if (resolvedSourceUrl === undefined && decoded.metadata?.sourceUrl !== undefined) {
        resolvedSourceUrl = decoded.metadata.sourceUrl;
      }
    }

    // First check for Directory-Native Workspace Archive (`projects/*`, `modules/*`, or root `project.yaml`/`layer.yaml`)
    const workspaceDirOutcome = this.tryImportWorkspaceDirectoryArchive(
      archiveBytes,
      {
        ...options,
        ...(resolvedSourceUrl !== undefined ? { sourceUrl: resolvedSourceUrl } : {}),
      },
      normalizedTargetFolder,
    );
    if (workspaceDirOutcome !== undefined) {
      return workspaceDirOutcome;
    }

    const transition = BundleImportFlow.prepare({
      rawArchive: archiveBytes,
      ...(resolvedSourceUrl !== undefined ? { sourceUrl: resolvedSourceUrl } : {}),
      ...(options.zipGuardOptions !== undefined
        ? { zipGuardOptions: options.zipGuardOptions }
        : {}),
    }).classify();

    if (transition.kind === 'rejected') {
      return { kind: 'rejected', reason: transition.reason };
    }

    if (transition.kind === 'requires-code-trust') {
      return this.stageCodeTrustBundle(transition.flow.state, options.signal);
    }

    const ingested = await transition.flow.ingestFastData({
      cas: this.cas,
      signal: options.signal,
    });
    options.signal.throwIfAborted();

    const layersToSave = ingested.layers.map((layer) =>
      applyTargetFolderIfUnset(layer, normalizedTargetFolder),
    );

    // First materialize the layers on disk so their workspace unit directories exist
    this.workspace.saveLayersBatch(layersToSave);

    // Materialize ingested media directly as real files under each referencing layer's `assets/` folder!
    if (ingested.ingestedMedia.length > 0) {
      const mediaBlobByUri = new Map<
        string,
        { readonly fileName: string; readonly bytes: Uint8Array }
      >();
      for (const media of ingested.ingestedMedia) {
        const casBlob = await this.cas.readCasAsset(media.sha256, options.signal);
        if (casBlob !== undefined) {
          const baseName = posix.basename(media.archivePath);
          const ext = mimeTypeToExtension(media.mimeType);
          const safeBase = baseName.toLowerCase().endsWith(ext) ? baseName : `${baseName}${ext}`;
          mediaBlobByUri.set(media.uri, {
            fileName: safeBase,
            bytes: casBlob.bytes,
          });
        }
      }

      if (mediaBlobByUri.size > 0) {
        const rewrittenLayers: PromptLayerDef[] = [];
        for (const layer of layersToSave) {
          const serialized = JSON.stringify(layer);
          const ownerInfo = this.workspace.findLayerOwner(layer.id);
          if (ownerInfo === undefined) {
            rewrittenLayers.push(layer);
            continue;
          }
          const uriRewrites = new Map<string, AssetUri>();
          for (const [casUri, blobInfo] of mediaBlobByUri.entries()) {
            if (!serialized.includes(casUri)) continue;
            const relPath = parseWorkspaceRelPath(`assets/${blobInfo.fileName}`);
            const uploaded = this.workspace.uploadBinaryFile({
              scope: ownerInfo.scope,
              ownerId: ownerInfo.ownerId,
              relPath,
              bytes: blobInfo.bytes,
              overwrite: true,
            });
            uriRewrites.set(casUri, uploaded.asset.uri);
          }
          if (uriRewrites.size > 0) {
            const replaced = replaceCasUrisInValue(layer as unknown as JsonValue, uriRewrites);
            rewrittenLayers.push(parsePromptLayerDef(replaced));
          } else {
            rewrittenLayers.push(layer);
          }
        }
        this.workspace.saveLayersBatch(rewrittenLayers);
      }
    }

    const packageId = this.recordInstalledFastPackage(
      ingested.packageName,
      ingested.version,
      ingested.archiveSha256,
      ingested.sourceUrl,
      ingested.manifest,
    );

    return {
      kind: 'imported-fast',
      packageId,
      packageName: ingested.packageName,
      version: ingested.version,
      archiveSha256: ingested.archiveSha256,
      layerIds: layersToSave.map((l) => l.id),
      ingestedMediaCount: ingested.ingestedMediaUris.length,
    };
  }

  async importFromUrl(
    request: Readonly<ImportFromUrlRequest>,
    signal: AbortSignal,
  ): Promise<ImportFromUrlOutcome> {
    return this.importFromUrlInternal(request, signal, 0, new Set<string>());
  }

  private async importFromUrlInternal(
    request: Readonly<ImportFromUrlRequest>,
    signal: AbortSignal,
    depth: number,
    visitedUrls: Set<string>,
  ): Promise<ImportFromUrlOutcome> {
    signal.throwIfAborted();

    const initialGuard = validateRemoteFetchUrl(request.url, {
      allowPrivateNetworkForTesting: this.allowPrivateNetworkForTesting,
    });
    if (!initialGuard.ok) {
      return { kind: 'rejected', reason: initialGuard.reason };
    }
    visitedUrls.add(initialGuard.url.href);

    const fetched = await fetchRemoteBytesSafe(request.url, {
      fetchImpl: this.fetchImpl,
      signal,
      allowPrivateNetworkForTesting: this.allowPrivateNetworkForTesting,
    });
    if (!fetched.ok) {
      return { kind: 'rejected', reason: fetched.reason };
    }
    visitedUrls.add(fetched.finalUrl);

    const actualSha256 = computeSha256(fetched.bytes);
    if (request.expectedSha256 !== undefined && actualSha256 !== request.expectedSha256) {
      return {
        kind: 'rejected',
        reason: {
          code: 'SHA256_MISMATCH',
          message: `SHA-256 mismatch for "${request.url}": expected ${request.expectedSha256}, got ${actualSha256}`,
        },
      };
    }

    const outcome = await this.importArchive(fetched.bytes, {
      signal,
      sourceUrl: fetched.finalUrl,
      ...(request.targetFolder !== undefined ? { targetFolder: request.targetFolder } : {}),
    });

    if (outcome.kind === 'rejected') {
      return { kind: 'rejected', reason: outcome.reason };
    }
    if (outcome.kind === 'requires-code-trust') {
      return { kind: 'requires-code-trust', pending: outcome.pending };
    }
    if (outcome.kind === 'remote-fallback-needed') {
      if (depth + 1 > MAX_REMOTE_INPUT_DEPTH) {
        return {
          kind: 'rejected',
          reason: {
            code: 'REMOTE_INPUT_DEPTH_EXCEEDED',
            message: `Remote poster fallback exceeded max recursion depth (${MAX_REMOTE_INPUT_DEPTH})`,
          },
        };
      }
      const fallbackGuard = validateRemoteFetchUrl(outcome.sourceUrl, {
        allowPrivateNetworkForTesting: this.allowPrivateNetworkForTesting,
      });
      if (!fallbackGuard.ok) {
        return { kind: 'rejected', reason: fallbackGuard.reason };
      }
      if (visitedUrls.has(fallbackGuard.url.href)) {
        return {
          kind: 'rejected',
          reason: {
            code: 'REMOTE_FALLBACK_CYCLE',
            message: `Remote poster fallback URL "${outcome.sourceUrl}" caused a fetch cycle`,
          },
        };
      }
      return this.importFromUrlInternal(
        {
          url: outcome.sourceUrl,
          ...(outcome.expectedSha256 !== undefined
            ? { expectedSha256: outcome.expectedSha256 }
            : {}),
          ...(request.targetFolder !== undefined ? { targetFolder: request.targetFolder } : {}),
        },
        signal,
        depth + 1,
        visitedUrls,
      );
    }

    let resolvedRemoteInputsCount = 0;
    for (const layerId of outcome.layerIds) {
      signal.throwIfAborted();
      const layer = this.workspace.getLayer(layerId);
      if (layer === undefined || layer.remoteInputs === undefined) {
        continue;
      }

      const candidateDepIds: LayerId[] = [];
      const seenDeps = new Set<LayerId>();
      for (const incId of layer.includes ?? []) {
        if (!seenDeps.has(incId)) {
          seenDeps.add(incId);
          candidateDepIds.push(incId);
        }
      }
      for (const rawKey of Object.keys(layer.remoteInputs)) {
        const depId = parseLayerId(rawKey);
        if (!seenDeps.has(depId)) {
          seenDeps.add(depId);
          candidateDepIds.push(depId);
        }
      }

      for (const depId of candidateDepIds) {
        signal.throwIfAborted();
        if (this.workspace.getLayer(depId) !== undefined) {
          continue;
        }
        const lock = layer.remoteInputs[depId];
        if (lock === undefined) {
          continue;
        }

        if (depth + 1 > MAX_REMOTE_INPUT_DEPTH) {
          return {
            kind: 'rejected',
            reason: {
              code: 'REMOTE_INPUT_DEPTH_EXCEEDED',
              message: `Remote input "${depId}" exceeded max recursion depth (${MAX_REMOTE_INPUT_DEPTH})`,
            },
          };
        }

        const lockGuard = validateRemoteFetchUrl(lock.url, {
          allowPrivateNetworkForTesting: this.allowPrivateNetworkForTesting,
        });
        if (!lockGuard.ok) {
          return { kind: 'rejected', reason: lockGuard.reason };
        }
        if (visitedUrls.has(lockGuard.url.href)) {
          continue;
        }

        const depOutcome = await this.importFromUrlInternal(
          {
            url: lock.url,
            ...(lock.sha256 !== undefined ? { expectedSha256: lock.sha256 } : {}),
            ...(request.targetFolder !== undefined ? { targetFolder: request.targetFolder } : {}),
          },
          signal,
          depth + 1,
          visitedUrls,
        );

        if (depOutcome.kind === 'rejected' || depOutcome.kind === 'requires-code-trust') {
          return depOutcome;
        }
        resolvedRemoteInputsCount += 1 + depOutcome.resolvedRemoteInputsCount;
      }
    }

    return {
      kind: 'imported-fast',
      packageId: outcome.packageId,
      packageName: outcome.packageName,
      version: outcome.version,
      archiveSha256: outcome.archiveSha256,
      layerIds: outcome.layerIds,
      ingestedMediaCount: outcome.ingestedMediaCount,
      resolvedRemoteInputsCount,
    };
  }

  private importRawJsonLayers(
    bytes: Uint8Array,
    sourceUrl: string | undefined,
    normalizedTargetFolder: string | undefined,
  ): ArchiveImportOutcome {
    try {
      const rawText = new TextDecoder('utf-8', { fatal: true })
        .decode(bytes)
        .replace(/^\uFEFF/, '');
      const parsed = parseSafeStructuredText('layer.json', rawText);
      if (!isPlainObject(parsed)) {
        return {
          kind: 'rejected',
          reason: {
            code: 'INVALID_JSON_LAYER_BUNDLE',
            message: 'JSON layer import root must be an object',
          },
        };
      }

      let parsedLayers: PromptLayerDef[];
      let packageName: string;
      let version: string;

      if (Array.isArray(parsed['layers'])) {
        if (parsed['layers'].length === 0) {
          return {
            kind: 'rejected',
            reason: {
              code: 'INVALID_JSON_LAYER_BUNDLE',
              message: 'JSON layer bundle "layers" array must not be empty',
            },
          };
        }
        parsedLayers = parsed['layers'].map((entry) =>
          applyTargetFolderIfUnset(parsePromptLayerDef(entry), normalizedTargetFolder),
        );
        const firstLayer = parsedLayers[0];
        if (firstLayer === undefined) {
          return {
            kind: 'rejected',
            reason: {
              code: 'INVALID_JSON_LAYER_BUNDLE',
              message: 'JSON layer bundle "layers" array must not be empty',
            },
          };
        }
        const rawPkgName = parsed['name'];
        const rawPkgVersion = parsed['version'];
        packageName =
          typeof rawPkgName === 'string' && rawPkgName.trim().length > 0
            ? rawPkgName.trim()
            : `@virtualism-json/${firstLayer.id}`;
        version =
          typeof rawPkgVersion === 'string' && rawPkgVersion.trim().length > 0
            ? rawPkgVersion.trim()
            : firstLayer.version;
      } else {
        const single = applyTargetFolderIfUnset(
          parsePromptLayerDef(parsed),
          normalizedTargetFolder,
        );
        parsedLayers = [single];
        packageName = `@virtualism-json/${single.id}`;
        version = single.version;
      }

      const archiveSha256 = computeSha256(bytes);
      const manifestRecord = {
        schemaVersion: 1 as const,
        layers: parsedLayers.map((l) => `./layers/${l.id}.json`),
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      };
      const packageId = this.recordInstalledFastPackage(
        packageName,
        version,
        archiveSha256,
        sourceUrl,
        manifestRecord,
      );
      this.workspace.saveLayersBatch(parsedLayers);

      return {
        kind: 'imported-fast',
        packageId,
        packageName,
        version,
        archiveSha256,
        layerIds: parsedLayers.map((l) => l.id),
        ingestedMediaCount: 0,
      };
    } catch (error) {
      return {
        kind: 'rejected',
        reason: {
          code: error instanceof DomainError ? error.code : 'INVALID_JSON_LAYER_BUNDLE',
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  async approveCodeTrust(
    stagingId: string,
    approved: boolean,
    signal: AbortSignal,
  ): Promise<{
    readonly stagingId: string;
    readonly status: 'installed' | 'rejected';
    readonly packageName?: string;
  }> {
    signal.throwIfAborted();

    const row = this.database.db
      .prepare(
        `SELECT staging_id, package_name, version, archive_sha256, staged_path, manifest_json, status
         FROM staged_code_bundles
         WHERE staging_id = ?`,
      )
      .get(stagingId);

    if (row === undefined) {
      throw new DomainError(
        'STAGED_BUNDLE_NOT_FOUND',
        `Staged code bundle "${stagingId}" was not found`,
      );
    }

    const currentStatus = requireRowString(row, 'status');
    const packageName = requireRowString(row, 'package_name');
    const version = requireRowString(row, 'version');
    const archiveSha256 = parseCasSha256(requireRowString(row, 'archive_sha256'));
    const stagedPath = requireRowString(row, 'staged_path');
    const manifestJson = requireRowString(row, 'manifest_json');

    if (currentStatus !== 'pending') {
      throw new DomainError(
        'STAGED_BUNDLE_ALREADY_RESOLVED',
        `Staged code bundle "${stagingId}" is already "${currentStatus}"`,
      );
    }

    if (!approved) {
      await this.removeFileIfExists(stagedPath);
      this.database.db
        .prepare(
          `UPDATE staged_code_bundles
           SET status = 'rejected', resolved_at_ms = ?
           WHERE staging_id = ?`,
        )
        .run(Date.now(), stagingId);

      return {
        stagingId,
        status: 'rejected',
        packageName,
      };
    }

    const rawArchiveBuffer = await readFile(stagedPath);
    signal.throwIfAborted();
    const rawArchive = new Uint8Array(
      rawArchiveBuffer.buffer,
      rawArchiveBuffer.byteOffset,
      rawArchiveBuffer.byteLength,
    );

    const extractedFiles = unpackSafeZip(rawArchive, {
      extensionPolicy: 'allow-code-extensions',
    });

    const pluginManager = this.ctx.get('pluginManager');
    if (pluginManager !== undefined) {
      const extractDir = join(this.stagingDir, 'extracted', stagingId);
      await mkdir(extractDir, { recursive: true });
      try {
        for (const [relPath, fileBytes] of extractedFiles.entries()) {
          signal.throwIfAborted();
          const destPath = join(extractDir, relPath);
          await mkdir(dirname(destPath), { recursive: true });
          await writeFile(destPath, fileBytes);
        }
        signal.throwIfAborted();
        await pluginManager.installBundle(extractDir, { activate: true });
      } catch (error) {
        await rm(extractDir, { recursive: true, force: true });
        throw error;
      }
      await rm(extractDir, { recursive: true, force: true });
    }

    await this.removeFileIfExists(stagedPath);
    const nowMs = Date.now();
    const packageId = `${packageName}@${version}:${archiveSha256.slice(0, 12)}`;

    this.database.withTransaction((txDb) => {
      txDb
        .prepare(
          `INSERT INTO asset_packages
             (package_id, package_name, version, track, archive_sha256, source_url, manifest_json, installed_at_ms)
           VALUES (?, ?, ?, 'full-cordis', ?, NULL, ?, ?)
           ON CONFLICT(package_id) DO UPDATE SET
             track = 'full-cordis',
             archive_sha256 = excluded.archive_sha256,
             manifest_json = excluded.manifest_json,
             installed_at_ms = excluded.installed_at_ms`,
        )
        .run(packageId, packageName, version, archiveSha256, manifestJson, nowMs);

      txDb
        .prepare(
          `UPDATE staged_code_bundles
           SET status = 'installed', resolved_at_ms = ?
           WHERE staging_id = ?`,
        )
        .run(nowMs, stagingId);
    });

    return {
      stagingId,
      status: 'installed',
      packageName,
    };
  }

  /**
   * Exports a workspace project/module (and for `.vrecipe` / `.vtavern` / `polyglot-poster`,
   * its transitive `includes` DAG closure) as a Directory-Native `.zip` containing the actual
   * human-readable `.yaml`, `.md`, `.js`, multi-file `ui/*`, and `assets/*` directory tree!
   */
  async exportBundle(
    request: Readonly<ExportBundleRequest>,
    signal: AbortSignal,
  ): Promise<ExportBundleResponse> {
    signal.throwIfAborted();

    const rootLayerId = parseLayerId(request.targetId);
    const rootLayer = this.getLayer(rootLayerId);
    if (rootLayer === undefined) {
      throw new DomainError('ASSET_NOT_FOUND', `Layer "${request.targetId}" not found`);
    }

    const layersToExport: PromptLayerDef[] = [];
    if (request.format === 'vlayer') {
      layersToExport.push(rootLayer);
    } else {
      const visited = new Set<LayerId>();
      const collectDeps = (layer: PromptLayerDef): void => {
        if (visited.has(layer.id)) return;
        visited.add(layer.id);
        for (const depId of layer.includes ?? []) {
          const dep = this.getLayer(depId);
          if (dep !== undefined) {
            collectDeps(dep);
          }
        }
        layersToExport.push(layer);
      };
      collectDeps(rootLayer);
    }

    const zipFiles: Record<string, Uint8Array> = {};
    const exportedUnits = new Set<string>();

    for (const layer of layersToExport) {
      signal.throwIfAborted();
      const owner = this.workspace.findLayerOwner(layer.id);
      if (owner === undefined) {
        continue;
      }

      if (
        request.format === 'vlayer' ||
        (layer.ownerProjectId !== undefined && layer.ownerProjectId !== rootLayerId)
      ) {
        // Standalone `.vlayer` brick export (or foreign-project sub-layer dependency):
        // always pack under `modules/<layer.id>/` with `kind: 'vlayer'` (stripping foreign ownerProjectId).
        const rawFiles = this.workspace.exportUnitRawFiles(owner.scope, owner.ownerId);
        const subPrefix = layer.ownerProjectId !== undefined ? `layers/${layer.id}/` : '';
        for (const [rel, fileBytes] of rawFiles.entries()) {
          if (subPrefix.length > 0 && !rel.startsWith(subPrefix)) {
            if (!rel.startsWith('assets/')) continue;
            zipFiles[`modules/${layer.id}/${rel}`] = fileBytes;
            continue;
          }
          const innerRel = subPrefix.length > 0 ? rel.slice(subPrefix.length) : rel;
          if (innerRel.startsWith('layers/')) continue;
          if (
            innerRel === 'project.yaml' ||
            innerRel === 'project.yml' ||
            innerRel === 'layer.yaml' ||
            innerRel === 'layer.yml'
          ) {
            const parsedObj = parseSafeStructuredText(
              innerRel,
              new TextDecoder('utf-8').decode(fileBytes),
            );
            const manifestObj = isPlainObject(parsedObj)
              ? { ...parsedObj, id: layer.id, kind: 'vlayer' }
              : { id: layer.id, version: layer.version, title: layer.title, kind: 'vlayer' };
            zipFiles[`modules/${layer.id}/layer.yaml`] = strToU8(serializeCleanYaml(manifestObj));
          } else {
            zipFiles[`modules/${layer.id}/${innerRel}`] = fileBytes;
          }
        }
        // Pack any residual runtime `cas://sha256/...` URIs if present
        await this.packResidualCasAssetsIntoUnitZip(layer, `modules/${layer.id}`, zipFiles, signal);
        continue;
      }

      const uKey = `${owner.scope}:${owner.ownerId}`;
      if (exportedUnits.has(uKey)) {
        continue;
      }
      exportedUnits.add(uKey);
      const groupPrefix =
        owner.scope === 'project' ? `projects/${owner.ownerId}` : `modules/${owner.ownerId}`;
      const rawFiles = this.workspace.exportUnitRawFiles(owner.scope, owner.ownerId);
      for (const [rel, fileBytes] of rawFiles.entries()) {
        zipFiles[`${groupPrefix}/${rel}`] = fileBytes;
      }
      await this.packResidualCasAssetsIntoUnitZip(layer, groupPrefix, zipFiles, signal);
    }

    const packageJson = {
      name: `@virtualism-export/layer-${rootLayerId}`,
      version: rootLayer.version,
      virtualism: {
        schemaVersion: 1 as const,
        workspaceFormat: 1 as const,
        entryId: rootLayerId,
        ...(request.sourceUrl !== undefined ? { sourceUrl: request.sourceUrl } : {}),
      },
    };
    zipFiles['package.json'] = strToU8(JSON.stringify(packageJson, null, 2));

    const zipBytes = zipSync(zipFiles, { level: 6 });

    if (
      request.format === 'vlayer' ||
      request.format === 'vrecipe' ||
      request.format === 'vtavern'
    ) {
      const sha256 = computeSha256(zipBytes);
      const fileName =
        request.format === 'vlayer'
          ? `${rootLayerId}.vlayer`
          : request.format === 'vrecipe'
            ? `${rootLayerId}.vrecipe`
            : `layer-${rootLayerId}.vtavern`;
      return {
        fileName,
        mimeType: 'application/zip',
        bytesBase64: Buffer.from(zipBytes).toString('base64'),
        sha256,
      };
    }

    let coverPng: Uint8Array;
    if (request.coverPngBase64 !== undefined) {
      const decoded = Buffer.from(request.coverPngBase64, 'base64');
      coverPng = new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    } else {
      coverPng = createDefaultPosterCoverPng();
    }

    const encoded = encodePolyglotPoster({
      coverPng,
      zipArchive: zipBytes,
      ...(request.sourceUrl !== undefined ? { sourceUrl: request.sourceUrl } : {}),
    });

    return {
      fileName: `layer-${rootLayerId}.png`,
      mimeType: 'image/png',
      bytesBase64: Buffer.from(encoded.polyglotBytes).toString('base64'),
      sha256: computeSha256(encoded.polyglotBytes),
    };
  }

  private async packResidualCasAssetsIntoUnitZip(
    layer: PromptLayerDef,
    unitZipPrefix: string,
    zipFiles: Record<string, Uint8Array>,
    signal: AbortSignal,
  ): Promise<void> {
    const serialized = JSON.stringify(layer);
    if (!serialized.includes(CAS_ASSET_URI_PREFIX)) {
      return;
    }
    const matches = [...serialized.matchAll(/cas:\/\/sha256\/([0-9a-f]{64})/g)];
    if (matches.length === 0) {
      return;
    }
    const rewrites = new Map<string, string>();
    for (const m of matches) {
      const rawSha = m[1];
      if (rawSha === undefined) continue;
      const uri = parseCasAssetUri(`${CAS_ASSET_URI_PREFIX}${rawSha}`);
      if (rewrites.has(uri)) continue;
      const sha256 = extractCasSha256(uri);
      const asset = await this.cas.readCasAsset(sha256, signal);
      if (asset === undefined) {
        throw new DomainError(
          'CAS_ASSET_MISSING',
          `Referenced CAS asset "${sha256}" is missing from local storage`,
        );
      }
      const ext = mimeTypeToExtension(asset.mimeType);
      const relAsset = `assets/${sha256.slice(0, 16)}${ext}`;
      zipFiles[`${unitZipPrefix}/${relAsset}`] = asset.bytes;
      rewrites.set(uri, `./${relAsset}`);
    }

    for (const [zipPath, fileBytes] of Object.entries(zipFiles)) {
      if (!zipPath.startsWith(`${unitZipPrefix}/`)) continue;
      if (!/\.(?:ya?ml|json|md|html?|css)$/i.test(zipPath)) continue;
      let text = new TextDecoder('utf-8').decode(fileBytes);
      let touched = false;
      for (const [casUri, relTarget] of rewrites.entries()) {
        if (text.includes(casUri)) {
          const replacement = zipPath.includes('/ui/') ? `.${relTarget}` : relTarget;
          text = text.replaceAll(casUri, replacement);
          touched = true;
        }
      }
      if (touched) {
        zipFiles[zipPath] = strToU8(text);
      }
    }
  }

  private async stageCodeTrustBundle(
    state: Readonly<{
      readonly archiveSha256: CasSha256;
      readonly packageName: string;
      readonly version: string;
      readonly codeEntries: readonly string[];
      readonly externalCodeDeps: readonly string[];
      readonly rawPackageJson: Readonly<Record<string, unknown>>;
      readonly rawArchive: Uint8Array;
    }>,
    signal: AbortSignal,
  ): Promise<ArchiveImportOutcome> {
    signal.throwIfAborted();
    const stagingId = `stage_${randomBytes(12).toString('hex')}`;
    const createdAtMs = Date.now();
    await mkdir(this.stagingDir, { recursive: true });
    const stagedPath = join(this.stagingDir, `${stagingId}.zip`);
    await writeFile(stagedPath, state.rawArchive);
    signal.throwIfAborted();

    this.database.db
      .prepare(
        `INSERT INTO staged_code_bundles
           (staging_id, package_name, version, archive_sha256, staged_path, code_entries_json, external_code_deps_json, manifest_json, status, created_at_ms, resolved_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`,
      )
      .run(
        stagingId,
        state.packageName,
        state.version,
        state.archiveSha256,
        stagedPath,
        JSON.stringify(state.codeEntries),
        JSON.stringify(state.externalCodeDeps),
        JSON.stringify(state.rawPackageJson),
        createdAtMs,
      );

    return {
      kind: 'requires-code-trust',
      pending: {
        stagingId,
        packageName: state.packageName,
        version: state.version,
        codeEntries: state.codeEntries,
        externalCodeDeps: state.externalCodeDeps,
        createdAtMs,
      },
    };
  }

  private async removeFileIfExists(filePath: string): Promise<void> {
    try {
      await unlink(filePath);
    } catch (error) {
      if (!isErrnoWithCode(error, 'ENOENT')) {
        throw error;
      }
    }
  }
}
