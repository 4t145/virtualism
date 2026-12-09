import { useLocalization } from '@fluent/react';
import { isPlainObject } from '@virtualism/shared';
import { BookMarked, Dices, Eye, LayoutGrid, Sparkles } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { MechanicCardInvocationView } from '../../../shared/story-ui.ts';
import {
  AIToolResultCard,
  type AIToolStatus,
  Badge,
  useOptionalTavernStoryUI,
} from '../../../shared/ui.ts';

export type MechanicToolViewModel = MechanicCardInvocationView & {
  readonly status: AIToolStatus;
};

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
  const { service: storyUI } = useOptionalTavernStoryUI();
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

  if (invocation.name === 'resolve_mechanic') {
    const CustomMechanicCard = storyUI?.resolveMechanicCard(mechanicId);
    if (CustomMechanicCard !== undefined) {
      return (
        <CustomMechanicCard
          invocation={invocation}
          {...(className !== undefined ? { className } : {})}
        />
      );
    }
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
