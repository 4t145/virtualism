// @vitest-environment happy-dom
import { FluentResource } from '@fluent/bundle';
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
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
import { createTavernThemeService } from '../../shared/theme.ts';
import { Badge, type TavernShellContextValue, TavernShellProvider } from '../../shared/ui.ts';
import { SettingsPage } from '../settings.tsx';
import settingsEnUs from './i18n/en-US.ftl';
import settingsZhCn from './i18n/zh-CN.ftl';
import type { ProviderDirectoryRow } from './model/provider-directory.ts';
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
}): {
  readonly shell: TavernShellContextValue;
  readonly dispose: () => void;
} {
  const i18nCtrl = createSettingsTestI18n(options.locale ?? 'zh-CN');
  const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
  const a2ui = createTavernA2UIService();
  const liveSession = createTavernLiveSessionBridge();
  const rpc = createTavernRpcClient({
    call: async () => ({
      ok: false,
      error: { code: 'UNUSED', message: 'unused', details: {} },
    }),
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
    activeSessionId: undefined,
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

  it('uses balanced sm:grid-cols-2 rows with justify-end aligned fields in ModelsSection custom gateway and expanded provider editors', () => {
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
      render(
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

      // 1. Custom Compatible Gateway form uses sm:grid-cols-2 with justify-end on all 6 paired cells
      const customRouteInput = screen.getByRole('textbox', { name: '自定义网关路由 ID' });
      const customNameInput = screen.getByRole('textbox', { name: '自定义网关显示名称' });
      const customProtocolTrigger = screen.getByRole('combobox', { name: '传输协议' });
      const customBaseUrlInput = screen.getByRole('textbox', { name: '自定义网关 Base URL' });
      const customCredRefInput = screen.getByRole('textbox', { name: '服务商凭据环境变量引用' });
      const customSecretInput = screen.getByLabelText('服务商 API 密钥值');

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

      // 2. Provider row keeps Configure button pinned and expands into aligned sm:grid-cols-2 form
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
    } finally {
      i18n.dispose();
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

      // Verify AppearanceControls radiogroup alignment & min-w-0 cards
      const appearanceView = render(
        <LocalizationProvider l10n={shell.i18n.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <AppearanceControls />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const radiogroups = within(appearanceView.container).getAllByRole('radiogroup');
      expect(radiogroups).toHaveLength(3);
      for (const group of radiogroups) {
        expect(group.className).toContain('items-stretch');
        const labels = group.querySelectorAll('label');
        expect(labels.length).toBeGreaterThanOrEqual(2);
        for (const label of labels) {
          expect(label.className).toContain('min-w-0');
          expect(label.className).toContain('h-full');
        }
      }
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
});
