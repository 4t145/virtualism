import { useLocalization } from '@fluent/react';
import {
  Crosshair,
  Dices,
  Eye,
  Feather,
  Flame,
  FlaskConical,
  Footprints,
  Heart,
  HeartHandshake,
  MessageCircle,
  Search,
  Shield,
  Sparkles,
  Swords,
  Tent,
  WandSparkles,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, cn, Progress } from '../../../shared/ui.ts';
import type { DndCombatView, DndEnemyView, DndHeroSheetView } from '../model/dnd-projection.ts';

type DockCategory = 'combat' | 'skills' | 'utility';

interface SkillTileSpec {
  readonly id: string;
  readonly slotNumber: number;
  readonly label: string;
  readonly costBadge?: string;
  readonly icon: ReactNode;
  readonly disabled: boolean;
  readonly onTrigger: () => void;
}

export interface BottomSkillDockProps {
  readonly pc: DndHeroSheetView;
  readonly combat: DndCombatView;
  readonly lockedEnemy: DndEnemyView | undefined;
  readonly hasCompanion: boolean;
  readonly disabled: boolean;
  readonly onOpenHeroSheet: () => void;
  readonly onOpenCustomInput: () => void;
  readonly onDispatchPrompt: (prompt: string) => void;
  readonly onDrinkHealingPotion: (healAmount: number) => void;
}

function renderDeltaChip(delta: number | undefined): ReactNode {
  if (delta === undefined || delta === 0) {
    return null;
  }
  const sign = delta > 0 ? '+' : '';
  return (
    <Badge variant={delta > 0 ? 'success' : 'danger'} className="px-1.5 py-0 text-[10px]">
      {`${sign}${delta}`}
    </Badge>
  );
}

/**
 * Bottom-Center RPG Game Skill Bar Dock (`data-dnd-bottom-skill-dock="true"`).
 * Replaces permanent chat-app `<textarea>` bars with a genuine CRPG console:
 * - Left Wing: Clickable Hero Vital Plaque (HP bar, Bloodied/Downed state, AC, GP, Spell Slot pips)
 * - Center Deck: Square RPG Skill Tiles (`[1]..[5]`) across Combat / Skill Checks / Party tabs
 * - Right Wing: Instant 1-Click Healing Potion Belt Tile + `[Free Action]` Tile that pops up
 *   the custom input dialog ONLY when the player wants to type a freeform move or line.
 */
export function BottomSkillDock({
  pc,
  combat,
  lockedEnemy,
  hasCompanion,
  disabled,
  onOpenHeroSheet,
  onOpenCustomInput,
  onDispatchPrompt,
  onDrinkHealingPotion,
}: BottomSkillDockProps) {
  const { l10n } = useLocalization();
  const [category, setCategory] = useState<DockCategory>('combat');

  const weaponLabel = pc.primaryWeapon ?? formatFluentMessage(l10n, 'dnd-act-weapon-default');
  const targetName = lockedEnemy?.name;
  const potentialHeal = Math.min(7, Math.max(1, pc.maxHp - pc.hp));
  const canDrinkPotion = pc.potions > 0 && pc.hp < pc.maxHp;
  const hasLevel1Slot = pc.spellSlots1 > 0;

  const ClassIcon =
    pc.archetype === 'wizard' ? WandSparkles : pc.archetype === 'paladin' ? Shield : Swords;

  const spellSlotIndices: number[] = [];
  for (let i = 0; i < pc.maxSpellSlots1; i += 1) {
    spellSlotIndices.push(i);
  }

  const buildActiveTiles = (): readonly SkillTileSpec[] => {
    if (category === 'combat') {
      const tiles: SkillTileSpec[] = [
        {
          id: 'weapon-strike',
          slotNumber: 1,
          label: formatFluentMessage(l10n, 'dnd-skill-weapon-tile'),
          icon: <Swords className="h-5 w-5 text-accent-primary" aria-hidden="true" />,
          disabled,
          onTrigger: () =>
            onDispatchPrompt(
              targetName !== undefined
                ? formatFluentMessage(l10n, 'dnd-prompt-weapon-target', {
                    weapon: weaponLabel,
                    target: targetName,
                  })
                : formatFluentMessage(l10n, 'dnd-prompt-weapon-general', {
                    weapon: weaponLabel,
                  }),
            ),
        },
      ];

      if (pc.archetype === 'paladin') {
        tiles.push(
          {
            id: 'divine-smite',
            slotNumber: 2,
            label: formatFluentMessage(l10n, 'dnd-skill-smite-tile'),
            costBadge: formatFluentMessage(l10n, 'dnd-skill-cost-slot1'),
            icon: <Sparkles className="h-5 w-5 text-lane-pinned" aria-hidden="true" />,
            disabled: disabled || !hasLevel1Slot,
            onTrigger: () =>
              onDispatchPrompt(
                targetName !== undefined
                  ? formatFluentMessage(l10n, 'dnd-prompt-smite-target', {
                      weapon: weaponLabel,
                      target: targetName,
                    })
                  : formatFluentMessage(l10n, 'dnd-prompt-smite-general'),
              ),
          },
          {
            id: 'lay-on-hands',
            slotNumber: 3,
            label: formatFluentMessage(l10n, 'dnd-skill-lay-hands-tile'),
            icon: <HeartHandshake className="h-5 w-5 text-status-success" aria-hidden="true" />,
            disabled,
            onTrigger: () => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-lay-on-hands')),
          },
        );
      } else if (pc.archetype === 'wizard') {
        tiles.push(
          {
            id: 'fire-bolt',
            slotNumber: 2,
            label: formatFluentMessage(l10n, 'dnd-skill-fire-bolt-tile'),
            costBadge: formatFluentMessage(l10n, 'dnd-skill-cost-cantrip'),
            icon: <Flame className="h-5 w-5 text-status-warning" aria-hidden="true" />,
            disabled,
            onTrigger: () =>
              onDispatchPrompt(
                targetName !== undefined
                  ? formatFluentMessage(l10n, 'dnd-prompt-fire-bolt-target', {
                      target: targetName,
                    })
                  : formatFluentMessage(l10n, 'dnd-prompt-fire-bolt-general'),
              ),
          },
          {
            id: 'magic-missile',
            slotNumber: 3,
            label: formatFluentMessage(l10n, 'dnd-skill-missile-tile'),
            costBadge: formatFluentMessage(l10n, 'dnd-skill-cost-slot1'),
            icon: <WandSparkles className="h-5 w-5 text-accent-primary" aria-hidden="true" />,
            disabled: disabled || !hasLevel1Slot,
            onTrigger: () =>
              onDispatchPrompt(
                targetName !== undefined
                  ? formatFluentMessage(l10n, 'dnd-prompt-magic-missile-target', {
                      target: targetName,
                    })
                  : formatFluentMessage(l10n, 'dnd-prompt-magic-missile-general'),
              ),
          },
          {
            id: 'burning-hands',
            slotNumber: 4,
            label: formatFluentMessage(l10n, 'dnd-skill-burning-tile'),
            costBadge: formatFluentMessage(l10n, 'dnd-skill-cost-slot1'),
            icon: <Flame className="h-5 w-5 text-status-danger" aria-hidden="true" />,
            disabled: disabled || !hasLevel1Slot,
            onTrigger: () =>
              onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-burning-hands')),
          },
        );
      }

      tiles.push({
        id: 'dodge',
        slotNumber: tiles.length + 1,
        label: formatFluentMessage(l10n, 'dnd-skill-dodge-tile'),
        icon: <Shield className="h-5 w-5 text-fg-secondary" aria-hidden="true" />,
        disabled,
        onTrigger: () => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-dodge')),
      });

      return tiles;
    }

    if (category === 'skills') {
      return [
        {
          id: 'skill-perception',
          slotNumber: 1,
          label: formatFluentMessage(l10n, 'dnd-skill-perception-tile'),
          icon: <Eye className="h-5 w-5 text-accent-primary" aria-hidden="true" />,
          disabled,
          onTrigger: () =>
            onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-perception')),
        },
        {
          id: 'skill-arcana',
          slotNumber: 2,
          label: formatFluentMessage(l10n, 'dnd-skill-arcana-tile'),
          icon: <WandSparkles className="h-5 w-5 text-lane-ephemeral" aria-hidden="true" />,
          disabled,
          onTrigger: () => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-arcana')),
        },
        {
          id: 'skill-stealth',
          slotNumber: 3,
          label: formatFluentMessage(l10n, 'dnd-skill-stealth-tile'),
          icon: <Footprints className="h-5 w-5 text-lane-ledger" aria-hidden="true" />,
          disabled,
          onTrigger: () => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-stealth')),
        },
        {
          id: 'skill-investigation',
          slotNumber: 4,
          label: formatFluentMessage(l10n, 'dnd-skill-investigation-tile'),
          icon: <Search className="h-5 w-5 text-lane-pinned" aria-hidden="true" />,
          disabled,
          onTrigger: () =>
            onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-investigation')),
        },
        {
          id: 'skill-persuasion',
          slotNumber: 5,
          label: formatFluentMessage(l10n, 'dnd-skill-persuasion-tile'),
          icon: <MessageCircle className="h-5 w-5 text-status-success" aria-hidden="true" />,
          disabled,
          onTrigger: () =>
            onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-persuasion')),
        },
      ];
    }

    const utilityTiles: SkillTileSpec[] = [];
    if (hasCompanion) {
      utilityTiles.push({
        id: 'ask-companion',
        slotNumber: utilityTiles.length + 1,
        label: formatFluentMessage(l10n, 'dnd-skill-companion-tile'),
        icon: <MessageCircle className="h-5 w-5 text-accent-primary" aria-hidden="true" />,
        disabled,
        onTrigger: () => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-ask-companion')),
      });
    }
    utilityTiles.push({
      id: 'short-rest',
      slotNumber: utilityTiles.length + 1,
      label: formatFluentMessage(l10n, 'dnd-skill-rest-tile'),
      icon: <Tent className="h-5 w-5 text-lane-pinned" aria-hidden="true" />,
      disabled: disabled || combat.active,
      onTrigger: () => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-short-rest')),
    });
    return utilityTiles;
  };

  const activeTiles = buildActiveTiles();

  return (
    <div data-dnd-bottom-skill-dock="true" className="shrink-0 px-4 pt-1 pb-3">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2 rounded-2xl border-2 border-border-strong bg-surface-panel/95 p-2.5 shadow-xl backdrop-blur-md">
        {/* Top Ribbon: Skill Category Switcher & Active Target Lock Reticle */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setCategory('combat')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer',
                category === 'combat'
                  ? 'bg-accent-primary text-fg-inverse'
                  : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
              )}
            >
              <Swords className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-dock-cat-combat')}</span>
            </button>

            <button
              type="button"
              onClick={() => setCategory('skills')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer',
                category === 'skills'
                  ? 'bg-accent-primary text-fg-inverse'
                  : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
              )}
            >
              <Dices className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-dock-cat-skills')}</span>
            </button>

            <button
              type="button"
              onClick={() => setCategory('utility')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer',
                category === 'utility'
                  ? 'bg-accent-primary text-fg-inverse'
                  : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
              )}
            >
              <Tent className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-dock-cat-utility')}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {targetName !== undefined ? (
              <Badge variant="danger" className="gap-1">
                <Crosshair className="h-3 w-3" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'dnd-dock-target-enemy', { target: targetName })}
                </span>
              </Badge>
            ) : (
              <Badge variant="muted">{formatFluentMessage(l10n, 'dnd-dock-target-explore')}</Badge>
            )}
          </div>
        </div>

        {/* Main Game Skill Console Row */}
        <div className="flex flex-wrap items-stretch justify-between gap-2.5">
          {/* Left Wing: Clickable Hero Vital Plaque (Opens Full Character Sheet Modal) */}
          <button
            type="button"
            data-dnd-hero-plaque="true"
            aria-label={formatFluentAttribute(l10n, 'dnd-hud-open-sheet-aria', 'aria-label')}
            title={formatFluentAttribute(l10n, 'dnd-hud-open-sheet-aria', 'title')}
            onClick={onOpenHeroSheet}
            className={cn(
              'flex min-w-54 flex-col justify-between gap-1.5 rounded-xl border px-3 py-2 text-left transition-colors hover:border-accent-primary cursor-pointer',
              pc.vitalState === 'downed'
                ? 'border-status-danger bg-status-danger/10'
                : pc.vitalState === 'bloodied'
                  ? 'border-status-warning/60 bg-status-warning/10'
                  : 'border-border-strong bg-surface-canvas',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-accent-primary/40 bg-accent-primary/15 text-accent-primary">
                  <ClassIcon className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-fg-primary">{pc.name}</div>
                  <div className="truncate text-[10px] text-fg-secondary">{pc.classTitle}</div>
                </div>
              </div>
              {pc.vitalState !== 'healthy' && (
                <Badge variant={pc.vitalState === 'downed' ? 'danger' : 'warning'}>
                  {formatFluentMessage(
                    l10n,
                    pc.vitalState === 'downed'
                      ? 'dnd-hero-vital-downed'
                      : 'dnd-hero-vital-bloodied',
                  )}
                </Badge>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 font-mono font-bold text-fg-primary">
                  <Heart className="h-3 w-3 text-status-danger" aria-hidden="true" />
                  <span>{`${pc.hp} / ${pc.maxHp}`}</span>
                </span>
                {renderDeltaChip(pc.hpDelta)}
              </div>
              <Progress value={pc.hp} max={pc.maxHp} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-fg-secondary">
              <span>{formatFluentMessage(l10n, 'dnd-hero-ac-short', { ac: pc.ac })}</span>
              <span>{formatFluentMessage(l10n, 'dnd-hero-gp-short', { gold: pc.gold })}</span>
              {pc.maxSpellSlots1 > 0 && (
                <span className="inline-flex items-center gap-0.5">
                  {spellSlotIndices.map((idx) => (
                    <span
                      key={`dock-slot-${idx}`}
                      className={cn(idx < pc.spellSlots1 ? 'text-accent-primary' : 'text-fg-muted')}
                    >
                      {idx < pc.spellSlots1 ? '◆' : '◇'}
                    </span>
                  ))}
                </span>
              )}
            </div>
          </button>

          {/* Center Deck: Square RPG Skill Tiles */}
          <div className="flex flex-1 flex-wrap items-center justify-center gap-1.5">
            {activeTiles.map((tile) => (
              <button
                key={tile.id}
                type="button"
                disabled={tile.disabled}
                data-dnd-action={tile.id}
                onClick={tile.onTrigger}
                className="relative flex h-18 min-w-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-border-strong bg-surface-canvas px-2.5 py-1.5 text-center transition-all hover:-translate-y-0.5 hover:border-accent-primary hover:bg-surface-elevated disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
              >
                <span className="absolute top-1 left-1.5 font-mono text-[10px] font-bold text-fg-muted">
                  {tile.slotNumber}
                </span>
                {tile.costBadge !== undefined && (
                  <span className="absolute top-1 right-1.5 rounded bg-accent-primary/15 px-1 font-mono text-[9px] font-semibold text-accent-primary">
                    {tile.costBadge}
                  </span>
                )}
                <div className="mt-1">{tile.icon}</div>
                <span className="text-[11px] font-bold leading-tight text-fg-primary">
                  {tile.label}
                </span>
              </button>
            ))}
          </div>

          {/* Right Wing: Pinned Quick Potion Belt Slot + Pop-Up Custom Action Trigger Tile */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!canDrinkPotion}
              data-dnd-hotbar-potion="true"
              onClick={() => onDrinkHealingPotion(potentialHeal)}
              className="relative flex h-18 min-w-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-border-strong bg-surface-canvas px-2.5 py-1.5 text-center transition-all hover:-translate-y-0.5 hover:border-status-success hover:bg-surface-elevated disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
            >
              <span className="absolute top-1 right-1.5 rounded bg-status-success/15 px-1 font-mono text-[9px] font-bold text-status-success">
                {formatFluentMessage(l10n, 'dnd-potion-count-badge', { count: pc.potions })}
              </span>
              <FlaskConical className="mt-1 h-5 w-5 text-status-success" aria-hidden="true" />
              <span className="text-[11px] font-bold leading-tight text-fg-primary">
                {formatFluentMessage(l10n, 'dnd-skill-potion-tile')}
              </span>
            </button>

            <button
              type="button"
              disabled={disabled}
              data-dnd-open-input-modal="true"
              aria-label={formatFluentAttribute(l10n, 'dnd-skill-custom-aria', 'aria-label')}
              title={formatFluentAttribute(l10n, 'dnd-skill-custom-aria', 'title')}
              onClick={onOpenCustomInput}
              className="relative flex h-18 min-w-22 flex-col items-center justify-center gap-0.5 rounded-xl border-2 border-accent-primary bg-accent-primary/15 px-3 py-1.5 text-center transition-all hover:-translate-y-0.5 hover:bg-accent-primary/25 disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
            >
              <Feather className="h-5 w-5 text-accent-primary" aria-hidden="true" />
              <span className="text-xs font-bold leading-tight text-accent-primary">
                {formatFluentMessage(l10n, 'dnd-skill-custom-tile')}
              </span>
              <span className="text-[10px] text-fg-secondary">
                {formatFluentMessage(l10n, 'dnd-skill-custom-sub')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
