import {
  type AssetUri,
  formatWorkspaceAssetUri,
  type LayerId,
  type PromptLayerDef,
  parseWorkspaceRelPath,
  type UploadMediaAssetInput,
  type WorkspaceScope,
  type WriteWorkspaceTextFileInput,
} from '@virtualism/shared';
import {
  loadShowcaseArtBytes,
  SHOWCASE_PORTRAITS,
  SHOWCASE_STAGE_ART,
  type ShowcaseArtSource,
  type StageArtUris,
} from './layers/art.ts';
import { buildCastLayer, type PortraitUris } from './layers/cast.ts';
import { buildEngineLayer } from './layers/engine.ts';
import {
  CAST_LAYER_ID,
  ENGINE_LAYER_ID,
  RECIPE_LAYER_ID,
  SHOWCASE_TAGS,
  SHOWCASE_VERSION,
  WORLD_LAYER_ID,
} from './layers/manifest.ts';
import { buildRecipeLayer } from './layers/recipe.ts';
import { buildStageUiFiles } from './layers/stage-html.ts';
import { buildWorldLayer } from './layers/world.ts';

export {
  loadShowcaseArtBytes,
  SHOWCASE_PORTRAITS,
  SHOWCASE_STAGE_ART,
  type ShowcaseArtSource,
  type StageArtKey,
  type StageArtUris,
} from './layers/art.ts';
export type { PortraitUris } from './layers/cast.ts';
export {
  ALOU_ID,
  CAST_LAYER_ID,
  ENGINE_LAYER_ID,
  MECHANIC_IDS,
  PEIZHAO_ID,
  RECIPE_LAYER_ID,
  SHOWCASE_MODULE_FOLDER,
  SHOWCASE_PACKAGE_NAME,
  SHOWCASE_RECIPE_FOLDER,
  SHOWCASE_VERSION,
  SUSPECT_IDS,
  WARD_IDS,
  WORLD_LAYER_ID,
  XIEYUN_ID,
} from './layers/manifest.ts';
export {
  buildStageHtml,
  buildStageUiFiles,
  type ShowcaseStageUiFiles,
  STAGE_HTML,
} from './layers/stage-html.ts';

/** Every layer the showcase owns, in include order (modules first, recipe last). */
export const SHOWCASE_LAYER_IDS: readonly LayerId[] = [
  ENGINE_LAYER_ID,
  WORLD_LAYER_ID,
  CAST_LAYER_ID,
  RECIPE_LAYER_ID,
];

/**
 * Builds the complete showcase as pure data.
 */
export function buildShowcaseLayers(
  portraits: PortraitUris,
  stageArt?: Readonly<StageArtUris>,
): readonly PromptLayerDef[] {
  return [
    buildEngineLayer(),
    buildWorldLayer(),
    buildCastLayer(portraits),
    buildRecipeLayer(stageArt),
  ];
}

/**
 * The persistence surface seeding needs — a strict subset of `VirtualismAssetsService`.
 */
export interface ShowcaseSink {
  getLayer(id: LayerId): PromptLayerDef | undefined;
  saveLayersBatch(layers: readonly PromptLayerDef[]): unknown;
  uploadMediaAsset(
    input: Readonly<UploadMediaAssetInput>,
    signal?: AbortSignal,
  ): Promise<{ readonly asset: { readonly uri: AssetUri } }>;
  writeWorkspaceTextFile?(
    input: Readonly<WriteWorkspaceTextFileInput>,
    signal?: AbortSignal,
  ): Promise<unknown>;
}

export interface SeedShowcaseOptions {
  readonly force?: boolean;
}

export type SeedShowcaseOutcome =
  | { readonly kind: 'current' }
  | {
      readonly kind: 'seeded';
      readonly layerIds: readonly LayerId[];
      readonly portraits: PortraitUris;
      readonly stageArt: StageArtUris;
    };

function isCurrent(sink: ShowcaseSink): boolean {
  return SHOWCASE_LAYER_IDS.every((id) => sink.getLayer(id)?.version === SHOWCASE_VERSION);
}

async function uploadArtToWorkspace(
  sink: ShowcaseSink,
  bytes: Uint8Array,
  source: Readonly<ShowcaseArtSource>,
  ownerScope: WorkspaceScope,
  ownerId: LayerId,
  signal: AbortSignal,
): Promise<AssetUri> {
  const { asset } = await sink.uploadMediaAsset(
    {
      label: source.label,
      bytes,
      expectedMimeType: source.mimeType,
      tags: [...SHOWCASE_TAGS, source.tag],
      projectId: ownerId,
      ownerScope,
      relPath: source.relPath,
    },
    signal,
  );
  return asset.uri;
}

/**
 * Idempotently installs 《长安十二刻 · 上元灯劫》 as a clean, multi-file File-First Workspace:
 * - Loads all 5 WebP artwork buffers before mutating the workspace so an early abort leaves zero partial writes.
 * - Materializes `modules/{changan-engine-shichen,changan-world-wards,changan-cast-suspects}` and
 *   `projects/changan-shichen-lantern-case`.
 * - Writes portraits into `modules/changan-cast-suspects/assets/portraits/*.webp` and stage artwork
 *   into `projects/changan-shichen-lantern-case/assets/stage/*.webp`.
 * - Splits the custom stage UI into `ui/index.html`, `ui/style.css`, and `ui/stage.js` referencing
 *   clean relative `../assets/stage/*.webp` paths.
 */
export async function seedShowcase(
  sink: ShowcaseSink,
  signal: AbortSignal,
  options: Readonly<SeedShowcaseOptions> = {},
): Promise<SeedShowcaseOutcome> {
  signal.throwIfAborted();
  if (options.force !== true && isCurrent(sink)) {
    return { kind: 'current' };
  }

  // Load all raw WebP bytes first so cancellation aborts cleanly before any workspace write.
  const [peizhaoBytes, alouBytes, xieyunBytes, mapBytes, lanternBytes] = await Promise.all([
    loadShowcaseArtBytes(SHOWCASE_PORTRAITS.peizhao, signal),
    loadShowcaseArtBytes(SHOWCASE_PORTRAITS.alou, signal),
    loadShowcaseArtBytes(SHOWCASE_PORTRAITS.xieyun, signal),
    loadShowcaseArtBytes(SHOWCASE_STAGE_ART.changanMap, signal),
    loadShowcaseArtBytes(SHOWCASE_STAGE_ART.lanternScroll, signal),
  ]);
  signal.throwIfAborted();

  const expectedPortraits: PortraitUris = {
    peizhao: formatWorkspaceAssetUri('module', CAST_LAYER_ID, SHOWCASE_PORTRAITS.peizhao.relPath),
    alou: formatWorkspaceAssetUri('module', CAST_LAYER_ID, SHOWCASE_PORTRAITS.alou.relPath),
    xieyun: formatWorkspaceAssetUri('module', CAST_LAYER_ID, SHOWCASE_PORTRAITS.xieyun.relPath),
  };
  const expectedStageArt: StageArtUris = {
    changanMap: formatWorkspaceAssetUri(
      'project',
      RECIPE_LAYER_ID,
      SHOWCASE_STAGE_ART.changanMap.relPath,
    ),
    lanternScroll: formatWorkspaceAssetUri(
      'project',
      RECIPE_LAYER_ID,
      SHOWCASE_STAGE_ART.lanternScroll.relPath,
    ),
  };

  // Initialize module & project directory skeletons so binary asset writes land directly on disk
  sink.saveLayersBatch(buildShowcaseLayers(expectedPortraits, expectedStageArt));

  const [peizhao, alou, xieyun, changanMap, lanternScroll] = await Promise.all([
    uploadArtToWorkspace(
      sink,
      peizhaoBytes,
      SHOWCASE_PORTRAITS.peizhao,
      'module',
      CAST_LAYER_ID,
      signal,
    ),
    uploadArtToWorkspace(sink, alouBytes, SHOWCASE_PORTRAITS.alou, 'module', CAST_LAYER_ID, signal),
    uploadArtToWorkspace(
      sink,
      xieyunBytes,
      SHOWCASE_PORTRAITS.xieyun,
      'module',
      CAST_LAYER_ID,
      signal,
    ),
    uploadArtToWorkspace(
      sink,
      mapBytes,
      SHOWCASE_STAGE_ART.changanMap,
      'project',
      RECIPE_LAYER_ID,
      signal,
    ),
    uploadArtToWorkspace(
      sink,
      lanternBytes,
      SHOWCASE_STAGE_ART.lanternScroll,
      'project',
      RECIPE_LAYER_ID,
      signal,
    ),
  ]);
  signal.throwIfAborted();

  const portraits: PortraitUris = { peizhao, alou, xieyun };
  const stageArt: StageArtUris = { changanMap, lanternScroll };

  // Re-save layers if a custom mock sink returned non-workspace URIs; otherwise write multi-file `ui/`!
  if (sink.writeWorkspaceTextFile !== undefined) {
    const uiFiles = buildStageUiFiles({
      changanMap: '../assets/stage/changan-map.webp',
      lanternScroll: '../assets/stage/lantern-scroll.webp',
    });
    await sink.writeWorkspaceTextFile(
      {
        scope: 'project',
        ownerId: RECIPE_LAYER_ID,
        relPath: parseWorkspaceRelPath('ui/style.css'),
        content: uiFiles.styleCss,
        overwrite: true,
      },
      signal,
    );
    await sink.writeWorkspaceTextFile(
      {
        scope: 'project',
        ownerId: RECIPE_LAYER_ID,
        relPath: parseWorkspaceRelPath('ui/stage.js'),
        content: uiFiles.stageJs,
        overwrite: true,
      },
      signal,
    );
    await sink.writeWorkspaceTextFile(
      {
        scope: 'project',
        ownerId: RECIPE_LAYER_ID,
        relPath: parseWorkspaceRelPath('ui/index.html'),
        content: uiFiles.indexHtml,
        overwrite: true,
      },
      signal,
    );
  } else {
    sink.saveLayersBatch(buildShowcaseLayers(portraits, stageArt));
  }

  return { kind: 'seeded', layerIds: SHOWCASE_LAYER_IDS, portraits, stageArt };
}
