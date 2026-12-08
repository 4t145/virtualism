import type { SessionId, TurnCacheDiagnostic } from '@virtualism/shared';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

/** Google Gemini Pro / Frontier implicit context caching minimum shared prefix floor (tokens). */
export const GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS = 4096;

export type ZeroCacheReason =
  | {
      readonly kind: 'below-provider-floor';
      readonly provider: string;
      readonly model: string;
      readonly sharedPrefixTokens: number;
      readonly floorTokens: number;
    }
  | {
      readonly kind: 'provider-unreported';
      readonly provider: string;
      readonly model: string;
    };

export interface CacheWaterlineRow {
  readonly diagnostic: TurnCacheDiagnostic;
  readonly promptTotalTokens: number;
  readonly uncachedInputTokens: number;
  readonly hitRatePct: number;
  readonly cachedWidthPct: number;
  readonly writeWidthPct: number;
  readonly uncachedWidthPct: number;
  readonly zeroCacheReason?: ZeroCacheReason;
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

function isGeminiOrGoogleRoute(provider: string, model: string): boolean {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  return p.includes('google') || p.includes('gemini') || m.includes('gemini');
}

/**
 * Computes per-turn and aggregate Prefix KV Cache waterline metrics and trigger telemetry
 * from `diagnostics/turnCache` records.
 *
 * Per `@deepseek-ai/dsh-llm` (`dsh-llm-deepseek` and `dsh-llm-pi-ai` across Google, Anthropic,
 * and OpenAI), `diagnostic.inputTokens` is the **uncached** input token count
 * (`totalInput - cacheRead - cacheWrite`), so total prompt tokens is the sum of all three segments.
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

  const rows: CacheWaterlineRow[] = [];

  for (let idx = 0; idx < diagnostics.length; idx += 1) {
    const diagnostic = diagnostics[idx];
    if (diagnostic === undefined) {
      continue;
    }

    const uncachedInputTokens = Math.max(0, diagnostic.inputTokens);
    const promptTotalTokens =
      uncachedInputTokens + diagnostic.cacheReadTokens + diagnostic.cacheWriteTokens;

    const hitRatePct =
      promptTotalTokens > 0
        ? Math.round((diagnostic.cacheReadTokens / promptTotalTokens) * 100)
        : 0;
    const cachedWidthPct =
      promptTotalTokens > 0 ? (diagnostic.cacheReadTokens / promptTotalTokens) * 100 : 0;
    const writeWidthPct =
      promptTotalTokens > 0 ? (diagnostic.cacheWriteTokens / promptTotalTokens) * 100 : 0;
    const uncachedWidthPct =
      promptTotalTokens > 0 ? Math.max(0, 100 - cachedWidthPct - writeWidthPct) : 0;

    let zeroCacheReason: ZeroCacheReason | undefined;
    if (
      diagnostic.missAttribution === 'normal-incremental' &&
      diagnostic.cacheReadTokens === 0 &&
      diagnostic.cacheWriteTokens === 0 &&
      promptTotalTokens > 0
    ) {
      const prevRow = idx > 0 ? rows[idx - 1] : undefined;
      const sharedPrefixTokens =
        prevRow !== undefined ? prevRow.promptTotalTokens : promptTotalTokens;

      if (
        isGeminiOrGoogleRoute(diagnostic.provider, diagnostic.model) &&
        sharedPrefixTokens < GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS
      ) {
        zeroCacheReason = {
          kind: 'below-provider-floor',
          provider: diagnostic.provider,
          model: diagnostic.model,
          sharedPrefixTokens,
          floorTokens: GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS,
        };
      } else {
        zeroCacheReason = {
          kind: 'provider-unreported',
          provider: diagnostic.provider,
          model: diagnostic.model,
        };
      }
    }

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

    rows.push({
      diagnostic,
      promptTotalTokens,
      uncachedInputTokens,
      hitRatePct,
      cachedWidthPct,
      writeWidthPct,
      uncachedWidthPct,
      ...(zeroCacheReason !== undefined ? { zeroCacheReason } : {}),
    });
  }

  const overallHitRatePct =
    totalPromptTokens > 0 ? Math.round((totalCacheReadTokens / totalPromptTokens) * 100) : 0;

  return {
    callCount: rows.length,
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
