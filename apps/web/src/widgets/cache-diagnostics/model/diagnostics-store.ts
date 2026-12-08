import type { SessionId, TurnCacheDiagnostic } from '@virtualism/shared';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export interface CacheWaterlineRow {
  readonly diagnostic: TurnCacheDiagnostic;
  readonly promptTotalTokens: number;
  readonly uncachedInputTokens: number;
  readonly hitRatePct: number;
  readonly cachedWidthPct: number;
  readonly writeWidthPct: number;
  readonly uncachedWidthPct: number;
}

export interface CacheWaterlineSummary {
  readonly callCount: number;
  readonly totalPromptTokens: number;
  readonly totalCacheReadTokens: number;
  readonly totalCacheWriteTokens: number;
  readonly totalOutputTokens: number;
  readonly totalReasoningTokens: number;
  readonly totalTriggerHits: number;
  readonly totalDroppedTriggers: number;
  readonly overallHitRatePct: number;
  readonly rows: readonly CacheWaterlineRow[];
}

export type CacheDiagnosticsState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly sessionId: SessionId }
  | {
      readonly kind: 'ready';
      readonly sessionId: SessionId;
      readonly summary: CacheWaterlineSummary;
    }
  | { readonly kind: 'error'; readonly sessionId: SessionId; readonly message: string };

export interface CacheDiagnosticsStore extends ObservableSnapshot<CacheDiagnosticsState> {
  load(sessionId: SessionId, signal?: AbortSignal): Promise<void>;
  reset(): void;
}

/**
 * Computes per-turn and aggregate Prefix KV Cache waterline metrics and trigger telemetry
 * from `diagnostics/turnCache` records without risking division by zero.
 */
export function computeCacheWaterlineSummary(
  diagnostics: readonly TurnCacheDiagnostic[],
): CacheWaterlineSummary {
  let totalPromptTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCacheWriteTokens = 0;
  let totalOutputTokens = 0;
  let totalReasoningTokens = 0;
  let totalTriggerHits = 0;
  let totalDroppedTriggers = 0;

  const rows: CacheWaterlineRow[] = diagnostics.map((diagnostic) => {
    const promptTotalTokens = Math.max(
      diagnostic.inputTokens,
      diagnostic.cacheReadTokens + diagnostic.cacheWriteTokens,
    );
    const uncachedInputTokens = Math.max(
      0,
      promptTotalTokens - diagnostic.cacheReadTokens - diagnostic.cacheWriteTokens,
    );
    const hitRatePct =
      promptTotalTokens > 0
        ? Math.round((diagnostic.cacheReadTokens / promptTotalTokens) * 100)
        : 0;
    const cachedWidthPct =
      promptTotalTokens > 0 ? (diagnostic.cacheReadTokens / promptTotalTokens) * 100 : 0;
    const writeWidthPct =
      promptTotalTokens > 0 ? (diagnostic.cacheWriteTokens / promptTotalTokens) * 100 : 0;
    const uncachedWidthPct = Math.max(0, 100 - cachedWidthPct - writeWidthPct);

    totalPromptTokens += promptTotalTokens;
    totalCacheReadTokens += diagnostic.cacheReadTokens;
    totalCacheWriteTokens += diagnostic.cacheWriteTokens;
    totalOutputTokens += diagnostic.outputTokens;
    totalReasoningTokens += diagnostic.reasoningTokens;
    totalTriggerHits +=
      diagnostic.triggerHits !== undefined
        ? diagnostic.triggerHits.length
        : diagnostic.activatedLoreIds.length + diagnostic.activatedRuleIds.length;
    totalDroppedTriggers += diagnostic.droppedByBudgetIds?.length ?? 0;

    return {
      diagnostic,
      promptTotalTokens,
      uncachedInputTokens,
      hitRatePct,
      cachedWidthPct,
      writeWidthPct,
      uncachedWidthPct,
    };
  });

  const overallHitRatePct =
    totalPromptTokens > 0 ? Math.round((totalCacheReadTokens / totalPromptTokens) * 100) : 0;

  return {
    callCount: diagnostics.length,
    totalPromptTokens,
    totalCacheReadTokens,
    totalCacheWriteTokens,
    totalOutputTokens,
    totalReasoningTokens,
    totalTriggerHits,
    totalDroppedTriggers,
    overallHitRatePct,
    rows,
  };
}

export function createCacheDiagnosticsStore(rpc: TavernRpcClient): CacheDiagnosticsStore {
  const store = createObservableStore<CacheDiagnosticsState>({ kind: 'idle' });

  return {
    getSnapshot(): CacheDiagnosticsState {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    async load(sessionId: SessionId, signal?: AbortSignal): Promise<void> {
      signal?.throwIfAborted();
      store.set({ kind: 'loading', sessionId });
      const res = await rpc.call('diagnostics/turnCache', { sessionId }, signal);
      if (signal?.aborted) {
        return;
      }
      if (!res.ok) {
        store.set({ kind: 'error', sessionId, message: res.error.message });
        return;
      }
      store.set({
        kind: 'ready',
        sessionId,
        summary: computeCacheWaterlineSummary(res.value.diagnostics),
      });
    },

    reset(): void {
      store.set({ kind: 'idle' });
    },
  };
}
