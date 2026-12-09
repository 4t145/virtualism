import { useLocalization } from '@fluent/react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Dices,
  Eye,
  Flame,
  FlaskConical,
  Footprints,
  HeartHandshake,
  MessageCircle,
  Search,
  Shield,
  Sparkles,
  Swords,
  Tent,
  WandSparkles,
} from 'lucide-react';
import { useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button } from '../../../shared/ui.ts';
import type { DndCombatView, DndEnemyView, DndHeroSheetView } from '../model/dnd-projection.ts';

type HotbarCategory = 'combat' | 'skills' | 'utility';

export interface TacticalActionDeckProps {
  readonly pc: DndHeroSheetView;
  readonly combat: DndCombatView;
  readonly lockedEnemy: DndEnemyView | undefined;
  readonly hasCompanion: boolean;
  readonly disabled: boolean;
  readonly onDispatchPrompt: (prompt: string) => void;
  readonly onDrinkHealingPotion: (healAmount: number) => void;
}

export function TacticalActionDeck({
  pc,
  combat,
  lockedEnemy,
  hasCompanion,
  disabled,
  onDispatchPrompt,
  onDrinkHealingPotion,
}: TacticalActionDeckProps) {
  const { l10n } = useLocalization();
  const [category, setCategory] = useState<HotbarCategory>('combat');
  const [expanded, setExpanded] = useState(true);

  const weaponLabel = pc.primaryWeapon ?? formatFluentMessage(l10n, 'dnd-act-weapon-default');
  const targetName = lockedEnemy?.name;
  const potentialHeal = Math.min(7, Math.max(1, pc.maxHp - pc.hp));
  const canDrinkPotion = pc.potions > 0 && pc.hp < pc.maxHp;
  const hasLevel1Slot = pc.spellSlots1 > 0;

  return (
    <div
      data-dnd-tactical-hotbar="true"
      className="shrink-0 border-t border-border-subtle bg-surface-panel/95 px-4 pt-2.5 pb-1"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant={category === 'combat' && expanded ? 'default' : 'ghost'}
              size="sm"
              onClick={() => {
                setCategory('combat');
                setExpanded(true);
              }}
            >
              <Swords className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-hotbar-cat-combat')}</span>
            </Button>
            <Button
              variant={category === 'skills' && expanded ? 'default' : 'ghost'}
              size="sm"
              onClick={() => {
                setCategory('skills');
                setExpanded(true);
              }}
            >
              <Dices className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-hotbar-cat-skills')}</span>
            </Button>
            <Button
              variant={category === 'utility' && expanded ? 'default' : 'ghost'}
              size="sm"
              onClick={() => {
                setCategory('utility');
                setExpanded(true);
              }}
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-hotbar-cat-utility')}</span>
            </Button>
          </div>

          <div className="flex items-center gap-1.5">
            {targetName !== undefined ? (
              <Badge variant="danger" className="gap-1">
                <Crosshair className="h-3 w-3" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'dnd-hotbar-target-enemy', { target: targetName })}
                </span>
              </Badge>
            ) : (
              <Badge variant="muted">{formatFluentMessage(l10n, 'dnd-hotbar-target-none')}</Badge>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-expanded={expanded}
              aria-label={formatFluentAttribute(l10n, 'dnd-hotbar-toggle', 'aria-label')}
              title={formatFluentAttribute(l10n, 'dnd-hotbar-toggle', 'title')}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>

        {expanded && category === 'combat' && (
          <div className="flex flex-wrap items-center gap-1.5" data-dnd-hotbar-combat="true">
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              data-dnd-action="weapon-strike"
              onClick={() =>
                onDispatchPrompt(
                  targetName !== undefined
                    ? formatFluentMessage(l10n, 'dnd-prompt-weapon-target', {
                        weapon: weaponLabel,
                        target: targetName,
                      })
                    : formatFluentMessage(l10n, 'dnd-prompt-weapon-general', {
                        weapon: weaponLabel,
                      }),
                )
              }
            >
              <Swords className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'dnd-act-weapon-strike', { weapon: weaponLabel })}
              </span>
            </Button>

            {pc.archetype === 'paladin' && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled || !hasLevel1Slot}
                  data-dnd-action="divine-smite"
                  onClick={() =>
                    onDispatchPrompt(
                      targetName !== undefined
                        ? formatFluentMessage(l10n, 'dnd-prompt-smite-target', {
                            weapon: weaponLabel,
                            target: targetName,
                          })
                        : formatFluentMessage(l10n, 'dnd-prompt-smite-general'),
                    )
                  }
                >
                  <Sparkles className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'dnd-act-smite')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  data-dnd-action="lay-on-hands"
                  onClick={() =>
                    onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-lay-on-hands'))
                  }
                >
                  <HeartHandshake className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'dnd-act-lay-on-hands')}</span>
                </Button>
              </>
            )}

            {pc.archetype === 'wizard' && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  data-dnd-action="fire-bolt"
                  onClick={() =>
                    onDispatchPrompt(
                      targetName !== undefined
                        ? formatFluentMessage(l10n, 'dnd-prompt-fire-bolt-target', {
                            target: targetName,
                          })
                        : formatFluentMessage(l10n, 'dnd-prompt-fire-bolt-general'),
                    )
                  }
                >
                  <Flame className="h-3.5 w-3.5 text-status-warning" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'dnd-act-fire-bolt')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled || !hasLevel1Slot}
                  data-dnd-action="magic-missile"
                  onClick={() =>
                    onDispatchPrompt(
                      targetName !== undefined
                        ? formatFluentMessage(l10n, 'dnd-prompt-magic-missile-target', {
                            target: targetName,
                          })
                        : formatFluentMessage(l10n, 'dnd-prompt-magic-missile-general'),
                    )
                  }
                >
                  <WandSparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'dnd-act-magic-missile')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled || !hasLevel1Slot}
                  data-dnd-action="burning-hands"
                  onClick={() =>
                    onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-burning-hands'))
                  }
                >
                  <Flame className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'dnd-act-burning-hands')}</span>
                </Button>
              </>
            )}

            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              data-dnd-action="dodge"
              onClick={() => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-dodge'))}
            >
              <Shield className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-dodge')}</span>
            </Button>
          </div>
        )}

        {expanded && category === 'skills' && (
          <div className="flex flex-wrap items-center gap-1.5" data-dnd-hotbar-skills="true">
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              data-dnd-action="skill-perception"
              onClick={() =>
                onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-perception'))
              }
            >
              <Eye className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-skill-perception')}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              data-dnd-action="skill-arcana"
              onClick={() => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-arcana'))}
            >
              <WandSparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-skill-arcana')}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              data-dnd-action="skill-stealth"
              onClick={() =>
                onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-stealth'))
              }
            >
              <Footprints className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-skill-stealth')}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              data-dnd-action="skill-investigation"
              onClick={() =>
                onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-investigation'))
              }
            >
              <Search className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-skill-investigation')}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              data-dnd-action="skill-persuasion"
              onClick={() =>
                onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-skill-persuasion'))
              }
            >
              <MessageCircle className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-skill-persuasion')}</span>
            </Button>
          </div>
        )}

        {expanded && category === 'utility' && (
          <div className="flex flex-wrap items-center gap-1.5" data-dnd-hotbar-utility="true">
            <Button
              variant="secondary"
              size="sm"
              disabled={!canDrinkPotion}
              data-dnd-hotbar-potion="true"
              onClick={() => onDrinkHealingPotion(potentialHeal)}
            >
              <FlaskConical className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'dnd-act-drink-potion', {
                  heal: potentialHeal,
                  count: pc.potions,
                })}
              </span>
            </Button>

            {hasCompanion && (
              <Button
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={() =>
                  onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-ask-companion'))
                }
              >
                <MessageCircle className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'dnd-act-ask-companion')}</span>
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              disabled={disabled || combat.active}
              onClick={() => onDispatchPrompt(formatFluentMessage(l10n, 'dnd-prompt-short-rest'))}
            >
              <Tent className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-act-short-rest')}</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
