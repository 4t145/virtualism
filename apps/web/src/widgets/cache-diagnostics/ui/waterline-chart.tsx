import { useLocalization } from '@fluent/react';
import { assertNever, type CacheMissAttribution } from '@virtualism/shared';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Card, CardContent, CardHeader, CardTitle, cn } from '../../../shared/ui.ts';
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
          return (
            <div
              key={rowKey}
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

              {(diagnostic.activatedLoreIds.length > 0 ||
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
