import { type CharacterId, type LayerId, parseCharacterId, parseLayerId } from '@virtualism/shared';

/**
 * Identity and taxonomy shared by every layer of the showcase.
 *
 * One version stamps all four layers: they are authored, reviewed, and shipped
 * as a single work, so a revision to any of them re-seeds the whole set and a
 * profile can never hold an engine from one edition beside a recipe from another.
 */
export const SHOWCASE_PACKAGE_NAME = '@virtualism/showcase-changan';
export const SHOWCASE_VERSION = '1.0.0';

export const SHOWCASE_MODULE_FOLDER = '长安十二刻';
export const SHOWCASE_RECIPE_FOLDER = '经典示例';
export const SHOWCASE_TAGS: readonly string[] = ['长安十二刻', '唐风悬疑', '经典示例'];

export const ENGINE_LAYER_ID: LayerId = parseLayerId('changan-engine-shichen');
export const WORLD_LAYER_ID: LayerId = parseLayerId('changan-world-wards');
export const CAST_LAYER_ID: LayerId = parseLayerId('changan-cast-suspects');
export const RECIPE_LAYER_ID: LayerId = parseLayerId('changan-shichen-lantern-case');

export const PEIZHAO_ID: CharacterId = parseCharacterId('peizhao');
export const ALOU_ID: CharacterId = parseCharacterId('alou');
export const XIEYUN_ID: CharacterId = parseCharacterId('xieyun');

export const SUSPECT_IDS: readonly CharacterId[] = [PEIZHAO_ID, ALOU_ID, XIEYUN_ID];

/** Ward keys double as `wards` collection item ids and `currentWard` values. */
export const WARD_IDS = ['jingansi', 'xishi', 'pingkang', 'huaiyuan', 'denglou'] as const;
export type WardId = (typeof WARD_IDS)[number];

/** Sandbox mechanic ids; the engine's GM protocol and the stage markers name them verbatim. */
export const MECHANIC_IDS = {
  investigate: 'shichen_investigate',
  confront: 'shichen_confront',
  closeCase: 'shichen_close_case',
} as const;
