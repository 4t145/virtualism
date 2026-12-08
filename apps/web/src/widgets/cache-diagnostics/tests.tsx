// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { render, screen } from '@testing-library/react';
import { SessionId, type TurnCacheDiagnostic } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import diagEnUs from './i18n/en-US.ftl';
import diagZhCn from './i18n/zh-CN.ftl';
import {
  computeCacheWaterlineSummary,
  createCacheDiagnosticsStore,
} from './model/diagnostics-store.ts';
import { CacheWaterlineChart } from './ui/waterline-chart.tsx';

describe('widgets/cache-diagnostics', () => {
  const sampleDiagnostics: readonly TurnCacheDiagnostic[] = [
    {
      turn: 1,
      step: 1,
      provider: 'deepseek',
      model: 'deepseek-chat',
      inputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 1800,
      outputTokens: 320,
      reasoningTokens: 0,
      missAttribution: 'cold-start',
      activatedLoreIds: ['lantern-lore'],
      activatedRuleIds: [],
    },
    {
      turn: 2,
      step: 1,
      provider: 'deepseek',
      model: 'deepseek-chat',
      inputTokens: 300,
      cacheReadTokens: 2100,
      cacheWriteTokens: 0,
      outputTokens: 280,
      reasoningTokens: 120,
      missAttribution: 'normal-incremental',
      activatedLoreIds: ['lantern-lore'],
      activatedRuleIds: ['low-sanity'],
    },
  ];

  it('computes proportional waterline widths and hit-rate percentages using dsh-llm uncached inputTokens algebra', async () => {
    const summary = computeCacheWaterlineSummary(sampleDiagnostics);
    expect(summary.callCount).toBe(2);
    expect(summary.maxPromptTokens).toBe(2400);
    expect(summary.rows[0]?.promptTotalTokens).toBe(2000);
    expect(summary.rows[0]?.uncachedInputTokens).toBe(200);
    expect(Math.round(summary.rows[0]?.scaleToPeakPct ?? 0)).toBe(83);
    expect(summary.rows[1]?.promptTotalTokens).toBe(2400);
    expect(summary.rows[1]?.scaleToPeakPct).toBe(100);
    expect(summary.totalPromptTokens).toBe(4400);
    expect(summary.totalCacheReadTokens).toBe(2100);
    expect(summary.overallHitRatePct).toBe(48);
    expect(summary.providerCacheTelemetry.kind).toBe('reported');

    const zeroSummary = computeCacheWaterlineSummary([
      {
        turn: 1,
        step: 1,
        provider: 'mock',
        model: 'mock',
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        missAttribution: 'cold-start',
        activatedLoreIds: [],
        activatedRuleIds: [],
      },
    ]);
    expect(zeroSummary.overallHitRatePct).toBe(0);

    const sessionId = SessionId('sess-diag-1');
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'diagnostics/turnCache') {
          return { ok: true, value: { sessionId, diagnostics: sampleDiagnostics } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: 'unknown', details: {} } };
      },
    });

    const store = createCacheDiagnosticsStore(rpc);
    await store.load(sessionId);
    const snap = store.getSnapshot();
    expect(snap.kind).toBe('ready');
    if (snap.kind === 'ready') {
      expect(snap.summary.callCount).toBe(2);
      expect(snap.summary.overallHitRatePct).toBe(48);
    }
  });

  it('renders proportional staircase waterline bars and a single session-level unreported notice for Gemini endpoints without spamming per-turn 0% warnings', () => {
    const i18n = createTavernI18nService({ initialLocale: 'zh-CN' });
    i18n.service.registerResources({
      namespace: 'widgets.cache-diagnostics',
      resources: { 'en-US': diagEnUs, 'zh-CN': diagZhCn },
    });

    const geminiDiagnostics: readonly TurnCacheDiagnostic[] = [
      {
        turn: 1,
        step: 1,
        provider: 'google',
        model: 'gemini-4-neon',
        inputTokens: 2160,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 215,
        reasoningTokens: 0,
        missAttribution: 'cold-start',
        activatedLoreIds: [],
        activatedRuleIds: [],
        triggerHits: [],
        budgetUsedTokens: 0,
        budgetLimitTokens: 1600,
      },
      {
        turn: 2,
        step: 1,
        provider: 'google',
        model: 'gemini-4-neon',
        inputTokens: 2395,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 923,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: [],
        activatedRuleIds: [],
        triggerHits: [],
        budgetUsedTokens: 0,
        budgetLimitTokens: 1600,
      },
      {
        turn: 3,
        step: 1,
        provider: 'google',
        model: 'gemini-4-neon',
        inputTokens: 3487,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 484,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: [],
        activatedRuleIds: [],
        triggerHits: [],
        budgetUsedTokens: 0,
        budgetLimitTokens: 1600,
      },
    ];

    const summary = computeCacheWaterlineSummary(geminiDiagnostics);
    expect(summary.providerCacheTelemetry).toEqual({
      kind: 'unreported-by-endpoint',
      provider: 'google',
      model: 'gemini-4-neon',
      // Turn 2 prompt (2395) + Turn 2 output (923) = 3318 shared prefix entering Turn 3!
      maxSharedPrefixTokens: 3318,
      belowGeminiFloor: true,
    });
    expect(Math.round(summary.rows[0]?.scaleToPeakPct ?? 0)).toBe(62);
    expect(Math.round(summary.rows[1]?.scaleToPeakPct ?? 0)).toBe(69);
    expect(summary.rows[2]?.scaleToPeakPct).toBe(100);

    const { container } = render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} compact />
      </LocalizationProvider>,
    );

    expect(screen.getByText('端点未回传')).toBeTruthy();
    expect(container.querySelectorAll('[data-provider-cache-notice="unreported"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-bar-segment="uncached"]')).toHaveLength(3);
    expect(container.querySelector('[data-trigger-telemetry="true"]')).toBeNull();

    i18n.dispose();
  });

  it('renders missAttribution badges, hit rates, and activated lore/rule chips via Fluent', () => {
    const i18n = createTavernI18nService({ initialLocale: 'en-US' });
    i18n.service.registerResources({
      namespace: 'widgets.cache-diagnostics',
      resources: { 'en-US': diagEnUs, 'zh-CN': diagZhCn },
    });

    const summary = computeCacheWaterlineSummary(sampleDiagnostics);

    render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} />
      </LocalizationProvider>,
    );

    expect(screen.getByText('48%')).toBeTruthy();
    expect(screen.getByText('Cold Start')).toBeTruthy();
    expect(screen.getByText('Normal Incremental')).toBeTruthy();
    expect(screen.getByText('Rule: low-sanity')).toBeTruthy();

    i18n.dispose();
  });

  it('renders Phase 5 per-turn triggerHits telemetry, RRF scores, matchedBy badges, budget bar, and droppedByBudgetIds', () => {
    const i18n = createTavernI18nService({ initialLocale: 'en-US' });
    i18n.service.registerResources({
      namespace: 'widgets.cache-diagnostics',
      resources: { 'en-US': diagEnUs, 'zh-CN': diagZhCn },
    });

    const phase5Diagnostics: readonly TurnCacheDiagnostic[] = [
      {
        turn: 1,
        step: 1,
        provider: 'deepseek',
        model: 'deepseek-chat',
        inputTokens: 400,
        cacheReadTokens: 1200,
        cacheWriteTokens: 0,
        outputTokens: 210,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: ['mem-rain-bus'],
        activatedRuleIds: [],
        triggerHits: [
          {
            id: 'mem-rain-bus',
            channel: 'lore',
            pinned: true,
            score: 0.94,
            matchedBy: ['anchor', 'builtin:bm25'],
            estimatedTokens: 180,
          },
        ],
        budgetUsedTokens: 180,
        budgetLimitTokens: 1600,
        droppedByBudgetIds: ['mem-overflow-diary'],
      },
    ];

    const summary = computeCacheWaterlineSummary(phase5Diagnostics);
    expect(summary.totalTriggerHits).toBe(1);
    expect(summary.totalDroppedTriggers).toBe(1);
    expect(summary.overallHitRatePct).toBe(75);

    render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} compact />
      </LocalizationProvider>,
    );

    expect(screen.getByText('Lore: mem-rain-bus')).toBeTruthy();
    expect(screen.getByText('Pinned')).toBeTruthy();
    expect(screen.getByText('anchor')).toBeTruthy();
    expect(screen.getByText('builtin:bm25')).toBeTruthy();
    expect(screen.getByText('RRF 0.94 · ~180 tok')).toBeTruthy();
    expect(screen.getByText('Tail Budget 180 / 1,600 tok')).toBeTruthy();
    expect(screen.getByText('Budget dropped: mem-overflow-diary')).toBeTruthy();

    i18n.dispose();
  });
});
