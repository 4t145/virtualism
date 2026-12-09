import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type LayerId,
  type LayerProvenanceAction,
  type LayerProvenanceEntry,
} from '@virtualism/shared';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge } from '../../../shared/ui.ts';
import { resolveLayerDisplayTitle } from '../model/tree-diff.ts';

export interface ProvenanceBadgeProps {
  readonly entry: LayerProvenanceEntry | undefined;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
}

function actionMessageId(action: LayerProvenanceAction): string {
  switch (action) {
    case 'insert':
      return 'lanes-prov-action-insert';
    case 'replace':
      return 'lanes-prov-action-replace';
    case 'append':
      return 'lanes-prov-action-append';
    case 'prepend':
      return 'lanes-prov-action-prepend';
    case 'patch':
      return 'lanes-prov-action-patch';
    case 'remove':
      return 'lanes-prov-action-remove';
    default:
      return assertNever(action);
  }
}

function actionBadgeVariant(
  action: LayerProvenanceAction,
): 'muted' | 'accent' | 'warning' | 'danger' {
  switch (action) {
    case 'insert':
      return 'muted';
    case 'replace':
      return 'warning';
    case 'append':
    case 'prepend':
    case 'patch':
      return 'accent';
    case 'remove':
      return 'danger';
    default:
      return assertNever(action);
  }
}

export function ProvenanceBadge({ entry, layerTitles }: ProvenanceBadgeProps) {
  const { l10n } = useLocalization();
  if (entry === undefined) {
    return null;
  }

  const lastStep = entry.steps[entry.steps.length - 1];
  const lastAction: LayerProvenanceAction = lastStep?.action ?? 'insert';
  const actionLabel = formatFluentMessage(l10n, actionMessageId(lastAction));
  const isOverridden = entry.originLayerId !== entry.winningLayerId;

  const originTitle = resolveLayerDisplayTitle(entry.originLayerId, layerTitles);
  const winnerTitle = resolveLayerDisplayTitle(entry.winningLayerId, layerTitles);

  const lineageText = isOverridden ? `${originTitle} → ${winnerTitle}` : winnerTitle;

  const tooltip = formatFluentMessage(l10n, 'lanes-prov-tooltip', {
    origin: originTitle,
    winner: winnerTitle,
    action: actionLabel,
    steps: entry.steps.length,
  });

  return (
    <span
      title={tooltip}
      data-provenance-key={entry.key}
      data-provenance-winner={entry.winningLayerId}
      className="inline-flex flex-wrap items-center gap-1"
    >
      <Badge variant={actionBadgeVariant(lastAction)} className="text-[11px]">
        {lineageText}
      </Badge>
      <Badge variant="muted" className="text-[11px]">
        {actionLabel}
      </Badge>
    </span>
  );
}
