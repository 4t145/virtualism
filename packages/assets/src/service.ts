import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type Context, Service } from '@deepseek-ai/cordis';
import {
  type AssetCatalogSnapshot,
  type CasSha256,
  type CharacterDef,
  type CharacterId,
  DomainError,
  type ExportBundleRequest,
  type ExportBundleResponse,
  extractCasSha256,
  type OverlayableAssetBundle,
  type OverlayId,
  type OverlayPatchDef,
  type PendingCodeTrustSummary,
  parseCasSha256,
  parseCharacterDef,
  parseCharacterId,
  parseScenarioDef,
  parseScenarioId,
  parseWorldDef,
  parseWorldId,
  type RawCharacterDef,
  type ScenarioDef,
  type ScenarioId,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
  type WorldDef,
  type WorldId,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { CasStore, computeSha256, mimeTypeToExtension } from './cas.ts';
import { unpackSafeZip, type ZipGuardOptions } from './classifier/zip-guard.ts';
import { BundleImportFlow, type SecurityViolation } from './classifier.ts';
import { defaultVirtualismRootDir } from './db.ts';
import { OverlayStore } from './overlay.ts';
import { isPngBytes } from './polyglot/png-chunks.ts';
import { decodePolyglotOrFallback, encodePolyglotPoster } from './polyglot.ts';

export type ArchiveImportOutcome =
  | {
      readonly kind: 'imported-fast';
      readonly packageId: string;
      readonly packageName: string;
      readonly version: string;
      readonly archiveSha256: CasSha256;
      readonly worldIds: readonly WorldId[];
      readonly characterIds: readonly CharacterId[];
      readonly scenarioIds: readonly ScenarioId[];
      readonly overlayIds: readonly OverlayId[];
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
 * Unified facade for Virtualism asset catalog CRUD, dual-track bundle import/staging,
 * CAS media retrieval, overlay folding, and `.vtavern` / Polyglot PNG+ZIP export.
 */
export class VirtualismAssetsService extends Service implements VirtualismAssetsServiceFace {
  readonly rootDir: string;
  readonly cas: CasStore;
  readonly overlays: OverlayStore;
  private readonly database: VirtualismDbServiceFace;
  private readonly stagingDir: string;

  constructor(ctx: Context, options: Readonly<VirtualismAssetsServiceOptions>) {
    super(ctx, 'virtualismAssets');
    this.database = options.db;
    this.rootDir = options.rootDir ?? defaultVirtualismRootDir();
    this.cas = options.cas ?? new CasStore({ rootDir: this.rootDir });
    this.overlays = new OverlayStore(this.database);
    this.stagingDir = join(this.rootDir, 'staging');
  }

  listAssets(): AssetCatalogSnapshot {
    const worldRows = this.database.db.prepare('SELECT def_json FROM worlds ORDER BY id ASC').all();
    const characterRows = this.database.db
      .prepare('SELECT def_json FROM characters ORDER BY id ASC')
      .all();
    const scenarioRows = this.database.db
      .prepare('SELECT def_json FROM scenarios ORDER BY id ASC')
      .all();
    const pendingRows = this.database.db
      .prepare(
        `SELECT staging_id, package_name, version, code_entries_json, external_code_deps_json, created_at_ms
         FROM staged_code_bundles
         WHERE status = 'pending'
         ORDER BY created_at_ms ASC, staging_id ASC`,
      )
      .all();

    const worlds = worldRows.map((row) =>
      parseWorldDef(JSON.parse(requireRowString(row, 'def_json'))),
    );
    const characters = characterRows.map((row) =>
      parseCharacterDef(JSON.parse(requireRowString(row, 'def_json'))),
    );
    const scenarios = scenarioRows.map((row) =>
      parseScenarioDef(JSON.parse(requireRowString(row, 'def_json'))),
    );
    const overlays = this.overlays.list();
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
      worlds,
      characters,
      scenarios,
      overlays,
      pendingCodeTrust,
    };
  }

  getWorld(id: WorldId): WorldDef | undefined {
    const row = this.database.db.prepare('SELECT def_json FROM worlds WHERE id = ?').get(id);
    if (row === undefined) {
      return undefined;
    }
    return parseWorldDef(JSON.parse(requireRowString(row, 'def_json')));
  }

  getCharacter(id: CharacterId): CharacterDef | undefined {
    const row = this.database.db.prepare('SELECT def_json FROM characters WHERE id = ?').get(id);
    if (row === undefined) {
      return undefined;
    }
    return parseCharacterDef(JSON.parse(requireRowString(row, 'def_json')));
  }

  getScenario(id: ScenarioId): ScenarioDef | undefined {
    const row = this.database.db.prepare('SELECT def_json FROM scenarios WHERE id = ?').get(id);
    if (row === undefined) {
      return undefined;
    }
    return parseScenarioDef(JSON.parse(requireRowString(row, 'def_json')));
  }

  getOverlay(id: OverlayId): OverlayPatchDef | undefined {
    return this.overlays.get(id);
  }

  listOverlays(): readonly OverlayPatchDef[] {
    return this.overlays.list();
  }

  saveOverlay(overlay: Readonly<OverlayPatchDef>): OverlayPatchDef {
    return this.overlays.save(overlay);
  }

  deleteOverlay(id: OverlayId): boolean {
    return this.overlays.delete(id);
  }

  resolveOverlays(
    base: Readonly<OverlayableAssetBundle>,
    overlayIds?: readonly OverlayId[],
  ): OverlayableAssetBundle {
    return this.overlays.resolveBundle(base, overlayIds);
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

      const upsertWorld = txDb.prepare(
        `INSERT INTO worlds (id, package_id, version, title, def_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           version = excluded.version,
           title = excluded.title,
           def_json = excluded.def_json,
           updated_at_ms = excluded.updated_at_ms`,
      );
      for (const world of ingested.worlds) {
        upsertWorld.run(
          world.id,
          packageId,
          world.version,
          world.title,
          JSON.stringify(world),
          nowMs,
        );
      }

      const upsertChar = txDb.prepare(
        `INSERT INTO characters (id, package_id, version, name, def_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           version = excluded.version,
           name = excluded.name,
           def_json = excluded.def_json,
           updated_at_ms = excluded.updated_at_ms`,
      );
      for (const character of ingested.characters) {
        upsertChar.run(
          character.id,
          packageId,
          character.version,
          character.name,
          JSON.stringify(character),
          nowMs,
        );
      }

      const upsertScenario = txDb.prepare(
        `INSERT INTO scenarios (id, package_id, version, title, mode, def_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           version = excluded.version,
           title = excluded.title,
           mode = excluded.mode,
           def_json = excluded.def_json,
           updated_at_ms = excluded.updated_at_ms`,
      );
      for (const scenario of ingested.scenarios) {
        upsertScenario.run(
          scenario.id,
          packageId,
          scenario.version,
          scenario.title,
          scenario.mode,
          JSON.stringify(scenario),
          nowMs,
        );
      }

      for (const overlay of ingested.overlays) {
        this.overlays.save(overlay, { packageId });
      }
    });

    return {
      kind: 'imported-fast',
      packageId,
      packageName: ingested.packageName,
      version: ingested.version,
      archiveSha256: ingested.archiveSha256,
      worldIds: ingested.worlds.map((w) => w.id),
      characterIds: ingested.characters.map((c) => c.id),
      scenarioIds: ingested.scenarios.map((s) => s.id),
      overlayIds: ingested.overlays.map((o) => o.id),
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
   * Exports a world, character, or scenario with all referenced CAS blobs packed under
   * `assets/<sha256>.<ext>` into a self-contained `.vtavern` ZIP or `PNG+ZIP` Polyglot poster.
   * @throws {DomainError} `ASSET_NOT_FOUND` | `CAS_ASSET_MISSING`
   */
  async exportBundle(
    request: Readonly<ExportBundleRequest>,
    signal: AbortSignal,
  ): Promise<ExportBundleResponse> {
    signal.throwIfAborted();

    const worlds: WorldDef[] = [];
    const characters: CharacterDef[] = [];
    const scenarios: ScenarioDef[] = [];
    let bundleVersion = '1.0.0';

    if (request.targetKind === 'world') {
      const world = this.getWorld(parseWorldId(request.targetId));
      if (world === undefined) {
        throw new DomainError('ASSET_NOT_FOUND', `World "${request.targetId}" not found`);
      }
      worlds.push(world);
      bundleVersion = world.version;
    } else if (request.targetKind === 'character') {
      const character = this.getCharacter(parseCharacterId(request.targetId));
      if (character === undefined) {
        throw new DomainError('ASSET_NOT_FOUND', `Character "${request.targetId}" not found`);
      }
      characters.push(character);
      bundleVersion = character.version;
    } else {
      const scenario = this.getScenario(parseScenarioId(request.targetId));
      if (scenario === undefined) {
        throw new DomainError('ASSET_NOT_FOUND', `Scenario "${request.targetId}" not found`);
      }
      scenarios.push(scenario);
      bundleVersion = scenario.version;
      if (scenario.worldId !== undefined) {
        const linkedWorld = this.getWorld(scenario.worldId);
        if (linkedWorld !== undefined) {
          worlds.push(linkedWorld);
        }
      }
      for (const charId of scenario.characterIds) {
        const linkedChar = this.getCharacter(charId);
        if (linkedChar !== undefined) {
          characters.push(linkedChar);
        }
      }
    }

    const zipFiles: Record<string, Uint8Array> = {};
    const packedAssets = new Map<
      CasSha256,
      { readonly archivePath: string; readonly bytes: Uint8Array; readonly mimeType: string }
    >();

    const packCasUri = async (uri: `cas://sha256/${CasSha256}`): Promise<string> => {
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

    const worldPaths: string[] = [];
    for (const world of worlds) {
      const rel = `worlds/${world.id}.json`;
      worldPaths.push(`./${rel}`);
      zipFiles[rel] = strToU8(JSON.stringify(world, null, 2));
    }

    const characterPaths: string[] = [];
    for (const character of characters) {
      const avatarAssetPath = await packCasUri(character.presentation.avatar);
      let exportedSprites: Record<string, string> | undefined;
      if (character.presentation.sprites !== undefined) {
        exportedSprites = {};
        for (const [emotion, spriteUri] of Object.entries(character.presentation.sprites)) {
          const spriteAssetPath = await packCasUri(spriteUri);
          exportedSprites[emotion] = `../${spriteAssetPath}`;
        }
      }

      const exportedChar: RawCharacterDef = {
        id: character.id,
        version: character.version,
        name: character.name,
        ...(character.aliases !== undefined ? { aliases: character.aliases } : {}),
        persona: character.persona,
        ...(character.dynamicTraits !== undefined
          ? { dynamicTraits: character.dynamicTraits }
          : {}),
        ...(character.stateExtension !== undefined
          ? { stateExtension: character.stateExtension }
          : {}),
        presentation: {
          avatar: `../${avatarAssetPath}`,
          ...(exportedSprites !== undefined ? { sprites: exportedSprites } : {}),
          ...(character.presentation.accentHue !== undefined
            ? { accentHue: character.presentation.accentHue }
            : {}),
          ...(character.presentation.voice !== undefined
            ? { voice: character.presentation.voice }
            : {}),
        },
      };

      const rel = `characters/${character.id}.json`;
      characterPaths.push(`./${rel}`);
      zipFiles[rel] = strToU8(JSON.stringify(exportedChar, null, 2));
    }

    const scenarioPaths: string[] = [];
    for (const scenario of scenarios) {
      const rel = `scenarios/${scenario.id}.json`;
      scenarioPaths.push(`./${rel}`);
      zipFiles[rel] = strToU8(JSON.stringify(scenario, null, 2));
    }

    const packageJson = {
      name: `@virtualism-export/${request.targetKind}-${request.targetId}`,
      version: bundleVersion,
      virtualism: {
        schemaVersion: 1 as const,
        ...(worldPaths.length > 0 ? { worlds: worldPaths } : {}),
        ...(characterPaths.length > 0 ? { characters: characterPaths } : {}),
        ...(scenarioPaths.length > 0 ? { scenarios: scenarioPaths } : {}),
        ...(request.sourceUrl !== undefined ? { sourceUrl: request.sourceUrl } : {}),
      },
    };
    zipFiles['package.json'] = strToU8(JSON.stringify(packageJson, null, 2));

    const zipBytes = zipSync(zipFiles, { level: 6 });

    if (request.format === 'vtavern') {
      const sha256 = computeSha256(zipBytes);
      return {
        fileName: `${request.targetKind}-${request.targetId}.vtavern`,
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
      fileName: `${request.targetKind}-${request.targetId}.png`,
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
