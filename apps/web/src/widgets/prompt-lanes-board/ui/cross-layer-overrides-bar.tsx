import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type LayerId,
  type LayerProvenanceAction,
} from '@virtualism/shared';
import { ArrowUpRight, CheckCircle2, GitMerge } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { cn } from '../../../shared/ui.ts';
import type {
  CrossLayerOverrideItem,
  OverrideDiffSummary,
  StudioPrimitiveKey,
} from '../model/geometric-matrix.ts';
import { resolveLayerDisplayTitle } from '../model/tree-diff.ts';

export interface CrossLayerOverridesBarProps {
  readonly overrides: readonly CrossLayerOverrideItem[];
  readonly linearizedLayerCount: number;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onSelectOverride: (item: CrossLayerOverrideItem) => void;
}

function categoryMessageId(primitive: StudioPrimitiveKey): string {
  switch (primitive) {
    case 'sections':
      return 'lanes-overrides-category-sections';
    case 'triggers':
      return 'lanes-overrides-category-triggers';
    case 'state':
      return 'lanes-overrides-category-state';
    case 'cast':
      return 'lanes-overrides-category-cast';
    case 'advanced':
      return 'lanes-overrides-category-advanced';
    default:
      return assertNever(primitive);
  }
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

function capabilityShortLabelId(capabilityKey: string): string | undefined {
  switch (capabilityKey) {
    case BUILTIN_CAPABILITY_IDS.dramaXml:
      return 'lanes-overrides-cap-drama-xml';
    case BUILTIN_CAPABILITY_IDS.mechanics:
      return 'lanes-overrides-cap-mechanics';
    case BUILTIN_CAPABILITY_IDS.a2ui:
      return 'lanes-overrides-cap-a2ui';
    case BUILTIN_CAPABILITY_IDS.multiActor:
      return 'lanes-overrides-cap-multi-actor';
    case BUILTIN_CAPABILITY_IDS.cast:
      return 'lanes-overrides-cap-cast';
    case BUILTIN_CAPABILITY_IDS.openings:
      return 'lanes-overrides-cap-openings';
    default:
      return undefined;
  }
}

function resolveItemDisplayLabel(
  l10n: ReactLocalization,
  item: Readonly<CrossLayerOverrideItem>,
): string {
  if (item.itemTitle !== undefined) {
    return item.itemTitle;
  }
  if (item.primitive === 'cast' || item.primitive === 'advanced') {
    const labelId = capabilityShortLabelId(item.key);
    if (labelId !== undefined) {
      return formatFluentMessage(l10n, labelId);
    }
  }
  return item.key;
}

function formatDiffSummaryLabel(
  l10n: ReactLocalization,
  summary: Readonly<OverrideDiffSummary>,
): string {
  const joinedPaths =
    summary.samplePaths.join(', ') + (summary.totalPaths > summary.samplePaths.length ? '…' : '');

  if (summary.added > 0 && summary.replaced === 0 && summary.removed === 0) {
    return summary.added === 1
      ? formatFluentMessage(l10n, 'lanes-overrides-summary-added-one', { paths: joinedPaths })
      : formatFluentMessage(l10n, 'lanes-overrides-summary-added', {
          count: summary.added,
          paths: joinedPaths,
        });
  }
  if (summary.replaced > 0 && summary.added === 0 && summary.removed === 0) {
    return formatFluentMessage(l10n, 'lanes-overrides-summary-replaced', {
      count: summary.replaced,
      paths: joinedPaths,
    });
  }
  if (summary.removed > 0 && summary.added === 0 && summary.replaced === 0) {
    return formatFluentMessage(l10n, 'lanes-overrides-summary-removed', {
      count: summary.removed,
      paths: joinedPaths,
    });
  }

  const parts: string[] = [];
  if (summary.added > 0) {
    parts.push(formatFluentMessage(l10n, 'lanes-diff-branch-added', { count: summary.added }));
  }
  if (summary.replaced > 0) {
    parts.push(
      formatFluentMessage(l10n, 'lanes-diff-branch-replaced', { count: summary.replaced }),
    );
  }
  if (summary.removed > 0) {
    parts.push(formatFluentMessage(l10n, 'lanes-diff-branch-removed', { count: summary.removed }));
  }
  return formatFluentMessage(l10n, 'lanes-overrides-summary-mixed', {
    parts: parts.join(' · '),
    paths: joinedPaths,
  });
}

function pillToneClass(action: LayerProvenanceAction): string {
  switch (action) {
    case 'remove':
      return 'border-status-danger/40 bg-status-danger/10 text-status-danger hover:bg-status-danger/15';
    case 'replace':
      return 'border-status-warning/40 bg-status-warning/10 text-fg-primary hover:bg-status-warning/15';
    case 'append':
    case 'prepend':
    case 'patch':
      return 'border-accent-primary/35 bg-accent-primary/10 text-fg-primary hover:bg-accent-primary/15';
    case 'insert':
      return 'border-border-subtle bg-surface-canvas text-fg-primary hover:border-border-strong';
    default:
      return assertNever(action);
  }
}

export function CrossLayerOverridesBar({
  overrides,
  linearizedLayerCount,
  layerTitles,
  onSelectOverride,
}: CrossLayerOverridesBarProps) {
  const { l10n } = useLocalization();

  if (linearizedLayerCount <= 1 && overrides.length === 0) {
    return null;
  }

  if (overrides.length === 0) {
    return (
      <div
        data-cross-layer-overrides="clean"
        className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-panel px-3 py-2 text-xs text-fg-secondary"
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-status-success" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'lanes-overrides-clean')}</span>
      </div>
    );
  }

  return (
    <section
      data-cross-layer-overrides="active"
      aria-label={formatFluentMessage(l10n, 'lanes-overrides-heading', {
        count: overrides.length,
      })}
      className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-panel px-3.5 py-2.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
        <GitMerge className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
        <span>
          {formatFluentMessage(l10n, 'lanes-overrides-heading', {
            count: overrides.length,
          })}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {overrides.map((item) => {
          const category = formatFluentMessage(l10n, categoryMessageId(item.primitive));
          const itemLabel = resolveItemDisplayLabel(l10n, item);
          const actionLabel =
            item.diffSummary !== undefined
              ? formatDiffSummaryLabel(l10n, item.diffSummary)
              : formatFluentMessage(l10n, actionMessageId(item.action));
          const originLabel = resolveLayerDisplayTitle(
            item.originLayerId,
            layerTitles,
            item.originLayerTitle,
          );
          const winnerLabel = resolveLayerDisplayTitle(
            item.winningLayerId,
            layerTitles,
            item.winningLayerTitle,
          );
          const sameLayer = item.originLayerId === item.winningLayerId;
          const pillText = sameLayer
            ? formatFluentMessage(l10n, 'lanes-overrides-pill-single', {
                category,
                item: itemLabel,
                winner: winnerLabel,
                action: actionLabel,
              })
            : formatFluentMessage(l10n, 'lanes-overrides-pill', {
                category,
                item: itemLabel,
                origin: originLabel,
                winner: winnerLabel,
                action: actionLabel,
              });
          const ariaLabel = formatFluentAttribute(
            l10n,
            'lanes-overrides-pill-jump-aria',
            'aria-label',
            {
              category,
              item: itemLabel,
            },
          );

          return (
            <button
              key={`${item.primitive}:${item.key}`}
              type="button"
              data-override-pill={`${item.primitive}:${item.key}`}
              data-override-action={item.action}
              data-override-winner={item.winningLayerId}
              aria-label={ariaLabel}
              title={pillText}
              onClick={() => onSelectOverride(item)}
              className={cn(
                'inline-flex max-w-full items-center gap-1 rounded-md border px-2.5 py-1 text-left text-[11px] font-medium transition-colors cursor-pointer',
                pillToneClass(item.action),
              )}
            >
              <span className="truncate">{pillText}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
