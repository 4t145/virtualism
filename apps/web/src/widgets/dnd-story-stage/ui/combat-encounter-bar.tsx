import { useLocalization } from '@fluent/react';
import { Compass, Crosshair, Dices, MapPin, ScrollText, Shield, Swords } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn, Progress } from '../../../shared/ui.ts';
import type { DndCombatView, DndEnemyView, DndLatestRollView } from '../model/dnd-projection.ts';

export interface CombatEncounterBarProps {
  readonly combat: DndCombatView;
  readonly questStage: string;
  readonly latestRoll?: DndLatestRollView;
  readonly selectedEnemyId: string | undefined;
  readonly heroSheetOpen: boolean;
  readonly hasHighlights: boolean;
  readonly disabled: boolean;
  readonly onToggleHeroSheet: () => void;
  readonly onSelectEnemy: (enemy: DndEnemyView) => void;
  readonly onStrikeEnemy: (enemy: DndEnemyView) => void;
  readonly onClearHighlights: () => void;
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

export function CombatEncounterBar({
  combat,
  questStage,
  latestRoll,
  selectedEnemyId,
  heroSheetOpen,
  hasHighlights,
  disabled,
  onToggleHeroSheet,
  onSelectEnemy,
  onStrikeEnemy,
  onClearHighlights,
}: CombatEncounterBarProps) {
  const { l10n } = useLocalization();

  return (
    <div
      data-dnd-encounter-bar="true"
      className={cn(
        'shrink-0 border-b px-4 py-2 transition-colors',
        combat.active
          ? 'border-status-danger/40 bg-status-danger/10'
          : 'border-border-subtle bg-surface-panel/90',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={heroSheetOpen ? 'secondary' : 'outline'}
            size="sm"
            data-dnd-toggle-hero-sheet="true"
            aria-pressed={heroSheetOpen}
            aria-label={formatFluentAttribute(l10n, 'dnd-stage-toggle-sheet', 'aria-label')}
            title={formatFluentAttribute(l10n, 'dnd-stage-toggle-sheet', 'title')}
            onClick={onToggleHeroSheet}
          >
            <Shield className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-stage-sheet-btn')}</span>
          </Button>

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

          <div className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-canvas px-2.5 py-1 text-xs">
            <MapPin className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span className="text-fg-muted">
              {formatFluentMessage(l10n, 'dnd-stage-zone-label')}
            </span>
            <span className="font-semibold text-fg-primary">{combat.zone}</span>
          </div>

          {questStage !== combat.zone && (
            <div className="hidden items-center gap-1.5 rounded-md border border-border-subtle bg-surface-canvas px-2.5 py-1 text-xs sm:inline-flex">
              <ScrollText className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
              <span className="text-fg-muted">
                {formatFluentMessage(l10n, 'dnd-stage-quest-label')}
              </span>
              <span className="font-medium text-fg-secondary">{questStage}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {latestRoll !== undefined && (
            <div
              data-dnd-latest-roll="true"
              className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-accent-primary/40 bg-surface-canvas px-2.5 py-1 text-xs shadow-xs"
            >
              <Dices className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span className="font-mono font-bold text-accent-primary">
                {formatFluentMessage(l10n, 'dnd-roll-d20-chip', { d20: latestRoll.keptD20 })}
              </span>
              <span className="text-fg-secondary">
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
              {latestRoll.kind === 'ability' && latestRoll.dc !== undefined && (
                <span className="font-mono text-fg-muted">
                  {formatFluentMessage(l10n, 'dnd-roll-ability-dc', { dc: latestRoll.dc })}
                </span>
              )}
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

          {hasHighlights && (
            <Button variant="ghost" size="sm" onClick={onClearHighlights}>
              {formatFluentMessage(l10n, 'dnd-stage-clear-highlights')}
            </Button>
          )}
        </div>
      </div>

      {combat.enemies.length > 0 && (
        <div className="mt-2.5 space-y-1.5" data-dnd-enemy-deck="true">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-fg-secondary">
            <Crosshair className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-enemy-deck-label')}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {combat.enemies.map((enemy) => {
              const isLocked = enemy.id === selectedEnemyId;
              return (
                <div
                  key={enemy.id}
                  data-dnd-enemy-card={enemy.id}
                  className={cn(
                    'flex items-center justify-between gap-2.5 rounded-xl border p-2.5 transition-all',
                    isLocked
                      ? 'border-status-danger bg-surface-elevated ring-1 ring-status-danger/50'
                      : 'border-border-subtle bg-surface-canvas hover:border-border-strong',
                  )}
                >
                  <button
                    type="button"
                    data-dnd-enemy-select={enemy.id}
                    onClick={() => onSelectEnemy(enemy)}
                    className="min-w-0 flex-1 space-y-1.5 text-left cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-fg-primary">
                        {enemy.name}
                      </span>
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
        </div>
      )}
    </div>
  );
}
