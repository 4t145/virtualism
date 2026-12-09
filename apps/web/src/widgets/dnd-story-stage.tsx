import { useLocalization } from '@fluent/react';
import { useEffect, useMemo, useState } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import type {
  StoryRendererLabel,
  StoryRendererProps,
  StoryRendererRegistration,
} from '../shared/story-ui.ts';
import { Badge } from '../shared/ui.ts';
import {
  DND5E_CRPG_RENDERER_ID,
  type DndEnemyView,
  isDnd5eStorySession,
  projectDndCrpgViewModel,
} from './dnd-story-stage/model/dnd-projection.ts';
import { CombatEncounterBar } from './dnd-story-stage/ui/combat-encounter-bar.tsx';
import { HeroCharacterSheet } from './dnd-story-stage/ui/hero-character-sheet.tsx';
import { TacticalActionDeck } from './dnd-story-stage/ui/tactical-action-deck.tsx';

export {
  computeDndAbilityModifier,
  DND5E_CRPG_RENDERER_ID,
  type DndAbilityKey,
  type DndClassArchetype,
  type DndCrpgViewModel,
  isDnd5eStorySession,
  projectDndCrpgViewModel,
} from './dnd-story-stage/model/dnd-projection.ts';

/**
 * Full-stage D&D 5e Tactical CRPG Renderer (`builtin:dnd5e-crpg`).
 * Transforms any D&D 5e campaign session into an interactive CRPG interface combining:
 * - Zone A: Dungeon Zone, Quest Tracker, Latest D20 Roll Medallion & Enemy Target Lock Plates
 * - Zone B: Adventurer Character Sheet (HP/Bloodied/Downed, AC/Prof/GP shields, Spell Slot pips,
 *   clickable 6-Ability Score checks, 1-click zero-LLM Healing Potion, Inventory, & Companion Bond)
 * - Zone C & D: Fantasy Adventure Chronicle Stream + Class-Aware Tactical Action Hotbar + Composer
 */
export function DndCrpgStageRenderer({ data, actions, parts }: StoryRendererProps) {
  const { l10n } = useLocalization();
  const vm = useMemo(() => projectDndCrpgViewModel(data), [data]);

  const [heroSheetOpen, setHeroSheetOpen] = useState(true);
  const [selectedEnemyId, setSelectedEnemyId] = useState<string | undefined>(
    vm.combat.enemies[0]?.id,
  );

  // Keep locked target pointed at a living enemy whenever encounter roster updates.
  useEffect(() => {
    if (vm.combat.enemies.length === 0) {
      setSelectedEnemyId(undefined);
      return;
    }
    if (
      selectedEnemyId === undefined ||
      !vm.combat.enemies.some((enemy) => enemy.id === selectedEnemyId)
    ) {
      setSelectedEnemyId(vm.combat.enemies[0]?.id);
    }
  }, [vm.combat.enemies, selectedEnemyId]);

  const lockedEnemy = useMemo(
    () => vm.combat.enemies.find((enemy) => enemy.id === selectedEnemyId) ?? vm.combat.enemies[0],
    [vm.combat.enemies, selectedEnemyId],
  );

  const isBusy = data.conversation.isStreaming || data.sessionId === undefined;
  const hasHighlights = Object.keys(data.worldState.recentChanges).length > 0;
  const weaponLabel = vm.pc.primaryWeapon ?? formatFluentMessage(l10n, 'dnd-act-weapon-default');

  const handleDrinkHealingPotion = (healAmount: number): void => {
    void actions.submitLocalAction({
      surfaceId: 'dnd-crpg-hotbar',
      actionId: 'quaff-healing-potion',
      stateMerge: {
        pc: {
          hp: { $delta: healAmount },
          potions: { $delta: -1 },
        },
      },
      summaryForNextTurn: formatFluentMessage(l10n, 'dnd-potion-local-summary', {
        heal: healAmount,
      }),
    });
  };

  const handleStrikeEnemy = (enemy: DndEnemyView): void => {
    void actions.sendTurn(
      formatFluentMessage(l10n, 'dnd-prompt-weapon-target', {
        weapon: weaponLabel,
        target: enemy.name,
      }),
    );
  };

  return (
    <div
      data-dnd-crpg-stage="true"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
    >
      <CombatEncounterBar
        combat={vm.combat}
        questStage={vm.quest.stage}
        {...(vm.latestRoll !== undefined ? { latestRoll: vm.latestRoll } : {})}
        selectedEnemyId={lockedEnemy?.id}
        heroSheetOpen={heroSheetOpen}
        hasHighlights={hasHighlights}
        disabled={isBusy}
        onToggleHeroSheet={() => setHeroSheetOpen((prev) => !prev)}
        onSelectEnemy={(enemy) => setSelectedEnemyId(enemy.id)}
        onStrikeEnemy={handleStrikeEnemy}
        onClearHighlights={actions.clearHighlights}
      />

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {heroSheetOpen && (
          <HeroCharacterSheet
            pc={vm.pc}
            quest={vm.quest}
            companions={vm.companions}
            hasHudSurfaces={data.hudSurfaces.length > 0}
            {...(parts.extensionsSlot !== undefined
              ? { extensionsSlot: parts.extensionsSlot }
              : {})}
            disabled={isBusy}
            onRollAbilityCheck={(_abilityKey, abilityLabel) => {
              void actions.sendTurn(
                formatFluentMessage(l10n, 'dnd-prompt-ability-check', { ability: abilityLabel }),
              );
            }}
            onDrinkHealingPotion={handleDrinkHealingPotion}
          />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {data.conversation.streamError !== null && (
            <div className="shrink-0 border-b border-border-subtle bg-surface-panel px-4 py-2">
              <div className="mx-auto max-w-4xl">
                <Badge variant="danger">
                  {formatFluentMessage(l10n, 'dnd-stage-stream-error', {
                    message: data.conversation.streamError,
                  })}
                </Badge>
              </div>
            </div>
          )}

          {data.worldState.pendingSummaries.length > 0 && (
            <div
              data-dnd-queued-actions="true"
              className="shrink-0 border-b border-status-success/40 bg-status-success/10 px-4 py-1.5"
            >
              <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold text-status-success">
                  {formatFluentMessage(l10n, 'dnd-stage-queued-heading')}
                </span>
                {data.worldState.pendingSummaries.map((summary, idx) => (
                  <Badge key={`queued-${idx}`} variant="success">
                    {summary}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {parts.conversationStream}
          </div>

          <TacticalActionDeck
            pc={vm.pc}
            combat={vm.combat}
            lockedEnemy={lockedEnemy}
            hasCompanion={vm.companions.length > 0}
            disabled={isBusy}
            onDispatchPrompt={(prompt) => {
              void actions.sendTurn(prompt);
            }}
            onDrinkHealingPotion={handleDrinkHealingPotion}
          />

          {parts.composer}
        </div>
      </div>
    </div>
  );
}

/**
 * Builds the `StoryRendererRegistration` for mounting `DndCrpgStageRenderer` onto
 * `ctx.tavernStoryUI` with `priority: 0` (so later community plugins at default priority
 * naturally override via LIFO) and automatic `isDnd5eStorySession` matching.
 */
export function createDndCrpgRendererRegistration(options?: {
  readonly label?: StoryRendererLabel;
  readonly priority?: number;
}): StoryRendererRegistration {
  return {
    id: DND5E_CRPG_RENDERER_ID,
    priority: options?.priority ?? 0,
    ...(options?.label !== undefined ? { label: options.label } : {}),
    match: isDnd5eStorySession,
    component: DndCrpgStageRenderer,
  };
}
