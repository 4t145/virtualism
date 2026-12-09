import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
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
  type InstalledPackageSummary,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCasSha256,
  parseLayerId,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { CasStore, computeSha256, mimeTypeToExtension } from './cas.ts';
import { unpackSafeZip, type ZipGuardOptions } from './classifier/zip-guard.ts';
import { BundleImportFlow, type SecurityViolation } from './classifier.ts';
import { defaultVirtualismRootDir } from './db.ts';
import { LayerStore } from './layer-store.ts';
import { isPngBytes } from './polyglot/png-chunks.ts';
import { decodePolyglotOrFallback, encodePolyglotPoster } from './polyglot.ts';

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
  readonly signal: AbortSignal;
  readonly zipGuardOptions?: ZipGuardOptions;
}

export interface VirtualismAssetsServiceOptions {
  readonly db: VirtualismDbServiceFace;
  readonly rootDir?: string;
  readonly cas?: CasStore;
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

  constructor(ctx: Context, options: Readonly<VirtualismAssetsServiceOptions>) {
    super(ctx, 'virtualismAssets');
    this.database = options.db;
    this.rootDir = options.rootDir ?? defaultVirtualismRootDir();
    this.cas = options.cas ?? new CasStore({ rootDir: this.rootDir });
    this.layers = new LayerStore(this.database);
    this.stagingDir = join(this.rootDir, 'staging');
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

  deleteLayer(id: LayerId): boolean {
    return this.layers.delete(id);
  }

  async readCasAsset(
    sha256: CasSha256,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string } | undefined> {
    return this.cas.readCasAsset(sha256, signal);
  }

  /**
   * Imports a `.vtavern` ZIP archive or a Polyglot `PNG + ZIP` poster through the 3-tier
   * Polyglot decoder and the Typestate dual-track classifier (`fast-data` vs `requires-code-trust`).
   */
  async importArchive(
    bytes: Uint8Array,
    options: Readonly<ImportArchiveOptions>,
  ): Promise<ArchiveImportOutcome> {
    options.signal.throwIfAborted();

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

      for (const layer of ingested.layers) {
        this.layers.save(layer, { packageId });
      }
    });

    return {
      kind: 'imported-fast',
      packageId,
      packageName: ingested.packageName,
      version: ingested.version,
      archiveSha256: ingested.archiveSha256,
      layerIds: ingested.layers.map((l) => l.id),
      ingestedMediaCount: ingested.ingestedMediaUris.length,
    };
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

    const rewriteLayerForExport = async (layer: PromptLayerDef): Promise<PromptLayerDef> => {
      const rawCast = layer.capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
      if (!isPlainObject(rawCast) || !isPlainObject(rawCast['actors'])) {
        return layer;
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
        ...layer,
        capabilities: {
          ...layer.capabilities,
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

    if (request.format === 'vtavern') {
      const sha256 = computeSha256(zipBytes);
      return {
        fileName: `layer-${rootLayerId}.vtavern`,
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
