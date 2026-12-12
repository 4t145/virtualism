import type {
  CasAssetUri,
  LayerId,
  PromptLayerDef,
  UploadMediaAssetInput,
} from '@virtualism/shared';
import { type PortraitKey, SHOWCASE_PORTRAITS } from './layers/art.ts';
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

export { SHOWCASE_PORTRAITS } from './layers/art.ts';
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
export { STAGE_HTML } from './layers/stage-html.ts';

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
 * @param portraits - CAS URIs of the ingested portraits; the cast layer is the
 *   only consumer, which is why ingestion must precede composition.
 * @returns fresh definitions in `SHOWCASE_LAYER_IDS` order.
 */
export function buildShowcaseLayers(portraits: PortraitUris): readonly PromptLayerDef[] {
  return [buildEngineLayer(), buildWorldLayer(), buildCastLayer(portraits), buildRecipeLayer()];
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
    };

function isCurrent(sink: ShowcaseSink): boolean {
  return SHOWCASE_LAYER_IDS.every((id) => sink.getLayer(id)?.version === SHOWCASE_VERSION);
}

async function ingestPortraits(sink: ShowcaseSink, signal: AbortSignal): Promise<PortraitUris> {
  const encoder = new TextEncoder();
  const keys: readonly PortraitKey[] = ['peizhao', 'alou', 'xieyun'];
  const uploads = await Promise.all(
    keys.map(async (key) => {
      const source = SHOWCASE_PORTRAITS[key];
      const { asset } = await sink.uploadMediaAsset(
        {
          label: source.label,
          bytes: encoder.encode(source.svg),
          expectedMimeType: 'image/svg+xml',
          tags: [...SHOWCASE_TAGS, '肖像'],
        },
        signal,
      );
      return asset.uri;
    }),
  );
  const [peizhao, alou, xieyun] = uploads;
  if (peizhao === undefined || alou === undefined || xieyun === undefined) {
    throw new Error('Portrait ingestion returned fewer URIs than portraits requested');
  }
  return { peizhao, alou, xieyun };
}

/**
 * Idempotently installs the showcase: portraits into CAS, then all four layers
 * in one atomic batch.
 *
 * Version-gated across the whole set rather than per layer: the recipe's stage,
 * the engine's state contract, and the cast's portrait URIs are co-designed, so
 * a partial upgrade would pair, say, a new stage with an old contract. When
 * every layer already carries `SHOWCASE_VERSION`, nothing is written, so a
 * locally edited copy survives restarts. CAS uploads are content-addressed, so
 * re-seeding never duplicates a portrait.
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
  const portraits = await ingestPortraits(sink, signal);
  signal.throwIfAborted();
  sink.saveLayersBatch(buildShowcaseLayers(portraits));
  return { kind: 'seeded', layerIds: SHOWCASE_LAYER_IDS, portraits };
}
