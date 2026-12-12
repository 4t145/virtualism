import { isPlainObject } from '@virtualism/shared';
import {
  AIToolResultCard,
  Badge,
  formatFluentMessage,
  type MechanicCardRendererProps,
  useLocalization,
} from '@virtualism/web/client';
import { Dices, Shield, Swords } from 'lucide-react';

export const DND_ABILITY_CHECK_CARD_ID = 'dnd_ability_check' as const;
export const DND_ATTACK_ROLL_CARD_ID = 'dnd_attack_roll' as const;

function dndAbilityOutcomeMessageId(outcome: string): string {
  switch (outcome) {
    case 'critical_success':
      return 'dnd-card-ability-outcome-critical-success';
    case 'success':
      return 'dnd-card-outcome-success';
    case 'critical_failure':
      return 'dnd-card-ability-outcome-critical-failure';
    default:
      return 'dnd-card-outcome-failure';
  }
}

function dndAbilityMessageId(ability: string): string | undefined {
  switch (ability) {
    case 'str':
      return 'dnd-ability-str';
    case 'dex':
      return 'dnd-ability-dex';
    case 'con':
      return 'dnd-ability-con';
    case 'int':
      return 'dnd-ability-int';
    case 'wis':
      return 'dnd-ability-wis';
    case 'cha':
      return 'dnd-ability-cha';
    default:
      return undefined;
  }
}

function dndHitOutcomeBadgeProps(hitOutcome: string): {
  readonly messageId: string;
  readonly variant: 'accent' | 'success' | 'muted' | 'danger';
  readonly className?: string;
} {
  switch (hitOutcome) {
    case 'critical_hit':
      return {
        messageId: 'dnd-card-hit-critical',
        variant: 'accent',
        className: 'ring-1 ring-accent-primary/50 shadow-sm',
      };
    case 'hit':
      return {
        messageId: 'dnd-card-hit',
        variant: 'success',
      };
    case 'critical_miss':
      return {
        messageId: 'dnd-card-critical-miss',
        variant: 'danger',
      };
    default:
      return {
        messageId: 'dnd-card-miss',
        variant: 'muted',
      };
  }
}

function formatSignedNumber(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

function isSavingThrowSkill(skill: string | undefined): boolean {
  if (skill === undefined) {
    return false;
  }
  const lower = skill.toLowerCase();
  return skill.includes('豁免') || lower.includes('saving') || lower.includes('save');
}

export function DndAbilityCheckCard({ invocation, className }: MechanicCardRendererProps) {
  const { l10n } = useLocalization();
  const payload = isPlainObject(invocation.resultJson) ? invocation.resultJson : undefined;

  const ability = typeof payload?.['ability'] === 'string' ? payload['ability'] : undefined;
  const skill = typeof payload?.['skill'] === 'string' ? payload['skill'] : undefined;
  const mode = typeof payload?.['mode'] === 'string' ? payload['mode'] : 'normal';
  const d20Rolls = Array.isArray(payload?.['d20Rolls'])
    ? payload['d20Rolls'].filter((n): n is number => typeof n === 'number')
    : [];
  const keptD20 = typeof payload?.['keptD20'] === 'number' ? payload['keptD20'] : undefined;
  const abilityMod = typeof payload?.['abilityMod'] === 'number' ? payload['abilityMod'] : 0;
  const appliedProfBonus =
    typeof payload?.['appliedProfBonus'] === 'number' ? payload['appliedProfBonus'] : 0;
  const bonus = typeof payload?.['bonus'] === 'number' ? payload['bonus'] : 0;
  const total = typeof payload?.['total'] === 'number' ? payload['total'] : undefined;
  const dc = typeof payload?.['dc'] === 'number' ? payload['dc'] : undefined;
  const outcome = typeof payload?.['outcome'] === 'string' ? payload['outcome'] : undefined;

  const abilityMsgId = ability !== undefined ? dndAbilityMessageId(ability) : undefined;
  const abilityLabel =
    abilityMsgId !== undefined ? formatFluentMessage(l10n, abilityMsgId) : ability;
  const totalModifier = abilityMod + appliedProfBonus + bonus;
  const outcomeVariant =
    outcome === 'critical_success'
      ? 'accent'
      : outcome === 'success'
        ? 'success'
        : outcome === 'critical_failure' || outcome === 'failure'
          ? 'danger'
          : 'default';
  const IconComp = isSavingThrowSkill(skill) ? Shield : Dices;

  return (
    <div data-dnd5e-ui="true" className="w-full">
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'dnd-card-ability-title')}
        status={invocation.status}
        icon={<IconComp className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          total !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              {abilityLabel !== undefined && (
                <Badge variant="default">
                  {skill !== undefined
                    ? formatFluentMessage(l10n, 'dnd-card-ability-skill', {
                        ability: abilityLabel,
                        skill,
                      })
                    : abilityLabel}
                </Badge>
              )}
              {mode === 'advantage' && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'dnd-card-mode-advantage')}
                </Badge>
              )}
              {mode === 'disadvantage' && (
                <Badge variant="warning">
                  {formatFluentMessage(l10n, 'dnd-card-mode-disadvantage')}
                </Badge>
              )}
              <Badge variant="accent">
                {formatFluentMessage(l10n, 'dnd-card-total', { total })}
              </Badge>
              {dc !== undefined && (
                <Badge variant="muted">{formatFluentMessage(l10n, 'dnd-card-dc', { dc })}</Badge>
              )}
              {outcome !== undefined && (
                <Badge
                  variant={outcomeVariant}
                  {...(outcome === 'critical_success'
                    ? { className: 'ring-1 ring-accent-primary/50' }
                    : {})}
                >
                  {formatFluentMessage(l10n, dndAbilityOutcomeMessageId(outcome))}
                </Badge>
              )}
              {keptD20 !== undefined && (
                <span className="font-mono text-xs text-fg-muted">
                  {d20Rolls.length > 1
                    ? formatFluentMessage(l10n, 'dnd-card-ability-breakdown-multi', {
                        rolls: d20Rolls.join(', '),
                        keptD20,
                        modifier: formatSignedNumber(totalModifier),
                        total,
                      })
                    : formatFluentMessage(l10n, 'dnd-card-ability-breakdown', {
                        keptD20,
                        modifier: formatSignedNumber(totalModifier),
                        total,
                      })}
                </span>
              )}
            </div>
          ) : undefined
        }
        details={
          <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
            {invocation.resultText ?? invocation.argumentsRaw}
          </pre>
        }
      />
    </div>
  );
}

export function DndAttackRollCard({ invocation, className }: MechanicCardRendererProps) {
  const { l10n } = useLocalization();
  const payload = isPlainObject(invocation.resultJson) ? invocation.resultJson : undefined;

  const attacker = typeof payload?.['attacker'] === 'string' ? payload['attacker'] : undefined;
  const target = typeof payload?.['target'] === 'string' ? payload['target'] : undefined;
  const weapon =
    typeof payload?.['weaponOrSpell'] === 'string' ? payload['weaponOrSpell'] : undefined;
  const mode = typeof payload?.['mode'] === 'string' ? payload['mode'] : 'normal';
  const d20Rolls = Array.isArray(payload?.['d20Rolls'])
    ? payload['d20Rolls'].filter((n): n is number => typeof n === 'number')
    : [];
  const attackBonus = typeof payload?.['attackBonus'] === 'number' ? payload['attackBonus'] : 0;
  const toHitTotal =
    typeof payload?.['toHitTotal'] === 'number' ? payload['toHitTotal'] : undefined;
  const targetAc = typeof payload?.['targetAc'] === 'number' ? payload['targetAc'] : undefined;
  const hitOutcome =
    typeof payload?.['hitOutcome'] === 'string' ? payload['hitOutcome'] : undefined;
  const damageFormula =
    typeof payload?.['damageFormula'] === 'string' ? payload['damageFormula'] : '';
  const damageRolls = Array.isArray(payload?.['damageRolls'])
    ? payload['damageRolls'].filter((n): n is number => typeof n === 'number')
    : [];
  const damageTotal = typeof payload?.['damageTotal'] === 'number' ? payload['damageTotal'] : 0;
  const damageType =
    typeof payload?.['damageType'] === 'string' ? payload['damageType'] : undefined;
  const hitBadge = hitOutcome !== undefined ? dndHitOutcomeBadgeProps(hitOutcome) : undefined;

  return (
    <div data-dnd5e-ui="true" className="w-full">
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'dnd-card-attack-title')}
        status={invocation.status}
        icon={<Swords className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          toHitTotal !== undefined && targetAc !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              {attacker !== undefined && weapon !== undefined && (
                <Badge variant="default">
                  {target !== undefined
                    ? formatFluentMessage(l10n, 'dnd-card-attack-actor-vs-target', {
                        attacker,
                        weapon,
                        target,
                      })
                    : formatFluentMessage(l10n, 'dnd-card-attack-actor', {
                        attacker,
                        weapon,
                      })}
                </Badge>
              )}
              {mode === 'advantage' && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'dnd-card-mode-advantage')}
                </Badge>
              )}
              {mode === 'disadvantage' && (
                <Badge variant="warning">
                  {formatFluentMessage(l10n, 'dnd-card-mode-disadvantage')}
                </Badge>
              )}
              <Badge variant="muted">
                {formatFluentMessage(l10n, 'dnd-card-attack-to-hit', {
                  toHit: toHitTotal,
                  ac: targetAc,
                })}
              </Badge>
              {hitBadge !== undefined && (
                <Badge
                  variant={hitBadge.variant}
                  {...(hitBadge.className !== undefined ? { className: hitBadge.className } : {})}
                >
                  {formatFluentMessage(l10n, hitBadge.messageId)}
                </Badge>
              )}
              {damageTotal > 0 && (
                <Badge variant={hitOutcome === 'critical_hit' ? 'danger' : 'warning'}>
                  {damageType !== undefined
                    ? formatFluentMessage(l10n, 'dnd-card-damage-typed', {
                        damage: damageTotal,
                        damageType,
                      })
                    : formatFluentMessage(l10n, 'dnd-card-damage-plain', {
                        damage: damageTotal,
                      })}
                </Badge>
              )}
              {d20Rolls.length > 0 && (
                <span className="font-mono text-xs text-fg-muted">
                  {damageRolls.length > 0
                    ? formatFluentMessage(l10n, 'dnd-card-attack-breakdown-hit', {
                        rolls: d20Rolls.join(', '),
                        bonus: formatSignedNumber(attackBonus),
                        formula: damageFormula,
                        damageRolls: damageRolls.join(', '),
                      })
                    : formatFluentMessage(l10n, 'dnd-card-attack-breakdown-miss', {
                        rolls: d20Rolls.join(', '),
                        bonus: formatSignedNumber(attackBonus),
                      })}
                </span>
              )}
            </div>
          ) : undefined
        }
        details={
          <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
            {invocation.resultText ?? invocation.argumentsRaw}
          </pre>
        }
      />
    </div>
  );
}
