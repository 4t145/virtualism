import type { SessionId, TurnCacheDiagnostic } from '@virtualism/shared';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

/** Google Gemini Pro / Frontier implicit context caching minimum shared prefix floor (tokens). */
export const GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS = 4096;

export type ProviderCacheTelemetryStatus =
  | { readonly kind: 'reported' }
  | { readonly kind: 'cold-start-only'; readonly model: string }
  | {
      readonly kind: 'unreported-by-endpoint';
      readonly provider: string;
      readonly model: string;
      readonly maxSharedPrefixTokens: number;
      readonly belowGeminiFloor: boolean;
    };

export interface CacheWaterlineRow {
  readonly diagnostic: TurnCacheDiagnostic;
  readonly promptTotalTokens: number;
  readonly uncachedInputTokens: number;
  readonly hitRatePct: number;
  /** Width of this turn's total prompt bar relative to the session's peak prompt tokens (0–100). */
  readonly scaleToPeakPct: number;
  /** Share of this turn's bar occupied by cached reads (0–100). */
  readonly cachedWidthPct: number;
  /** Share of this turn's bar occupied by cache writes (0–100). */
  readonly writeWidthPct: number;
  /** Share of this turn's bar occupied by uncached input (0–100). */
  readonly uncachedWidthPct: number;
}

export interface CacheWaterlineSummary {
  readonly callCount: number;
  readonly maxPromptTokens: number;
  readonly totalPromptTokens: number;
  readonly totalCacheReadTokens: number;
  readonly totalCacheWriteTokens: number;
  readonly totalOutputTokens: number;
  readonly totalReasoningTokens: number;
  readonly totalTriggerHits: number;
  readonly totalDroppedTriggers: number;
  readonly overallHitRatePct: number;
  readonly providerCacheTelemetry: ProviderCacheTelemetryStatus;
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
 * Computes per-turn proportional waterline bars, aggregate Prefix KV Cache metrics,
 * provider telemetry availability, and per-turn trigger telemetry.
 *
 * Per `@deepseek-ai/dsh-llm` (`dsh-llm-deepseek` and `dsh-llm-pi-ai` across Google, Anthropic,
 * and OpenAI), `diagnostic.inputTokens` is the **uncached** input token count
 * (`totalInput - cacheRead - cacheWrite`), so total prompt tokens is the sum of all three segments.
 */
export function computeCacheWaterlineSummary(
  diagnostics: readonly TurnCacheDiagnostic[],
): CacheWaterlineSummary {
  let maxPromptTokens = 0;
  let totalPromptTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCacheWriteTokens = 0;
  let totalOutputTokens = 0;
  let totalReasoningTokens = 0;
  let totalTriggerHits = 0;
  let totalDroppedTriggers = 0;

  const prelim: Array<{
    readonly diagnostic: TurnCacheDiagnostic;
    readonly promptTotalTokens: number;
    readonly uncachedInputTokens: number;
    readonly hitRatePct: number;
    readonly cachedWidthPct: number;
    readonly writeWidthPct: number;
    readonly uncachedWidthPct: number;
  }> = [];

  for (const diagnostic of diagnostics) {
    const uncachedInputTokens = Math.max(0, diagnostic.inputTokens);
    const promptTotalTokens =
      uncachedInputTokens + diagnostic.cacheReadTokens + diagnostic.cacheWriteTokens;

    if (promptTotalTokens > maxPromptTokens) {
      maxPromptTokens = promptTotalTokens;
    }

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

    prelim.push({
      diagnostic,
      promptTotalTokens,
      uncachedInputTokens,
      hitRatePct,
      cachedWidthPct,
      writeWidthPct,
      uncachedWidthPct,
    });
  }

  const rows: CacheWaterlineRow[] = prelim.map((item) => ({
    ...item,
    scaleToPeakPct:
      maxPromptTokens > 0 && item.promptTotalTokens > 0
        ? Math.max(8, (item.promptTotalTokens / maxPromptTokens) * 100)
        : 0,
  }));

  const hasAnyReportedCache = totalCacheReadTokens > 0 || totalCacheWriteTokens > 0;
  let providerCacheTelemetry: ProviderCacheTelemetryStatus;

  if (hasAnyReportedCache || rows.length === 0) {
    providerCacheTelemetry = { kind: 'reported' };
  } else if (
    rows.length === 1 &&
    rows[0] !== undefined &&
    rows[0].diagnostic.missAttribution === 'cold-start'
  ) {
    providerCacheTelemetry = {
      kind: 'cold-start-only',
      model: rows[0].diagnostic.model,
    };
  } else {
    const lastDiag = rows[rows.length - 1]?.diagnostic;
    const provider = lastDiag?.provider ?? 'unknown';
    const model = lastDiag?.model ?? 'unknown';
    let maxSharedPrefixTokens = 0;
    for (let i = 1; i < rows.length; i += 1) {
      const prev = rows[i - 1];
      if (prev !== undefined) {
        const shared = prev.promptTotalTokens + prev.diagnostic.outputTokens;
        if (shared > maxSharedPrefixTokens) {
          maxSharedPrefixTokens = shared;
        }
      }
    }
    if (maxSharedPrefixTokens === 0) {
      maxSharedPrefixTokens = maxPromptTokens;
    }
    providerCacheTelemetry = {
      kind: 'unreported-by-endpoint',
      provider,
      model,
      maxSharedPrefixTokens,
      belowGeminiFloor:
        isGeminiOrGoogleRoute(provider, model) &&
        maxSharedPrefixTokens < GEMINI_IMPLICIT_CACHE_FLOOR_TOKENS,
    };
  }

  const overallHitRatePct =
    totalPromptTokens > 0 ? Math.round((totalCacheReadTokens / totalPromptTokens) * 100) : 0;

  return {
    callCount: rows.length,
    maxPromptTokens,
    totalPromptTokens,
    totalCacheReadTokens,
    totalCacheWriteTokens,
    totalOutputTokens,
    totalReasoningTokens,
    totalTriggerHits,
    totalDroppedTriggers,
    overallHitRatePct,
    providerCacheTelemetry,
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
