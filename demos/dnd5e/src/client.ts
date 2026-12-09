import type { Context } from '@deepseek-ai/cordis';
import { formatFluentMessage } from '@virtualism/web/client';
import dnd5eEnUs from './client/i18n/en-US.ftl';
import dnd5eZhCn from './client/i18n/zh-CN.ftl';
import './client/styles.css';
import { createDndCrpgRendererRegistration } from './client/ui/dnd-stage.tsx';
import {
  DND_ABILITY_CHECK_CARD_ID,
  DND_ATTACK_ROLL_CARD_ID,
  DndAbilityCheckCard,
  DndAttackRollCard,
} from './client/ui/mechanic-cards.tsx';

export const name = '@virtualism/demo-dnd5e';
export const inject = ['tavernI18n', 'tavernStoryUI'] as const;

export {
  computeDndAbilityModifier,
  DND5E_CRPG_RENDERER_ID,
  type DndAbilityKey,
  type DndClassArchetype,
  type DndCrpgViewModel,
  isDnd5eStorySession,
  projectDndCrpgViewModel,
} from './client/model/dnd-projection.ts';
export {
  createDndCrpgRendererRegistration,
  DndCrpgStageRenderer,
} from './client/ui/dnd-stage.tsx';
export {
  DND_ABILITY_CHECK_CARD_ID,
  DND_ATTACK_ROLL_CARD_ID,
  DndAbilityCheckCard,
  DndAttackRollCard,
} from './client/ui/mechanic-cards.tsx';

/**
 * Browser `dsh.client` plugin face for `@virtualism/demo-dnd5e`:
 * 1. Registers `demos.dnd5e` Fluent localization resources (`zh-CN` & `en-US`)
 * 2. Registers custom roll result cards for `dnd_ability_check` & `dnd_attack_roll`
 * 3. Registers the full-screen `DndCrpgStageRenderer` matched automatically by `isDnd5eStorySession`
 * 4. Returns a combined disposer unwinding all registrations in reverse order.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const disposeI18n = ctx.tavernI18n.registerResources({
      namespace: 'demos.dnd5e',
      resources: {
        'zh-CN': dnd5eZhCn,
        'en-US': dnd5eEnUs,
      },
    });

    const disposeAbilityCard = ctx.tavernStoryUI.registerMechanicCard({
      mechanicId: DND_ABILITY_CHECK_CARD_ID,
      component: DndAbilityCheckCard,
    });

    const disposeAttackCard = ctx.tavernStoryUI.registerMechanicCard({
      mechanicId: DND_ATTACK_ROLL_CARD_ID,
      component: DndAttackRollCard,
    });

    const disposeRenderer = ctx.tavernStoryUI.registerRenderer(
      createDndCrpgRendererRegistration({
        label: () =>
          formatFluentMessage(ctx.tavernI18n.getSnapshot().l10n, 'dnd-stage-renderer-badge'),
      }),
    );

    return () => {
      disposeRenderer();
      disposeAttackCard();
      disposeAbilityCard();
      disposeI18n();
    };
  });
}
