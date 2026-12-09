import { useLocalization } from '@fluent/react';
import {
  Backpack,
  Coins,
  FlaskConical,
  Heart,
  Shield,
  Sparkles,
  Swords,
  Users,
  WandSparkles,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import {
  Badge,
  Button,
  cn,
  Progress,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../shared/ui.ts';
import {
  DND_ABILITY_KEYS,
  type DndAbilityKey,
  type DndCompanionView,
  type DndHeroSheetView,
  type DndQuestView,
  formatSignedModifier,
} from '../model/dnd-projection.ts';

interface ActorHueStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

export interface HeroCharacterSheetProps {
  readonly pc: DndHeroSheetView;
  readonly quest: DndQuestView;
  readonly companions: readonly DndCompanionView[];
  readonly hasHudSurfaces: boolean;
  readonly extensionsSlot?: ReactNode;
  readonly disabled: boolean;
  readonly onRollAbilityCheck: (ability: DndAbilityKey, abilityLabel: string) => void;
  readonly onDrinkHealingPotion: (healAmount: number) => void;
}

function renderDeltaChip(delta: number | undefined): ReactNode {
  if (delta === undefined || delta === 0) {
    return null;
  }
  const sign = delta > 0 ? '+' : '';
  return <Badge variant={delta > 0 ? 'success' : 'danger'}>{`${sign}${delta}`}</Badge>;
}

function resolveCompanionAvatar(companion: DndCompanionView): string | undefined {
  const emotion = companion.latestEmotion;
  const sprite =
    emotion !== undefined && companion.character.presentation.sprites !== undefined
      ? companion.character.presentation.sprites[emotion]
      : undefined;
  try {
    return resolveCasAssetUrl(sprite ?? companion.character.presentation.avatar);
  } catch {
    return undefined;
  }
}

export function HeroCharacterSheet({
  pc,
  quest,
  companions,
  hasHudSurfaces,
  extensionsSlot,
  disabled,
  onRollAbilityCheck,
  onDrinkHealingPotion,
}: HeroCharacterSheetProps) {
  const { l10n } = useLocalization();
  const [activeDrawer, setActiveDrawer] = useState<'inventory' | 'party'>('inventory');

  const potentialHeal = Math.min(7, Math.max(0, pc.maxHp - pc.hp));
  const canDrinkPotion = pc.potions > 0 && pc.hp < pc.maxHp;

  const ClassIcon =
    pc.archetype === 'wizard' ? WandSparkles : pc.archetype === 'paladin' ? Shield : Swords;

  const spellSlotIndices: number[] = [];
  for (let i = 0; i < pc.maxSpellSlots1; i += 1) {
    spellSlotIndices.push(i);
  }

  return (
    <aside
      data-dnd-hero-sheet="true"
      className="flex h-full w-76 shrink-0 flex-col overflow-y-auto border-r border-border-subtle bg-surface-panel p-3.5 xl:w-82"
    >
      {/* Hero Crest & Identity */}
      <div className="flex items-start justify-between gap-2.5 rounded-xl border border-border-subtle bg-surface-canvas p-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent-primary/40 bg-accent-primary/15 text-accent-primary">
            <ClassIcon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-fg-primary">{pc.name}</h3>
            <p className="truncate text-xs text-fg-secondary">{pc.classTitle}</p>
          </div>
        </div>
        <Badge
          variant={
            pc.vitalState === 'downed'
              ? 'danger'
              : pc.vitalState === 'bloodied'
                ? 'warning'
                : 'success'
          }
        >
          {formatFluentMessage(
            l10n,
            pc.vitalState === 'downed'
              ? 'dnd-hero-vital-downed'
              : pc.vitalState === 'bloodied'
                ? 'dnd-hero-vital-bloodied'
                : 'dnd-hero-vital-healthy',
          )}
        </Badge>
      </div>

      {/* Vitality HP Bar */}
      <div
        className={cn(
          'mt-3 space-y-1.5 rounded-xl border p-3 transition-colors',
          pc.vitalState === 'downed'
            ? 'border-status-danger bg-status-danger/10'
            : pc.vitalState === 'bloodied'
              ? 'border-status-warning/60 bg-status-warning/10'
              : 'border-border-subtle bg-surface-canvas',
        )}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-fg-secondary">
            <Heart className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-hero-hp-label')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-sm font-bold text-fg-primary">
              {`${pc.hp} / ${pc.maxHp}`}
            </span>
            {renderDeltaChip(pc.hpDelta)}
          </div>
        </div>
        <Progress value={pc.hp} max={pc.maxHp} />
      </div>

      {/* 3 Core CRPG Stat Shields: AC, Proficiency, Gold */}
      <div className="mt-2.5 grid grid-cols-3 gap-2">
        <div className="flex flex-col items-center rounded-xl border border-border-subtle bg-surface-canvas px-2 py-2 text-center">
          <Shield className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span className="mt-0.5 font-mono text-base font-bold text-fg-primary">{pc.ac}</span>
          <span className="text-[10px] text-fg-muted">
            {formatFluentMessage(l10n, 'dnd-hero-stat-ac')}
          </span>
        </div>

        <div className="flex flex-col items-center rounded-xl border border-border-subtle bg-surface-canvas px-2 py-2 text-center">
          <Sparkles className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
          <span className="mt-0.5 font-mono text-base font-bold text-fg-primary">
            {`+${pc.proficiencyBonus}`}
          </span>
          <span className="text-[10px] text-fg-muted">
            {formatFluentMessage(l10n, 'dnd-hero-stat-prof')}
          </span>
        </div>

        <div className="flex flex-col items-center rounded-xl border border-border-subtle bg-surface-canvas px-2 py-2 text-center">
          <Coins className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
          <div className="mt-0.5 flex items-center gap-1">
            <span className="font-mono text-base font-bold text-fg-primary">{pc.gold}</span>
            {renderDeltaChip(pc.goldDelta)}
          </div>
          <span className="text-[10px] text-fg-muted">
            {formatFluentMessage(l10n, 'dnd-hero-stat-gold')}
          </span>
        </div>
      </div>

      {/* Arcane / Divine Level-1 Spell Slot Diamond Pips */}
      {pc.maxSpellSlots1 > 0 && (
        <div
          data-dnd-spell-slots="true"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-canvas px-3 py-2 text-xs"
        >
          <span className="font-semibold text-fg-secondary">
            {formatFluentMessage(l10n, 'dnd-hero-spell-slots-label')}
          </span>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1 font-mono text-sm">
              {spellSlotIndices.map((slotIdx) => {
                const filled = slotIdx < pc.spellSlots1;
                return (
                  <span
                    key={`slot-1-${slotIdx}`}
                    className={cn(filled ? 'text-accent-primary' : 'text-fg-muted/50')}
                  >
                    {filled ? '◆' : '◇'}
                  </span>
                );
              })}
            </div>
            <span className="font-mono text-xs font-semibold text-fg-primary">
              {`${pc.spellSlots1}/${pc.maxSpellSlots1}`}
            </span>
            {pc.spellSlots1 === 0 && (
              <Badge variant="warning">
                {formatFluentMessage(l10n, 'dnd-hero-spell-slots-depleted')}
              </Badge>
            )}
            {renderDeltaChip(pc.spellSlotsDelta)}
          </div>
        </div>
      )}

      {/* Active Conditions */}
      {pc.conditions.length > 0 && (
        <div className="mt-2.5 space-y-1">
          <span className="text-[11px] font-semibold text-fg-muted">
            {formatFluentMessage(l10n, 'dnd-hero-conditions-label')}
          </span>
          <div className="flex flex-wrap gap-1">
            {pc.conditions.map((cond) => (
              <Badge key={cond} variant="accent">
                {cond}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {/* Interactive 6-Ability Score Grid (STR, DEX, CON, INT, WIS, CHA) */}
      <div className="mt-3 space-y-1.5">
        <span className="text-[11px] font-semibold text-fg-secondary">
          {formatFluentMessage(l10n, 'dnd-hero-abilities-label')}
        </span>
        <div className="grid grid-cols-3 gap-1.5" data-dnd-abilities-grid="true">
          {DND_ABILITY_KEYS.map((key) => {
            const stat = pc.abilities[key];
            const abilityLabel = formatFluentMessage(l10n, `dnd-ability-${key}`);
            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                data-dnd-ability={key}
                aria-label={formatFluentAttribute(l10n, 'dnd-ability-check-aria', 'aria-label', {
                  ability: abilityLabel,
                })}
                title={formatFluentAttribute(l10n, 'dnd-ability-check-aria', 'title', {
                  ability: abilityLabel,
                })}
                onClick={() => onRollAbilityCheck(key, abilityLabel)}
                className="flex flex-col items-center rounded-xl border border-border-subtle bg-surface-canvas px-1.5 py-2 text-center transition-colors hover:border-accent-primary hover:bg-accent-primary/10 disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
              >
                <span className="text-[10px] font-semibold text-fg-muted">{abilityLabel}</span>
                <span className="font-mono text-sm font-bold text-accent-primary">
                  {formatSignedModifier(stat.modifier)}
                </span>
                <span className="font-mono text-[10px] text-fg-secondary">{stat.score}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Tabbed Pack: Gear & Potions vs. Party & Quest Clues */}
      <Tabs
        value={activeDrawer}
        onValueChange={(val) => {
          if (val === 'inventory' || val === 'party') {
            setActiveDrawer(val);
          }
        }}
        className="mt-3 flex flex-1 flex-col"
      >
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="inventory">
            <Backpack className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-tab-inventory')}</span>
          </TabsTrigger>
          <TabsTrigger value="party">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-tab-party')}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="inventory" className="mt-2.5 space-y-2.5">
          {/* Instant Zero-LLM Healing Potion Quick-Slot */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-canvas p-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <FlaskConical className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                <span className="text-xs font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'dnd-potion-card-title')}
                </span>
                <Badge variant={pc.potions > 0 ? 'success' : 'muted'}>
                  {formatFluentMessage(l10n, 'dnd-potion-count-badge', { count: pc.potions })}
                </Badge>
                {renderDeltaChip(pc.potionsDelta)}
              </div>
            </div>
            <Button
              variant={canDrinkPotion ? 'secondary' : 'outline'}
              size="sm"
              data-dnd-drink-potion="true"
              disabled={!canDrinkPotion}
              onClick={() => onDrinkHealingPotion(Math.max(1, potentialHeal))}
            >
              {pc.potions <= 0
                ? formatFluentMessage(l10n, 'dnd-potion-empty')
                : pc.hp >= pc.maxHp
                  ? formatFluentMessage(l10n, 'dnd-potion-full-hp')
                  : formatFluentMessage(l10n, 'dnd-potion-drink-btn', {
                      heal: Math.max(1, potentialHeal),
                    })}
            </Button>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-secondary">
              {formatFluentMessage(l10n, 'dnd-inventory-heading')}
            </div>
            {pc.inventory.length === 0 ? (
              <p className="rounded-lg border border-border-subtle bg-surface-canvas p-2.5 text-xs text-fg-muted">
                {formatFluentMessage(l10n, 'dnd-inventory-empty')}
              </p>
            ) : (
              <ul className="space-y-1">
                {pc.inventory.map((item, idx) => (
                  <li
                    key={`inv-${idx}-${item}`}
                    className="rounded-lg border border-border-subtle bg-surface-canvas px-2.5 py-1.5 text-xs text-fg-primary"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>

        <TabsContent value="party" className="mt-2.5 space-y-3">
          {companions.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-fg-secondary">
                {formatFluentMessage(l10n, 'dnd-companion-heading')}
              </div>
              {companions.map((comp) => {
                const avatarUrl = resolveCompanionAvatar(comp);
                const hueStyle: ActorHueStyle | undefined =
                  comp.character.presentation.accentHue !== undefined
                    ? { '--vt-actor-hue': String(comp.character.presentation.accentHue) }
                    : undefined;
                const initial = comp.character.name.trim().slice(0, 1).toUpperCase() || '?';

                return (
                  <div
                    key={comp.character.id}
                    style={hueStyle}
                    className="space-y-2 rounded-xl border border-border-subtle bg-surface-canvas p-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-actor-accent bg-surface-elevated text-xs font-semibold text-fg-primary">
                        {avatarUrl !== undefined ? (
                          <img
                            src={avatarUrl}
                            alt={formatFluentMessage(l10n, 'dnd-companion-avatar-alt', {
                              name: comp.character.name,
                            })}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <span>{initial}</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-fg-primary">
                            {comp.character.name}
                          </span>
                          {comp.latestEmotion !== undefined && (
                            <Badge variant="muted">{comp.latestEmotion}</Badge>
                          )}
                        </div>
                        <Badge
                          variant={quest.elvenOathUnlocked ? 'accent' : 'muted'}
                          className="mt-0.5 text-[10px]"
                        >
                          {formatFluentMessage(
                            l10n,
                            quest.elvenOathUnlocked
                              ? 'dnd-companion-oath-unlocked'
                              : 'dnd-companion-oath-locked',
                          )}
                        </Badge>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-fg-muted">
                          {formatFluentMessage(l10n, 'dnd-companion-trust-label')}
                        </span>
                        <span className="font-mono font-semibold text-fg-primary">
                          {`${quest.companionTrust} / 100`}
                        </span>
                      </div>
                      <Progress value={quest.companionTrust} max={100} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-secondary">
              {formatFluentMessage(l10n, 'dnd-clues-heading')}
            </div>
            {quest.clues.length === 0 && quest.unlockedSecrets.length === 0 ? (
              <p className="rounded-lg border border-border-subtle bg-surface-canvas p-2.5 text-xs text-fg-muted">
                {formatFluentMessage(l10n, 'dnd-clues-empty')}
              </p>
            ) : (
              <ul className="space-y-1">
                {quest.unlockedSecrets.map((sec) => (
                  <li
                    key={`sec-${sec}`}
                    className="rounded-lg border border-accent-primary/40 bg-accent-primary/10 px-2.5 py-1.5 font-mono text-xs text-fg-primary"
                  >
                    {sec}
                  </li>
                ))}
                {quest.clues.map((clue, idx) => (
                  <li
                    key={`clue-${idx}-${clue}`}
                    className="rounded-lg border border-border-subtle bg-surface-canvas px-2.5 py-1.5 text-xs text-fg-secondary"
                  >
                    {clue}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Keep session-scoped extensionsSlot mounted cleanly; show heading when DM renders custom HUD */}
      {extensionsSlot !== undefined && (
        <div className={cn('mt-3 space-y-1.5', !hasHudSurfaces && 'hidden')}>
          {hasHudSurfaces && (
            <div className="text-[11px] font-semibold text-fg-secondary">
              {formatFluentMessage(l10n, 'dnd-a2ui-hud-heading')}
            </div>
          )}
          {extensionsSlot}
        </div>
      )}
    </aside>
  );
}
