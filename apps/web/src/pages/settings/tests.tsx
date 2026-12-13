// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { FluentResource } from '@fluent/bundle';
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { parseThemeId, SessionId, VIRTUALISM_RPC_SCHEMAS } from '@virtualism/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import imageGenEnUs from '../../entities/image-gen/i18n/en-US.ftl';
import imageGenZhCn from '../../entities/image-gen/i18n/zh-CN.ftl';
import pluginMarketEnUs from '../../features/plugin-market/i18n/en-US.ftl';
import pluginMarketZhCn from '../../features/plugin-market/i18n/zh-CN.ftl';
import { PluginMarketWorkspace } from '../../features/plugin-market.ts';
import prefsSwitchEnUs from '../../features/preferences-switch/i18n/en-US.ftl';
import prefsSwitchZhCn from '../../features/preferences-switch/i18n/zh-CN.ftl';
import { AppearanceControls } from '../../features/preferences-switch.ts';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import type { TavernSettingsSectionId } from '../../shared/slots.ts';
import {
  createTavernThemeService,
  DEFAULT_THEME_ID,
  OBSIDIAN_PRESET,
  PARCHMENT_THEME_ID,
} from '../../shared/theme.ts';
import { Badge, type TavernShellContextValue, TavernShellProvider } from '../../shared/ui.ts';
import { SettingsPage } from '../settings.tsx';
import settingsEnUs from './i18n/en-US.ftl';
import settingsZhCn from './i18n/zh-CN.ftl';
import { COMMON_CREDENTIAL_REFS, type ProviderDirectoryRow } from './model/provider-directory.ts';
import { CredentialsSection } from './ui/credentials-section.tsx';
import { ModelsSection } from './ui/models-section.tsx';

function createSettingsTestI18n(locale: 'zh-CN' | 'en-US') {
  const controller = createTavernI18nService({ initialLocale: locale });
  const disposers = [
    controller.service.registerResources({
      namespace: 'pages.settings',
      resources: { 'zh-CN': settingsZhCn, 'en-US': settingsEnUs },
    }),
    controller.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    }),
    controller.service.registerResources({
      namespace: 'features.plugin-market',
      resources: { 'zh-CN': pluginMarketZhCn, 'en-US': pluginMarketEnUs },
    }),
    controller.service.registerResources({
      namespace: 'features.preferences-switch',
      resources: { 'zh-CN': prefsSwitchZhCn, 'en-US': prefsSwitchEnUs },
    }),
  ];
  return {
    service: controller.service,
    l10n: controller.service.getSnapshot().l10n,
    dispose: () => {
      for (const dispose of disposers) {
        dispose();
      }
      controller.dispose();
    },
  };
}

function createTestShellContext(options: {
  readonly locale?: 'zh-CN' | 'en-US';
  readonly section?: TavernSettingsSectionId;
  readonly remote?: unknown;
  readonly rpcCall?: (
    channel: string,
    endpoint: string,
    payload: unknown,
  ) => Promise<
    | { readonly ok: true; readonly value: unknown }
    | {
        readonly ok: false;
        readonly error: {
          readonly code: string;
          readonly message: string;
          readonly details: Record<string, unknown>;
        };
      }
  >;
  readonly activeSessionId?: SessionId;
}): {
  readonly shell: TavernShellContextValue;
  readonly dispose: () => void;
} {
  const i18nCtrl = createSettingsTestI18n(options.locale ?? 'zh-CN');
  const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
  const a2ui = createTavernA2UIService();
  const liveSession = createTavernLiveSessionBridge();
  const rpc = createTavernRpcClient({
    call:
      options.rpcCall ??
      (async () => ({
        ok: false,
        error: { code: 'UNUSED', message: 'unused', details: {} },
      })),
  });

  const shell: TavernShellContextValue = {
    theme: themeCtrl.service,
    i18n: i18nCtrl.service,
    a2ui,
    liveSession,
    rpc,
    remote: (options.remote ?? {}) as TavernShellContextValue['remote'],
    activePanel: 'settings',
    previousWorkspacePanel: 'chat',
    activeSettingsSection: options.section ?? 'credentials',
    setActivePanel: () => undefined,
    openSettings: () => undefined,
    setSettingsSection: () => undefined,
    exitSettings: () => undefined,
    activeSessionId: options.activeSessionId,
    setActiveSessionId: () => undefined,
    renderSlot: () => null,
    SessionProvider: ({ children }) => <>{children}</>,
  };

  return {
    shell,
    dispose: () => {
      i18nCtrl.dispose();
      themeCtrl.dispose();
    },
  };
}

function extractFluentInventory(source: string): ReadonlyMap<
  string,
  {
    readonly hasValue: boolean;
    readonly attributes: readonly string[];
  }
> {
  const resource = new FluentResource(source);
  const map = new Map<
    string,
    { readonly hasValue: boolean; readonly attributes: readonly string[] }
  >();
  for (const entry of resource.body) {
    map.set(entry.id, {
      hasValue: entry.value !== null,
      attributes: Object.keys(entry.attributes).sort(),
    });
  }
  return map;
}

describe('pages/settings layout, styling invariants, and Fluent parity', () => {
  afterEach(() => {
    cleanup();
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      window.localStorage.clear();
    }
  });

  it('enforces shrink-0 and whitespace-nowrap on Badge so short status labels never wrap vertically', () => {
    render(
      <div>
        <Badge variant="success">已配置</Badge>
        <Badge variant="muted">未配置</Badge>
      </div>,
    );

    const configured = screen.getByText('已配置');
    const unconfigured = screen.getByText('未配置');
    expect(configured.className).toContain('shrink-0');
    expect(configured.className).toContain('whitespace-nowrap');
    expect(unconfigured.className).toContain('shrink-0');
    expect(unconfigured.className).toContain('whitespace-nowrap');
  });

  it('truncates 50+ char masked digests in CredentialsSection while keeping status badges, actions, and namespace pills unclipped', () => {
    const i18n = createSettingsTestI18n('zh-CN');
    const longMaskedDigest = `AQ.Ab${'•'.repeat(43)}RRLg`;
    expect(longMaskedDigest.length).toBeGreaterThanOrEqual(50);

    const namespaceNames = [
      'llm-deepseek',
      'llm-pi-ai',
      'llm-anthropic',
      'llm-openai',
      'session-defaults',
      'ui-theme',
    ];

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18n.l10n}>
          <CredentialsSection
            busy={false}
            credentials={{
              GEMINI_API_KEY: {
                configured: true,
                writable: true,
                masked: longMaskedDigest,
              },
              DEEPSEEK_API_KEY: {
                configured: false,
                writable: true,
              },
            }}
            directoryRows={[]}
            settingsDesc={{
              writable: true,
              hasDocument: true,
              namespaces: namespaceNames.map((ns) => ({
                ns,
                autoGenerate: false,
                applies: 'live',
                revision: 1,
                schema: {},
                secrets: [],
                value: {},
                user: {},
              })),
            }}
            onSaveCredential={async () => true}
            onUnsetCredential={async () => undefined}
          />
        </LocalizationProvider>,
      );

      // Find the GEMINI_API_KEY row and verify every column's overflow/wrapping protections
      const geminiCell = screen.getByText('GEMINI_API_KEY');
      expect(geminiCell.className).toContain('whitespace-nowrap');
      const geminiRow = geminiCell.closest('tr');
      expect(geminiRow).not.toBeNull();
      if (geminiRow !== null) {
        const statusBadge = within(geminiRow).getByText('已配置');
        expect(statusBadge.className).toContain('shrink-0');
        expect(statusBadge.className).toContain('whitespace-nowrap');
        expect(statusBadge.closest('td')?.className).toContain('whitespace-nowrap');

        const digestCell = within(geminiRow).getByText(longMaskedDigest);
        expect(digestCell.className).toContain('truncate');
        expect(digestCell.className).toContain('max-w-[9rem]');
        expect(digestCell.getAttribute('title')).toBe(longMaskedDigest);

        const fillButton = within(geminiRow).getByRole('button', { name: '填入写入栏' });
        const clearButton = within(geminiRow).getByRole('button', { name: '清除' });
        expect(fillButton.className).toContain('h-7');
        expect(fillButton.className).toContain('whitespace-nowrap');
        expect(clearButton.className).toContain('h-7');
        expect(clearButton.className).toContain('whitespace-nowrap');
        expect(fillButton.closest('td')?.className).toContain('whitespace-nowrap');
      }

      // Write credential row aligns 3 controls with h-9 button and minmax(0, ...) tracks
      const saveButton = screen.getByRole('button', { name: '保存凭据' });
      expect(saveButton.className).toContain('h-9');
      expect(saveButton.className).toContain('shrink-0');
      expect(saveButton.className).toContain('whitespace-nowrap');
      expect(saveButton.parentElement?.className).toContain(
        'sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]',
      );

      // Namespaces render as discrete monospace pills rather than a dot-joined CardDescription
      for (const ns of namespaceNames) {
        const pill = screen.getByText(ns);
        expect(pill.tagName).toBe('SPAN');
        expect(pill.className).toContain('font-mono');
        expect(pill.className).toContain('rounded-md');
        expect(pill.parentElement?.className).toContain('flex-wrap');
      }
      expect(container.textContent).not.toContain('llm-deepseek · llm-pi-ai');
    } finally {
      i18n.dispose();
    }
  });

  it('uses balanced sm:grid-cols-2 rows with justify-end aligned fields in expanded enabled provider editors and AddProviderDialog custom gateway tab', () => {
    const i18n = createSettingsTestI18n('zh-CN');
    const longMaskedDigest = `AQ.Ab${'•'.repeat(43)}RRLg`;

    const googleRow: ProviderDirectoryRow = {
      provider: 'google',
      displayName: 'Google',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'google'],
      declared: false,
      active: true,
      configuredInSettings: true,
      credentialRef: 'GEMINI_API_KEY',
      nativeEnvRefs: ['GEMINI_API_KEY'],
      supportsOAuth: false,
      credentialInfo: {
        configured: true,
        writable: true,
        masked: longMaskedDigest,
      },
      profile: {
        apiKeyEnv: 'GEMINI_API_KEY',
        modelIds: ['gemini-2.5-pro'],
      },
      featuredRank: 1,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ModelsSection
            busy={false}
            settingsReadOnly={false}
            modelCatalog={{
              defaultProvider: 'google',
              defaultModel: 'gemini-2.5-pro',
              routableProviders: ['google'],
              groups: [
                {
                  id: 'google',
                  name: 'Google',
                  models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }],
                },
              ],
              failures: [],
            }}
            accountState={null}
            directoryRows={[googleRow]}
            onSelectDefaultModel={async () => undefined}
            onSignIn={async () => undefined}
            onSignOut={async () => undefined}
            onSaveProviderRoute={async () => true}
            onDisableProviderRoute={async () => undefined}
            onDiscoverProviderModels={async () => null}
            onDiscoverCustomGateway={async () => null}
            onAddCustomGateway={async () => true}
          />
        </LocalizationProvider>,
      );

      // Standalone Custom Compatible Gateway card is removed from main view
      expect(screen.queryByRole('textbox', { name: '自定义网关路由 ID' })).toBeNull();

      // 1. Enabled provider row keeps Configure button pinned and expands into aligned sm:grid-cols-2 form
      const configureBtn = screen.getByRole('button', { name: '配置' });
      expect(configureBtn.className).toContain('shrink-0');
      expect(configureBtn.className).toContain('whitespace-nowrap');
      fireEvent.click(configureBtn);

      const maskedHeaderPreview = screen.getByText(longMaskedDigest);
      expect(maskedHeaderPreview.className).toContain('truncate');
      expect(maskedHeaderPreview.className).toContain('max-w-[9rem]');
      expect(maskedHeaderPreview.getAttribute('title')).toBe(longMaskedDigest);

      const providerBaseUrlInput = screen.getByRole('textbox', { name: '服务商 Base URL' });
      const providerGrid = providerBaseUrlInput.parentElement?.parentElement;
      expect(providerGrid?.className).toContain('sm:grid-cols-2');
      expect(providerBaseUrlInput.parentElement?.className).toContain('justify-end');

      // 2. Open AddProviderDialog -> Custom Compatible Gateway tab uses sm:grid-cols-2 with justify-end on all 6 paired cells
      const openAddBtn = container.querySelector('[data-open-add-provider="true"]');
      expect(openAddBtn instanceof HTMLButtonElement).toBe(true);
      if (openAddBtn instanceof HTMLButtonElement) {
        fireEvent.click(openAddBtn);
      }

      const dialog = document.querySelector('[data-add-provider-dialog="true"]');
      expect(dialog instanceof HTMLElement).toBe(true);
      if (dialog instanceof HTMLElement) {
        const customTab = within(dialog).getByRole('tab', { name: '自定义兼容网关' });
        fireEvent.mouseDown(customTab);
        fireEvent.click(customTab);

        const customRouteInput = within(dialog).getByRole('textbox', { name: '自定义网关路由 ID' });
        const customNameInput = within(dialog).getByRole('textbox', {
          name: '自定义网关显示名称',
        });
        const customProtocolTrigger = within(dialog).getByRole('combobox', { name: '传输协议' });
        const customBaseUrlInput = within(dialog).getByRole('textbox', {
          name: '自定义网关 Base URL',
        });
        const customCredRefInput = within(dialog).getByRole('textbox', {
          name: '服务商凭据环境变量引用',
        });
        const customSecretInput = within(dialog).getByLabelText('服务商 API 密钥值');

        const customGrid = customRouteInput.parentElement?.parentElement;
        expect(customGrid).not.toBeNull();
        expect(customGrid?.className).toContain('sm:grid-cols-2');
        expect(customGrid?.className).not.toContain('md:grid-cols-3');

        for (const control of [
          customRouteInput,
          customNameInput,
          customProtocolTrigger,
          customBaseUrlInput,
          customCredRefInput,
          customSecretInput,
        ]) {
          const cell = control.parentElement;
          expect(cell?.className).toContain('flex');
          expect(cell?.className).toContain('min-w-0');
          expect(cell?.className).toContain('flex-col');
          expect(cell?.className).toContain('justify-end');
        }
      }
    } finally {
      i18n.dispose();
    }
  });

  it('cascades Provider / Model / Effort cleanly in Default Model Route selector and disables Effort for non-reasoning models', async () => {
    const i18n = createSettingsTestI18n('zh-CN');
    const selections: Array<{
      readonly provider: string;
      readonly model: string;
      readonly effort: string | undefined;
    }> = [];

    const catalogGroups = [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        models: [
          {
            id: 'deepseek-reasoner',
            name: 'DeepSeek Reasoner',
            reasoning: {
              defaultEffort: 'medium',
              efforts: [
                { id: 'low', name: 'Low' },
                { id: 'medium', name: 'Medium' },
                { id: 'high', name: 'High' },
              ],
            },
          },
          {
            id: 'deepseek-chat',
            name: 'DeepSeek Chat',
          },
        ],
      },
      {
        id: 'openai',
        name: 'OpenAI',
        models: [
          {
            id: 'o3',
            name: 'OpenAI o3',
            reasoning: {
              defaultEffort: 'high',
              efforts: [
                { id: 'medium', name: 'Medium' },
                { id: 'high', name: 'High' },
              ],
            },
          },
        ],
      },
    ];

    try {
      const renderCascade = (
        defaultProvider: string,
        defaultModel: string,
        defaultReasoningEffort?: string,
      ) => (
        <LocalizationProvider l10n={i18n.l10n}>
          <ModelsSection
            busy={false}
            settingsReadOnly={false}
            modelCatalog={{
              defaultProvider,
              defaultModel,
              ...(defaultReasoningEffort !== undefined ? { defaultReasoningEffort } : {}),
              routableProviders: ['deepseek', 'openai'],
              groups: catalogGroups,
              failures: [],
            }}
            accountState={null}
            directoryRows={[]}
            onSelectDefaultModel={async (provider, model, effort) => {
              selections.push({ provider, model, effort });
            }}
            onSignIn={async () => undefined}
            onSignOut={async () => undefined}
            onSaveProviderRoute={async () => true}
            onDisableProviderRoute={async () => undefined}
            onDiscoverProviderModels={async () => null}
            onDiscoverCustomGateway={async () => null}
            onAddCustomGateway={async () => true}
          />
        </LocalizationProvider>
      );

      const view = render(renderCascade('deepseek', 'deepseek-reasoner', 'medium'));

      // 3-column horizontal cascade grid + badge with effort label
      const cascadeGrid = view.container.querySelector('[data-default-model-cascade="true"]');
      expect(cascadeGrid?.className).toContain('sm:grid-cols-3');
      expect(screen.getByText('默认模型：deepseek / deepseek-reasoner · Medium')).toBeTruthy();

      // 1. Switch Effort (Medium -> High)
      const effortTrigger = view.container.querySelector('[data-default-route-effort="true"]');
      expect(effortTrigger?.getAttribute('data-effort-configurable')).toBe('true');
      if (effortTrigger instanceof HTMLElement) {
        fireEvent.keyDown(effortTrigger, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'High' }));
      expect(selections[0]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        effort: 'high',
      });

      // 2. Switch Provider (deepseek -> openai): picks first model (`o3`) and preserves supported effort (`medium`)
      const providerTrigger = view.container.querySelector('[data-default-route-provider="true"]');
      if (providerTrigger instanceof HTMLElement) {
        fireEvent.keyDown(providerTrigger, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'OpenAI (openai)' }));
      expect(selections[1]).toEqual({
        provider: 'openai',
        model: 'o3',
        effort: 'medium',
      });

      // 3. Switch Model to non-reasoning (`deepseek-chat`) -> resolves effort to `undefined`
      const modelTrigger = view.container.querySelector('[data-default-route-model="true"]');
      if (modelTrigger instanceof HTMLElement) {
        fireEvent.keyDown(modelTrigger, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'DeepSeek Chat' }));
      expect(selections[2]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-chat',
        effort: undefined,
      });

      // 4. Re-render on non-reasoning model -> Effort Select is disabled and displays localized fallback
      view.rerender(renderCascade('deepseek', 'deepseek-chat'));
      expect(screen.getByText('默认模型：deepseek / deepseek-chat')).toBeTruthy();
      const disabledEffortTrigger = view.container.querySelector(
        '[data-default-route-effort="true"]',
      );
      expect(disabledEffortTrigger?.getAttribute('data-effort-configurable')).toBe('false');
      expect(disabledEffortTrigger?.hasAttribute('disabled')).toBe(true);
      expect(disabledEffortTrigger?.textContent).toContain('标准推理（无档位）');

      // 5. Switch from non-reasoning model back to reasoning model (`deepseek-reasoner`) -> applies `defaultEffort: 'medium'`
      const modelTrigger2 = view.container.querySelector('[data-default-route-model="true"]');
      if (modelTrigger2 instanceof HTMLElement) {
        fireEvent.keyDown(modelTrigger2, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'DeepSeek Reasoner' }));
      expect(selections[3]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        effort: 'medium',
      });
    } finally {
      i18n.dispose();
    }
  });

  it('hides dormant providers from ModelsSection main view and enables built-in or custom providers via AddProviderDialog', async () => {
    const i18n = createSettingsTestI18n('zh-CN');
    const savedBuiltins: Array<{ readonly provider: string; readonly secret: string }> = [];
    const savedCustom: Array<{
      readonly routeId: string;
      readonly baseUrl: string;
      readonly modelsText: string;
    }> = [];

    const rows: readonly ProviderDirectoryRow[] = [
      {
        provider: 'deepseek',
        displayName: 'DeepSeek',
        settingsNs: 'llm-deepseek',
        settingsPath: [],
        declared: false,
        active: true,
        configuredInSettings: true,
        credentialRef: 'DEEPSEEK_API_KEY',
        nativeEnvRefs: ['DEEPSEEK_API_KEY'],
        supportsOAuth: false,
        credentialInfo: { configured: true, writable: true, masked: 'sk-...11' },
        profile: { apiKeyEnv: 'DEEPSEEK_API_KEY', modelIds: [] },
        featuredRank: 0,
      },
      {
        provider: 'anthropic',
        displayName: 'Anthropic',
        settingsNs: 'llm-pi-ai',
        settingsPath: ['providers', 'anthropic'],
        declared: false,
        active: false,
        configuredInSettings: false,
        credentialRef: 'ANTHROPIC_API_KEY',
        nativeEnvRefs: ['ANTHROPIC_API_KEY'],
        supportsOAuth: false,
        profile: { modelIds: [] },
        featuredRank: 2,
      },
      {
        provider: 'openai',
        displayName: 'OpenAI',
        settingsNs: 'llm-pi-ai',
        settingsPath: ['providers', 'openai'],
        declared: false,
        active: false,
        configuredInSettings: false,
        credentialRef: 'OPENAI_API_KEY',
        nativeEnvRefs: ['OPENAI_API_KEY'],
        supportsOAuth: false,
        profile: { modelIds: [] },
        featuredRank: 3,
      },
    ];

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ModelsSection
            busy={false}
            settingsReadOnly={false}
            modelCatalog={{
              defaultProvider: 'deepseek',
              defaultModel: 'deepseek-chat',
              routableProviders: ['deepseek'],
              groups: [
                {
                  id: 'deepseek',
                  name: 'DeepSeek',
                  models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
                },
              ],
              failures: [],
            }}
            accountState={null}
            directoryRows={rows}
            onSelectDefaultModel={async () => undefined}
            onSignIn={async () => undefined}
            onSignOut={async () => undefined}
            onSaveProviderRoute={async (row, draft) => {
              savedBuiltins.push({ provider: row.provider, secret: draft.secretValue });
              return true;
            }}
            onDisableProviderRoute={async () => undefined}
            onDiscoverProviderModels={async () => null}
            onDiscoverCustomGateway={async () => null}
            onAddCustomGateway={async (draft) => {
              savedCustom.push({
                routeId: draft.routeId,
                baseUrl: draft.baseUrl,
                modelsText: draft.modelsText,
              });
              return true;
            }}
          />
        </LocalizationProvider>,
      );

      // Main card lists ONLY enabled providers; dormant rows and custom gateway form are hidden
      const enabledCard = container.querySelector('[data-enabled-providers-card="true"]');
      expect(enabledCard instanceof HTMLElement).toBe(true);
      if (enabledCard instanceof HTMLElement) {
        expect(within(enabledCard).getByText('已启用服务商 (1)')).toBeTruthy();
        expect(within(enabledCard).getByText('DEEPSEEK_API_KEY')).toBeTruthy();
        expect(within(enabledCard).queryByText('ANTHROPIC_API_KEY')).toBeNull();
        expect(within(enabledCard).queryByText('OPENAI_API_KEY')).toBeNull();
        expect(within(enabledCard).queryByText('未启用')).toBeNull();
      }
      expect(screen.queryByRole('textbox', { name: '自定义网关路由 ID' })).toBeNull();

      // Open AddProviderDialog -> Tab 1 lists dormant built-in providers with search
      const openAddBtn = container.querySelector('[data-open-add-provider="true"]');
      expect(openAddBtn instanceof HTMLButtonElement).toBe(true);
      if (openAddBtn instanceof HTMLButtonElement) {
        fireEvent.click(openAddBtn);
      }

      const dialog1 = document.querySelector('[data-add-provider-dialog="true"]');
      expect(dialog1 instanceof HTMLElement).toBe(true);
      if (dialog1 instanceof HTMLElement) {
        expect(within(dialog1).getByRole('tab', { name: '内置服务商 (2)' })).toBeTruthy();
        expect(dialog1.querySelector('[data-select-dormant-provider="anthropic"]')).not.toBeNull();
        expect(dialog1.querySelector('[data-select-dormant-provider="openai"]')).not.toBeNull();

        // Search narrows dormant list to Anthropic only
        const searchInput = within(dialog1).getByRole('textbox', { name: '搜索模型服务商' });
        fireEvent.change(searchInput, { target: { value: 'anthropic' } });
        expect(dialog1.querySelector('[data-select-dormant-provider="anthropic"]')).not.toBeNull();
        expect(dialog1.querySelector('[data-select-dormant-provider="openai"]')).toBeNull();

        // Click Anthropic -> reveals aligned config form with Back button
        const anthropicBtn = dialog1.querySelector('[data-select-dormant-provider="anthropic"]');
        if (anthropicBtn instanceof HTMLButtonElement) {
          fireEvent.click(anthropicBtn);
        }
        expect(dialog1.querySelector('[data-add-provider-back="true"]')).not.toBeNull();

        const secretInput = within(dialog1).getByLabelText('服务商 API 密钥值');
        fireEvent.change(secretInput, { target: { value: 'sk-ant-test-key' } });
        fireEvent.click(within(dialog1).getByRole('button', { name: '保存并启用路由' }));
      }

      // Dialog auto-closes on successful save
      await waitFor(() => {
        expect(savedBuiltins).toEqual([{ provider: 'anthropic', secret: 'sk-ant-test-key' }]);
        expect(document.querySelector('[data-add-provider-dialog="true"]')).toBeNull();
      });

      // Reopen dialog -> switch to Custom Compatible Gateway tab and register gateway
      if (openAddBtn instanceof HTMLButtonElement) {
        fireEvent.click(openAddBtn);
      }
      const dialog2 = document.querySelector('[data-add-provider-dialog="true"]');
      expect(dialog2 instanceof HTMLElement).toBe(true);
      if (dialog2 instanceof HTMLElement) {
        const customTab = within(dialog2).getByRole('tab', { name: '自定义兼容网关' });
        fireEvent.mouseDown(customTab);
        fireEvent.click(customTab);

        fireEvent.change(within(dialog2).getByRole('textbox', { name: '自定义网关路由 ID' }), {
          target: { value: 'local-vllm' },
        });
        fireEvent.change(within(dialog2).getByRole('textbox', { name: '自定义网关 Base URL' }), {
          target: { value: 'http://127.0.0.1:8000/v1' },
        });
        fireEvent.change(within(dialog2).getByRole('textbox', { name: '自定义网关模型列表' }), {
          target: { value: 'qwen-32b' },
        });
        fireEvent.click(within(dialog2).getByRole('button', { name: '注册并启用自定义网关' }));
      }

      await waitFor(() => {
        expect(savedCustom).toEqual([
          {
            routeId: 'local-vllm',
            baseUrl: 'http://127.0.0.1:8000/v1',
            modelsText: 'qwen-32b',
          },
        ]);
        expect(document.querySelector('[data-add-provider-dialog="true"]')).toBeNull();
      });
    } finally {
      i18n.dispose();
    }
  });

  it('preserves reasoningEffort metadata in SettingsPage and forwards it to models/setDefault and remote.session.selectModel', async () => {
    const activeSessionId = SessionId('sess-settings-effort');
    const setDefaultCalls: unknown[] = [];
    const selectModelCalls: unknown[] = [];
    let currentEffort: string | undefined = 'medium';

    const { shell, dispose } = createTestShellContext({
      locale: 'zh-CN',
      section: 'models',
      activeSessionId,
      rpcCall: async (_channel, endpoint, payload) => {
        if (endpoint === 'models/setDefault') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['models/setDefault'].request.parse(payload);
          setDefaultCalls.push(parsed);
          currentEffort = parsed.reasoningEffort;
          return {
            ok: true,
            value: {
              provider: parsed.provider,
              model: parsed.model,
              ...(parsed.reasoningEffort !== undefined
                ? { reasoningEffort: parsed.reasoningEffort }
                : {}),
            },
          };
        }
        return {
          ok: false,
          error: { code: 'UNUSED', message: endpoint, details: {} },
        };
      },
      remote: {
        models: {
          catalog: async () => ({
            ok: true,
            value: {
              default: {
                provider: 'deepseek',
                model: 'deepseek-reasoner',
                ...(currentEffort !== undefined ? { reasoningEffort: currentEffort } : {}),
              },
              routableProviders: ['deepseek'],
              groups: [
                {
                  id: 'deepseek',
                  name: 'DeepSeek',
                  models: [
                    {
                      id: 'deepseek-reasoner',
                      name: 'DeepSeek Reasoner',
                      reasoning: {
                        defaultEffort: 'medium',
                        efforts: [
                          { id: 'medium', name: 'Medium' },
                          { id: 'high', name: 'High' },
                        ],
                      },
                    },
                  ],
                },
              ],
              failures: [],
            },
          }),
        },
        account: {
          getState: async () => ({
            ok: true,
            value: { status: 'signed-out', links: { usageUrl: 'https://platform.deepseek.com' } },
          }),
        },
        settings: {
          describe: async () => ({
            ok: true,
            value: { writable: true, hasDocument: true, namespaces: [] },
          }),
        },
        llm: {
          listProviders: async () => ({ ok: true, value: [{ id: 'deepseek', name: 'DeepSeek' }] }),
          listConfigurableProviders: async () => ({ ok: true, value: [] }),
        },
        credentials: {
          describe: async () => ({ ok: true, value: {} }),
        },
        session: {
          selectModel: async (req: unknown) => {
            selectModelCalls.push(req);
            return { ok: true, value: { selected: true } };
          },
        },
      },
    });

    try {
      const { container } = render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <SettingsPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText('默认模型：deepseek / deepseek-reasoner · Medium')).toBeTruthy();
      });

      const effortTrigger = container.querySelector('[data-default-route-effort="true"]');
      if (effortTrigger instanceof HTMLElement) {
        fireEvent.keyDown(effortTrigger, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'High' }));

      await waitFor(() => {
        expect(setDefaultCalls).toHaveLength(1);
        expect(selectModelCalls).toHaveLength(1);
      });

      expect(setDefaultCalls[0]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
      });
      expect(selectModelCalls[0]).toEqual({
        sessionId: activeSessionId,
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
      });
      expect(screen.getByText('已同步更新：deepseek / deepseek-reasoner (high)')).toBeTruthy();
    } finally {
      dispose();
    }
  });

  it('protects SettingsPage outer flex container, PluginMarketWorkspace URL pills, and AppearanceControls card grids', async () => {
    const longIndexUrl =
      'https://extensions.example.com/community/registry/v2/extremely-long-feed-index-url/manifest.json';

    const { shell, dispose } = createTestShellContext({
      locale: 'zh-CN',
      section: 'credentials',
      remote: {
        models: {
          catalog: async () => ({
            ok: true,
            value: {
              default: { provider: 'deepseek', model: 'deepseek-chat' },
              routableProviders: [],
              groups: [],
              failures: [],
            },
          }),
        },
        account: {
          getState: async () => ({
            ok: true,
            value: { status: 'signed-out', links: { usageUrl: 'https://platform.deepseek.com' } },
          }),
        },
        settings: {
          describe: async () => ({
            ok: true,
            value: { writable: true, hasDocument: true, namespaces: [] },
          }),
        },
        llm: {
          listProviders: async () => ({ ok: true, value: [] }),
          listConfigurableProviders: async () => ({ ok: true, value: [] }),
        },
        credentials: {
          describe: async () => ({ ok: true, value: {} }),
        },
        pluginManager: {
          listBundles: async () => ({ ok: true, value: [] }),
        },
        pluginMarket: {
          listIndexes: async () => ({
            ok: true,
            value: [{ url: longIndexUrl }],
          }),
          search: async () => ({
            ok: true,
            value: { entries: [] },
          }),
        },
      },
    });

    try {
      const { container } = render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <SettingsPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const sectionEl = container.querySelector('section');
      expect(sectionEl?.className).toContain('min-w-0');
      expect(sectionEl?.firstElementChild?.className).toContain('min-w-0');
      const refreshBtn = screen.getByRole('button', { name: '刷新' });
      expect(refreshBtn.className).toContain('shrink-0');
      expect(refreshBtn.className).toContain('whitespace-nowrap');

      cleanup();

      // Verify PluginMarketWorkspace discover index URL truncation + non-wrapping actions
      render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <PluginMarketWorkspace
              defaultTab="discover"
              onImportDownloadedBundle={async () => undefined}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        const indexBtn = screen.getByTitle(longIndexUrl);
        expect(indexBtn.className).toContain('max-w-[20rem]');
        expect(indexBtn.className).toContain('truncate');
        expect(indexBtn.className).toContain('sm:max-w-[28rem]');
      });

      const addSourceBtn = screen.getByRole('button', { name: '添加索引' });
      expect(addSourceBtn.className).toContain('shrink-0');
      expect(addSourceBtn.className).toContain('whitespace-nowrap');
      expect(addSourceBtn.parentElement?.className).toContain('min-w-0');

      const searchBtn = screen.getByRole('button', { name: '搜索' });
      expect(searchBtn.className).toContain('shrink-0');
      expect(searchBtn.className).toContain('whitespace-nowrap');
      expect(searchBtn.parentElement?.className).toContain('min-w-0');

      cleanup();

      // Verify AppearanceControls enforces bounded 3-way radiogroup for Appearance Mode
      // and O(1) horizontal dropdown rows for Color Theme & Interface Language (zero live preview strip)
      const appearanceView = render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <AppearanceControls />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(appearanceView.container.querySelector('[data-theme-live-preview="true"]')).toBeNull();

      const radiogroups = within(appearanceView.container).getAllByRole('radiogroup');
      expect(radiogroups).toHaveLength(1);
      const schemeGroup = radiogroups[0];
      expect(schemeGroup).toBeDefined();
      if (schemeGroup !== undefined) {
        expect(schemeGroup.className).toContain('items-stretch');
        const labels = schemeGroup.querySelectorAll('label');
        expect(labels).toHaveLength(3);
        for (const label of labels) {
          expect(label.className).toContain('min-w-0');
          expect(label.className).toContain('h-full');
        }
      }

      const themeCard = appearanceView.container.querySelector('[data-theme-preset-picker="true"]');
      const themeTrigger = appearanceView.container.querySelector(
        '[data-theme-combobox-trigger="true"]',
      );
      expect(themeCard instanceof HTMLElement).toBe(true);
      expect(themeTrigger instanceof HTMLButtonElement).toBe(true);
      expect(themeCard?.firstElementChild?.className).toContain('min-w-0');
      expect(themeCard?.firstElementChild?.className).toContain('sm:flex-row');

      const localeCard = appearanceView.container.querySelector('[data-locale-picker="true"]');
      const localeTrigger = appearanceView.container.querySelector(
        '[data-locale-select-trigger="true"]',
      );
      expect(localeCard instanceof HTMLElement).toBe(true);
      expect(localeTrigger instanceof HTMLButtonElement).toBe(true);
      expect(localeCard?.firstElementChild?.className).toContain('min-w-0');
      expect(localeCard?.firstElementChild?.className).toContain('sm:flex-row');
    } finally {
      dispose();
    }
  });

  it('maintains 100% Fluent message and attribute parity between zh-CN.ftl and en-US.ftl', () => {
    const zhInventory = extractFluentInventory(settingsZhCn);
    const enInventory = extractFluentInventory(settingsEnUs);

    const zhIds = [...zhInventory.keys()].sort();
    const enIds = [...enInventory.keys()].sort();
    expect(zhIds).toEqual(enIds);
    expect(zhIds.length).toBeGreaterThan(50);

    for (const id of zhIds) {
      const zhEntry = zhInventory.get(id);
      const enEntry = enInventory.get(id);
      expect(zhEntry).toBeDefined();
      expect(enEntry).toBeDefined();
      expect(zhEntry?.hasValue).toBe(enEntry?.hasValue);
      expect(zhEntry?.attributes).toEqual(enEntry?.attributes);
    }
  });

  it('scales AppearanceControls theme combobox to 12+ presets with O(1) inline footprint, portal search, label fallback, and keyboard navigation', () => {
    const { shell, dispose } = createTestShellContext({
      locale: 'zh-CN',
      section: 'appearance',
    });

    const extraThemeSpecs = [
      { id: 'nord-frost', labelMessageId: 'theme-preset-nord-frost', zhLabel: '北欧霜蓝' },
      { id: 'solar-sand', labelMessageId: 'theme-preset-solar-sand', zhLabel: '暖沙日光' },
      { id: 'forest-moss', labelMessageId: 'theme-preset-forest-moss', zhLabel: '冷杉苔绿' },
      { id: 'slate-mono', labelMessageId: 'theme-preset-slate-mono', zhLabel: '石板单色' },
      { id: 'copper-dusk', labelMessageId: 'theme-preset-copper-dusk', zhLabel: '暮铜低饱和' },
      { id: 'ocean-ink', labelMessageId: 'theme-preset-ocean-ink', zhLabel: '深海墨蓝' },
      { id: 'paper-warm', labelMessageId: 'theme-preset-paper-warm', zhLabel: '米白宣纸' },
      { id: 'graphite-pro', labelMessageId: 'theme-preset-graphite-pro', zhLabel: '石墨灰阶' },
      { id: 'amber-terminal', labelMessageId: 'theme-preset-amber-terminal', zhLabel: '琥珀终端' },
      { id: 'jade-mist', labelMessageId: 'theme-preset-jade-mist', zhLabel: '青玉雾色' },
      { id: 'crimson-night', labelMessageId: 'theme-preset-crimson-night', zhLabel: '绯红暗夜' },
      // Plugin theme without any registered Fluent message — must display `preset.id` instead of raw message ID
      { id: 'plugin-untranslated', labelMessageId: 'theme-preset-missing-key', zhLabel: undefined },
    ] as const;

    const disposeFtl = shell.i18n.registerResources({
      namespace: 'tests.extra-themes',
      resources: {
        'zh-CN': extraThemeSpecs
          .filter((item) => item.zhLabel !== undefined)
          .map((item) => `${item.labelMessageId} = ${item.zhLabel}`)
          .join('\n'),
        'en-US': extraThemeSpecs
          .filter((item) => item.zhLabel !== undefined)
          .map((item) => `${item.labelMessageId} = ${item.id}`)
          .join('\n'),
      },
    });

    const themeDisposers = extraThemeSpecs.map((spec) =>
      shell.theme.registerThemePreset({
        id: parseThemeId(spec.id),
        labelMessageId: spec.labelMessageId,
        radiusBase: OBSIDIAN_PRESET.radiusBase,
        schemes: OBSIDIAN_PRESET.schemes,
      }),
    );

    try {
      const { container } = render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <AppearanceControls />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const picker = container.querySelector('[data-theme-preset-picker="true"]');
      expect(picker instanceof HTMLElement).toBe(true);
      if (!(picker instanceof HTMLElement)) {
        return;
      }

      // O(1) inline footprint: zero fake live preview strip, zero inline theme tiles/options, single combobox trigger + preset count badge
      expect(container.querySelector('[data-theme-live-preview="true"]')).toBeNull();
      expect(picker.querySelectorAll('[data-theme-option]')).toHaveLength(0);
      expect(document.querySelector('[data-theme-combobox-popover="true"]')).toBeNull();
      expect(within(picker).getByText('15')).toBeTruthy();

      const trigger = picker.querySelector('[data-theme-combobox-trigger="true"]');
      expect(trigger instanceof HTMLButtonElement).toBe(true);
      if (!(trigger instanceof HTMLButtonElement)) {
        return;
      }
      expect(shell.theme.getSnapshot().activeThemeId).toBe(DEFAULT_THEME_ID);
      expect(shell.theme.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
      expect(trigger.textContent).toContain('羊皮纸');
      expect(trigger.textContent).toContain('parchment');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');

      // Open popover in document.body -> all 15 options rendered inside floating listbox
      fireEvent.click(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');

      const popover = document.querySelector('[data-theme-combobox-popover="true"]');
      expect(popover instanceof HTMLElement).toBe(true);
      if (!(popover instanceof HTMLElement)) {
        return;
      }
      expect(popover.querySelectorAll('[data-theme-option]')).toHaveLength(15);
      // Inline card still contains 0 theme options because popover is portaled to document.body
      expect(picker.querySelectorAll('[data-theme-option]')).toHaveLength(0);

      // Untranslated plugin theme displays preset.id once (never raw message ID, never duplicated)
      const untranslatedOption = popover.querySelector('[data-theme-option="plugin-untranslated"]');
      expect(untranslatedOption?.textContent).toBe('plugin-untranslated');
      expect(untranslatedOption?.textContent).not.toContain('theme-preset-missing-key');

      // Filter by localized label (`北欧霜蓝`)
      const searchInput = popover.querySelector('[data-theme-search="true"]');
      expect(searchInput instanceof HTMLInputElement).toBe(true);
      if (!(searchInput instanceof HTMLInputElement)) {
        return;
      }
      fireEvent.change(searchInput, { target: { value: '北欧霜蓝' } });
      expect(popover.querySelectorAll('[data-theme-option]')).toHaveLength(1);
      expect(popover.querySelector('[data-theme-option="nord-frost"]')).not.toBeNull();

      // Filter by case-insensitive preset ID (`AMBER-TERM`)
      fireEvent.change(searchInput, { target: { value: 'AMBER-TERM' } });
      expect(popover.querySelectorAll('[data-theme-option]')).toHaveLength(1);
      expect(popover.querySelector('[data-theme-option="amber-terminal"]')).not.toBeNull();

      // Unmatched query renders empty search state
      fireEvent.change(searchInput, { target: { value: 'nonexistent-palette-xyz' } });
      expect(popover.querySelectorAll('[data-theme-option]')).toHaveLength(0);
      expect(popover.querySelector('[data-theme-search-empty="true"]')).not.toBeNull();

      // Filter back to `北欧霜蓝` and click option -> updates activeThemeId, closes popover, reflects label in trigger
      fireEvent.change(searchInput, { target: { value: '北欧霜蓝' } });
      const nordOption = popover.querySelector('[data-theme-option="nord-frost"]');
      expect(nordOption instanceof HTMLButtonElement).toBe(true);
      if (nordOption instanceof HTMLButtonElement) {
        fireEvent.click(nordOption);
      }
      expect(shell.theme.getSnapshot().activeThemeId).toBe(parseThemeId('nord-frost'));
      expect(document.querySelector('[data-theme-combobox-popover="true"]')).toBeNull();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.textContent).toContain('北欧霜蓝');

      // Reopen popover -> Escape closes it without changing theme
      fireEvent.click(trigger);
      const popover2 = document.querySelector('[data-theme-combobox-popover="true"]');
      expect(popover2 instanceof HTMLElement).toBe(true);
      const searchInput2 = popover2?.querySelector('[data-theme-search="true"]');
      expect(searchInput2 instanceof HTMLInputElement).toBe(true);
      if (searchInput2 instanceof HTMLInputElement) {
        fireEvent.keyDown(searchInput2, { key: 'Escape' });
      }
      expect(document.querySelector('[data-theme-combobox-popover="true"]')).toBeNull();
      expect(shell.theme.getSnapshot().activeThemeId).toBe(parseThemeId('nord-frost'));

      // Reopen popover -> ArrowDown advances from active (`nord-frost`) to next preset (`solar-sand`), Enter commits
      fireEvent.click(trigger);
      const popover3 = document.querySelector('[data-theme-combobox-popover="true"]');
      const searchInput3 = popover3?.querySelector('[data-theme-search="true"]');
      expect(searchInput3 instanceof HTMLInputElement).toBe(true);
      if (searchInput3 instanceof HTMLInputElement) {
        fireEvent.keyDown(searchInput3, { key: 'ArrowDown' });
        fireEvent.keyDown(searchInput3, { key: 'Enter' });
      }
      expect(shell.theme.getSnapshot().activeThemeId).toBe(parseThemeId('solar-sand'));
      expect(document.querySelector('[data-theme-combobox-popover="true"]')).toBeNull();
      expect(trigger.textContent).toContain('暖沙日光');

      // Reopen popover -> outside pointerdown closes it cleanly
      fireEvent.click(trigger);
      expect(document.querySelector('[data-theme-combobox-popover="true"]')).not.toBeNull();
      fireEvent.pointerDown(document.body);
      expect(document.querySelector('[data-theme-combobox-popover="true"]')).toBeNull();
    } finally {
      for (const disposeTheme of themeDisposers) {
        disposeTheme();
      }
      disposeFtl();
      dispose();
    }
  });

  it('keeps all web .ftl resources free of legacy roleplay/design-intent phrasing and maintains 100% zh-CN/en-US parity', () => {
    const webSrcRoot = path.resolve(import.meta.dirname, '../..');
    const ftlFiles: string[] = [];
    const walkFtl = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkFtl(fullPath);
        } else if (entry.name.endsWith('.ftl')) {
          ftlFiles.push(fullPath);
        }
      }
    };
    walkFtl(webSrcRoot);
    ftlFiles.sort();

    const zhFiles = ftlFiles.filter((filePath) => filePath.endsWith(`${path.sep}zh-CN.ftl`));
    expect(zhFiles.length).toBeGreaterThanOrEqual(21);

    const forbiddenPhrases = [
      '文学叙事',
      'Virtualism 酒馆',
      'Virtualism Tavern',
      '状态卷轴',
      'Mozilla Fluent',
      'Nix Flake',
    ] as const;

    for (const filePath of ftlFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const phrase of forbiddenPhrases) {
        expect(
          content,
          `${path.relative(webSrcRoot, filePath)} must not contain "${phrase}"`,
        ).not.toContain(phrase);
      }
    }

    for (const zhPath of zhFiles) {
      const enPath = zhPath.replace(/zh-CN\.ftl$/, 'en-US.ftl');
      const zhInv = extractFluentInventory(fs.readFileSync(zhPath, 'utf8'));
      const enInv = extractFluentInventory(fs.readFileSync(enPath, 'utf8'));
      const zhIds = [...zhInv.keys()].sort();
      const enIds = [...enInv.keys()].sort();
      expect(zhIds, `Key parity mismatch in ${path.relative(webSrcRoot, zhPath)}`).toEqual(enIds);
      for (const id of zhIds) {
        expect(zhInv.get(id)).toEqual(enInv.get(id));
      }
    }
  });

  it('exposes image-gen credential refs in COMMON_CREDENTIAL_REFS and mounts ImageGenSettingsCard inside SettingsPage models section', async () => {
    expect(COMMON_CREDENTIAL_REFS).toContain('SILICONFLOW_API_KEY');
    expect(COMMON_CREDENTIAL_REFS).toContain('DASHSCOPE_API_KEY');
    expect(COMMON_CREDENTIAL_REFS).toContain('FAL_KEY');

    const { shell, dispose } = createTestShellContext({
      locale: 'zh-CN',
      section: 'models',
      rpcCall: async (_channel, endpoint) => {
        if (endpoint === 'imageGen/getConfig') {
          return {
            ok: true,
            value: {
              defaultRouteId: 'auto',
              effectiveRouteId: 'google-gemini',
              routes: [
                {
                  route: {
                    id: 'google-gemini',
                    label: 'Google Gemini Image',
                    protocol: 'google-gemini',
                    enabled: true,
                    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                    model: 'gemini-2.5-flash-image',
                    apiKeyEnv: 'GEMINI_API_KEY',
                  },
                  builtin: true,
                  credentialConfigured: true,
                  ready: true,
                },
              ],
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
      remote: {
        models: {
          catalog: async () => ({
            ok: true,
            value: {
              default: { provider: '', model: '' },
              routableProviders: [],
              groups: [],
              failures: [],
            },
          }),
        },
        account: {
          getState: async () => ({
            ok: true,
            value: { status: 'signed-out', links: { usageUrl: 'https://platform.deepseek.com' } },
          }),
        },
        settings: {
          describe: async () => ({
            ok: true,
            value: { writable: true, hasDocument: true, namespaces: [] },
          }),
        },
        llm: {
          listProviders: async () => ({ ok: true, value: [] }),
          listConfigurableProviders: async () => ({ ok: true, value: [] }),
        },
        credentials: {
          describe: async () => ({ ok: true, value: {} }),
        },
      },
    });

    try {
      const { container } = render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <SettingsPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(container.querySelector('[data-image-gen-settings-card="true"]')).not.toBeNull();
        expect(
          container.querySelector('[data-image-gen-route-row="google-gemini"]'),
        ).not.toBeNull();
      });
    } finally {
      dispose();
    }
  });
});
