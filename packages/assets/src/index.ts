import { dirname } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { defaultVirtualismRootDir, VirtualismDbService } from './db.ts';
import { registerAssetsRpcAndFetchRoutes } from './rpc-handlers.ts';
import { VirtualismRpcRouter } from './rpc-router.ts';
import { VirtualismAssetsService } from './service.ts';

export const PACKAGE_NAME = '@virtualism/assets' as const;
export const name = 'virtualism-assets' as const;
export const provide: string[] = ['virtualismDb', 'virtualismRpc', 'virtualismAssets'];

export interface AssetsPluginConfig {
  readonly dbPath?: string;
  readonly rootDir?: string;
}

export const Config: Schema<AssetsPluginConfig> = Schema.object({
  dbPath: Schema.string().description(
    'Optional SQLite database file path override (defaults to $DSH_HOME/virtualism/virtualism.sqlite).',
  ),
  rootDir: Schema.string().description(
    'Optional root directory for CAS media and staged bundles (defaults to $DSH_HOME/virtualism).',
  ),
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
  rewriteLayerCastMedia,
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
  type IngestedMediaEntry,
  type PreparingPhase,
  type SecurityViolation,
} from './classifier.ts';
export {
  ASSETS_SCHEMA_MODULE_ID,
  ASSETS_SCHEMA_V1_SQL,
  ASSETS_SCHEMA_V2_SQL,
  ASSETS_SCHEMA_V3_SQL,
  ASSETS_SCHEMA_V4_SQL,
  ASSETS_SCHEMA_V5_SQL,
  ASSETS_SCHEMA_V6_SQL,
  DEFAULT_SQLITE_BUSY_TIMEOUT_MS,
  defaultVirtualismDbPath,
  defaultVirtualismRootDir,
  LATEST_ASSETS_SCHEMA_VERSION,
  registerAssetsSchema,
  VirtualismDatabase,
  type VirtualismDatabaseOptions,
  VirtualismDbService,
} from './db.ts';
export {
  DEFAULT_GITIGNORE_ENTRIES,
  GIT_TRAILER_PRE_TURN_BASE,
  GIT_TRAILER_RESTORED_FROM,
  GIT_TRAILER_SNAPSHOT_KIND,
  GIT_TRAILER_STUDIO_SESSION,
  GIT_TRAILER_STUDIO_TURN,
  MAX_GIT_DIFF_FILE_PATCH_BYTES,
  MAX_GIT_DIFF_TOTAL_BYTES,
  validateGitRemoteName,
  validateGitRemoteUrl,
  WorkspaceGitService,
  type WorkspaceGitServiceOptions,
} from './git.ts';
export {
  type FetchRemoteBytesOptions,
  type FetchRemoteBytesResult,
  fetchRemoteBytesSafe,
  MAX_REMOTE_FETCH_REDIRECTS,
  MAX_REMOTE_INPUT_DEPTH,
  type RemoteFetchUrlGuardOptions,
  type RemoteUrlValidationResult,
  validateRemoteFetchUrl,
} from './net-guard.ts';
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
  handleAssetFetchRequest,
  handleBundleUploadFetchRequest,
  handleCasFetchRequest,
  registerAssetsRpcAndFetchRoutes,
  WORKSPACE_ASSET_CACHE_CONTROL_HEADER,
} from './rpc-handlers.ts';
export { VirtualismRpcRouter } from './rpc-router.ts';
export {
  type ArchiveImportOutcome,
  type DeleteLayerOptions,
  type DeleteLayerResult,
  type ImportArchiveOptions,
  MAX_SINGLE_MEDIA_UPLOAD_BYTES,
  VirtualismAssetsService,
  type VirtualismAssetsServiceOptions,
} from './service.ts';
export {
  type CompileWorkspaceUnitResult,
  compileWorkspaceUnitDirectory,
} from './workspace/compiler.ts';
export {
  type DecompileLayerOptions,
  decompileLayerToDirectory,
  rewriteAssetUriForDisk,
} from './workspace/decompiler.ts';
export {
  type ParsedFrontmatterMarkdown,
  parseMarkdownWithFrontmatter,
  serializeCleanYaml,
  serializeMarkdownWithFrontmatter,
} from './workspace/frontmatter.ts';
export {
  type CompileWorkspaceUiInput,
  type CompileWorkspaceUiResult,
  compileWorkspaceUiDirectory,
  resolveRelativeToUnitFile,
  type WorkspaceUiManifestConfig,
} from './workspace/ui-bundler.ts';
export {
  MAX_WORKSPACE_BINARY_FILE_BYTES,
  MAX_WORKSPACE_TEXT_FILE_BYTES,
  WorkspaceStore,
  type WorkspaceStoreOptions,
} from './workspace.ts';
