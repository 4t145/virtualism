import { useLocalization } from '@fluent/react';
import type { LayerId, SessionId } from '@virtualism/shared';
import { Bug, Cpu, Gauge, RefreshCw, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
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
  /** Optional monotonically increasing key (e.g., settled turns) to auto-refresh telemetry. */
  readonly refreshKey?: number | string;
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
        'flex flex-col rounded-xl border border-border-subtle bg-surface-panel',
        compact ? 'gap-2.5 p-2.5' : 'gap-3 p-3.5',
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

export interface DebugObservabilityPanelProps {
  readonly sessionId?: SessionId;
  readonly mode?: 'dm' | 'multi-agent';
  readonly dramaXmlEnabled?: boolean;
  readonly activeModelLabel?: string | null;
  readonly activeToolNames?: readonly string[];
  readonly layerOrder?: readonly LayerId[];
  readonly refreshKey?: number | string;
  readonly onClose?: () => void;
  readonly className?: string;
}

/**
 * Dedicated engine-level Debug & Observability Drawer (`<aside data-debug-observability="true">`).
 * Strictly decoupled from diegetic in-story UI: surfaces non-diegetic runtime context
 * (session ID, model route, mounted agent tools, folded layer stack) alongside live
 * Prefix KV Cache Waterline and turn trigger telemetry.
 */
export function DebugObservabilityPanel({
  sessionId,
  mode = 'dm',
  dramaXmlEnabled = true,
  activeModelLabel,
  activeToolNames,
  layerOrder,
  refreshKey = 0,
  onClose,
  className,
}: DebugObservabilityPanelProps) {
  const { l10n } = useLocalization();
  const dash = formatFluentMessage(l10n, 'cache-diag-kpi-dash');

  return (
    <aside
      data-debug-observability="true"
      className={cn(
        'flex h-full w-92 shrink-0 flex-col border-l border-border-subtle bg-surface-panel',
        className,
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Bug className="h-4 w-4 shrink-0 text-lane-pinned" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'cache-debug-panel-title')}
          </h2>
          <Badge variant="muted" className="font-mono text-[10px]">
            {formatFluentMessage(l10n, 'cache-debug-badge')}
          </Badge>
        </div>
        {onClose !== undefined && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={formatFluentAttribute(l10n, 'cache-debug-close', 'aria-label')}
            title={formatFluentAttribute(l10n, 'cache-debug-close', 'title')}
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
        {sessionId !== undefined && (
          <section
            data-debug-runtime-card="true"
            className="space-y-2 rounded-xl border border-border-subtle bg-surface-canvas p-2.5 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Cpu className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'cache-debug-runtime-heading')}</span>
            </div>

            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-fg-muted">
                  {formatFluentMessage(l10n, 'cache-debug-field-session')}
                </span>
                <span className="max-w-52 truncate font-mono text-fg-secondary">{sessionId}</span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-fg-muted">
                  {formatFluentMessage(l10n, 'cache-debug-field-model')}
                </span>
                <span className="max-w-52 truncate font-medium text-fg-primary">
                  {activeModelLabel ?? dash}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-fg-muted">
                  {formatFluentMessage(l10n, 'cache-debug-field-mode')}
                </span>
                <div className="flex items-center gap-1">
                  <Badge variant="muted">
                    {formatFluentMessage(
                      l10n,
                      mode === 'multi-agent' ? 'cache-debug-mode-multi' : 'cache-debug-mode-dm',
                    )}
                  </Badge>
                  <Badge variant="muted">
                    {formatFluentMessage(
                      l10n,
                      dramaXmlEnabled ? 'cache-debug-format-xml' : 'cache-debug-format-md',
                    )}
                  </Badge>
                </div>
              </div>
            </div>

            {activeToolNames !== undefined && (
              <div className="space-y-1 border-t border-border-subtle pt-2">
                <div className="flex items-center gap-1 text-[11px] text-fg-muted">
                  <Wrench className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'cache-debug-field-tools')}</span>
                </div>
                {activeToolNames.length === 0 ? (
                  <Badge variant="success">
                    {formatFluentMessage(l10n, 'cache-debug-zero-tools')}
                  </Badge>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {activeToolNames.map((toolName) => (
                      <Badge key={toolName} variant="accent" className="font-mono text-[10px]">
                        {toolName}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}

            {layerOrder !== undefined && layerOrder.length > 0 && (
              <div className="space-y-1 border-t border-border-subtle pt-2">
                <div className="text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'cache-debug-field-layers')}
                </div>
                <div className="break-words rounded-md bg-surface-panel px-2 py-1.5 font-mono text-[11px] text-fg-secondary">
                  {layerOrder.join(' → ')}
                </div>
              </div>
            )}
          </section>
        )}

        <CacheDiagnosticsWidget
          {...(sessionId !== undefined ? { sessionId } : {})}
          compact
          refreshKey={refreshKey}
          className="bg-surface-canvas"
        />
      </div>
    </aside>
  );
}

/**
 * Session-bound diagnostics wrapper binding automatically to the currently active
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
