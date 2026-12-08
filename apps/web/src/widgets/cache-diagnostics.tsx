import { useLocalization } from '@fluent/react';
import type { SessionId } from '@virtualism/shared';
import { Gauge, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Badge, Button, cn, useTavernShell } from '../shared/ui.ts';
import { createCacheDiagnosticsStore } from './cache-diagnostics/model/diagnostics-store.ts';
import { CacheWaterlineChart } from './cache-diagnostics/ui/waterline-chart.tsx';

export {
  type CacheDiagnosticsState,
  type CacheDiagnosticsStore,
  type CacheWaterlineRow,
  type CacheWaterlineSummary,
  computeCacheWaterlineSummary,
  createCacheDiagnosticsStore,
  GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS,
  type ProviderCacheTelemetryStatus,
} from './cache-diagnostics/model/diagnostics-store.ts';

export interface CacheDiagnosticsWidgetProps {
  readonly sessionId?: SessionId;
  readonly compact?: boolean;
  /** Optional monotonically increasing counter (e.g., completed turns) to auto-refresh telemetry. */
  readonly refreshKey?: number;
  readonly className?: string;
}

export function CacheDiagnosticsWidget({
  sessionId,
  compact = false,
  refreshKey = 0,
  className,
}: CacheDiagnosticsWidgetProps) {
  const { l10n } = useLocalization();
  const { rpc } = useTavernShell();
  const store = useMemo(() => createCacheDiagnosticsStore(rpc), [rpc]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  useEffect(() => {
    if (sessionId === undefined) {
      store.reset();
      return;
    }
    const controller = new AbortController();
    void store.load(sessionId, controller.signal);
    return () => {
      controller.abort();
    };
  }, [sessionId, refreshKey, store]);

  return (
    <section
      data-cache-diagnostics="true"
      className={cn(
        'flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-lane-pinned" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'cache-diag-title')}
          </h3>
        </div>
        {sessionId !== undefined && (
          <Button
            variant="ghost"
            size="icon"
            disabled={state.kind === 'loading'}
            aria-label={formatFluentMessage(l10n, 'common-action-refresh')}
            onClick={() => {
              void store.load(sessionId);
            }}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', state.kind === 'loading' && 'animate-spin')}
              aria-hidden="true"
            />
          </Button>
        )}
      </div>

      {sessionId === undefined && (
        <p className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-xs text-fg-muted">
          {formatFluentMessage(l10n, 'cache-diag-no-session')}
        </p>
      )}

      {state.kind === 'loading' && (
        <p className="text-xs text-fg-muted">
          {formatFluentMessage(l10n, 'common-action-loading')}
        </p>
      )}

      {state.kind === 'error' && (
        <Badge variant="danger">
          {formatFluentMessage(l10n, 'cache-diag-error', { message: state.message })}
        </Badge>
      )}

      {state.kind === 'ready' && <CacheWaterlineChart summary={state.summary} compact={compact} />}
    </section>
  );
}

/**
 * Right-inspector slot wrapper binding automatically to the currently active
 * session in `TavernShellContext`.
 */
export function CacheDiagnosticsSlotPanel() {
  const { activeSessionId } = useTavernShell();
  return (
    <CacheDiagnosticsWidget
      {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
      compact
    />
  );
}
