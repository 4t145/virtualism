import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { VirtualismAssetsService } from '@virtualism/assets';
import { SHOWCASE_PACKAGE_NAME, seedShowcase } from './layers.ts';

export {
  ALOU_ID,
  buildShowcaseLayers,
  buildStageHtml,
  buildStageUiFiles,
  CAST_LAYER_ID,
  ENGINE_LAYER_ID,
  loadShowcaseArtBytes,
  MECHANIC_IDS,
  PEIZHAO_ID,
  type PortraitUris,
  RECIPE_LAYER_ID,
  type SeedShowcaseOptions,
  type SeedShowcaseOutcome,
  SHOWCASE_LAYER_IDS,
  SHOWCASE_MODULE_FOLDER,
  SHOWCASE_PACKAGE_NAME,
  SHOWCASE_PORTRAITS,
  SHOWCASE_RECIPE_FOLDER,
  SHOWCASE_STAGE_ART,
  SHOWCASE_VERSION,
  type ShowcaseArtSource,
  type ShowcaseSink,
  type ShowcaseStageUiFiles,
  STAGE_HTML,
  type StageArtKey,
  type StageArtUris,
  SUSPECT_IDS,
  seedShowcase,
  WARD_IDS,
  WORLD_LAYER_ID,
  XIEYUN_ID,
} from './layers.ts';

export const PACKAGE_NAME = SHOWCASE_PACKAGE_NAME;

/** Must match `package.json#name` for Cordis plugin correlation. */
export const name = PACKAGE_NAME;

export const inject: string[] = ['virtualismAssets'];

export interface ShowcaseChanganConfig {
  readonly reseed?: boolean;
}

export const Config: Schema<ShowcaseChanganConfig> = Schema.object({
  reseed: Schema.boolean()
    .default(false)
    .description('Rewrite the showcase layers even when the stored version already matches.'),
});

/**
 * Host-side Cordis plugin: seeds 《长安十二刻 · 上元灯劫》 into the asset store on
 * mount.
 *
 * Unlike the synchronous frame seed, portrait ingestion is async I/O, so the
 * seed runs inside `ctx.effect` with an `AbortController` that the fiber's
 * disposal trips — an unmount mid-upload stops before any layer is written.
 *
 * Narrows to the concrete service because the shared `Context` face marks media
 * upload and batch save optional; only the real store provides both.
 */
export function apply(ctx: Context, config: ShowcaseChanganConfig = {}): void {
  const assets = ctx.get('virtualismAssets');
  if (!(assets instanceof VirtualismAssetsService)) {
    return;
  }
  ctx.effect(() => {
    const controller = new AbortController();
    void seedShowcase(assets, controller.signal, { force: config.reseed === true }).catch(
      (error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        ctx.logger(PACKAGE_NAME).warn('Failed to seed the Chang’an showcase:', error);
      },
    );
    return () => {
      controller.abort();
    };
  });
}
