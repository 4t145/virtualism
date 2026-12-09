import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { VirtualismAssetsService } from '@virtualism/assets';
import '@virtualism/state-mechanics';
import {
  computeDndAbilityModifier,
  DND_ABILITIES,
  type DndAbility,
} from './mechanics/abilities.ts';
import {
  DEFAULT_DND_ABILITY_SCORE,
  DEFAULT_DND_PROFICIENCY_BONUS,
  DND_ABILITY_CHECK_MECHANIC_ID,
  type DndProficiencyLevel,
  runDndAbilityCheckMechanic,
} from './mechanics/dnd-ability-check.ts';
import {
  DEFAULT_DND_ATTACK_BONUS,
  DND_ATTACK_ABILITIES,
  DND_ATTACK_ROLL_MECHANIC_ID,
  type DndAttackAbility,
  type DndAttackHitOutcome,
  MAX_DAMAGE_DICE_COUNT,
  MAX_DAMAGE_DICE_SIDES,
  MIN_DAMAGE_DICE_COUNT,
  MIN_DAMAGE_DICE_SIDES,
  runDndAttackRollMechanic,
} from './mechanics/dnd-attack-roll.ts';
import {
  buildDnd5eDemoArchiveBytes,
  DND5E_CAMPAIGN_RECIPE_ID,
  DND5E_DEMO_PACKAGE_NAME,
  DND5E_DEMO_VERSION,
  DND5E_PALADIN_LAYER_ID,
  DND5E_RULES_LAYER_ID,
  DND5E_SERAPHINA_ID,
  DND5E_SERAPHINA_LAYER_ID,
  DND5E_WIZARD_LAYER_ID,
  DND5E_WORLD_LAYER_ID,
  ensureDnd5eDemoSeeded,
} from './pack/sunken-citadel.ts';

export const PACKAGE_NAME = DND5E_DEMO_PACKAGE_NAME;
/** Must match `package.json#name` for dual-face DSH `dsh.client` correlation. */
export const name = '@virtualism/demo-dnd5e';
export const inject: string[] = ['virtualismMechanics', 'virtualismAssets'];

export interface Dnd5eDemoConfig {
  readonly seedOnStart?: boolean;
}

export const Config: Schema<Dnd5eDemoConfig> = Schema.object({
  seedOnStart: Schema.boolean()
    .default(true)
    .description('Idempotently seed the D&D 5e Sunken Star-Citadel campaign layers on startup.'),
});

/**
 * Dual-face Host Cordis plugin for `@virtualism/demo-dnd5e`:
 * - Reversibly registers `dnd_ability_check` and `dnd_attack_roll` on `ctx.virtualismMechanics`
 * - Idempotently seeds the 6 D&D 5e Sunken Star-Citadel layers & recipe into `ctx.virtualismAssets`
 * - Pairs with `./client` (`dsh.client`) for custom CRPG stage UI and roll result cards.
 */
export function apply(ctx: Context, config: Dnd5eDemoConfig = {}): void {
  ctx.effect(() => {
    const disposeAbility = ctx.virtualismMechanics.register(
      DND_ABILITY_CHECK_MECHANIC_ID,
      runDndAbilityCheckMechanic,
    );
    const disposeAttack = ctx.virtualismMechanics.register(
      DND_ATTACK_ROLL_MECHANIC_ID,
      runDndAttackRollMechanic,
    );

    const abortController = new AbortController();
    const assets = ctx.virtualismAssets;
    if (config.seedOnStart !== false && assets instanceof VirtualismAssetsService) {
      void ensureDnd5eDemoSeeded(assets, abortController.signal).catch((error: unknown) => {
        if (abortController.signal.aborted) {
          return;
        }
        ctx.logger(PACKAGE_NAME).warn('Failed to seed D&D 5e demo pack:', error);
      });
    }

    return () => {
      abortController.abort();
      disposeAttack();
      disposeAbility();
    };
  });
}

export {
  buildDnd5eDemoArchiveBytes,
  computeDndAbilityModifier,
  DEFAULT_DND_ABILITY_SCORE,
  DEFAULT_DND_ATTACK_BONUS,
  DEFAULT_DND_PROFICIENCY_BONUS,
  DND_ABILITIES,
  DND_ABILITY_CHECK_MECHANIC_ID,
  DND_ATTACK_ABILITIES,
  DND_ATTACK_ROLL_MECHANIC_ID,
  DND5E_CAMPAIGN_RECIPE_ID,
  DND5E_DEMO_PACKAGE_NAME,
  DND5E_DEMO_VERSION,
  DND5E_PALADIN_LAYER_ID,
  DND5E_RULES_LAYER_ID,
  DND5E_SERAPHINA_ID,
  DND5E_SERAPHINA_LAYER_ID,
  DND5E_WIZARD_LAYER_ID,
  DND5E_WORLD_LAYER_ID,
  type DndAbility,
  type DndAttackAbility,
  type DndAttackHitOutcome,
  type DndProficiencyLevel,
  ensureDnd5eDemoSeeded,
  MAX_DAMAGE_DICE_COUNT,
  MAX_DAMAGE_DICE_SIDES,
  MIN_DAMAGE_DICE_COUNT,
  MIN_DAMAGE_DICE_SIDES,
  runDndAbilityCheckMechanic,
  runDndAttackRollMechanic,
};
