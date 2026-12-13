import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { type Context, Service } from '@deepseek-ai/cordis';
import {
  type AssetCatalogSnapshot,
  BUILTIN_CAPABILITY_IDS,
  CAS_ASSET_URI_PREFIX,
  type CasAssetUri,
  type CasSha256,
  DomainError,
  type ExportBundleRequest,
  type ExportBundleResponse,
  extractCasSha256,
  formatCasAssetUri,
  type ImportFromUrlOutcome,
  type ImportFromUrlRequest,
  type InstalledPackageSummary,
  isPlainObject,
  isTopLevelProject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type MediaAssetSummary,
  type MoveLayersFolderResponse,
  normalizeFolderPath,
  normalizeLayerTags,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  readCastCapability,
  type UploadMediaAssetInput,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import {
  CasStore,
  computeSha256,
  mimeTypeToExtension,
  type SupportedMediaMime,
  sniffMediaMimeType,
} from './cas.ts';
import { sanitizeSvgBytes } from './classifier/svg-sanitizer.ts';
import { parseSafeStructuredText } from './classifier/yaml-loader.ts';
import { unpackSafeZip, type ZipGuardOptions } from './classifier/zip-guard.ts';
import { BundleImportFlow, type SecurityViolation } from './classifier.ts';
import { defaultVirtualismRootDir } from './db.ts';
import { type DeleteLayerOptions, type DeleteLayerResult, LayerStore } from './layer-store.ts';
import {
  fetchRemoteBytesSafe,
  MAX_REMOTE_INPUT_DEPTH,
  validateRemoteFetchUrl,
} from './net-guard.ts';
import { isPngBytes } from './polyglot/png-chunks.ts';
import { decodePolyglotOrFallback, encodePolyglotPoster } from './polyglot.ts';

export const MAX_SINGLE_MEDIA_UPLOAD_BYTES = 16 * 1024 * 1024;

const MAX_MEDIA_LABEL_LENGTH = 160;
const CAS_URI_SCAN_PATTERN = /cas:\/\/sha256\/([0-9a-f]{64})/g;

function normalizeMediaLabel(raw: string | undefined, sha256: CasSha256): string {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) {
    return `asset-${sha256.slice(0, 8)}`;
  }
  return trimmed.slice(0, MAX_MEDIA_LABEL_LENGTH);
}

function deriveArchiveMediaLabel(archivePath: string, sha256: CasSha256): string {
  return normalizeMediaLabel(posix.basename(archivePath), sha256);
}

function deriveBackfillMediaLabel(
  hint: string,
  mimeType: SupportedMediaMime,
  sha256: CasSha256,
): string {
  const ext = mimeTypeToExtension(mimeType);
  const base = hint.trim();
  if (base.length === 0) {
    return `asset-${sha256.slice(0, 8)}${ext}`;
  }
  const withExt = base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
  return withExt.slice(0, MAX_MEDIA_LABEL_LENGTH);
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

function resolveArchiveMediaOwnerProjectIds(layers: readonly PromptLayerDef[]): readonly LayerId[] {
  const topLevelIds: LayerId[] = [];
  const seenTopLevel = new Set<LayerId>();
  for (const layer of layers) {
    if (isTopLevelProject(layer) && !seenTopLevel.has(layer.id)) {
      seenTopLevel.add(layer.id);
      topLevelIds.push(layer.id);
    }
  }
  if (topLevelIds.length > 0) {
    return topLevelIds;
  }

  const fallbackIds: LayerId[] = [];
  const seenFallback = new Set<LayerId>();
  for (const layer of layers) {
    const ownerId = layer.ownerProjectId ?? layer.id;
    if (!seenFallback.has(ownerId)) {
      seenFallback.add(ownerId);
      fallbackIds.push(ownerId);
    }
  }
  return fallbackIds;
}

function buildIncludingTopLevelProjectsMap(
  layers: readonly PromptLayerDef[],
): ReadonlyMap<LayerId, ReadonlySet<LayerId>> {
  const byId = new Map<LayerId, PromptLayerDef>();
  for (const layer of layers) {
    byId.set(layer.id, layer);
  }

  const result = new Map<LayerId, Set<LayerId>>();
  for (const project of layers) {
    if (!isTopLevelProject(project)) {
      continue;
    }
    const visited = new Set<LayerId>([project.id]);
    const queue: LayerId[] = [...(project.includes ?? [])];
    while (queue.length > 0) {
      const currentId = queue.pop();
      if (currentId === undefined || visited.has(currentId)) {
        continue;
      }
      visited.add(currentId);
      let projects = result.get(currentId);
      if (projects === undefined) {
        projects = new Set<LayerId>();
        result.set(currentId, projects);
      }
      projects.add(project.id);
      const currentLayer = byId.get(currentId);
      if (currentLayer?.includes !== undefined) {
        for (const depId of currentLayer.includes) {
          if (!visited.has(depId)) {
            queue.push(depId);
          }
        }
      }
    }
  }
  return result;
}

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
  readonly cas?: CasStore;
  readonly fetchImpl?: typeof fetch;
  readonly allowPrivateNetworkForTesting?: boolean;
}

function isZipMagicBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function startsWithJsonObjectByte(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0 || isPngBytes(bytes) || isZipMagicBytes(bytes)) {
    return false;
  }
  let offset = 0;
  // Skip UTF-8 BOM if present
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

/**
 * Unified facade for Virtualism pure-layer asset catalog CRUD, dual-track bundle import/staging,
 * CAS media retrieval, and `.vtavern` / Polyglot PNG+ZIP export.
 */
export class VirtualismAssetsService extends Service implements VirtualismAssetsServiceFace {
  readonly rootDir: string;
  readonly cas: CasStore;
  readonly layers: LayerStore;
  private readonly database: VirtualismDbServiceFace;
  private readonly stagingDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly allowPrivateNetworkForTesting: boolean;

  constructor(ctx: Context, options: Readonly<VirtualismAssetsServiceOptions>) {
    super(ctx, 'virtualismAssets');
    this.database = options.db;
    this.rootDir = options.rootDir ?? defaultVirtualismRootDir();
    this.cas = options.cas ?? new CasStore({ rootDir: this.rootDir });
    this.layers = new LayerStore(this.database);
    this.stagingDir = join(this.rootDir, 'staging');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.allowPrivateNetworkForTesting = options.allowPrivateNetworkForTesting === true;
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
    const layers = this.layers.listNative();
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
    return this.layers.listNative();
  }

  getLayer(id: LayerId): PromptLayerDef | undefined {
    return this.layers.getNative(id);
  }

  saveLayer(layer: Readonly<PromptLayerDef>): PromptLayerDef {
    return this.layers.save(layer);
  }

  saveLayersBatch(layers: readonly PromptLayerDef[]): readonly PromptLayerDef[] {
    return this.layers.saveBatch(layers);
  }

  deleteLayer(id: LayerId): boolean {
    return this.layers.delete(id);
  }

  deleteLayerWithOptions(id: LayerId, options?: Readonly<DeleteLayerOptions>): DeleteLayerResult {
    return this.layers.deleteWithOptions(id, options);
  }

  moveFolder(layerIds: readonly LayerId[], folder: string): MoveLayersFolderResponse {
    return this.layers.moveFolder(layerIds, folder);
  }

  async readCasAsset(
    sha256: CasSha256,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string } | undefined> {
    return this.cas.readCasAsset(sha256, signal);
  }

  /**
   * Validates, sniffs magic bytes (sanitizing SVGs), stores in CAS, and upserts metadata into
   * `cas_media_assets` plus any project ownership links into `cas_media_project_links`
   * (updating explicit `label` and `tags` on deduplicated re-uploads).
   * @throws {DomainError} `EMPTY_MEDIA_ASSET` | `MEDIA_TOO_LARGE` | `UNSUPPORTED_MEDIA_TYPE`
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
    const bytesToStore =
      sniffed === 'image/svg+xml' ? sanitizeSvgBytes(input.bytes).bytes : input.bytes;

    const putRes = await this.cas.putAsset(
      bytesToStore,
      signal !== undefined ? { signal } : undefined,
    );
    signal?.throwIfAborted();

    const normalizedLabel = normalizeMediaLabel(input.label, putRes.sha256);
    const normalizedTags = normalizeLayerTags(input.tags) ?? [];
    const nowMs = Date.now();

    const persisted = this.database.withTransaction((txDb) => {
      txDb
        .prepare(
          `INSERT INTO cas_media_assets (sha256, mime_type, size_bytes, label, tags_json, created_at_ms)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(sha256) DO UPDATE SET
             mime_type = excluded.mime_type,
             size_bytes = excluded.size_bytes,
             label = excluded.label,
             tags_json = excluded.tags_json`,
        )
        .run(
          putRes.sha256,
          putRes.mimeType,
          putRes.sizeBytes,
          normalizedLabel,
          JSON.stringify(normalizedTags),
          nowMs,
        );

      if (normalizedProjectIds.length > 0) {
        const insertLinkStmt = txDb.prepare(
          `INSERT OR IGNORE INTO cas_media_project_links (sha256, project_id, linked_at_ms)
           VALUES (?, ?, ?)`,
        );
        for (const projectId of normalizedProjectIds) {
          insertLinkStmt.run(putRes.sha256, projectId, nowMs);
        }
      }

      const storedRow = txDb
        .prepare(
          `SELECT created_at_ms
           FROM cas_media_assets
           WHERE sha256 = ?`,
        )
        .get(putRes.sha256);

      const linkRows = txDb
        .prepare(
          `SELECT project_id
           FROM cas_media_project_links
           WHERE sha256 = ?
           ORDER BY project_id ASC`,
        )
        .all(putRes.sha256);

      return {
        createdAtMs: storedRow !== undefined ? requireRowNumber(storedRow, 'created_at_ms') : nowMs,
        projectIds: linkRows.map((row) => parseLayerId(requireRowString(row, 'project_id'))),
      };
    });

    return {
      asset: {
        sha256: putRes.sha256,
        uri: putRes.uri,
        mimeType: putRes.mimeType,
        sizeBytes: putRes.sizeBytes,
        label: normalizedLabel,
        tags: normalizedTags,
        createdAtMs: persisted.createdAtMs,
        projectIds: persisted.projectIds,
      },
      deduplicated: putRes.deduplicated,
    };
  }

  /**
   * Lists indexed CAS media assets ordered newest-first, running an idempotent backfill pass
   * over stored layers so pre-existing `cas://sha256/...` references and project ownership links
   * become immediately discoverable. When `options.projectId` is given, filters results to assets
   * linked to that project.
   */
  async listMediaAssets(
    signal?: AbortSignal,
    options?: Readonly<{ readonly projectId?: LayerId }>,
  ): Promise<readonly MediaAssetSummary[]> {
    const filterProjectId =
      options?.projectId !== undefined ? parseLayerId(options.projectId) : undefined;
    await this.backfillLayerMediaAssets(signal);
    signal?.throwIfAborted();

    const rows = this.database.db
      .prepare(
        `SELECT sha256, mime_type, size_bytes, label, tags_json, created_at_ms
         FROM cas_media_assets
         ORDER BY created_at_ms DESC, sha256 ASC`,
      )
      .all();

    const linkRows = this.database.db
      .prepare(
        `SELECT sha256, project_id
         FROM cas_media_project_links
         ORDER BY project_id ASC`,
      )
      .all();

    const projectIdsBySha = new Map<CasSha256, LayerId[]>();
    for (const linkRow of linkRows) {
      const sha256 = parseCasSha256(requireRowString(linkRow, 'sha256'));
      const projectId = parseLayerId(requireRowString(linkRow, 'project_id'));
      let list = projectIdsBySha.get(sha256);
      if (list === undefined) {
        list = [];
        projectIdsBySha.set(sha256, list);
      }
      list.push(projectId);
    }

    const summaries = rows.map((row): MediaAssetSummary => {
      const sha256 = parseCasSha256(requireRowString(row, 'sha256'));
      return {
        sha256,
        uri: formatCasAssetUri(sha256),
        mimeType: requireRowString(row, 'mime_type'),
        sizeBytes: requireRowNumber(row, 'size_bytes'),
        label: requireRowString(row, 'label'),
        tags: parseStringArrayJson(requireRowString(row, 'tags_json'), 'tags_json'),
        createdAtMs: requireRowNumber(row, 'created_at_ms'),
        projectIds: projectIdsBySha.get(sha256) ?? [],
      };
    });

    if (filterProjectId === undefined) {
      return summaries;
    }
    return summaries.filter((item) => item.projectIds?.includes(filterProjectId) === true);
  }

  private async backfillLayerMediaAssets(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const existingRows = this.database.db.prepare('SELECT sha256 FROM cas_media_assets').all();
    const indexedShas = new Set<CasSha256>();
    for (const row of existingRows) {
      indexedShas.add(parseCasSha256(requireRowString(row, 'sha256')));
    }

    const allLayers = this.listLayers();
    const includingProjectsByLayerId = buildIncludingTopLevelProjectsMap(allLayers);

    const missingLabelHints = new Map<CasSha256, string>();
    const desiredLinks = new Map<CasSha256, Set<LayerId>>();

    const recordLink = (sha256: CasSha256, ownerRoots: readonly LayerId[]): void => {
      let projectSet = desiredLinks.get(sha256);
      if (projectSet === undefined) {
        projectSet = new Set<LayerId>();
        desiredLinks.set(sha256, projectSet);
      }
      for (const rootId of ownerRoots) {
        projectSet.add(rootId);
      }
    };

    const recordHint = (
      sha256: CasSha256,
      hint: string,
      preferExisting: boolean,
      ownerRoots: readonly LayerId[],
    ): void => {
      recordLink(sha256, ownerRoots);
      if (indexedShas.has(sha256)) {
        return;
      }
      if (preferExisting && missingLabelHints.has(sha256)) {
        return;
      }
      missingLabelHints.set(sha256, hint);
    };

    for (const layer of allLayers) {
      const ownerRootId = layer.ownerProjectId ?? layer.id;
      const ownerRootsSet = new Set<LayerId>([ownerRootId]);
      const includingProjects = includingProjectsByLayerId.get(layer.id);
      if (includingProjects !== undefined) {
        for (const projectId of includingProjects) {
          ownerRootsSet.add(projectId);
        }
      }
      const ownerRoots = [...ownerRootsSet];

      const cast = readCastCapability(layer.capabilities);
      for (const actor of Object.values(cast.actors)) {
        const actorLabel = actor.name.trim().length > 0 ? actor.name.trim() : actor.id;
        const avatar = actor.presentation.avatar;
        if (avatar?.startsWith(CAS_ASSET_URI_PREFIX)) {
          recordHint(
            extractCasSha256(parseCasAssetUri(avatar)),
            `${actorLabel}-avatar`,
            false,
            ownerRoots,
          );
        }
        if (actor.presentation.sprites !== undefined) {
          for (const [emotion, spriteUri] of Object.entries(actor.presentation.sprites)) {
            if (
              Object.hasOwn(actor.presentation.sprites, emotion) &&
              spriteUri.startsWith(CAS_ASSET_URI_PREFIX)
            ) {
              recordHint(
                extractCasSha256(parseCasAssetUri(spriteUri)),
                `${actorLabel}-${emotion}`,
                false,
                ownerRoots,
              );
            }
          }
        }
      }

      const serialized = JSON.stringify(layer);
      const fallbackHint = layer.title.trim().length > 0 ? layer.title.trim() : layer.id;
      for (const match of serialized.matchAll(CAS_URI_SCAN_PATTERN)) {
        const rawSha = match[1];
        if (rawSha !== undefined) {
          recordHint(parseCasSha256(rawSha), fallbackHint, true, ownerRoots);
        }
      }
    }

    const discovered: Array<{
      readonly sha256: CasSha256;
      readonly mimeType: SupportedMediaMime;
      readonly sizeBytes: number;
      readonly label: string;
    }> = [];

    for (const [sha256, hint] of missingLabelHints.entries()) {
      signal?.throwIfAborted();
      let blob: Awaited<ReturnType<CasStore['readCasAsset']>>;
      try {
        blob = await this.cas.readCasAsset(sha256, signal);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'CAS_CORRUPT_ASSET') {
          continue;
        }
        throw error;
      }
      if (blob === undefined) {
        continue;
      }
      discovered.push({
        sha256,
        mimeType: blob.mimeType,
        sizeBytes: blob.bytes.byteLength,
        label: deriveBackfillMediaLabel(hint, blob.mimeType, sha256),
      });
    }

    const knownShas = new Set<CasSha256>(indexedShas);
    for (const item of discovered) {
      knownShas.add(item.sha256);
    }

    const existingLinkKeys = new Set<string>();
    if (desiredLinks.size > 0) {
      const existingLinkRows = this.database.db
        .prepare('SELECT sha256, project_id FROM cas_media_project_links')
        .all();
      for (const row of existingLinkRows) {
        existingLinkKeys.add(
          `${requireRowString(row, 'sha256')}\0${requireRowString(row, 'project_id')}`,
        );
      }
    }

    const missingLinks: Array<{ readonly sha256: CasSha256; readonly projectId: LayerId }> = [];
    for (const [sha256, projectIds] of desiredLinks.entries()) {
      if (!knownShas.has(sha256)) {
        continue;
      }
      for (const projectId of projectIds) {
        if (!existingLinkKeys.has(`${sha256}\0${projectId}`)) {
          missingLinks.push({ sha256, projectId });
        }
      }
    }

    if (discovered.length === 0 && missingLinks.length === 0) {
      return;
    }

    const nowMs = Date.now();
    this.database.withTransaction((txDb) => {
      if (discovered.length > 0) {
        const insertStmt = txDb.prepare(
          `INSERT OR IGNORE INTO cas_media_assets
             (sha256, mime_type, size_bytes, label, tags_json, created_at_ms)
           VALUES (?, ?, ?, ?, '[]', ?)`,
        );
        for (const item of discovered) {
          insertStmt.run(item.sha256, item.mimeType, item.sizeBytes, item.label, nowMs);
        }
      }
      if (missingLinks.length > 0) {
        const insertLinkStmt = txDb.prepare(
          `INSERT OR IGNORE INTO cas_media_project_links (sha256, project_id, linked_at_ms)
           VALUES (?, ?, ?)`,
        );
        for (const link of missingLinks) {
          insertLinkStmt.run(link.sha256, link.projectId, nowMs);
        }
      }
    });
  }

  /**
   * Imports a raw JSON single-file layer/bundle, `.vlayer`/`.vrecipe`/`.vtavern` ZIP archive,
   * or a Polyglot `PNG + ZIP` poster through the 3-tier Polyglot decoder and the Typestate
   * dual-track classifier (`fast-data` vs `requires-code-trust`).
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

    const packageId = `${ingested.packageName}@${ingested.version}:${ingested.archiveSha256.slice(0, 12)}`;
    const nowMs = Date.now();
    const layersToSave = ingested.layers.map((layer) =>
      applyTargetFolderIfUnset(layer, normalizedTargetFolder),
    );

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
          ingested.packageName,
          ingested.version,
          ingested.archiveSha256,
          ingested.sourceUrl ?? null,
          JSON.stringify(ingested.manifest),
          nowMs,
        );

      for (const layer of layersToSave) {
        this.layers.save(layer, { packageId });
      }

      if (ingested.ingestedMedia.length > 0) {
        const upsertMediaStmt = txDb.prepare(
          `INSERT INTO cas_media_assets
             (sha256, mime_type, size_bytes, label, tags_json, created_at_ms)
           VALUES (?, ?, ?, ?, '[]', ?)
           ON CONFLICT(sha256) DO UPDATE SET
             mime_type = excluded.mime_type,
             size_bytes = excluded.size_bytes,
             label = CASE
               WHEN length(trim(cas_media_assets.label)) > 0 THEN cas_media_assets.label
               ELSE excluded.label
             END`,
        );
        const mediaOwnerProjectIds = resolveArchiveMediaOwnerProjectIds(layersToSave);
        const insertLinkStmt =
          mediaOwnerProjectIds.length > 0
            ? txDb.prepare(
                `INSERT OR IGNORE INTO cas_media_project_links (sha256, project_id, linked_at_ms)
                 VALUES (?, ?, ?)`,
              )
            : undefined;
        for (const media of ingested.ingestedMedia) {
          upsertMediaStmt.run(
            media.sha256,
            media.mimeType,
            media.sizeBytes,
            deriveArchiveMediaLabel(media.archivePath, media.sha256),
            nowMs,
          );
          if (insertLinkStmt !== undefined) {
            for (const projectId of mediaOwnerProjectIds) {
              insertLinkStmt.run(media.sha256, projectId, nowMs);
            }
          }
        }
      }
    });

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

  /**
   * Fetches and imports a remote `.vlayer`/`.vrecipe`/`.vtavern`/Polyglot/JSON artifact
   * with SSRF guards, optional `expectedSha256` verification before unpacking, and
   * recursive Nix-Flake `remoteInputs` dependency resolution.
   */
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

    // Recursive Nix-Flake remoteInputs resolution for newly imported layers
    let resolvedRemoteInputsCount = 0;
    for (const layerId of outcome.layerIds) {
      signal.throwIfAborted();
      const layer = this.layers.getNative(layerId);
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
        if (this.layers.getNative(depId) !== undefined) {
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

        if (depOutcome.kind === 'rejected') {
          return depOutcome;
        }
        if (depOutcome.kind === 'requires-code-trust') {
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
      const packageId = `${packageName}@${version}:${archiveSha256.slice(0, 12)}`;
      const nowMs = Date.now();
      const manifestRecord = {
        schemaVersion: 1 as const,
        layers: parsedLayers.map((l) => `./layers/${l.id}.json`),
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      };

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
            JSON.stringify(manifestRecord),
            nowMs,
          );

        for (const layer of parsedLayers) {
          this.layers.save(layer, { packageId });
        }
      });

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

  /**
   * Resolves a staged `requires-code-trust` bundle: delegates approved bundles to
   * `ctx.get('pluginManager')` when present, or deletes and cleans up declined bundles.
   * @throws {DomainError} `STAGED_BUNDLE_NOT_FOUND` | `STAGED_BUNDLE_ALREADY_RESOLVED`
   */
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
   * Exports a `PromptLayerDef` and its transitive `includes` DAG closure, packing all
   * referenced CAS blobs inside `capabilities.cast.actors[*].presentation.{avatar, sprites[*]}`
   * under `assets/<sha256>.<ext>` into a self-contained `.vtavern` ZIP or `PNG+ZIP` Polyglot poster.
   * @throws {DomainError} `ASSET_NOT_FOUND` | `CAS_ASSET_MISSING`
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
      const collectLayerDeps = (layer: PromptLayerDef): void => {
        if (visited.has(layer.id)) {
          return;
        }
        visited.add(layer.id);
        for (const depId of layer.includes ?? []) {
          const dep = this.getLayer(depId);
          if (dep !== undefined) {
            collectLayerDeps(dep);
          }
        }
        layersToExport.push(layer);
      };
      collectLayerDeps(rootLayer);
    }

    const zipFiles: Record<string, Uint8Array> = {};
    const packedAssets = new Map<
      CasSha256,
      { readonly archivePath: string; readonly bytes: Uint8Array; readonly mimeType: string }
    >();

    const packCasUri = async (uri: CasAssetUri): Promise<string> => {
      signal.throwIfAborted();
      const sha256 = extractCasSha256(uri);
      const existing = packedAssets.get(sha256);
      if (existing !== undefined) {
        return existing.archivePath;
      }
      const asset = await this.cas.readCasAsset(sha256, signal);
      if (asset === undefined) {
        throw new DomainError(
          'CAS_ASSET_MISSING',
          `Referenced CAS asset "${sha256}" is missing from local storage`,
        );
      }
      const ext = mimeTypeToExtension(asset.mimeType);
      const archivePath = `assets/${sha256}${ext}`;
      zipFiles[archivePath] = asset.bytes;
      packedAssets.set(sha256, {
        archivePath,
        bytes: asset.bytes,
        mimeType: asset.mimeType,
      });
      return archivePath;
    };

    const applyExportOwnershipHygiene = (layer: PromptLayerDef): PromptLayerDef => {
      if (layer.ownerProjectId === undefined) {
        return layer;
      }
      // Standalone `.vlayer` exports always strip `ownerProjectId` so imported bricks land in the
      // Shared Public Library; multi-layer `.vrecipe`/`.vtavern`/poster exports keep `ownerProjectId`
      // strictly for sub-layers owned by the exported root project.
      if (request.format !== 'vlayer' && layer.ownerProjectId === rootLayerId) {
        return layer;
      }
      const { ownerProjectId: _strippedOwner, ...withoutOwner } = layer;
      return withoutOwner;
    };

    const rewriteLayerForExport = async (layer: PromptLayerDef): Promise<PromptLayerDef> => {
      const scopedLayer = applyExportOwnershipHygiene(layer);
      const rawCast = scopedLayer.capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
      if (!isPlainObject(rawCast) || !isPlainObject(rawCast['actors'])) {
        return scopedLayer;
      }

      const rawActors = rawCast['actors'];
      const exportedActors: Record<string, JsonValue> = {};
      for (const [actorKey, actorVal] of Object.entries(rawActors)) {
        if (!Object.hasOwn(rawActors, actorKey)) {
          continue;
        }
        if (actorVal === null || !isPlainObject(actorVal)) {
          exportedActors[actorKey] = actorVal as JsonValue;
          continue;
        }
        const rawPresentation = actorVal['presentation'];
        if (!isPlainObject(rawPresentation)) {
          exportedActors[actorKey] = actorVal as JsonObject;
          continue;
        }

        const nextPresentation: Record<string, JsonValue> = {
          ...(rawPresentation as JsonObject),
        };
        if (
          typeof rawPresentation['avatar'] === 'string' &&
          rawPresentation['avatar'].startsWith(CAS_ASSET_URI_PREFIX)
        ) {
          const assetPath = await packCasUri(parseCasAssetUri(rawPresentation['avatar']));
          nextPresentation['avatar'] = `../${assetPath}`;
        }

        const rawSprites = rawPresentation['sprites'];
        if (isPlainObject(rawSprites)) {
          const nextSprites: Record<string, JsonValue> = {};
          for (const [emotion, spriteVal] of Object.entries(rawSprites)) {
            if (!Object.hasOwn(rawSprites, emotion)) {
              continue;
            }
            if (typeof spriteVal === 'string' && spriteVal.startsWith(CAS_ASSET_URI_PREFIX)) {
              const spritePath = await packCasUri(parseCasAssetUri(spriteVal));
              nextSprites[emotion] = `../${spritePath}`;
            } else {
              nextSprites[emotion] = spriteVal as JsonValue;
            }
          }
          nextPresentation['sprites'] = nextSprites;
        }

        exportedActors[actorKey] = {
          ...(actorVal as JsonObject),
          presentation: nextPresentation,
        };
      }

      const nextCast: JsonObject = {
        ...(rawCast as JsonObject),
        actors: exportedActors,
      };
      return {
        ...scopedLayer,
        capabilities: {
          ...scopedLayer.capabilities,
          [BUILTIN_CAPABILITY_IDS.cast]: nextCast,
        },
      };
    };

    const layerPaths: string[] = [];
    for (const layer of layersToExport) {
      const exportedLayer = await rewriteLayerForExport(layer);
      const rel = `layers/${layer.id}.json`;
      layerPaths.push(`./${rel}`);
      zipFiles[rel] = strToU8(JSON.stringify(exportedLayer, null, 2));
    }

    const packageJson = {
      name: `@virtualism-export/layer-${rootLayerId}`,
      version: rootLayer.version,
      virtualism: {
        schemaVersion: 1 as const,
        layers: layerPaths,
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
