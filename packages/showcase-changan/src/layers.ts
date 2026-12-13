import type {
  CasAssetUri,
  LayerId,
  PromptLayerDef,
  UploadMediaAssetInput,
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
export { buildStageHtml, STAGE_HTML } from './layers/stage-html.ts';

/** Every layer the showcase owns, in include order (modules first, recipe last). */
export const SHOWCASE_LAYER_IDS: readonly LayerId[] = [
  ENGINE_LAYER_ID,
  WORLD_LAYER_ID,
  CAST_LAYER_ID,
  RECIPE_LAYER_ID,
];

/**
 * Builds the complete showcase as pure data.
 *
 * @param portraits - CAS URIs of the ingested portraits for the cast layer.
 * @param stageArt - Optional CAS URIs of the map underlay and lantern scroll
 *   frontispiece baked into the recipe's stage HTML.
 * @returns fresh definitions in `SHOWCASE_LAYER_IDS` order.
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
 * The persistence surface seeding needs — a strict subset of
 * `VirtualismAssetsService`, kept narrow so tests and future hosts can supply
 * it without the archive importer and RPC router.
 */
export interface ShowcaseSink {
  getLayer(id: LayerId): PromptLayerDef | undefined;
  saveLayersBatch(layers: readonly PromptLayerDef[]): unknown;
  uploadMediaAsset(
    input: Readonly<UploadMediaAssetInput>,
    signal?: AbortSignal,
  ): Promise<{ readonly asset: { readonly uri: CasAssetUri } }>;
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

async function uploadArtSource(
  sink: ShowcaseSink,
  source: Readonly<ShowcaseArtSource>,
  signal: AbortSignal,
): Promise<CasAssetUri> {
  const bytes = await loadShowcaseArtBytes(source, signal);
  signal.throwIfAborted();
  const { asset } = await sink.uploadMediaAsset(
    {
      label: source.label,
      bytes,
      expectedMimeType: source.mimeType,
      tags: [...SHOWCASE_TAGS, source.tag],
      projectId: RECIPE_LAYER_ID,
    },
    signal,
  );
  return asset.uri;
}

async function ingestArtwork(
  sink: ShowcaseSink,
  signal: AbortSignal,
): Promise<{ readonly portraits: PortraitUris; readonly stageArt: StageArtUris }> {
  const [peizhao, alou, xieyun, changanMap, lanternScroll] = await Promise.all([
    uploadArtSource(sink, SHOWCASE_PORTRAITS.peizhao, signal),
    uploadArtSource(sink, SHOWCASE_PORTRAITS.alou, signal),
    uploadArtSource(sink, SHOWCASE_PORTRAITS.xieyun, signal),
    uploadArtSource(sink, SHOWCASE_STAGE_ART.changanMap, signal),
    uploadArtSource(sink, SHOWCASE_STAGE_ART.lanternScroll, signal),
  ]);
  return {
    portraits: { peizhao, alou, xieyun },
    stageArt: { changanMap, lanternScroll },
  };
}

/**
 * Idempotently installs the showcase: WebP portraits and stage artwork into
 * CAS, then all four layers in one atomic batch.
 *
 * Version-gated across the whole set rather than per layer: the recipe's stage,
 * the engine's state contract, and the cast's portrait URIs are co-designed, so
 * a partial upgrade would pair, say, a new stage with an old contract. When
 * every layer already carries `SHOWCASE_VERSION`, nothing is written, so a
 * locally edited copy survives restarts. CAS uploads are content-addressed, so
 * re-seeding never duplicates an asset.
 *
 * @throws {DomainError} from media ingestion or layer validation.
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
  const { portraits, stageArt } = await ingestArtwork(sink, signal);
  signal.throwIfAborted();
  sink.saveLayersBatch(buildShowcaseLayers(portraits, stageArt));
  return { kind: 'seeded', layerIds: SHOWCASE_LAYER_IDS, portraits, stageArt };
}
