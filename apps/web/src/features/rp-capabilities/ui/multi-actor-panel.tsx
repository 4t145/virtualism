import { useLocalization } from '@fluent/react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { StudioCapabilityPanelProps } from '../../../shared/studio-extensions.ts';
import { Badge, Button } from '../../../shared/ui.ts';
import {
  buildMultiActorCapabilityConfig,
  MAX_MULTI_ACTOR_TURNS,
  MIN_MULTI_ACTOR_TURNS,
  readMultiActorMaxTurns,
} from '../model/capability-config.ts';

/**
 * Pluggable `multi-actor` secondary capability panel: configures `maxActorsPerTurn`.
 */
export function MultiActorCapabilityPanel({
  config,
  readOnly = false,
  onChangeConfig,
}: StudioCapabilityPanelProps) {
  const { l10n } = useLocalization();
  const maxActors = readMultiActorMaxTurns(config);

  if (readOnly) {
    return (
      <div data-capability-panel="multi-actor" className="text-xs">
        <Badge variant="accent">
          {formatFluentMessage(l10n, 'rp-multi-actor-readonly-badge', { max: maxActors })}
        </Badge>
      </div>
    );
  }

  return (
    <div
      data-capability-panel="multi-actor"
      className="flex flex-wrap items-center justify-between gap-2 text-xs"
    >
      <span className="text-[11px] text-fg-secondary">
        {formatFluentMessage(l10n, 'rp-multi-actor-max-label')}
      </span>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4].map((count) => (
          <Button
            key={count}
            variant={maxActors === count ? 'default' : 'outline'}
            size="sm"
            className="h-6 w-7 px-0 font-mono text-[11px]"
            aria-pressed={maxActors === count}
            onClick={() =>
              onChangeConfig(
                buildMultiActorCapabilityConfig(
                  config,
                  Math.min(MAX_MULTI_ACTOR_TURNS, Math.max(MIN_MULTI_ACTOR_TURNS, count)),
                ),
              )
            }
          >
            {count}
          </Button>
        ))}
      </div>
    </div>
  );
}
