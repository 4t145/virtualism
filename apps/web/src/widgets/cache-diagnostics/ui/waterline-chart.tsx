import { useLocalization } from '@fluent/react';
import { assertNever, type CacheMissAttribution } from '@virtualism/shared';
import { Info, Sparkles } from 'lucide-react';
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
import {
  type CacheWaterlineSummary,
  GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS,
} from '../model/diagnostics-store.ts';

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

function hitRateToneClass(pct: number): string {
  if (pct >= 50) {
    return 'text-status-success';
  }
  if (pct > 0) {
    return 'text-accent-primary';
  }
  return 'text-fg-muted';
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

  const telemetry = summary.providerCacheTelemetry;
  const hasReportedCache = telemetry.kind === 'reported';
  const showWriteKpi = hasReportedCache && summary.totalCacheWriteTokens > 0;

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
            {hasReportedCache ? (
              <span
                className={cn(
                  'font-mono text-lg font-semibold',
                  hitRateToneClass(summary.overallHitRatePct),
                )}
              >
                {summary.overallHitRatePct}%
              </span>
            ) : (
              <span className="text-sm font-medium text-fg-muted">
                {formatFluentMessage(
                  l10n,
                  telemetry.kind === 'cold-start-only'
                    ? 'cache-diag-kpi-baseline'
                    : 'cache-diag-kpi-unreported',
                )}
              </span>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2.5">
            <CardTitle className="text-xs font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-cached-tokens')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2.5 pb-2.5">
            <span
              className={cn(
                'font-mono text-lg font-semibold',
                hasReportedCache ? 'text-lane-ledger' : 'text-fg-muted',
              )}
            >
              {hasReportedCache
                ? summary.totalCacheReadTokens.toLocaleString()
                : formatFluentMessage(l10n, 'cache-diag-kpi-dash')}
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2.5">
            <CardTitle className="text-xs font-normal text-fg-muted">
              {formatFluentMessage(
                l10n,
                showWriteKpi ? 'cache-diag-kpi-write-tokens' : 'cache-diag-kpi-peak-input',
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2.5 pb-2.5">
            <span
              className={cn(
                'font-mono text-lg font-semibold',
                showWriteKpi ? 'text-lane-pinned' : 'text-fg-primary',
              )}
            >
              {showWriteKpi
                ? summary.totalCacheWriteTokens.toLocaleString()
                : summary.maxPromptTokens.toLocaleString()}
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

      {telemetry.kind === 'unreported-by-endpoint' && (
        <div
          data-provider-cache-notice="unreported"
          className="flex items-start gap-2 rounded-lg border border-border-subtle bg-surface-panel/80 px-3 py-2 text-[11px] leading-relaxed text-fg-secondary"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <span>
            {telemetry.belowGeminiFloor
              ? formatFluentMessage(l10n, 'cache-diag-session-notice-gemini-floor', {
                  model: telemetry.model,
                  prefix: telemetry.maxSharedPrefixTokens,
                  floor: GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS,
                })
              : formatFluentMessage(l10n, 'cache-diag-session-notice-unreported', {
                  model: telemetry.model,
                })}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-lane-ledger" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-cached')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-lane-pinned" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-write')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-xs bg-fg-secondary/65" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-uncached')}</span>
        </span>
      </div>

      <div className="space-y-2">
        {summary.rows.map((row) => {
          const { diagnostic } = row;
          const rowKey = `${diagnostic.turn}-${diagnostic.step}-${diagnostic.model}`;
          const triggerHits = diagnostic.triggerHits;
          const hasStructuredHits = triggerHits !== undefined && triggerHits.length > 0;
          const budgetUsed = diagnostic.budgetUsedTokens ?? 0;
          const hasActiveBudget =
            budgetUsed > 0 &&
            diagnostic.budgetLimitTokens !== undefined &&
            diagnostic.budgetLimitTokens > 0;
          const droppedIds = diagnostic.droppedByBudgetIds ?? [];
          const showTriggerSection = hasStructuredHits || hasActiveBudget || droppedIds.length > 0;

          return (
            <div
              key={rowKey}
              data-cache-turn={`${diagnostic.turn}-${diagnostic.step}`}
              className="space-y-2 rounded-lg border border-border-subtle bg-surface-panel p-3 text-xs"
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
                {hasReportedCache ? (
                  <span className={cn('font-mono font-semibold', hitRateToneClass(row.hitRatePct))}>
                    {row.hitRatePct}%
                  </span>
                ) : (
                  <span className="font-mono font-medium text-fg-secondary">
                    {formatFluentMessage(l10n, 'cache-diag-turn-total-badge', {
                      total: row.promptTotalTokens,
                    })}
                  </span>
                )}
              </div>

              {/* Proportional Waterline Bar: scaled to session peak so context growth is immediately visible */}
              <div className="h-3 w-full overflow-hidden rounded-full border border-border-strong/70 bg-surface-canvas p-0.5">
                {row.scaleToPeakPct > 0 && (
                  <div
                    data-waterline-bar="true"
                    className="flex h-full overflow-hidden rounded-full transition-all"
                    style={{ width: `${row.scaleToPeakPct}%` }}
                  >
                    {row.cachedWidthPct > 0 && (
                      <div
                        data-bar-segment="cached"
                        className="h-full bg-lane-ledger transition-all"
                        style={{ width: `${row.cachedWidthPct}%` }}
                      />
                    )}
                    {row.writeWidthPct > 0 && (
                      <div
                        data-bar-segment="write"
                        className="h-full bg-lane-pinned transition-all"
                        style={{ width: `${row.writeWidthPct}%` }}
                      />
                    )}
                    {row.uncachedWidthPct > 0 && (
                      <div
                        data-bar-segment="uncached"
                        className="h-full bg-fg-secondary/65 transition-all"
                        style={{ width: `${row.uncachedWidthPct}%` }}
                      />
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-fg-muted">
                <span className="font-mono">
                  {hasReportedCache
                    ? formatFluentMessage(l10n, 'cache-diag-tokens-detail', {
                        cached: diagnostic.cacheReadTokens,
                        write: diagnostic.cacheWriteTokens,
                        uncached: row.uncachedInputTokens,
                        total: row.promptTotalTokens,
                        output: diagnostic.outputTokens,
                      })
                    : formatFluentMessage(l10n, 'cache-diag-tokens-detail-unreported', {
                        input: row.promptTotalTokens,
                        output: diagnostic.outputTokens,
                      })}
                </span>
                <span className="font-mono">{diagnostic.model}</span>
              </div>

              {showTriggerSection && (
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
                    {diagnostic.budgetLimitTokens !== undefined &&
                      diagnostic.budgetLimitTokens > 0 && (
                        <span className="font-mono text-[11px] text-fg-muted">
                          {formatFluentMessage(l10n, 'cache-diag-trigger-budget', {
                            used: budgetUsed,
                            limit: diagnostic.budgetLimitTokens,
                          })}
                        </span>
                      )}
                  </div>

                  {diagnostic.budgetLimitTokens !== undefined &&
                    diagnostic.budgetLimitTokens > 0 && (
                      <Progress value={budgetUsed} max={diagnostic.budgetLimitTokens} />
                    )}

                  {hasStructuredHits && (
                    <ul className="space-y-1">
                      {triggerHits.map((hit) => (
                        <li
                          key={`${hit.channel}-${hit.id}`}
                          data-trigger-hit={hit.id}
                          className="flex flex-col gap-1 rounded-md border border-border-subtle bg-surface-canvas px-2 py-1.5"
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
