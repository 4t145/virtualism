import { useLocalization } from '@fluent/react';
import { assertNever, type CacheMissAttribution } from '@virtualism/shared';
import { Sparkles } from 'lucide-react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Progress,
} from '../../../shared/ui.ts';
import type { CacheWaterlineSummary } from '../model/diagnostics-store.ts';

export interface CacheWaterlineChartProps {
  readonly summary: CacheWaterlineSummary;
  readonly compact?: boolean;
}

function attributionMessageId(attr: CacheMissAttribution): string {
  switch (attr) {
    case 'cold-start':
      return 'cache-diag-attr-cold-start';
    case 'branch-fork':
      return 'cache-diag-attr-branch-fork';
    case 'compaction-rebaseline':
      return 'cache-diag-attr-compaction-rebaseline';
    case 'normal-incremental':
      return 'cache-diag-attr-normal-incremental';
    default:
      return assertNever(attr);
  }
}

function attributionBadgeVariant(
  attr: CacheMissAttribution,
): 'accent' | 'warning' | 'success' | 'muted' {
  switch (attr) {
    case 'normal-incremental':
      return 'success';
    case 'branch-fork':
      return 'accent';
    case 'compaction-rebaseline':
      return 'warning';
    case 'cold-start':
      return 'muted';
    default:
      return assertNever(attr);
  }
}

export function CacheWaterlineChart({ summary, compact = false }: CacheWaterlineChartProps) {
  const { l10n } = useLocalization();

  if (summary.rows.length === 0) {
    return (
      <p className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-xs text-fg-muted">
        {formatFluentMessage(l10n, 'cache-diag-empty')}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4')}>
        <Card>
          <CardHeader className="p-2.5">
            <CardTitle className="text-xs font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-hit-rate')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2.5 pb-2.5">
            <span className="font-mono text-lg font-semibold text-status-success">
              {summary.overallHitRatePct}%
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2.5">
            <CardTitle className="text-xs font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-cached-tokens')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2.5 pb-2.5">
            <span className="font-mono text-lg font-semibold text-lane-pinned">
              {summary.totalCacheReadTokens.toLocaleString()}
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2.5">
            <CardTitle className="text-xs font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-write-tokens')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2.5 pb-2.5">
            <span className="font-mono text-lg font-semibold text-lane-ephemeral">
              {summary.totalCacheWriteTokens.toLocaleString()}
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2.5">
            <CardTitle className="text-xs font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-calls')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2.5 pb-2.5">
            <span className="font-mono text-lg font-semibold text-fg-primary">
              {summary.callCount}
            </span>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-lane-pinned" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-cached')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-lane-ephemeral" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-write')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-xs border border-border-strong bg-surface-elevated" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-uncached')}</span>
        </span>
      </div>

      <div className="space-y-2">
        {summary.rows.map((row) => {
          const { diagnostic } = row;
          const rowKey = `${diagnostic.turn}-${diagnostic.step}-${diagnostic.model}`;
          const triggerHits = diagnostic.triggerHits;
          const hasStructuredHits = triggerHits !== undefined && triggerHits.length > 0;
          const hasBudget =
            diagnostic.budgetUsedTokens !== undefined &&
            diagnostic.budgetLimitTokens !== undefined &&
            diagnostic.budgetLimitTokens > 0;
          const droppedIds = diagnostic.droppedByBudgetIds ?? [];

          return (
            <div
              key={rowKey}
              data-cache-turn={`${diagnostic.turn}-${diagnostic.step}`}
              className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'cache-diag-turn-step', {
                      turn: diagnostic.turn,
                      step: diagnostic.step,
                    })}
                  </span>
                  <Badge variant={attributionBadgeVariant(diagnostic.missAttribution)}>
                    {formatFluentMessage(l10n, attributionMessageId(diagnostic.missAttribution))}
                  </Badge>
                </div>
                <span className="font-mono font-semibold text-status-success">
                  {row.hitRatePct}%
                </span>
              </div>

              <div className="flex h-2.5 w-full overflow-hidden rounded-full border border-border-subtle bg-surface-elevated">
                {row.cachedWidthPct > 0 && (
                  <div
                    className="h-full bg-lane-pinned transition-all"
                    style={{ width: `${row.cachedWidthPct}%` }}
                  />
                )}
                {row.writeWidthPct > 0 && (
                  <div
                    className="h-full bg-lane-ephemeral transition-all"
                    style={{ width: `${row.writeWidthPct}%` }}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-fg-muted">
                <span className="font-mono">
                  {formatFluentMessage(l10n, 'cache-diag-tokens-detail', {
                    cached: diagnostic.cacheReadTokens,
                    write: diagnostic.cacheWriteTokens,
                    total: row.promptTotalTokens,
                    output: diagnostic.outputTokens,
                  })}
                </span>
                <span className="font-mono">{diagnostic.model}</span>
              </div>

              {(hasStructuredHits || hasBudget || droppedIds.length > 0) && (
                <div
                  data-trigger-telemetry="true"
                  className="space-y-1.5 border-t border-border-subtle pt-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1 font-medium text-fg-secondary">
                      <Sparkles className="h-3 w-3 text-lane-ephemeral" aria-hidden="true" />
                      <span>
                        {formatFluentMessage(l10n, 'cache-diag-triggers-heading', {
                          count: triggerHits?.length ?? 0,
                        })}
                      </span>
                    </span>
                    {hasBudget && (
                      <span className="font-mono text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, 'cache-diag-trigger-budget', {
                          used: diagnostic.budgetUsedTokens ?? 0,
                          limit: diagnostic.budgetLimitTokens ?? 0,
                        })}
                      </span>
                    )}
                  </div>

                  {hasBudget && (
                    <Progress
                      value={diagnostic.budgetUsedTokens ?? 0}
                      max={diagnostic.budgetLimitTokens ?? 1}
                    />
                  )}

                  {hasStructuredHits && (
                    <ul className="space-y-1">
                      {triggerHits.map((hit) => (
                        <li
                          key={`${hit.channel}-${hit.id}`}
                          data-trigger-hit={hit.id}
                          className="flex flex-col gap-1 rounded-md border border-border-subtle bg-surface-panel px-2 py-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge
                                variant={hit.channel === 'rule' ? 'warning' : 'accent'}
                                className="font-mono text-[11px]"
                              >
                                {formatFluentMessage(
                                  l10n,
                                  hit.channel === 'rule'
                                    ? 'cache-diag-rule-chip'
                                    : 'cache-diag-lore-chip',
                                  { id: hit.id },
                                )}
                              </Badge>
                              {hit.pinned && (
                                <Badge variant="success" className="text-[10px]">
                                  {formatFluentMessage(l10n, 'cache-diag-trigger-pinned')}
                                </Badge>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-fg-muted">
                              {formatFluentMessage(l10n, 'cache-diag-trigger-score-tokens', {
                                score: hit.score.toFixed(2),
                                tokens: hit.estimatedTokens,
                              })}
                            </span>
                          </div>
                          {hit.matchedBy.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {hit.matchedBy.map((src) => (
                                <Badge
                                  key={`${hit.id}-${src}`}
                                  variant="muted"
                                  className="font-mono text-[10px]"
                                >
                                  {src}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {droppedIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <Badge variant="warning">
                        {formatFluentMessage(l10n, 'cache-diag-dropped-budget', {
                          ids: droppedIds.join(', '),
                        })}
                      </Badge>
                    </div>
                  )}
                </div>
              )}

              {!hasStructuredHits &&
                (diagnostic.activatedLoreIds.length > 0 ||
                  diagnostic.activatedRuleIds.length > 0) && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {diagnostic.activatedLoreIds.map((loreId) => (
                      <Badge key={`lore-${loreId}`} variant="accent">
                        {formatFluentMessage(l10n, 'cache-diag-lore-chip', { id: loreId })}
                      </Badge>
                    ))}
                    {diagnostic.activatedRuleIds.map((ruleId) => (
                      <Badge key={`rule-${ruleId}`} variant="warning">
                        {formatFluentMessage(l10n, 'cache-diag-rule-chip', { id: ruleId })}
                      </Badge>
                    ))}
                  </div>
                )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
