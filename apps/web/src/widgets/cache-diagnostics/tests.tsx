// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SessionId, type TurnCacheDiagnostic } from '@virtualism/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import diagEnUs from './i18n/en-US.ftl';
import diagZhCn from './i18n/zh-CN.ftl';
import {
  computeCacheWaterlineSummary,
  createCacheDiagnosticsStore,
} from './model/diagnostics-store.ts';
import { CacheWaterlineChart } from './ui/waterline-chart.tsx';

afterEach(() => {
  cleanup();
});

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

    expect(screen.getByText('端点未返回')).toBeTruthy();
    expect(container.querySelectorAll('[data-provider-cache-notice="unreported"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-bar-segment="uncached"]')).toHaveLength(3);
    expect(container.querySelector('[data-trigger-telemetry="true"]')).toBeNull();
    expect(
      Array.from(container.querySelectorAll('[data-cache-turn]')).map((el) =>
        el.getAttribute('data-cache-turn'),
      ),
    ).toEqual(['3-1', '2-1', '1-1']);

    i18n.dispose();
  });

  it('renders compact 2-level turn rows collapsed by default and expands missAttribution + activated lore/rule chips on toggle', () => {
    const i18n = createTavernI18nService({ initialLocale: 'en-US' });
    i18n.service.registerResources({
      namespace: 'widgets.cache-diagnostics',
      resources: { 'en-US': diagEnUs, 'zh-CN': diagZhCn },
    });

    const summary = computeCacheWaterlineSummary(sampleDiagnostics);

    const { container } = render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} />
      </LocalizationProvider>,
    );

    // Level 1 compact rows render newest-first, show hit rate, inline waterline bar, and trigger count pills; Level 2 is collapsed by default
    expect(screen.getByText('48%')).toBeTruthy();
    expect(
      Array.from(container.querySelectorAll('[data-cache-turn]')).map((el) =>
        el.getAttribute('data-cache-turn'),
      ),
    ).toEqual(['2-1', '1-1']);
    expect(container.querySelectorAll('[data-waterline-bar="true"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-cache-turn-trigger-pill="true"]')).toHaveLength(2);
    expect(container.querySelector('[data-cache-turn-details="1-1"]')).toBeNull();
    expect(container.querySelector('[data-cache-turn-details="2-1"]')).toBeNull();
    expect(screen.queryByText('Cold Start')).toBeNull();
    expect(screen.queryByText('Rule: low-sanity')).toBeNull();

    // Expand turn 1 and turn 2 Level 2 drawers
    const toggle1 = container.querySelector('[data-cache-turn-toggle="1-1"]');
    const toggle2 = container.querySelector('[data-cache-turn-toggle="2-1"]');
    expect(toggle1?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle2?.getAttribute('aria-expanded')).toBe('false');
    if (toggle1 instanceof HTMLElement) {
      fireEvent.click(toggle1);
    }
    if (toggle2 instanceof HTMLElement) {
      fireEvent.click(toggle2);
    }

    expect(toggle1?.getAttribute('aria-expanded')).toBe('true');
    expect(toggle2?.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[data-cache-turn-details="1-1"]')).not.toBeNull();
    expect(container.querySelector('[data-cache-turn-details="2-1"]')).not.toBeNull();
    expect(screen.getByText('Cold Start')).toBeTruthy();
    expect(screen.getByText('Incremental')).toBeTruthy();
    expect(screen.getByText('Rule: low-sanity')).toBeTruthy();

    // Clicking again collapses cleanly
    if (toggle1 instanceof HTMLElement) {
      fireEvent.click(toggle1);
    }
    expect(toggle1?.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-cache-turn-details="1-1"]')).toBeNull();

    i18n.dispose();
  });

  it('renders compact Level 1 trigger summary pill with dropped indicator and reveals Phase 5 triggerHits telemetry on Level 2 expand', () => {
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

    const { container } = render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} compact />
      </LocalizationProvider>,
    );

    // Collapsed by default: Level 1 pill surfaces trigger count + dropped badge; details hidden
    const triggerPill = container.querySelector('[data-cache-turn-trigger-pill="true"]');
    expect(triggerPill?.textContent).toContain('1 trig');
    expect(container.querySelector('[data-cache-turn-dropped-indicator="true"]')?.textContent).toBe(
      '(-1)',
    );
    expect(container.querySelector('[data-cache-turn-details="1-1"]')).toBeNull();

    // Expand Level 2 to reveal full Phase 5 trigger telemetry
    const toggleBtn = container.querySelector('[data-cache-turn-toggle="1-1"]');
    expect(toggleBtn).not.toBeNull();
    if (toggleBtn instanceof HTMLElement) {
      fireEvent.click(toggleBtn);
    }

    expect(container.querySelector('[data-cache-turn-details="1-1"]')).not.toBeNull();
    expect(screen.getByText('Entry: mem-rain-bus')).toBeTruthy();
    expect(screen.getByText('Pinned')).toBeTruthy();
    expect(screen.getByText('anchor')).toBeTruthy();
    expect(screen.getByText('builtin:bm25')).toBeTruthy();
    expect(screen.getByText('RRF 0.94 · ~180 tok')).toBeTruthy();
    expect(screen.getByText('Injection Budget 180 / 1,600 tok')).toBeTruthy();
    expect(screen.getByText('Budget dropped: mem-overflow-diary')).toBeTruthy();

    i18n.dispose();
  });

  it('renders multi-step turn telemetry newest-first while keeping computeCacheWaterlineSummary chronological', () => {
    const i18n = createTavernI18nService({ initialLocale: 'en-US' });
    i18n.service.registerResources({
      namespace: 'widgets.cache-diagnostics',
      resources: { 'en-US': diagEnUs, 'zh-CN': diagZhCn },
    });

    const multiStepDiagnostics: readonly TurnCacheDiagnostic[] = [
      {
        turn: 1,
        step: 1,
        provider: 'deepseek',
        model: 'deepseek-chat',
        inputTokens: 1000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 100,
        reasoningTokens: 0,
        missAttribution: 'cold-start',
        activatedLoreIds: [],
        activatedRuleIds: [],
      },
      {
        turn: 1,
        step: 2,
        provider: 'deepseek',
        model: 'deepseek-chat',
        inputTokens: 200,
        cacheReadTokens: 1100,
        cacheWriteTokens: 0,
        outputTokens: 120,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: [],
        activatedRuleIds: [],
      },
      {
        turn: 11,
        step: 1,
        provider: 'deepseek',
        model: 'deepseek-chat',
        inputTokens: 300,
        cacheReadTokens: 2400,
        cacheWriteTokens: 0,
        outputTokens: 140,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: [],
        activatedRuleIds: [],
      },
      {
        turn: 11,
        step: 2,
        provider: 'deepseek',
        model: 'deepseek-chat',
        inputTokens: 150,
        cacheReadTokens: 2800,
        cacheWriteTokens: 0,
        outputTokens: 90,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: [],
        activatedRuleIds: [],
      },
    ];

    const summary = computeCacheWaterlineSummary(multiStepDiagnostics);
    // Internal summary rows remain strictly chronological for accurate prefix calculations
    expect(summary.rows.map((r) => `${r.diagnostic.turn}-${r.diagnostic.step}`)).toEqual([
      '1-1',
      '1-2',
      '11-1',
      '11-2',
    ]);

    const { container } = render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} compact />
      </LocalizationProvider>,
    );

    expect(
      Array.from(container.querySelectorAll('[data-cache-turn]')).map((el) =>
        el.getAttribute('data-cache-turn'),
      ),
    ).toEqual(['11-2', '11-1', '1-2', '1-1']);

    i18n.dispose();
  });

  it('renders Level 1 outcome/empty-output badges on collapsed rows and Level 2 request params, reasoning/tool metrics, and error details on expand', () => {
    const i18n = createTavernI18nService({ initialLocale: 'zh-CN' });
    i18n.service.registerResources({
      namespace: 'widgets.cache-diagnostics',
      resources: { 'en-US': diagEnUs, 'zh-CN': diagZhCn },
    });

    const failureDiagnostics: readonly TurnCacheDiagnostic[] = [
      {
        turn: 1,
        step: 1,
        provider: 'google',
        model: 'gemini-4-hydrogen',
        inputTokens: 1500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 65543,
        reasoningTokens: 65543,
        missAttribution: 'cold-start',
        activatedLoreIds: [],
        activatedRuleIds: [],
        turnOutcome: 'max-tokens',
        emptyVisibleOutput: true,
        toolCallCount: 2,
        temperature: 0.85,
        maxTokens: 65536,
        reasoningEffort: 'high',
      },
      {
        turn: 2,
        step: 1,
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        missAttribution: 'normal-incremental',
        activatedLoreIds: [],
        activatedRuleIds: [],
        turnOutcome: 'error',
        errorMessage: '429 Too Many Requests',
        temperature: 0.7,
        maxTokens: 8192,
      },
    ];

    const summary = computeCacheWaterlineSummary(failureDiagnostics);
    const { container } = render(
      <LocalizationProvider l10n={i18n.service.getSnapshot().l10n}>
        <CacheWaterlineChart summary={summary} compact />
      </LocalizationProvider>,
    );

    // Collapsed Level 1 immediately surfaces failure/truncation/empty-output badges
    expect(container.querySelector('[data-cache-turn-outcome="max-tokens"]')?.textContent).toBe(
      '达到上限',
    );
    expect(container.querySelector('[data-cache-turn-empty-output="true"]')?.textContent).toBe(
      '空输出',
    );
    expect(container.querySelector('[data-cache-turn-outcome="error"]')?.textContent).toBe('失败');

    // Expand Turn 1 -> surfaces reasoningTokens, toolCallCount, temperature, maxTokens, reasoningEffort & empty output callout
    const toggle1 = container.querySelector('[data-cache-turn-toggle="1-1"]');
    if (toggle1 instanceof HTMLElement) {
      fireEvent.click(toggle1);
    }
    const details1 = container.querySelector('[data-cache-turn-details="1-1"]');
    expect(details1).not.toBeNull();
    expect(details1?.textContent).toContain('推理 65,543 tok');
    expect(details1?.textContent).toContain('工具调用 2 次');
    expect(details1?.textContent).toContain('温度 0.85');
    expect(details1?.textContent).toContain('上限 65,536');
    expect(details1?.textContent).toContain('思考 high');
    expect(details1?.querySelector('[data-cache-turn-outcome-detail="true"]')).not.toBeNull();

    // Expand Turn 2 -> surfaces synthesized 0-token errorMessage & effective request params
    const toggle2 = container.querySelector('[data-cache-turn-toggle="2-1"]');
    if (toggle2 instanceof HTMLElement) {
      fireEvent.click(toggle2);
    }
    const details2 = container.querySelector('[data-cache-turn-details="2-1"]');
    expect(details2?.textContent).toContain('429 Too Many Requests');
    expect(details2?.textContent).toContain('温度 0.70');
    expect(details2?.textContent).toContain('上限 8,192');

    i18n.dispose();
  });
});
