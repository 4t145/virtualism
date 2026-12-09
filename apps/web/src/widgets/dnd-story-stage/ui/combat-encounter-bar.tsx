import { useLocalization } from '@fluent/react';
import { Compass, Dices, MapPin, ScrollText, Shield, Swords } from 'lucide-react';
import type { CSSProperties } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import { Badge, Button, cn, Progress } from '../../../shared/ui.ts';
import type {
  DndCombatView,
  DndCompanionView,
  DndEnemyView,
  DndLatestRollView,
  DndQuestView,
} from '../model/dnd-projection.ts';

interface ActorHueStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

export interface CombatEncounterBarProps {
  readonly combat: DndCombatView;
  readonly quest: DndQuestView;
  readonly companions: readonly DndCompanionView[];
  readonly latestRoll?: DndLatestRollView;
  readonly selectedEnemyId: string | undefined;
  readonly hasHighlights: boolean;
  readonly disabled: boolean;
  readonly onOpenHeroSheet: () => void;
  readonly onOpenBacklog: () => void;
  readonly onSelectEnemy: (enemy: DndEnemyView) => void;
  readonly onStrikeEnemy: (enemy: DndEnemyView) => void;
  readonly onClearHighlights: () => void;
}

function resolveCompanionPortrait(companion: DndCompanionView): string | undefined {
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

function renderRollOutcomeBadge(
  l10n: ReturnType<typeof useLocalization>['l10n'],
  roll: DndLatestRollView,
) {
  if (roll.kind === 'attack') {
    switch (roll.hitOutcome) {
      case 'critical_hit':
        return (
          <Badge variant="accent">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-hit')}</Badge>
        );
      case 'hit':
        return <Badge variant="success">{formatFluentMessage(l10n, 'dnd-roll-outcome-hit')}</Badge>;
      case 'critical_miss':
        return (
          <Badge variant="danger">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-miss')}</Badge>
        );
      default:
        return <Badge variant="muted">{formatFluentMessage(l10n, 'dnd-roll-outcome-miss')}</Badge>;
    }
  }
  switch (roll.outcome) {
    case 'critical_success':
      return (
        <Badge variant="accent">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-success')}</Badge>
      );
    case 'success':
      return (
        <Badge variant="success">{formatFluentMessage(l10n, 'dnd-roll-outcome-success')}</Badge>
      );
    case 'critical_failure':
      return (
        <Badge variant="danger">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-fail')}</Badge>
      );
    case 'failure':
      return <Badge variant="danger">{formatFluentMessage(l10n, 'dnd-roll-outcome-fail')}</Badge>;
    default:
      return null;
  }
}

/**
 * Top Floating RPG HUD & Enemy Target Stage.
 * Renders party companion portrait plaque on top-left, dungeon zone & latest D20 roll trophy
 * in top-center, Character Sheet / Chronicle Backlog modal buttons on top-right, and floating
 * interactive enemy target lock cards hovering above the center narrative window during combat.
 */
export function CombatEncounterBar({
  combat,
  quest,
  companions,
  latestRoll,
  selectedEnemyId,
  hasHighlights,
  disabled,
  onOpenHeroSheet,
  onOpenBacklog,
  onSelectEnemy,
  onStrikeEnemy,
  onClearHighlights,
}: CombatEncounterBarProps) {
  const { l10n } = useLocalization();

  return (
    <div data-dnd-top-hud="true" className="shrink-0 space-y-2 px-4 pt-3 pb-1">
      {/* Top Floating Game HUD Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Top-Left: Party Companion Portrait Plaques */}
        <div className="flex flex-wrap items-center gap-2">
          {companions.map((comp) => {
            const avatarUrl = resolveCompanionPortrait(comp);
            const hueStyle: ActorHueStyle | undefined =
              comp.character.presentation.accentHue !== undefined
                ? { '--vt-actor-hue': String(comp.character.presentation.accentHue) }
                : undefined;
            const initial = comp.character.name.trim().slice(0, 1).toUpperCase() || '?';

            return (
              <div
                key={comp.character.id}
                style={hueStyle}
                data-dnd-hud-companion={comp.character.id}
                className="flex items-center gap-2 rounded-2xl border border-border-strong bg-surface-panel/90 px-2.5 py-1.5 shadow-sm backdrop-blur-md"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-actor-accent bg-surface-canvas text-xs font-bold text-fg-primary">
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
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-fg-primary">
                      {comp.character.name}
                    </span>
                    {comp.latestEmotion !== undefined && (
                      <Badge variant="muted" className="text-[10px]">
                        {comp.latestEmotion}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-fg-secondary">
                    <span className="font-mono">
                      {formatFluentMessage(l10n, 'dnd-companion-trust-short', {
                        trust: quest.companionTrust,
                      })}
                    </span>
                    {quest.elvenOathUnlocked && (
                      <Badge variant="accent" className="px-1.5 py-0 text-[9px]">
                        {formatFluentMessage(l10n, 'dnd-companion-oath-unlocked')}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Top-Center: Stance, Location & Latest D20 Roll Trophy */}
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-border-strong bg-surface-panel/90 px-3 py-1.5 shadow-sm backdrop-blur-md">
          {combat.active ? (
            <Badge variant="danger" className="gap-1 px-2.5 py-0.5 font-semibold">
              <Swords className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'dnd-stage-stance-combat', { round: combat.round })}
              </span>
            </Badge>
          ) : (
            <Badge variant="success" className="gap-1 px-2.5 py-0.5">
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-stage-stance-explore')}</span>
            </Badge>
          )}

          <div className="inline-flex items-center gap-1.5 text-xs">
            <MapPin className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span className="font-bold text-fg-primary">{combat.zone}</span>
          </div>

          {quest.stage !== combat.zone && (
            <div className="hidden items-center gap-1 border-l border-border-subtle pl-2 text-xs sm:inline-flex">
              <ScrollText className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
              <span className="text-fg-secondary">{quest.stage}</span>
            </div>
          )}

          {latestRoll !== undefined && (
            <div
              data-dnd-latest-roll="true"
              className="inline-flex flex-wrap items-center gap-1.5 border-l border-border-subtle pl-2 text-xs"
            >
              <Dices className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span className="font-mono font-bold text-accent-primary">
                {formatFluentMessage(l10n, 'dnd-roll-d20-chip', { d20: latestRoll.keptD20 })}
              </span>
              <span className="hidden text-fg-secondary md:inline">
                {latestRoll.kind === 'attack'
                  ? formatFluentMessage(l10n, 'dnd-roll-attack-summary', {
                      weapon:
                        latestRoll.weaponOrSpell ??
                        formatFluentMessage(l10n, 'dnd-act-weapon-default'),
                      toHit: latestRoll.toHitTotal,
                      ac: latestRoll.targetAc,
                    })
                  : formatFluentMessage(l10n, 'dnd-roll-ability-summary', {
                      label:
                        latestRoll.skill ??
                        (latestRoll.ability !== undefined
                          ? formatFluentMessage(l10n, `dnd-ability-${latestRoll.ability}`)
                          : '—'),
                      total: latestRoll.total,
                    })}
              </span>
              {renderRollOutcomeBadge(l10n, latestRoll)}
              {latestRoll.kind === 'attack' && latestRoll.damageTotal > 0 && (
                <Badge variant="warning">
                  {formatFluentMessage(l10n, 'dnd-roll-attack-damage', {
                    damage: latestRoll.damageTotal,
                  })}
                </Badge>
              )}
            </div>
          )}
        </div>

        {/* Top-Right: Game System HUD Modal Triggers */}
        <div className="flex flex-wrap items-center gap-1.5">
          {hasHighlights && (
            <Button variant="ghost" size="sm" onClick={onClearHighlights}>
              {formatFluentMessage(l10n, 'dnd-stage-clear-highlights')}
            </Button>
          )}

          <Button
            variant="secondary"
            size="sm"
            data-dnd-open-sheet-modal="true"
            aria-label={formatFluentAttribute(l10n, 'dnd-hud-open-sheet-aria', 'aria-label')}
            title={formatFluentAttribute(l10n, 'dnd-hud-open-sheet-aria', 'title')}
            onClick={onOpenHeroSheet}
          >
            <Shield className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-hud-open-sheet')}</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            data-dnd-open-backlog-modal="true"
            aria-label={formatFluentAttribute(l10n, 'dnd-hud-open-backlog-aria', 'aria-label')}
            title={formatFluentAttribute(l10n, 'dnd-hud-open-backlog-aria', 'title')}
            onClick={onOpenBacklog}
          >
            <ScrollText className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-hud-open-backlog')}</span>
          </Button>
        </div>
      </div>

      {/* Floating Enemy Encounter Plates Above Center Narrative Box */}
      {combat.enemies.length > 0 && (
        <div
          data-dnd-enemy-deck="true"
          className="mx-auto flex w-full max-w-4xl flex-wrap items-stretch justify-center gap-2.5"
        >
          {combat.enemies.map((enemy) => {
            const isLocked = enemy.id === selectedEnemyId;
            return (
              <div
                key={enemy.id}
                data-dnd-enemy-card={enemy.id}
                className={cn(
                  'flex min-w-60 max-w-sm flex-1 items-center justify-between gap-2.5 rounded-xl border-2 px-3 py-2 shadow-md backdrop-blur-md transition-all',
                  isLocked
                    ? 'border-status-danger bg-surface-elevated/95 ring-1 ring-status-danger/50'
                    : 'border-border-strong bg-surface-panel/90 hover:border-accent-primary/60',
                )}
              >
                <button
                  type="button"
                  data-dnd-enemy-select={enemy.id}
                  onClick={() => onSelectEnemy(enemy)}
                  className="min-w-0 flex-1 space-y-1 text-left cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-fg-primary">{enemy.name}</span>
                    <Badge variant="muted" className="font-mono text-[10px]">
                      {formatFluentMessage(l10n, 'dnd-enemy-ac-badge', { ac: enemy.ac })}
                    </Badge>
                    {isLocked && (
                      <Badge variant="danger" className="text-[10px]">
                        {formatFluentMessage(l10n, 'dnd-enemy-locked-badge')}
                      </Badge>
                    )}
                    {enemy.hpDelta !== undefined && (
                      <Badge variant={enemy.hpDelta >= 0 ? 'success' : 'danger'}>
                        {enemy.hpDelta > 0 ? `+${enemy.hpDelta}` : String(enemy.hpDelta)}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Progress value={enemy.hp} max={enemy.maxHp} className="flex-1" />
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-fg-secondary">
                      {formatFluentMessage(l10n, 'dnd-enemy-hp-text', {
                        hp: enemy.hp,
                        maxHp: enemy.maxHp,
                      })}
                    </span>
                  </div>
                  {enemy.note !== undefined && (
                    <p className="truncate text-[11px] text-fg-muted">{enemy.note}</p>
                  )}
                </button>

                <Button
                  variant={isLocked ? 'default' : 'secondary'}
                  size="sm"
                  disabled={disabled}
                  aria-label={formatFluentAttribute(l10n, 'dnd-enemy-strike-aria', 'aria-label', {
                    name: enemy.name,
                  })}
                  title={formatFluentAttribute(l10n, 'dnd-enemy-strike-aria', 'title', {
                    name: enemy.name,
                  })}
                  onClick={() => {
                    onSelectEnemy(enemy);
                    onStrikeEnemy(enemy);
                  }}
                >
                  <Swords className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'dnd-enemy-strike-btn')}</span>
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
