import { useLocalization } from '@fluent/react';
import { isPlainObject } from '@virtualism/shared';
import { BookMarked, Dices, Eye, LayoutGrid, Shield, Sparkles, Swords } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { AIToolResultCard, type AIToolStatus, Badge } from '../../../shared/ui.ts';

export interface MechanicToolViewModel {
  readonly callId: string;
  readonly name: string;
  readonly argumentsRaw: string;
  readonly status: AIToolStatus;
  readonly resultText?: string;
  readonly resultJson?: unknown;
  readonly errorReason?: string;
}

export interface MechanicRollCardProps {
  readonly invocation: MechanicToolViewModel;
  readonly className?: string;
}

function readMechanicId(invocation: MechanicToolViewModel): string | undefined {
  if (
    isPlainObject(invocation.resultJson) &&
    typeof invocation.resultJson['mechanicId'] === 'string'
  ) {
    return invocation.resultJson['mechanicId'];
  }
  try {
    const parsedArgs: unknown = JSON.parse(invocation.argumentsRaw);
    if (isPlainObject(parsedArgs) && typeof parsedArgs['mechanicId'] === 'string') {
      return parsedArgs['mechanicId'];
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function outcomeMessageId(outcome: string): string {
  switch (outcome) {
    case 'critical_success':
      return 'mechanic-dice-outcome-critical-success';
    case 'success':
      return 'mechanic-dice-outcome-success';
    case 'critical_failure':
      return 'mechanic-dice-outcome-critical-failure';
    default:
      return 'mechanic-dice-outcome-failure';
  }
}

function dndAbilityOutcomeMessageId(outcome: string): string {
  switch (outcome) {
    case 'critical_success':
      return 'mechanic-dnd-ability-outcome-critical-success';
    case 'success':
      return 'mechanic-dice-outcome-success';
    case 'critical_failure':
      return 'mechanic-dnd-ability-outcome-critical-failure';
    default:
      return 'mechanic-dice-outcome-failure';
  }
}

function dndAbilityMessageId(ability: string): string | undefined {
  switch (ability) {
    case 'str':
      return 'mechanic-dnd-ability-str';
    case 'dex':
      return 'mechanic-dnd-ability-dex';
    case 'con':
      return 'mechanic-dnd-ability-con';
    case 'int':
      return 'mechanic-dnd-ability-int';
    case 'wis':
      return 'mechanic-dnd-ability-wis';
    case 'cha':
      return 'mechanic-dnd-ability-cha';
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
        messageId: 'mechanic-dnd-hit-critical',
        variant: 'accent',
        className: 'ring-1 ring-accent-primary/50 shadow-sm',
      };
    case 'hit':
      return {
        messageId: 'mechanic-dnd-hit',
        variant: 'success',
      };
    case 'critical_miss':
      return {
        messageId: 'mechanic-dnd-critical-miss',
        variant: 'danger',
      };
    default:
      return {
        messageId: 'mechanic-dnd-miss',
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

function extractA2UISurfaceIds(argumentsRaw: string): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(argumentsRaw);
    if (!isPlainObject(parsed) || !Array.isArray(parsed['a2ui'])) {
      return [];
    }
    const surfaceSet = new Set<string>();
    for (const item of parsed['a2ui']) {
      if (isPlainObject(item) && typeof item['surfaceId'] === 'string') {
        surfaceSet.add(item['surfaceId']);
      }
    }
    return [...surfaceSet];
  } catch {
    return [];
  }
}

export function MechanicRollCard({ invocation, className }: MechanicRollCardProps) {
  const { l10n } = useLocalization();
  const payload = isPlainObject(invocation.resultJson) ? invocation.resultJson : undefined;

  if (invocation.name === 'render_a2ui') {
    const notes = Array.isArray(payload?.['notes'])
      ? payload['notes'].filter((item): item is string => typeof item === 'string')
      : [];
    const surfaceIds = extractA2UISurfaceIds(invocation.argumentsRaw);
    const summaryText =
      surfaceIds.length > 0
        ? formatFluentMessage(l10n, 'mechanic-a2ui-rendered-surfaces', {
            surfaces: surfaceIds.join(', '),
          })
        : formatFluentMessage(l10n, 'mechanic-a2ui-rendered');

    return (
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-a2ui-title')}
        status={invocation.status}
        icon={<LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          <div className="flex flex-wrap items-center gap-2 text-fg-secondary">
            <span>{summaryText}</span>
            {notes.length > 0 && (
              <Badge variant="warning">
                {formatFluentMessage(l10n, 'mechanic-commit-notes', { notes: notes.join(', ') })}
              </Badge>
            )}
          </div>
        }
        details={
          <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
            {invocation.argumentsRaw || invocation.resultText || '{}'}
          </pre>
        }
      />
    );
  }

  if (invocation.name === 'commit_turn_effects') {
    const notes = Array.isArray(payload?.['notes'])
      ? payload['notes'].filter((item): item is string => typeof item === 'string')
      : [];

    return (
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-commit-title')}
        status={invocation.status}
        icon={<Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          <div className="flex flex-wrap items-center gap-2 text-fg-secondary">
            <span>{formatFluentMessage(l10n, 'mechanic-commit-applied')}</span>
            {notes.length > 0 && (
              <Badge variant="warning">
                {formatFluentMessage(l10n, 'mechanic-commit-notes', { notes: notes.join(', ') })}
              </Badge>
            )}
          </div>
        }
        details={
          <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
            {invocation.argumentsRaw || invocation.resultText || '{}'}
          </pre>
        }
      />
    );
  }

  const mechanicId = readMechanicId(invocation) ?? invocation.name;

  if (mechanicId === 'dnd_ability_check') {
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
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-dnd-ability-title')}
        status={invocation.status}
        icon={<IconComp className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          total !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              {abilityLabel !== undefined && (
                <Badge variant="default">
                  {skill !== undefined
                    ? formatFluentMessage(l10n, 'mechanic-dnd-ability-skill', {
                        ability: abilityLabel,
                        skill,
                      })
                    : abilityLabel}
                </Badge>
              )}
              {mode === 'advantage' && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'mechanic-dnd-mode-advantage')}
                </Badge>
              )}
              {mode === 'disadvantage' && (
                <Badge variant="warning">
                  {formatFluentMessage(l10n, 'mechanic-dnd-mode-disadvantage')}
                </Badge>
              )}
              <Badge variant="accent">
                {formatFluentMessage(l10n, 'mechanic-dice-total', { total })}
              </Badge>
              {dc !== undefined && (
                <Badge variant="muted">
                  {formatFluentMessage(l10n, 'mechanic-dice-dc', { dc })}
                </Badge>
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
                    ? formatFluentMessage(l10n, 'mechanic-dnd-ability-breakdown-multi', {
                        rolls: d20Rolls.join(', '),
                        keptD20,
                        modifier: formatSignedNumber(totalModifier),
                        total,
                      })
                    : formatFluentMessage(l10n, 'mechanic-dnd-ability-breakdown', {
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
    );
  }

  if (mechanicId === 'dnd_attack_roll') {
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
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-dnd-attack-title')}
        status={invocation.status}
        icon={<Swords className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          toHitTotal !== undefined && targetAc !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              {attacker !== undefined && weapon !== undefined && (
                <Badge variant="default">
                  {target !== undefined
                    ? formatFluentMessage(l10n, 'mechanic-dnd-attack-actor-vs-target', {
                        attacker,
                        weapon,
                        target,
                      })
                    : formatFluentMessage(l10n, 'mechanic-dnd-attack-actor', {
                        attacker,
                        weapon,
                      })}
                </Badge>
              )}
              {mode === 'advantage' && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'mechanic-dnd-mode-advantage')}
                </Badge>
              )}
              {mode === 'disadvantage' && (
                <Badge variant="warning">
                  {formatFluentMessage(l10n, 'mechanic-dnd-mode-disadvantage')}
                </Badge>
              )}
              <Badge variant="muted">
                {formatFluentMessage(l10n, 'mechanic-dnd-attack-to-hit', {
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
                    ? formatFluentMessage(l10n, 'mechanic-dnd-damage-typed', {
                        damage: damageTotal,
                        damageType,
                      })
                    : formatFluentMessage(l10n, 'mechanic-dnd-damage-plain', {
                        damage: damageTotal,
                      })}
                </Badge>
              )}
              {d20Rolls.length > 0 && (
                <span className="font-mono text-xs text-fg-muted">
                  {damageRolls.length > 0
                    ? formatFluentMessage(l10n, 'mechanic-dnd-attack-breakdown-hit', {
                        rolls: d20Rolls.join(', '),
                        bonus: formatSignedNumber(attackBonus),
                        formula: damageFormula,
                        damageRolls: damageRolls.join(', '),
                      })
                    : formatFluentMessage(l10n, 'mechanic-dnd-attack-breakdown-miss', {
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
    );
  }

  if (mechanicId === 'dice_check') {
    const rolls = Array.isArray(payload?.['rolls'])
      ? payload['rolls'].filter((n): n is number => typeof n === 'number')
      : [];
    const total = typeof payload?.['total'] === 'number' ? payload['total'] : undefined;
    const dc = typeof payload?.['dc'] === 'number' ? payload['dc'] : undefined;
    const outcome = typeof payload?.['outcome'] === 'string' ? payload['outcome'] : undefined;
    const outcomeVariant =
      outcome === 'critical_success' || outcome === 'success'
        ? 'success'
        : outcome === 'critical_failure' || outcome === 'failure'
          ? 'danger'
          : 'default';

    return (
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-dice-title')}
        status={invocation.status}
        icon={<Dices className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          total !== undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent">
                {formatFluentMessage(l10n, 'mechanic-dice-total', { total })}
              </Badge>
              {dc !== undefined && (
                <Badge variant="muted">
                  {formatFluentMessage(l10n, 'mechanic-dice-dc', { dc })}
                </Badge>
              )}
              {outcome !== undefined && (
                <Badge variant={outcomeVariant}>
                  {formatFluentMessage(l10n, outcomeMessageId(outcome))}
                </Badge>
              )}
              {rolls.length > 0 && (
                <span className="font-mono text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'mechanic-dice-rolls', { rolls: rolls.join(', ') })}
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
    );
  }

  if (mechanicId === 'reveal_secret') {
    const unlocked = payload?.['unlocked'] === true;
    const secretPath = typeof payload?.['secretPath'] === 'string' ? payload['secretPath'] : '';
    return (
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-secret-title')}
        status={invocation.status}
        icon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          <Badge variant={unlocked ? 'success' : 'muted'}>
            {formatFluentMessage(
              l10n,
              unlocked ? 'mechanic-secret-unlocked' : 'mechanic-secret-locked',
              { path: secretPath },
            )}
          </Badge>
        }
        details={
          <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
            {invocation.resultText ?? invocation.argumentsRaw}
          </pre>
        }
      />
    );
  }

  if (mechanicId === 'recall_memory') {
    const matches = Array.isArray(payload?.['matches']) ? payload['matches'] : [];
    return (
      <AIToolResultCard
        title={formatFluentMessage(l10n, 'mechanic-card-memory-title')}
        status={invocation.status}
        icon={<BookMarked className="h-3.5 w-3.5" aria-hidden="true" />}
        {...(className !== undefined ? { className } : {})}
        summary={
          <span className="text-fg-secondary">
            {formatFluentMessage(l10n, 'mechanic-memory-matches', { count: matches.length })}
          </span>
        }
        details={
          <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
            {invocation.resultText ?? invocation.argumentsRaw}
          </pre>
        }
      />
    );
  }

  return (
    <AIToolResultCard
      title={formatFluentMessage(l10n, 'mechanic-card-generic-title', { mechanicId })}
      status={invocation.status}
      {...(className !== undefined ? { className } : {})}
      details={
        <pre className="overflow-x-auto font-mono text-xs text-fg-muted">
          {invocation.resultText ?? invocation.argumentsRaw}
        </pre>
      }
    />
  );
}
