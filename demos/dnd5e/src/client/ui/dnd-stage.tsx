import {
  Badge,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  formatFluentMessage,
  type StoryRendererLabel,
  type StoryRendererProps,
  type StoryRendererRegistration,
  useLocalization,
} from '@virtualism/web/client';
import { useEffect, useMemo, useState } from 'react';
import {
  DND5E_CRPG_RENDERER_ID,
  type DndEnemyView,
  isDnd5eStorySession,
  projectDndCrpgViewModel,
} from '../model/dnd-projection.ts';
import { ActionInputModal } from './action-input-modal.tsx';
import { BottomSkillDock } from './bottom-skill-dock.tsx';
import { CenterNarrativeBox } from './center-narrative-box.tsx';
import { CombatEncounterBar } from './combat-encounter-bar.tsx';
import { HeroCharacterSheet } from './hero-character-sheet.tsx';

/**
 * Full-Screen Video-Game-Style D&D 5e CRPG Stage Renderer (`plugin:dnd5e-crpg`).
 */
export function DndCrpgStageRenderer({ data, actions, parts }: StoryRendererProps) {
  const { l10n } = useLocalization();
  const vm = useMemo(() => projectDndCrpgViewModel(data), [data]);

  const [inputModalOpen, setInputModalOpen] = useState(false);
  const [sheetModalOpen, setSheetModalOpen] = useState(false);
  const [backlogModalOpen, setBacklogModalOpen] = useState(false);
  const [selectedEnemyId, setSelectedEnemyId] = useState<string | undefined>(
    vm.combat.enemies[0]?.id,
  );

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
  const hasHudSurfaces = data.hudSurfaces.length > 0;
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
      data-dnd5e-ui="true"
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col justify-between overflow-hidden bg-surface-canvas"
    >
      <CombatEncounterBar
        combat={vm.combat}
        quest={vm.quest}
        companions={vm.companions}
        {...(vm.latestRoll !== undefined ? { latestRoll: vm.latestRoll } : {})}
        selectedEnemyId={lockedEnemy?.id}
        hasHighlights={hasHighlights}
        disabled={isBusy}
        onOpenHeroSheet={() => setSheetModalOpen(true)}
        onOpenBacklog={() => setBacklogModalOpen(true)}
        onSelectEnemy={(enemy) => setSelectedEnemyId(enemy.id)}
        onStrikeEnemy={handleStrikeEnemy}
        onClearHighlights={actions.clearHighlights}
      />

      {data.conversation.streamError !== null && (
        <div className="mx-auto shrink-0 px-4 py-1">
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'dnd-stage-stream-error', {
              message: data.conversation.streamError,
            })}
          </Badge>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-4 py-2">
        <CenterNarrativeBox
          {...(data.sessionId !== undefined ? { sessionId: data.sessionId } : {})}
          heroName={vm.pc.name}
          turns={data.conversation.turns}
          characters={data.characters}
          isStreaming={data.conversation.isStreaming}
          pendingSummaries={data.worldState.pendingSummaries}
          onOpenCustomInput={() => setInputModalOpen(true)}
          onCancelTurn={() => {
            void actions.cancelTurn();
          }}
          onRegenerateTurn={(turnNumber) => {
            void actions.regenerateTurn(turnNumber);
          }}
        />
      </div>

      {parts.extensionsSlot !== undefined && (
        <div
          className={cn('mx-auto w-full max-w-3xl shrink-0 px-4 pb-1', !hasHudSurfaces && 'hidden')}
        >
          <div className="rounded-xl border border-border-strong bg-surface-panel/90 p-2.5 shadow-sm">
            {hasHudSurfaces && (
              <div className="mb-1 text-[11px] font-semibold text-fg-secondary">
                {formatFluentMessage(l10n, 'dnd-a2ui-hud-heading')}
              </div>
            )}
            {parts.extensionsSlot}
          </div>
        </div>
      )}

      <BottomSkillDock
        pc={vm.pc}
        combat={vm.combat}
        lockedEnemy={lockedEnemy}
        hasCompanion={vm.companions.length > 0}
        disabled={isBusy}
        onOpenHeroSheet={() => setSheetModalOpen(true)}
        onOpenCustomInput={() => setInputModalOpen(true)}
        onDispatchPrompt={(prompt) => {
          void actions.sendTurn(prompt);
        }}
        onDrinkHealingPotion={handleDrinkHealingPotion}
      />

      <ActionInputModal
        open={inputModalOpen}
        onOpenChange={setInputModalOpen}
        mode={data.mode}
        characters={data.characters}
        isStreaming={data.conversation.isStreaming}
        disabled={isBusy}
        onSubmitAction={(prompt, visibility) => {
          void actions.sendTurn(prompt, visibility !== undefined ? { visibility } : undefined);
        }}
        onCancelTurn={() => {
          void actions.cancelTurn();
        }}
      />

      <Dialog open={sheetModalOpen} onOpenChange={setSheetModalOpen}>
        <DialogContent
          data-dnd-sheet-dialog="true"
          data-dnd5e-ui="true"
          className="max-h-[86vh] max-w-lg overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>{formatFluentMessage(l10n, 'dnd-sheet-modal-title')}</DialogTitle>
            <DialogDescription>
              {formatFluentMessage(l10n, 'dnd-sheet-modal-desc')}
            </DialogDescription>
          </DialogHeader>
          <HeroCharacterSheet
            pc={vm.pc}
            quest={vm.quest}
            companions={vm.companions}
            disabled={isBusy}
            onRollAbilityCheck={(_abilityKey, abilityLabel) => {
              setSheetModalOpen(false);
              void actions.sendTurn(
                formatFluentMessage(l10n, 'dnd-prompt-ability-check', { ability: abilityLabel }),
              );
            }}
            onDrinkHealingPotion={handleDrinkHealingPotion}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={backlogModalOpen} onOpenChange={setBacklogModalOpen}>
        <DialogContent
          data-dnd-backlog-dialog="true"
          data-dnd5e-ui="true"
          className="flex max-h-[86vh] max-w-3xl flex-col overflow-hidden"
        >
          <DialogHeader>
            <DialogTitle>{formatFluentMessage(l10n, 'dnd-backlog-modal-title')}</DialogTitle>
            <DialogDescription>
              {formatFluentMessage(l10n, 'dnd-backlog-modal-desc')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface-canvas">
            {parts.conversationStream}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Builds the `StoryRendererRegistration` for mounting `DndCrpgStageRenderer` onto
 * `ctx.tavernStoryUI` with `priority: 0` and automatic `isDnd5eStorySession` matching.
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
