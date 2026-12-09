import { dirname } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { defaultVirtualismRootDir, VirtualismDbService } from './db.ts';
import { registerAssetsRpcAndFetchRoutes } from './rpc-handlers.ts';
import { VirtualismRpcRouter } from './rpc-router.ts';
import { VirtualismAssetsService } from './service.ts';
import { ensureStarterPackSeeded } from './starter-pack.ts';

export const PACKAGE_NAME = '@virtualism/assets' as const;
export const name = 'virtualism-assets' as const;
export const provide: string[] = ['virtualismDb', 'virtualismRpc', 'virtualismAssets'];

export interface AssetsPluginConfig {
  readonly dbPath?: string;
  readonly rootDir?: string;
  readonly seedStarterPack?: boolean;
}

export const Config: Schema<AssetsPluginConfig> = Schema.object({
  dbPath: Schema.string().description(
    'Optional SQLite database file path override (defaults to $DSH_HOME/virtualism/virtualism.sqlite).',
  ),
  rootDir: Schema.string().description(
    'Optional root directory for CAS media and staged bundles (defaults to $DSH_HOME/virtualism).',
  ),
  seedStarterPack: Schema.boolean()
    .default(true)
    .description('Idempotently seed the built-in Mistport starter pack when catalog is empty.'),
});

/**
 * Cordis host plugin entrypoint providing `ctx.virtualismDb`, `ctx.virtualismRpc`,
 * `ctx.virtualismAssets`, `/virtualism` asset/overlay RPC endpoints, and `/api/virtualism/*`
 * binary Fetch routes.
 */
export function apply(ctx: Context, config: AssetsPluginConfig = {}): void {
  const db = new VirtualismDbService(
    ctx,
    config.dbPath !== undefined ? { dbPath: config.dbPath } : undefined,
  );
  const rpc = new VirtualismRpcRouter(ctx);

  const resolvedRootDir =
    config.rootDir ??
    (config.dbPath !== undefined && config.dbPath !== ':memory:'
      ? dirname(config.dbPath)
      : defaultVirtualismRootDir());

  const assets = new VirtualismAssetsService(ctx, {
    db,
    rootDir: resolvedRootDir,
  });

  registerAssetsRpcAndFetchRoutes(ctx, rpc, assets);

  if (config.seedStarterPack !== false) {
    ctx.effect(() => {
      const abortController = new AbortController();
      void ensureStarterPackSeeded(assets, abortController.signal).catch((error: unknown) => {
        if (abortController.signal.aborted) {
          return;
        }
        ctx.logger('@virtualism/assets').warn('Failed to seed starter pack:', error);
      });
      return () => {
        abortController.abort();
      };
    });
  }
}

export {
  type CasPutOptions,
  type CasPutResult,
  type CasReadResult,
  CasStore,
  type CasStoreOptions,
  computeSha256,
  extensionToMimeType,
  mimeTypeToExtension,
  type SupportedMediaMime,
  sniffMediaMimeType,
} from './cas.ts';
export {
  MAX_SVG_BYTES,
  MAX_SVG_DEPTH,
  MAX_SVG_ELEMENTS,
  type SvgSanitizeResult,
  sanitizeSvg,
  sanitizeSvgBytes,
} from './classifier/svg-sanitizer.ts';
export {
  type MediaIngestResolver,
  parseSafeStructuredText,
  parseSafeYaml,
  resolveArchiveRelativePath,
  rewriteCharacterPresentationMedia,
  rewriteLayerActorsMedia,
} from './classifier/yaml-loader.ts';
export {
  CODE_TRIGGER_EXTENSIONS,
  crc32,
  extractZipEntry,
  FAST_DATA_ALLOWED_EXTENSIONS,
  getLowercaseExtension,
  INFLATION_RATIO_THRESHOLD_BYTES,
  inspectZipStructure,
  isCodeTriggerExtension,
  isFastDataExtension,
  locateZipEocd,
  MAX_ARCHIVE_COMPRESSED_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_UNCOMPRESSED_BYTES,
  MAX_ENTRY_UNCOMPRESSED_BYTES,
  MAX_INFLATION_RATIO,
  unpackSafeZip,
  type ZipEntryHeader,
  type ZipGuardOptions,
  type ZipStructure,
} from './classifier/zip-guard.ts';
export {
  type AwaitingTrustPhase,
  BundleImportFlow,
  type ClassifyTransition,
  type FastDataClassifiedPhase,
  type IngestedFastDataBundle,
  type PreparingPhase,
  type SecurityViolation,
} from './classifier.ts';
export {
  ASSETS_SCHEMA_MODULE_ID,
  ASSETS_SCHEMA_V1_SQL,
  ASSETS_SCHEMA_V2_SQL,
  DEFAULT_SQLITE_BUSY_TIMEOUT_MS,
  defaultVirtualismDbPath,
  defaultVirtualismRootDir,
  registerAssetsSchema,
  VirtualismDatabase,
  type VirtualismDatabaseOptions,
  VirtualismDbService,
} from './db.ts';
export { LayerStore, type SaveLayerOptions } from './layer-store.ts';
export { OverlayStore, type SaveOverlayOptions } from './overlay.ts';
export {
  buildItxtChunkData,
  buildPngChunk,
  injectItxtBeforeIend,
  isPngBytes,
  PNG_SIGNATURE,
  type PngChunk,
  parseItxtChunkData,
  parsePngChunks,
  readVirtualismRefFromPng,
  VIRTUALISM_ITXT_KEYWORD,
} from './polyglot/png-chunks.ts';
export {
  decodePngToRgba,
  renderQrBadgeOnPng,
  scanQrBadgeFromPng,
  scanQrBadgeFromRgba,
} from './polyglot/qr-badge.ts';
export {
  appendShiftedZipToPng,
  inspectPolyglotZipOffsets,
  type ShiftedZipOffsets,
  shiftZipOffsets,
} from './polyglot/zip-offset.ts';
export {
  type DecodePolyglotInput,
  decodePolyglotOrFallback,
  type EncodePolyglotPosterOptions,
  type EncodePolyglotPosterResult,
  encodePolyglotPoster,
  type PolyglotDecodeResult,
  type PolyglotRefMetadata,
  type QrBadgeRenderOptions,
  type RgbaFrame,
} from './polyglot.ts';
export {
  type BundleUploadFetchOptions,
  CAS_CACHE_CONTROL_HEADER,
  handleBundleUploadFetchRequest,
  handleCasFetchRequest,
  registerAssetsRpcAndFetchRoutes,
} from './rpc-handlers.ts';
export { VirtualismRpcRouter } from './rpc-router.ts';
export {
  type ArchiveImportOutcome,
  type ImportArchiveOptions,
  VirtualismAssetsService,
  type VirtualismAssetsServiceOptions,
} from './service.ts';
export {
  buildStarterPackArchiveBytes,
  ensureStarterPackSeeded,
  STARTER_COMPANION_LAYER_ID,
  STARTER_DM_SCENARIO_ID,
  STARTER_DND_CAMPAIGN_RECIPE_ID,
  STARTER_DND_PALADIN_LAYER_ID,
  STARTER_DND_RULES_LAYER_ID,
  STARTER_DND_SERAPHINA_LAYER_ID,
  STARTER_DND_WIZARD_LAYER_ID,
  STARTER_DND_WORLD_LAYER_ID,
  STARTER_ELENA_ID,
  STARTER_KESTER_ID,
  STARTER_LIN_WAN_ID,
  STARTER_PACKAGE_NAME,
  STARTER_PACKAGE_VERSION,
  STARTER_ROOM_SCENARIO_ID,
  STARTER_SERAPHINA_ID,
  STARTER_WORLD_ID,
} from './starter-pack.ts';
