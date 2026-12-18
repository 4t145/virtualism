import { useLocalization } from '@fluent/react';
import { assertNever, type CacheMissAttribution, type TurnOutcomeKind } from '@virtualism/shared';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Info,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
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

function outcomeBadgeSpec(
  outcome: TurnOutcomeKind | undefined,
): { readonly messageId: string; readonly variant: 'warning' | 'danger' } | null {
  if (outcome === undefined || outcome === 'completed' || outcome === 'forked') {
    return null;
  }
  switch (outcome) {
    case 'max-tokens':
      return { messageId: 'cache-diag-outcome-max-tokens', variant: 'warning' };
    case 'error':
      return { messageId: 'cache-diag-outcome-error', variant: 'danger' };
    case 'aborted':
    case 'blocked':
      return { messageId: 'cache-diag-outcome-aborted', variant: 'warning' };
    case 'interrupted':
      return { messageId: 'cache-diag-outcome-interrupted', variant: 'warning' };
    default:
      return assertNever(outcome);
  }
}

export function CacheWaterlineChart({ summary, compact = false }: CacheWaterlineChartProps) {
  const { l10n } = useLocalization();
  const [expandedRowKeys, setExpandedRowKeys] = useState<ReadonlySet<string>>(() => new Set());

  const toggleRow = (rowKey: string): void => {
    setExpandedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) {
        next.delete(rowKey);
      } else {
        next.add(rowKey);
      }
      return next;
    });
  };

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
  const kpiValueClass = compact
    ? 'font-mono text-sm font-semibold'
    : 'font-mono text-base font-semibold';

  return (
    <div className="space-y-2.5">
      <div className={cn('grid gap-1.5', compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4')}>
        <Card>
          <CardHeader className="p-2 pb-0.5">
            <CardTitle className="text-[11px] font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-hit-rate')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {hasReportedCache ? (
              <span className={cn(kpiValueClass, hitRateToneClass(summary.overallHitRatePct))}>
                {summary.overallHitRatePct}%
              </span>
            ) : (
              <span className="text-xs font-medium text-fg-muted">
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
          <CardHeader className="p-2 pb-0.5">
            <CardTitle className="text-[11px] font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-cached-tokens')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            <span
              className={cn(kpiValueClass, hasReportedCache ? 'text-lane-ledger' : 'text-fg-muted')}
            >
              {hasReportedCache
                ? summary.totalCacheReadTokens.toLocaleString()
                : formatFluentMessage(l10n, 'cache-diag-kpi-dash')}
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2 pb-0.5">
            <CardTitle className="text-[11px] font-normal text-fg-muted">
              {formatFluentMessage(
                l10n,
                showWriteKpi ? 'cache-diag-kpi-write-tokens' : 'cache-diag-kpi-peak-input',
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            <span
              className={cn(kpiValueClass, showWriteKpi ? 'text-lane-pinned' : 'text-fg-primary')}
            >
              {showWriteKpi
                ? summary.totalCacheWriteTokens.toLocaleString()
                : summary.maxPromptTokens.toLocaleString()}
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-2 pb-0.5">
            <CardTitle className="text-[11px] font-normal text-fg-muted">
              {formatFluentMessage(l10n, 'cache-diag-kpi-calls')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            <span className={cn(kpiValueClass, 'text-fg-primary')}>{summary.callCount}</span>
          </CardContent>
        </Card>
      </div>

      {telemetry.kind === 'unreported-by-endpoint' && (
        <div
          data-provider-cache-notice="unreported"
          className="flex items-start gap-2 rounded-lg border border-border-subtle bg-surface-panel/80 px-2.5 py-1.5 text-[11px] leading-relaxed text-fg-secondary"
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

      <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-fg-muted">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-xs bg-lane-ledger" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-cached')}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-xs bg-lane-pinned" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-write')}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-xs bg-fg-secondary/65" />
          <span>{formatFluentMessage(l10n, 'cache-diag-legend-uncached')}</span>
        </span>
      </div>

      <div className="space-y-1.5">
        {[...summary.rows].reverse().map((row) => {
          const { diagnostic } = row;
          const rowKey = `${diagnostic.turn}-${diagnostic.step}-${diagnostic.model}`;
          const isExpanded = expandedRowKeys.has(rowKey);
          const triggerHits = diagnostic.triggerHits;
          const hasStructuredHits = triggerHits !== undefined && triggerHits.length > 0;
          const budgetUsed = diagnostic.budgetUsedTokens ?? 0;
          const hasActiveBudget =
            budgetUsed > 0 &&
            diagnostic.budgetLimitTokens !== undefined &&
            diagnostic.budgetLimitTokens > 0;
          const droppedIds = diagnostic.droppedByBudgetIds ?? [];
          const hasLegacyTriggers =
            !hasStructuredHits &&
            (diagnostic.activatedLoreIds.length > 0 || diagnostic.activatedRuleIds.length > 0);
          const showTriggerSection = hasStructuredHits || hasActiveBudget || droppedIds.length > 0;
          const triggerCount = hasStructuredHits
            ? triggerHits.length
            : diagnostic.activatedLoreIds.length + diagnostic.activatedRuleIds.length;
          const outcomeBadge = outcomeBadgeSpec(diagnostic.turnOutcome);
          const hasEmptyOutputBadge = diagnostic.emptyVisibleOutput === true;
          const hasRequestParams =
            diagnostic.temperature !== undefined ||
            diagnostic.maxTokens !== undefined ||
            diagnostic.reasoningEffort !== undefined;
          const hasStepMetrics =
            diagnostic.reasoningTokens > 0 ||
            (diagnostic.toolCallCount !== undefined && diagnostic.toolCallCount > 0);
          const hasOutcomeDetail =
            outcomeBadge !== null ||
            (diagnostic.errorMessage !== undefined && diagnostic.errorMessage.trim().length > 0) ||
            hasEmptyOutputBadge;

          return (
            <div
              key={rowKey}
              data-cache-turn={`${diagnostic.turn}-${diagnostic.step}`}
              className="overflow-hidden rounded-lg border border-border-subtle bg-surface-panel text-xs"
            >
              {/* Level 1: Compact Primary Summary Row (~34-38px height, collapsed by default) */}
              <button
                type="button"
                data-cache-turn-toggle={`${diagnostic.turn}-${diagnostic.step}`}
                aria-expanded={isExpanded}
                onClick={() => toggleRow(rowKey)}
                className="flex w-full flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-surface-elevated/60 cursor-pointer"
              >
                <div className="flex shrink-0 items-center gap-1">
                  {isExpanded ? (
                    <ChevronDown
                      className="h-3.5 w-3.5 shrink-0 text-fg-muted"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 text-fg-muted"
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-mono text-[11px] font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'cache-diag-turn-step-short', {
                      turn: diagnostic.turn,
                      step: diagnostic.step,
                    })}
                  </span>
                  {outcomeBadge !== null && (
                    <Badge
                      variant={outcomeBadge.variant}
                      data-cache-turn-outcome={diagnostic.turnOutcome}
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {formatFluentMessage(l10n, outcomeBadge.messageId)}
                    </Badge>
                  )}
                  {hasEmptyOutputBadge && (
                    <Badge
                      variant="danger"
                      data-cache-turn-empty-output="true"
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {formatFluentMessage(l10n, 'cache-diag-outcome-empty-output')}
                    </Badge>
                  )}
                </div>

                {/* Mini Inline Waterline Bar scaled to session peak */}
                <div className="h-2 min-w-12 max-w-24 flex-1 overflow-hidden rounded-full border border-border-strong/60 bg-surface-canvas p-[1px]">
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

                <div className="flex shrink-0 items-center gap-1.5">
                  {hasReportedCache ? (
                    <span
                      className={cn(
                        'min-w-8 text-right font-mono text-[11px] font-semibold',
                        hitRateToneClass(row.hitRatePct),
                      )}
                    >
                      {row.hitRatePct}%
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] font-medium text-fg-secondary">
                      {formatFluentMessage(l10n, 'cache-diag-turn-total-badge', {
                        total: row.promptTotalTokens,
                      })}
                    </span>
                  )}

                  {triggerCount > 0 || droppedIds.length > 0 ? (
                    <span
                      data-cache-turn-trigger-pill="true"
                      className="inline-flex items-center gap-1 rounded-full border border-lane-ephemeral/45 bg-lane-ephemeral/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-fg-primary"
                    >
                      <Sparkles
                        className="h-2.5 w-2.5 shrink-0 text-lane-ephemeral"
                        aria-hidden="true"
                      />
                      <span>
                        {formatFluentMessage(l10n, 'cache-diag-triggers-short', {
                          count: triggerCount,
                        })}
                      </span>
                      {droppedIds.length > 0 && (
                        <span
                          data-cache-turn-dropped-indicator="true"
                          className="font-semibold text-status-warning"
                          title={formatFluentMessage(l10n, 'cache-diag-dropped-budget', {
                            ids: droppedIds.join(', '),
                          })}
                        >
                          {formatFluentMessage(l10n, 'cache-diag-triggers-dropped-short', {
                            count: droppedIds.length,
                          })}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span
                      data-cache-turn-trigger-pill="none"
                      className="inline-flex items-center rounded-full border border-border-subtle/70 bg-surface-canvas px-1.5 py-0.5 font-mono text-[10px] text-fg-muted"
                    >
                      {formatFluentMessage(l10n, 'cache-diag-triggers-none-short')}
                    </span>
                  )}
                </div>
              </button>

              {/* Level 2: Secondary Detail Drawer (mounted strictly when expanded) */}
              {isExpanded && (
                <div
                  data-cache-turn-details={`${diagnostic.turn}-${diagnostic.step}`}
                  className="space-y-2 border-t border-border-subtle bg-surface-canvas/60 px-2.5 py-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Badge variant={attributionBadgeVariant(diagnostic.missAttribution)}>
                      {formatFluentMessage(l10n, attributionMessageId(diagnostic.missAttribution))}
                    </Badge>
                    <span className="truncate font-mono text-fg-secondary">{diagnostic.model}</span>
                  </div>

                  <div className="font-mono text-fg-muted">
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
                  </div>

                  {hasStepMetrics && (
                    <div
                      data-cache-turn-step-metrics="true"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {diagnostic.reasoningTokens > 0 && (
                        <Badge variant="muted" className="font-mono text-[10px]">
                          {formatFluentMessage(l10n, 'cache-diag-reasoning-tokens', {
                            tokens: diagnostic.reasoningTokens,
                          })}
                        </Badge>
                      )}
                      {diagnostic.toolCallCount !== undefined && diagnostic.toolCallCount > 0 && (
                        <Badge variant="accent" className="font-mono text-[10px]">
                          {formatFluentMessage(l10n, 'cache-diag-tool-calls', {
                            count: diagnostic.toolCallCount,
                          })}
                        </Badge>
                      )}
                    </div>
                  )}

                  {hasRequestParams && (
                    <div
                      data-cache-turn-request-params="true"
                      className="flex flex-wrap items-center gap-1.5 border-t border-border-subtle pt-1.5"
                    >
                      <span className="inline-flex items-center gap-1 text-fg-muted">
                        <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'cache-diag-params-heading')}</span>
                      </span>
                      {diagnostic.temperature !== undefined && (
                        <Badge variant="muted" className="font-mono text-[10px]">
                          {formatFluentMessage(l10n, 'cache-diag-param-temperature', {
                            value: diagnostic.temperature.toFixed(2),
                          })}
                        </Badge>
                      )}
                      {diagnostic.maxTokens !== undefined && (
                        <Badge variant="muted" className="font-mono text-[10px]">
                          {formatFluentMessage(l10n, 'cache-diag-param-max-tokens', {
                            value: diagnostic.maxTokens,
                          })}
                        </Badge>
                      )}
                      {diagnostic.reasoningEffort !== undefined && (
                        <Badge variant="muted" className="font-mono text-[10px]">
                          {formatFluentMessage(l10n, 'cache-diag-param-effort', {
                            value: diagnostic.reasoningEffort,
                          })}
                        </Badge>
                      )}
                    </div>
                  )}

                  {hasOutcomeDetail && (
                    <div
                      role="alert"
                      data-cache-turn-outcome-detail="true"
                      className={cn(
                        'flex items-start gap-1.5 rounded-md border px-2 py-1.5 leading-relaxed',
                        outcomeBadge?.variant === 'danger' || hasEmptyOutputBadge
                          ? 'border-status-danger/40 bg-status-danger/10 text-status-danger'
                          : 'border-status-warning/40 bg-status-warning/10 text-status-warning',
                      )}
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <div className="min-w-0 space-y-0.5">
                        {outcomeBadge !== null && (
                          <div className="font-medium">
                            {formatFluentMessage(l10n, outcomeBadge.messageId)}
                          </div>
                        )}
                        {hasEmptyOutputBadge && (
                          <div className="text-fg-secondary">
                            {formatFluentMessage(l10n, 'cache-diag-outcome-empty-output-desc')}
                          </div>
                        )}
                        {diagnostic.errorMessage !== undefined &&
                          diagnostic.errorMessage.trim().length > 0 && (
                            <div className="break-words font-mono text-[10px] text-fg-primary">
                              {diagnostic.errorMessage}
                            </div>
                          )}
                      </div>
                    </div>
                  )}

                  {(showTriggerSection || hasLegacyTriggers) && (
                    <div
                      data-trigger-telemetry="true"
                      className="space-y-1.5 border-t border-border-subtle pt-2"
                    >
                      {showTriggerSection && (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 font-medium text-fg-secondary">
                              <Sparkles
                                className="h-3 w-3 text-lane-ephemeral"
                                aria-hidden="true"
                              />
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
                                      {formatFluentMessage(
                                        l10n,
                                        'cache-diag-trigger-score-tokens',
                                        {
                                          score: hit.score.toFixed(2),
                                          tokens: hit.estimatedTokens,
                                        },
                                      )}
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
                        </>
                      )}

                      {hasLegacyTriggers && (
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
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
