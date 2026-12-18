// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import * as CordisNamespace from '@deepseek-ai/cordis';
import { Context, type Plugin } from '@deepseek-ai/cordis';
import type { ClientRemote, SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import * as UiPrimitivesNamespace from '@deepseek-ai/dsh-client-ui-primitives/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {
  SlotCore as ClientSlotCore,
  ScopedStandardSourceBinding,
  SessionAreaProps,
  StandardSourceBinding,
} from '@deepseek-ai/dsh-client-ui-slots/client';
import * as UiSlotsNamespace from '@deepseek-ai/dsh-client-ui-slots/src/client/index.ts';
import { SlotCore as RawSlotCore } from '@deepseek-ai/dsh-client-ui-slots/src/client/index.ts';
import { LocalizationProvider } from '@fluent/react';
import * as ReactVirtualNamespace from '@tanstack/react-virtual';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  formatCasAssetUri,
  type MediaAssetSummary,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  parseThemeId,
  parseWorkspaceRelPath,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import * as ReactNamespace from 'react';
import * as ReactJsxRuntimeNamespace from 'react/jsx-runtime';
import * as ReactDomNamespace from 'react-dom';
import * as ReactDomClientNamespace from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import * as ZodNamespace from 'zod';
import { createTavernA2UIService, registerBuiltInA2UICatalog } from '../entities/a2ui-surface.ts';
import { MechanicRollCard } from '../entities/mechanic-roll.ts';
import { SpeechBubble } from '../entities/narrative-turn.ts';
import { CodeTrustDialog, createBundleImportFlowStore } from '../features/bundle-import.ts';
import { registerBuiltInRpCapabilities } from '../features/rp-capabilities.ts';
import { CanvasPage } from '../pages/canvas.tsx';
import { ChatPage } from '../pages/chat.tsx';
import { SettingsPage } from '../pages/settings.tsx';
import {
  createTavernI18nService,
  formatFluentAttribute,
  formatFluentMessage,
} from '../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../shared/live-session.ts';
import { createTavernRpcClient, resolveCasAssetUrl } from '../shared/rpc-client.ts';
import { TAVERN_CHILD_SLOT_SPECS, type TavernChildSlotKey } from '../shared/slots.ts';
import { createTavernStoryUIService, DEFAULT_STORY_RENDERER_ID } from '../shared/story-ui.ts';
import { createTavernStudioService } from '../shared/studio-extensions.ts';
import {
  createTavernThemeService,
  DEFAULT_THEME_ID,
  type DshThemeBridge,
  OBSIDIAN_THEME_ID,
  OSCILLOSCOPE_THEME_ID,
  PARCHMENT_THEME_ID,
  type ThemePresetDefinition,
} from '../shared/theme.ts';
import {
  SafeMarkdown,
  TavernCodeBlock,
  TavernDiffBlock,
  TavernJsonTree,
  type TavernShellContextValue,
  TavernShellProvider,
} from '../shared/ui.ts';
import { A2UISurfaceHost } from '../widgets/a2ui-surface-host.tsx';
import { DebugObservabilityPanel } from '../widgets/cache-diagnostics.tsx';
import { TurnRow } from '../widgets/chat-thread.tsx';
import { clearPersistedWorkspace, readPersistedWorkspace } from '../widgets/prompt-lanes-board.tsx';
import { DefaultStoryRenderer, StoryStageWidget } from '../widgets/story-stage.tsx';
import { registerBuiltInSliceI18nResources } from './i18n-bootstrap.ts';
import { createShellNavigationStore } from './navigation-store.ts';
import { TavernRootProviders } from './providers.tsx';
import * as shellPlugin from './shell-plugin.ts';

describe('app Phase 3 & 4 integration (i18n, theme DOM sync, dynamic slots, A2UI & UI)', () => {
  afterEach(() => {
    cleanup();
    clearPersistedWorkspace();
  });

  async function switchCanvasToEngineeringIde(container: HTMLElement): Promise<void> {
    const btn = await waitFor(() => {
      const el = container.querySelector('[data-studio-view-mode="engineering"]');
      if (!(el instanceof HTMLElement)) {
        throw new Error('Expected IDE View toggle button');
      }
      return el;
    });
    fireEvent.click(btn);
  }

  async function openWorkspaceCatalogPopup(container: HTMLElement): Promise<void> {
    if (container.querySelector('[data-studio-explorer="true"]') !== null) {
      return;
    }
    const btn = await waitFor(() => {
      const el = container.querySelector('[data-open-workspace-catalog="true"]');
      if (!(el instanceof HTMLElement)) {
        throw new Error('Expected Projects & Modules catalog popup trigger');
      }
      return el;
    });
    fireEvent.click(btn);
  }

  async function closeWorkspaceCatalogPopup(container: HTMLElement): Promise<void> {
    if (container.querySelector('[data-studio-explorer="true"]') === null) {
      return;
    }
    const btn = container.querySelector('[data-open-workspace-catalog="true"]');
    if (btn instanceof HTMLElement) {
      fireEvent.click(btn);
    }
  }

  async function confirmProjectTemplateDialog(templateId = 'blank'): Promise<void> {
    const dlg = await waitFor(() => {
      const el = document.querySelector('[data-create-project-template-dialog="true"]');
      if (!(el instanceof HTMLElement)) {
        throw new Error('Expected CreateProjectTemplateDialog');
      }
      return el;
    });
    const tplOpt = dlg.querySelector(`[data-project-template-option="${templateId}"]`);
    if (tplOpt instanceof HTMLElement) {
      fireEvent.click(tplOpt);
    }
    const confirmBtn = dlg.querySelector('[data-project-template-confirm="true"]');
    if (!(confirmBtn instanceof HTMLElement)) {
      throw new Error('Expected confirm button in CreateProjectTemplateDialog');
    }
    fireEvent.click(confirmBtn);
  }

  it('bootstraps all built-in slice Fluent bundles in zh-CN and en-US and cleanly disposes', () => {
    const i18nController = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nController.service);

    const zh = i18nController.service.getSnapshot().l10n;
    expect(formatFluentAttribute(zh, 'chat-composer-input', 'placeholder')).toContain(
      'Shift + Enter',
    );
    expect(
      formatFluentAttribute(zh, 'branch-switcher-status', 'aria-label', { current: 2, total: 5 }),
    ).toContain('2');
    expect(formatFluentMessage(zh, 'bundle-trust-dialog-title')).toContain('安全确认');
    expect(formatFluentMessage(zh, 'bundle-url-import-title')).toContain('URL');
    expect(formatFluentMessage(zh, 'chat-theater-launcher-title')).toContain('新建会话');
    expect(formatFluentMessage(zh, 'settings-title')).toContain('设置');
    expect(formatFluentMessage(zh, 'settings-plugins-upload-desc')).toContain('.vrecipe');
    expect(formatFluentMessage(zh, 'settings-plugins-upload-desc')).toContain('.vlayer');
    expect(
      formatFluentMessage(zh, 'market-static-import-layers-success', { name: 'pack-a', layers: 0 }),
    ).toBe('已导入 pack-a。');
    expect(
      formatFluentMessage(zh, 'market-static-import-layers-success', { name: 'pack-a', layers: 2 }),
    ).toBe('已导入 pack-a（共 2 层）。');
    expect(formatFluentMessage(zh, 'market-title')).toContain('扩展');
    expect(formatFluentMessage(zh, 'canvas-title')).toBe('图层工坊');
    expect(formatFluentMessage(zh, 'a2ui-modal-title')).toContain('交互');
    expect(formatFluentMessage(zh, 'lanes-tier0-heading')).toBe('常驻提示词');
    expect(formatFluentMessage(zh, 'lanes-prim-tab-scripts')).toBe('脚本与界面');
    expect(formatFluentMessage(zh, 'lanes-prim-tab-capabilities')).toBe('扩展能力');
    expect(formatFluentMessage(zh, 'rp-cap-cast-label')).toContain('角色');
    expect(formatFluentMessage(zh, 'rp-cap-openings-label')).toContain('开场');
    expect(formatFluentMessage(zh, 'lanes-explorer-heading')).toBe('资源目录');
    expect(formatFluentMessage(zh, 'lanes-tools-heading')).toBe('挂载工具');
    expect(formatFluentMessage(zh, 'lanes-studio-identity-title')).toBe('空白对话');
    expect(formatFluentMessage(zh, 'lanes-studio-ai-agent-btn')).toBe('AI 助手');
    expect(formatFluentMessage(zh, 'studio-agent-title')).toBe('AI 助手');
    expect(formatFluentMessage(zh, 'workspace-git-dialog-title')).toBe('版本管理');
    expect(formatFluentMessage(zh, 'cache-diag-title')).toContain('KV Cache');

    i18nController.service.setLocale('en-US');
    const en = i18nController.service.getSnapshot().l10n;
    expect(formatFluentAttribute(en, 'chat-composer-input', 'placeholder')).toContain(
      'Type a message',
    );
    expect(formatFluentMessage(en, 'chat-theater-launcher-title')).toBe('New Session');
    expect(formatFluentMessage(en, 'lanes-tier0-heading')).toBe('System Prompts');
    expect(formatFluentMessage(en, 'lanes-prim-tab-scripts')).toBe('Scripts & UI');
    expect(formatFluentMessage(en, 'lanes-prim-tab-capabilities')).toBe('Capabilities');
    expect(formatFluentMessage(en, 'rp-cap-cast-label')).toContain('Characters');
    expect(formatFluentMessage(en, 'rp-cap-openings-label')).toContain('Opening');
    expect(formatFluentMessage(en, 'lanes-explorer-heading')).toBe('Explorer');
    expect(formatFluentMessage(en, 'lanes-tools-heading')).toBe('Mounted Tools');
    expect(formatFluentMessage(en, 'lanes-studio-identity-title')).toBe('Blank Chat');
    expect(formatFluentMessage(en, 'lanes-studio-ai-agent-btn')).toBe('AI Copilot');
    expect(formatFluentMessage(en, 'studio-agent-title')).toBe('AI Copilot');
    expect(formatFluentMessage(en, 'workspace-git-dialog-title')).toBe('Version Control');
    expect(formatFluentMessage(en, 'cache-diag-title')).toContain('KV Cache');
    expect(formatFluentMessage(en, 'chat-composer-visibility-public')).toContain('Public');
    expect(
      formatFluentMessage(en, 'bundle-trust-dialog-desc', { pkgName: 'mod-x', entryCount: 1 }),
    ).toContain('1 executable code entry');
    expect(
      formatFluentMessage(en, 'bundle-trust-dialog-desc', { pkgName: 'mod-x', entryCount: 4 }),
    ).toContain('4 executable code entries');
    expect(formatFluentMessage(en, 'settings-plugins-upload-desc')).toContain('.vrecipe');
    expect(formatFluentMessage(en, 'settings-plugins-upload-desc')).toContain('.vlayer');
    expect(
      formatFluentMessage(en, 'market-static-import-layers-success', { name: 'pack-a', layers: 0 }),
    ).toBe('Imported pack-a.');
    expect(
      formatFluentMessage(en, 'market-static-import-layers-success', { name: 'pack-a', layers: 1 }),
    ).toBe('Imported pack-a (1 layer).');
    expect(
      formatFluentMessage(en, 'market-static-import-layers-success', { name: 'pack-a', layers: 3 }),
    ).toBe('Imported pack-a (3 layers).');

    disposeSlices();
    i18nController.dispose();
  });

  it('syncs data-vt-theme & data-vt-scheme on documentElement and body and handles dynamic theme disposal', () => {
    const controller = createTavernThemeService({
      initialThemeId: OSCILLOSCOPE_THEME_ID,
      initialPreference: 'dark',
      targetDocument: document,
    });

    expect(document.documentElement.getAttribute('data-vt-theme')).toBe('oscilloscope');
    expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('dark');
    expect(document.body.getAttribute('data-vt-theme')).toBe('oscilloscope');

    controller.service.setTheme(OBSIDIAN_THEME_ID);
    expect(document.documentElement.getAttribute('data-vt-theme')).toBe('obsidian');
    expect(document.body.getAttribute('data-vt-theme')).toBe('obsidian');

    controller.service.setTheme(PARCHMENT_THEME_ID);
    controller.service.setColorSchemePreference('light');
    expect(document.documentElement.getAttribute('data-vt-theme')).toBe('parchment');
    expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('light');

    const dynamicThemeId = parseThemeId('starlight');
    const dynamicTokens = controller.service.getSnapshot().presets[0]?.schemes.dark;
    expect(dynamicTokens).toBeDefined();
    if (dynamicTokens !== undefined) {
      const preset: ThemePresetDefinition = {
        id: dynamicThemeId,
        labelMessageId: 'theme-preset-starlight',
        radiusBase: '0.75rem',
        schemes: { light: dynamicTokens, dark: dynamicTokens },
      };
      const disposePreset = controller.service.registerThemePreset(preset);
      controller.service.setTheme(dynamicThemeId);
      expect(document.documentElement.getAttribute('data-vt-theme')).toBe('starlight');
      expect(document.documentElement.style.getPropertyValue('--vt-radius-base')).toBe('0.75rem');

      disposePreset();
      expect(document.documentElement.getAttribute('data-vt-theme')).toBe(DEFAULT_THEME_ID);
      expect(document.documentElement.getAttribute('data-vt-theme')).toBe('parchment');
      expect(document.documentElement.style.getPropertyValue('--vt-radius-base')).toBe('');
    }

    controller.dispose();
  });

  it('declares all 9 tavern.* child slots on SlotCore and cleanly cascades plugin disposal', () => {
    const core = new RawSlotCore() as unknown as ClientSlotCore;
    const disposeRoot = core.register(
      {
        name: 'root',
        children: TAVERN_CHILD_SLOT_SPECS,
      },
      ({ renderSlot }) => renderSlot('tavern.main.panel', {}, { entryKey: 'chat' }),
    );

    const allNineKeys: readonly TavernChildSlotKey[] = [
      'tavern.nav.rail',
      'tavern.main.panel',
      'tavern.chat.header',
      'tavern.message.bubble.addon',
      'tavern.message.inline',
      'tavern.message.actions',
      'tavern.sidebar.right',
      'tavern.composer.toolbar',
      'tavern.overlay.modal',
    ];
    expect(allNineKeys).toHaveLength(9);
    for (const key of allNineKeys) {
      expect(core.spec(key)).toBeDefined();
    }

    // Dynamic plugin contributes into multiple tavern.* slots
    const disposeNav = core.register({ name: 'tavern.nav.rail', id: 'plugin-tts-nav' }, () => null);
    const disposePanel = core.register(
      { name: 'tavern.main.panel', key: 'plugin-codex' },
      () => null,
    );
    const disposeAddon = core.register(
      { name: 'tavern.message.bubble.addon', id: 'plugin-tts-play' },
      () => null,
    );
    const disposeSidebar = core.register(
      { name: 'tavern.sidebar.right', id: 'plugin-hud' },
      () => null,
    );

    expect(core.entries('tavern.nav.rail')).toHaveLength(1);
    expect(core.entries('tavern.main.panel')).toHaveLength(1);
    expect(core.entries('tavern.message.bubble.addon')).toHaveLength(1);
    expect(core.entries('tavern.sidebar.right')).toHaveLength(1);

    // Individual plugin disposal leaves root and sibling slots intact
    disposeAddon();
    expect(core.entries('tavern.message.bubble.addon')).toHaveLength(0);
    expect(core.entries('tavern.sidebar.right')).toHaveLength(1);

    // Root disposal cascades across all 9 child slots cleanly
    disposeRoot();
    disposeNav();
    disposePanel();
    disposeSidebar();
    for (const key of allNineKeys) {
      expect(core.spec(key)).toBeUndefined();
      expect(core.entries(key)).toHaveLength(0);
    }
  });

  it('renders SpeechBubble with CAS emotion sprite, --vt-actor-hue, and CodeTrustDialog via Fluent', () => {
    const i18nController = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nController.service);

    const defaultSha = parseCasSha256('1'.repeat(64));
    const smileSha = parseCasSha256('2'.repeat(64));
    const elenaId = parseCharacterId('elena');

    const { container } = render(
      <LocalizationProvider l10n={i18nController.service.getSnapshot().l10n}>
        <SpeechBubble
          segment={{
            kind: 'speech',
            id: 'seg-0',
            characterId: elenaId,
            attributes: { emotion: 'happy' },
            markdown: 'Welcome to **The Lantern Inn**!',
            closed: true,
          }}
          character={{
            id: elenaId,
            version: '1.0.0',
            name: 'Elena',
            persona: { coreIdentity: 'Warm innkeeper' },
            presentation: {
              avatar: formatCasAssetUri(defaultSha),
              sprites: { happy: formatCasAssetUri(smileSha) },
              accentHue: 38,
            },
          }}
        />
      </LocalizationProvider>,
    );

    const img = screen.getByAltText('Avatar of Elena');
    expect(img.getAttribute('src')).toBe(`/api/virtualism/cas?sha256=${smileSha}`);
    expect(screen.getByText('Elena')).toBeTruthy();
    expect(screen.getByText('happy')).toBeTruthy();
    expect(container.innerHTML).toContain('--vt-actor-hue: 38');

    // Render CodeTrustDialog in awaiting-code-trust phase
    const importStore = createBundleImportFlowStore({
      api: {
        uploadBundle: async () => ({
          ok: false,
          error: { code: 'UNUSED', message: 'unused' },
        }),
        approveCodeTrust: async (stagingId) => ({
          ok: true,
          value: { stagingId, status: 'rejected' },
        }),
      },
    });
    importStore.presentPendingTrust({
      stagingId: 'stg-99',
      packageName: '@community/dice-pack',
      version: '2.0.0',
      codeEntries: ['lib/client.js'],
      externalCodeDeps: ['mathjs'],
      createdAtMs: 5000,
    });

    render(
      <LocalizationProvider l10n={i18nController.service.getSnapshot().l10n}>
        <CodeTrustDialog store={importStore} />
      </LocalizationProvider>,
    );

    expect(screen.getByText('Security Notice: Executable Plugin Code Detected')).toBeTruthy();
    expect(screen.getByText('lib/client.js')).toBeTruthy();
    expect(screen.getByText('mathjs')).toBeTruthy();

    disposeSlices();
    i18nController.dispose();
  });

  it('registers and unloads tavernTheme & tavernI18n services cleanly on Cordis Context', async () => {
    const rootCtx = new Context();
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });

    const fork = rootCtx.plugin((ctx) => {
      ctx.provide('tavernTheme', themeCtrl.service);
      ctx.provide('tavernI18n', i18nCtrl.service);
      ctx.effect(() => () => {
        i18nCtrl.dispose();
        themeCtrl.dispose();
      });
    });

    await fork;
    expect(rootCtx.get('tavernTheme')).toBe(themeCtrl.service);
    expect(rootCtx.get('tavernI18n')).toBe(i18nCtrl.service);

    await fork.dispose();
    expect(rootCtx.get('tavernTheme')).toBeUndefined();
    expect(rootCtx.get('tavernI18n')).toBeUndefined();
  });

  it('renders MechanicRollCard for dice_check, reveal_secret, and recall_memory via Fluent', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);

    render(
      <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
        <div>
          <MechanicRollCard
            invocation={{
              callId: 'c1',
              name: 'resolve_mechanic',
              argumentsRaw: '{"mechanicId":"dice_check","params":{"dc":14}}',
              status: 'success',
              resultJson: {
                mechanicId: 'dice_check',
                ok: true,
                rolls: [18],
                total: 20,
                dc: 14,
                outcome: 'critical_success',
              },
            }}
          />
          <MechanicRollCard
            invocation={{
              callId: 'c2',
              name: 'resolve_mechanic',
              argumentsRaw: '{"mechanicId":"reveal_secret","params":{"secretPath":"vault.code"}}',
              status: 'success',
              resultJson: {
                mechanicId: 'reveal_secret',
                ok: true,
                unlocked: true,
                secretPath: 'vault.code',
              },
            }}
          />
          <MechanicRollCard
            invocation={{
              callId: 'c3',
              name: 'resolve_mechanic',
              argumentsRaw: '{"mechanicId":"recall_memory","params":{"query":"lantern"}}',
              status: 'success',
              resultJson: {
                mechanicId: 'recall_memory',
                ok: true,
                matches: [{ turn: 1, snippet: 'Found brass lantern' }],
              },
            }}
          />
        </div>
      </LocalizationProvider>,
    );

    expect(screen.getByText('Dice Check')).toBeTruthy();
    expect(screen.getByText('Total 20')).toBeTruthy();
    expect(screen.getByText('Critical Success')).toBeTruthy();
    expect(screen.getByText('Condition met: vault.code')).toBeTruthy();
    expect(screen.getByText('Recalled 1 memory entry')).toBeTruthy();

    disposeSlices();
    i18nCtrl.dispose();
  });

  it('routes resolve_mechanic invocations to plugin-registered MechanicRollCard renderers on TavernStoryUIService with reversible fallback', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc: createTavernRpcClient({
        call: async () => ({
          ok: false,
          error: { code: 'UNUSED', message: 'unused', details: {} },
        }),
      }),
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    const customInvocation = {
      callId: 'custom-mech-1',
      name: 'resolve_mechanic',
      argumentsRaw: '{"mechanicId":"fate_compass","params":{"bearing":"north"}}',
      status: 'success' as const,
      resultJson: {
        mechanicId: 'fate_compass',
        ok: true,
        bearing: 'north',
        margin: 4,
      },
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <MechanicRollCard invocation={customInvocation} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // Without a plugin card, renders generic mechanic fallback card
      expect(screen.getByText('Rule: fate_compass')).toBeTruthy();

      // Mounting a plugin mechanic card reactively switches rendering
      const disposeCard = storyUI.registerMechanicCard({
        mechanicId: 'fate_compass',
        component: ({ invocation }) => (
          <div data-custom-mechanic-card="fate_compass">{`Custom Compass (${invocation.callId})`}</div>
        ),
      });

      await waitFor(() => {
        expect(screen.getByText('Custom Compass (custom-mech-1)')).toBeTruthy();
      });

      // Disposing reverts cleanly to generic fallback card
      disposeCard();
      await waitFor(() => {
        expect(screen.getByText('Rule: fate_compass')).toBeTruthy();
      });

      view.unmount();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('validates /virtualism RPC calls with Zod schemas and resolves CAS URLs safely', async () => {
    const validSha = parseCasSha256('f'.repeat(64));
    expect(resolveCasAssetUrl(formatCasAssetUri(validSha))).toBe(
      `/api/virtualism/cas?sha256=${validSha}`,
    );
    expect(() => resolveCasAssetUrl('https://evil.example/a.png')).toThrow();

    const rpcClient = createTavernRpcClient({
      async call(channel, endpoint) {
        if (channel === '/virtualism' && endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [],
              pendingCodeTrust: [],
            },
          };
        }
        return {
          ok: true,
          value: { malformed: true },
        };
      },
    });

    const okRes = await rpcClient.call('assets/list', {});
    expect(okRes.ok).toBe(true);

    const badRes = await rpcClient.call('layers/list', {});
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error.code).toBe('INVALID_RPC_RESPONSE');
    }
  });

  it('activates app/shell-plugin on Cordis Context, mounts all 9 slots & 4 pages, and cleanly tears down', async () => {
    const rootCtx = new Context();
    const slotCore = new RawSlotCore() as unknown as ClientSlotCore;
    let overrideDisposed = 0;

    const fakeSlots = {
      register(opts: unknown, comp: unknown) {
        const reg = slotCore.register as unknown as (o: unknown, c: unknown) => () => void;
        const dispose = reg.call(slotCore, opts, comp);
        rootCtx.fiber.effect(() => dispose);
        return dispose;
      },
    };

    const baseFork = rootCtx.plugin((ctx) => {
      ctx.provide('slots', fakeSlots);
      ctx.provide('uiSession', {});
      ctx.provide('theme', {
        getTheme: () => ({
          preference: 'dark',
          active: { id: 'dark', colorScheme: 'dark', tokens: {} },
        }),
        setTheme: () => undefined,
        overrideTokens: () => () => {
          overrideDisposed += 1;
        },
      });
      ctx.provide('locale', {
        getLocale: () => ({ active: 'zh' }),
        setLocale: () => undefined,
      });
      ctx.provide('connection', {
        rpc: {
          call: async () => ({
            ok: false,
            error: { code: 'NOT_IMPLEMENTED', message: 'stub', details: {} },
          }),
        },
      });
      ctx.provide('remote', {});
      ctx.provide('remote.session', {});
      ctx.provide('remote.settings', {});
      ctx.provide('remote.models', {});
      ctx.provide('remote.llm', {});
      ctx.provide('remote.credentials', {});
      ctx.provide('remote.account', {});
      ctx.provide('remote.pluginManager', {});
      ctx.provide('remote.pluginMarket', {});
    });
    await baseFork;

    const shellFork = rootCtx.plugin(shellPlugin);
    await shellFork;

    expect(rootCtx.get('tavernTheme')).toBeDefined();
    expect(rootCtx.get('tavernI18n')).toBeDefined();
    const a2ui = rootCtx.get('tavernA2UI');
    expect(a2ui).toBeDefined();
    expect(a2ui?.listComponentNames()).toHaveLength(16);
    const storyUI = rootCtx.get('tavernStoryUI');
    expect(storyUI).toBeDefined();
    expect(storyUI?.listRendererIds()).toEqual([]);
    expect(storyUI?.getSnapshot().mechanicCardIds).toEqual([]);
    const studio = rootCtx.get('tavernStudio');
    expect(studio).toBeDefined();
    expect(studio?.listCapabilities().map((c) => c.capabilityId)).toEqual([
      'cast',
      'openings',
      'multi-actor',
      'drama-xml',
      'mechanics',
      'a2ui',
      'image-gen',
    ]);
    expect(slotCore.entries('root')).toHaveLength(1);
    expect(slotCore.entries('tavern.main.panel')).toHaveLength(4);
    expect(slotCore.entries('tavern.message.inline')).toHaveLength(1);
    expect(slotCore.entries('tavern.sidebar.right')).toHaveLength(1);
    expect(slotCore.entries('tavern.overlay.modal')).toHaveLength(1);
    expect(slotCore.spec('tavern.message.bubble.addon')).toBeDefined();
    expect(slotCore.spec('tavern.sidebar.right')).toBeDefined();
    const mountedFavicon = document.head.querySelector('link[data-vt-brand-favicon="true"]');
    expect(mountedFavicon).not.toBeNull();
    expect(mountedFavicon?.getAttribute('href')).toContain('data:image/png;base64,');

    await shellFork.dispose();
    expect(document.head.querySelector('link[data-vt-brand-favicon="true"]')).toBeNull();
    expect(rootCtx.get('tavernTheme')).toBeUndefined();
    expect(rootCtx.get('tavernI18n')).toBeUndefined();
    expect(rootCtx.get('tavernA2UI')).toBeUndefined();
    expect(rootCtx.get('tavernStoryUI')).toBeUndefined();
    expect(rootCtx.get('tavernStudio')).toBeUndefined();
    expect(overrideDisposed).toBeGreaterThanOrEqual(1);
    await baseFork.dispose();
  });

  it('hosts A2UISurfaceHost local/turn actions and renders room whisper badges in TurnRow', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const disposeCatalog = registerBuiltInA2UICatalog(a2ui);
    const liveSession = createTavernLiveSessionBridge();

    const sid = SessionId('sess-phase4-live');
    const elenaId = parseCharacterId('elena');
    const submittedTurns: string[] = [];
    const localActionCalls: unknown[] = [];

    liveSession.setPromptSubmitter(async (prompt) => {
      submittedTurns.push(prompt);
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'sessions/submitLocalAction') {
          localActionCalls.push(payload);
          return {
            ok: true,
            value: {
              ok: true,
              publicWorldState: { hp: 90, gold: 45 },
              reconciledNotes: [],
              pendingSummaries: ['Bought torch'],
            },
          };
        }
        return {
          ok: false,
          error: { code: 'UNKNOWN', message: 'unknown', details: {} },
        };
      },
    });

    liveSession.syncSession(
      sid,
      { hp: 90, gold: 50 },
      {
        shop: {
          surfaceId: 'shop',
          slot: 'inline',
          anchorTurn: 1,
          rootId: 'root',
          dataModel: {},
          components: {
            root: { id: 'root', component: 'Column', children: ['buyBtn', 'haggleBtn'] },
            buyBtn: {
              id: 'buyBtn',
              component: 'Button',
              props: {
                label: 'Buy Torch',
                action: {
                  mode: 'local',
                  surfaceId: 'shop',
                  actionId: 'buy-torch',
                  stateMerge: { gold: { $delta: -5 } },
                  summaryForNextTurn: 'Bought torch',
                },
              },
            },
            haggleBtn: {
              id: 'haggleBtn',
              component: 'Button',
              props: {
                label: 'Haggle Price',
                action: {
                  mode: 'turn',
                  surfaceId: 'shop',
                  actionId: 'haggle',
                  playerPrompt: 'Ask Elena for a discount.',
                  payload: { offerGold: 3 },
                },
              },
            },
          },
        },
      },
    );

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: sid,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    render(
      <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
        <TavernShellProvider value={shellValue}>
          <A2UISurfaceHost slot="inline" turn={1} />
          <TurnRow
            sessionId={sid}
            characters={{
              [elenaId]: {
                id: elenaId,
                version: '1.0.0',
                name: 'Elena',
                persona: { coreIdentity: 'Warm innkeeper' },
                presentation: {
                  avatar: formatCasAssetUri(parseCasSha256('a'.repeat(64))),
                  accentHue: 38,
                },
              },
            }}
            turn={{
              turn: 1,
              status: 'completed',
              reasoning: [],
              segments: [],
              toolCalls: [],
              roomEntries: [
                {
                  roomSeq: 1,
                  roomTurn: 1,
                  speakerKind: 'player',
                  speakerId: 'player',
                  markdown: 'Meet me out back.',
                  visibility: { whisperTo: elenaId },
                },
                {
                  roomSeq: 2,
                  roomTurn: 1,
                  speakerKind: 'actor',
                  speakerId: elenaId,
                  markdown: 'Understood, keep your voice low.',
                  visibility: { whisperTo: elenaId },
                },
              ],
            }}
          />
        </TavernShellProvider>
      </LocalizationProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Buy Torch' }));
    await waitFor(() => {
      expect(localActionCalls).toHaveLength(1);
    });
    expect(liveSession.getSnapshot().publicWorldState).toEqual({ hp: 90, gold: 45 });

    fireEvent.click(screen.getByRole('button', { name: 'Haggle Price' }));
    await waitFor(() => {
      expect(submittedTurns).toHaveLength(1);
    });
    expect(submittedTurns[0]).toContain('<ui_action surface="shop" action="haggle">');
    expect(submittedTurns[0]).toContain('{"offerGold":3}');
    expect(screen.getAllByText(/Private Message · .*Elena/)).toHaveLength(2);

    disposeCatalog();
    disposeSlices();
    i18nCtrl.dispose();
    themeCtrl.dispose();
  });

  it('materializes built apps/web/lib/client.js against strict PLATFORM_MODULES and renders root + session-scoped slots via SlotTestRuntime', async () => {
    const rendererBundlePath = path.resolve(
      import.meta.dirname,
      '../../../../node_modules/@deepseek-ai/dsh-client-ui-renderer/lib/client.js',
    );
    const rendererBundleCode = fs.readFileSync(
      fs.existsSync(rendererBundlePath)
        ? rendererBundlePath
        : path.resolve(
            import.meta.dirname,
            '../../node_modules/@deepseek-ai/dsh-client-ui-renderer/lib/client.js',
          ),
      'utf8',
    );
    const bundlePath = path.resolve(import.meta.dirname, '../../lib/client.js');
    const bundleCode = fs.readFileSync(bundlePath, 'utf8');

    const loadedManifests = new Map<
      string,
      {
        readonly id: string;
        readonly factory: (req: (id: string) => unknown) => Record<string, unknown>;
      }
    >();

    const loaderWindow = Object.create(window) as Window & {
      __ModuleLoader__: {
        load(manifest: {
          readonly id: string;
          readonly factory: (req: (id: string) => unknown) => Record<string, unknown>;
        }): void;
      };
    };
    loaderWindow.__ModuleLoader__ = {
      load(manifest) {
        loadedManifests.set(manifest.id, manifest);
      },
    };
    new Function('window', rendererBundleCode)(loaderWindow);
    new Function('window', bundleCode)(loaderWindow);

    const rendererManifest = loadedManifests.get('@deepseek-ai/dsh-client-ui-renderer');
    const manifest = loadedManifests.get('@virtualism/web');
    expect(rendererManifest).toBeDefined();
    expect(manifest).toBeDefined();

    const strictPlatformTable: Readonly<Record<string, unknown>> = {
      react: ReactNamespace,
      'react/jsx-runtime': ReactJsxRuntimeNamespace,
      'react-dom': ReactDomNamespace,
      'react-dom/client': ReactDomClientNamespace,
      '@deepseek-ai/cordis': CordisNamespace,
      zod: ZodNamespace,
      '@tanstack/react-virtual': ReactVirtualNamespace,
      '@deepseek-ai/dsh-client-ui-slots': UiSlotsNamespace,
      '@deepseek-ai/dsh-client-ui-slots/client': UiSlotsNamespace,
      '@deepseek-ai/dsh-client-ui-primitives': UiPrimitivesNamespace,
      '@deepseek-ai/dsh-client-ui-primitives/client': UiPrimitivesNamespace,
    };

    const resolvePlatform = (specifier: string): unknown => {
      if (!Object.hasOwn(strictPlatformTable, specifier)) {
        throw new Error(
          `client-modules: cannot resolve "${specifier}" — not in strict PLATFORM_MODULES`,
        );
      }
      return strictPlatformTable[specifier];
    };

    const uiRendererExports = rendererManifest?.factory(resolvePlatform);
    const bundleExports = manifest?.factory(resolvePlatform);
    expect(uiRendererExports).toBeDefined();
    expect(bundleExports).toBeDefined();

    const rootCtx = new Context();
    const modulesFork = rootCtx.plugin((ctx) => {
      ctx.provide('modules', {
        loadCache: new Map(),
        subscribe: () => () => undefined,
      });
    });
    await modulesFork.await();
    const rendererFork = rootCtx.plugin(uiRendererExports as unknown as Plugin);
    await rendererFork.await();
    const slots = rootCtx.get('slots');
    expect(slots).toBeDefined();
    if (slots === undefined) {
      throw new Error('ui-renderer did not provide ctx.slots');
    }

    const absentBinding: StandardSourceBinding = {
      key: undefined,
      hooks: {},
      keyedHooks: {},
      props: {},
    };
    const absentSource = {
      getSnapshot: () => absentBinding,
      subscribe: () => () => undefined,
    };
    const retainedScopes = new Map<SessionId, Context>();
    const releasedScopes: SessionId[] = [];

    slots.installScope('session', {
      current: absentSource,
      bindingSource: (target) => {
        if (target === undefined || typeof target !== 'object' || target === null) {
          return absentSource;
        }
        const sid = Reflect.get(target, 'sessionId');
        if (typeof sid !== 'string') {
          return absentSource;
        }
        const sessionCtx = retainedScopes.get(SessionId(sid));
        if (sessionCtx === undefined) {
          return absentSource;
        }
        const activeBinding: ScopedStandardSourceBinding = {
          key: sid,
          ctx: sessionCtx,
          hooks: {},
          keyedHooks: {},
          props: { sessionId: sid },
        };
        return {
          getSnapshot: () => activeBinding,
          subscribe: () => () => undefined,
        };
      },
      renderArea: (binding: StandardSourceBinding, { empty, children }: SessionAreaProps) =>
        binding.key === undefined ? (empty?.() ?? null) : children,
    });

    const bootSessionId = SessionId('sess-real-boot');
    let sessionListCalls = 0;
    const baseFork = rootCtx.plugin((ctx) => {
      ctx.provide('uiSession', {});
      ctx.provide('sessions', {
        retainAgentScope(id: SessionId) {
          retainedScopes.set(id, new Context());
          return {
            sessionId: id,
            release() {
              retainedScopes.delete(id);
              releasedScopes.push(id);
            },
          };
        },
      });
      ctx.provide('theme', {
        getTheme: () => ({
          preference: 'dark',
          active: { id: 'dark', colorScheme: 'dark', tokens: {} },
        }),
        setTheme: () => undefined,
        overrideTokens: () => () => undefined,
      });
      ctx.provide('locale', {
        getLocale: () => ({ active: 'en' }),
        setLocale: () => undefined,
      });
      ctx.provide('connection', {
        rpc: {
          call: async () => ({
            ok: true,
            value: {
              turn: 1,
              prefixHash: 'abc123',
              rebuiltPrefix: false,
              cachedInputTokens: 1024,
              uncachedInputTokens: 64,
            },
          }),
        },
      });
      const sessionRemote = {
        list: async () => {
          sessionListCalls += 1;
          return {
            ok: true,
            value: {
              items: [
                {
                  sessionId: bootSessionId,
                  running: false,
                  projections: { values: { title: 'Lantern Inn Adventure' } },
                },
              ],
              hasMore: false,
            },
          };
        },
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
      };
      // Mirror Cordis v4 dotted-service proxy behavior: every read of `remote.<namespace>`
      // returns a fresh Proxy object so any page putting `remote.session` in React hook deps
      // immediately triggers an infinite re-render loop (React #185).
      const remoteNamespaces: Record<string, Record<string, unknown>> = {
        session: sessionRemote,
        settings: {},
        models: {
          catalog: async () => ({
            ok: true,
            value: {
              default: { provider: 'google', model: 'gemini-2.5-pro' },
              routableProviders: ['google'],
              groups: [
                {
                  id: 'google',
                  name: 'Google AI Studio',
                  models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }],
                },
              ],
              failures: [],
            },
          }),
        },
        llm: {
          listProviders: async () => ({ ok: true, value: [] }),
          listConfigurableProviders: async () => ({ ok: true, value: [] }),
        },
        credentials: {},
        account: {},
        pluginManager: {},
        pluginMarket: {},
      };
      const cordisLikeRemote = new Proxy(remoteNamespaces, {
        get(target, prop) {
          if (typeof prop === 'string' && Object.hasOwn(target, prop)) {
            return new Proxy(target[prop] ?? {}, {});
          }
          return Reflect.get(target, prop);
        },
      });
      ctx.provide('remote', cordisLikeRemote);
      ctx.provide('remote.session', sessionRemote);
      ctx.provide('remote.settings', {});
      ctx.provide('remote.models', remoteNamespaces['models']);
      ctx.provide('remote.llm', remoteNamespaces['llm']);
      ctx.provide('remote.credentials', {});
      ctx.provide('remote.account', {});
      ctx.provide('remote.pluginManager', {});
      ctx.provide('remote.pluginMarket', {});
    });
    await baseFork.await();

    const webFork = rootCtx.plugin(bundleExports as unknown as Plugin);
    await webFork.await();

    try {
      // Exact DSH shell entry point: ctx.slots.renderSlot('root', {})
      const view = render(slots.renderSlot('root', {}));
      try {
        await waitFor(() => {
          expect(view.getByText('Lantern Inn Adventure')).toBeTruthy();
        });
        expect(sessionListCalls).toBe(1);
        expect(retainedScopes.has(bootSessionId)).toBe(true);
        // Proves real renderSessionArea + <SessionProvider session={activeSessionScopeTarget}> mounted the active session stage!
        expect(view.getByPlaceholderText(/Type a message/i)).toBeTruthy();
      } finally {
        view.unmount();
      }
    } finally {
      await webFork.dispose();
      expect(releasedScopes).toContain(bootSessionId);
      await baseFork.dispose();
      await rootCtx.fiber.dispose();
    }
  });

  it('declutters NavRail and ChatPage header, hides NavRail in full-view Settings, and exits back to previous workspace panel', async () => {
    const themeCtrl = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      initialPreference: 'dark',
      targetDocument: document,
    });
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({ initialPanel: 'chat' });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [],
              pendingCodeTrust: [],
            },
          };
        }
        return { ok: true, value: {} };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => ({
          async *[Symbol.asyncIterator]() {
            // Empty stream for static UI shell test.
          },
        }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
              },
            ],
            failures: [],
          },
        }),
      },
      account: {
        getState: async () => ({
          ok: true,
          value: {
            status: 'signed-out',
            links: { usageUrl: 'https://platform.deepseek.com/usage' },
          },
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
        listConfigurableProviders: async () => ({
          ok: true,
          value: [
            {
              provider: 'deepseek',
              displayName: 'DeepSeek',
              settingsNs: 'llm-deepseek',
              settingsPath: [],
              declared: false,
              nativeAuth: { env: ['DEEPSEEK_API_KEY'], oauth: false },
            },
            {
              provider: 'google',
              displayName: 'Google',
              settingsNs: 'llm-pi-ai',
              settingsPath: ['providers', 'google'],
              declared: false,
              nativeAuth: { env: ['GEMINI_API_KEY'], oauth: false },
            },
            {
              provider: 'openai',
              displayName: 'OpenAI',
              settingsNs: 'llm-pi-ai',
              settingsPath: ['providers', 'openai'],
              declared: false,
              nativeAuth: { env: ['OPENAI_API_KEY'], oauth: false },
            },
          ],
        }),
      },
      credentials: {
        describe: async () => ({
          ok: true,
          value: {
            DEEPSEEK_API_KEY: { configured: true, writable: true, masked: 'sk-...88' },
            GEMINI_API_KEY: { configured: false, writable: true },
          },
        }),
      },
      pluginManager: {
        listBundles: async () => ({ ok: true, value: [] }),
      },
      pluginMarket: {
        listIndexes: async () => ({ ok: true, value: [] }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const renderSlot: TavernShellContextValue['renderSlot'] = (slotName, _props, options) => {
      if (slotName === 'tavern.main.panel') {
        const key = options?.entryKey;
        if (key === 'chat') return <ChatPage />;
        if (key === 'canvas') return <CanvasPage />;
        if (key === 'settings') return <SettingsPage />;
      }
      return null;
    };

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={renderSlot}
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      try {
        // 1. NavRail holds strictly the 2 pure spaces (Theater & Studio) + bottom Settings entry,
        // and its brand header matches the exact 48px (`h-12 border-b`) sidebar header horizon.
        const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
        const navBrand = nav.querySelector('[data-nav-rail-brand="true"]');
        expect(navBrand).not.toBeNull();
        expect(navBrand?.className).toContain('h-12');
        expect(navBrand?.className).toContain('border-b');
        expect(nav.querySelector('[data-vt-brand-mark="tactile"]')).not.toBeNull();
        const navButtons = within(nav).getAllByRole('button');
        expect(navButtons.map((btn) => btn.getAttribute('aria-label'))).toEqual([
          'Chat',
          'Studio',
          'Settings',
        ]);
        expect(within(nav).queryByRole('button', { name: /Layer Shelf/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /Market/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /color scheme/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /interface language/i })).toBeNull();

        // 2. ChatPage header hosts live model selector + calm disabled thinking effort pill for non-reasoning models.
        await waitFor(() => {
          const modelSelect = view.container.querySelector('[data-chat-model-select="true"]');
          expect(modelSelect).not.toBeNull();
          expect(modelSelect?.textContent).toContain('DeepSeek Chat');
          const thinkingPill = view.container.querySelector('[data-chat-thinking-select="true"]');
          expect(thinkingPill?.getAttribute('data-thinking-configurable')).toBe('false');
        });

        // 2b. Legacy 'library' navigation normalizes smoothly to 'canvas' (IDE Studio).
        navStore.setActivePanel('library');
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('canvas');
          expect(navStore.getSnapshot().previousWorkspacePanel).toBe('canvas');
        });

        // Switch back to chat, then click Studio -> enter Settings -> NavRail disappears.
        fireEvent.click(within(nav).getByRole('button', { name: 'Chat' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('chat');
        });
        fireEvent.click(within(nav).getByRole('button', { name: 'Studio' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('canvas');
          expect(navStore.getSnapshot().previousWorkspacePanel).toBe('canvas');
        });

        fireEvent.click(within(nav).getByRole('button', { name: 'Settings' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('settings');
        });
        expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();

        // 4. Clicking top-left Back returns cleanly to 'canvas' (previous workspace panel) and restores NavRail.
        const backBtn = screen.getByRole('button', { name: 'Back to Workspace' });
        fireEvent.click(backBtn);
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('canvas');
        });
        expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeTruthy();

        // 5. Re-enter Settings and verify Escape exits when not focused inside an input.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('settings');
        });

        fireEvent.keyDown(window, { key: 'Escape' });
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('canvas');
        });
      } finally {
        view.unmount();
      }
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('switches Theme via searchable combobox, Appearance Mode via 3-way radiogroup, and Language via Select, and navigates all 4 Settings sections neutrally', async () => {
    const themeCtrl = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      initialPreference: 'dark',
      targetDocument: document,
    });
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({
      initialPanel: 'settings',
      initialSettingsSection: 'appearance',
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [],
              pendingCodeTrust: [],
            },
          };
        }
        return { ok: true, value: {} };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
              },
            ],
            failures: [],
          },
        }),
      },
      account: {
        getState: async () => ({
          ok: true,
          value: {
            status: 'signed-out',
            links: { usageUrl: 'https://platform.deepseek.com/usage' },
          },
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
        listConfigurableProviders: async () => ({
          ok: true,
          value: [
            {
              provider: 'deepseek',
              displayName: 'DeepSeek',
              settingsNs: 'llm-deepseek',
              settingsPath: [],
              declared: false,
              nativeAuth: { env: ['DEEPSEEK_API_KEY'], oauth: false },
            },
            {
              provider: 'google',
              displayName: 'Google',
              settingsNs: 'llm-pi-ai',
              settingsPath: ['providers', 'google'],
              declared: false,
              nativeAuth: { env: ['GEMINI_API_KEY'], oauth: false },
            },
            {
              provider: 'anthropic',
              displayName: 'Anthropic',
              settingsNs: 'llm-pi-ai',
              settingsPath: ['providers', 'anthropic'],
              declared: false,
              nativeAuth: { env: ['ANTHROPIC_API_KEY'], oauth: false },
            },
          ],
        }),
      },
      credentials: {
        describe: async () => ({
          ok: true,
          value: {
            DEEPSEEK_API_KEY: { configured: true, writable: true, masked: 'sk-...99' },
            GEMINI_API_KEY: { configured: false, writable: true },
          },
        }),
      },
      pluginManager: {
        listBundles: async () => ({
          ok: true,
          value: [
            {
              name: '@community/dice-kit',
              version: '1.0.0',
              enabled: true,
              official: false,
              removable: true,
            },
          ],
        }),
      },
      pluginMarket: {
        listIndexes: async () => ({ ok: true, value: [] }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const renderSlot: TavernShellContextValue['renderSlot'] = (slotName, _props, options) => {
      if (slotName === 'tavern.main.panel' && options?.entryKey === 'settings') {
        return <SettingsPage />;
      }
      return null;
    };

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={renderSlot}
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      try {
        // 1. Appearance section uses O(1) combobox/select dropdowns for unbounded Theme & Language,
        // and keeps the bounded 3-way radiogroup for Appearance Mode (zero fake live preview strip).
        expect(view.container.querySelector('[data-theme-live-preview="true"]')).toBeNull();
        expect(screen.getAllByRole('radiogroup')).toHaveLength(1);
        const schemeGroup = screen.getByRole('radiogroup', { name: 'Appearance Mode' });

        const themeTrigger = view.container.querySelector('[data-theme-combobox-trigger="true"]');
        expect(themeTrigger instanceof HTMLButtonElement).toBe(true);
        if (themeTrigger instanceof HTMLButtonElement) {
          fireEvent.click(themeTrigger);
        }
        const parchmentOption = screen.getByRole('option', { name: /Parchment/i });
        expect(parchmentOption.getAttribute('aria-selected')).toBe('false');
        fireEvent.click(parchmentOption);
        expect(themeCtrl.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
        expect(themeTrigger?.textContent).toContain('Parchment');

        const lightCard = within(schemeGroup).getByRole('radio', { name: /Light/i });
        fireEvent.click(lightCard);
        expect(themeCtrl.service.getSnapshot().preference).toBe('light');
        expect(themeCtrl.service.getSnapshot().resolvedScheme).toBe('light');
        expect(lightCard.matches(':checked')).toBe(true);

        const localeTrigger = view.container.querySelector('[data-locale-select-trigger="true"]');
        expect(localeTrigger instanceof HTMLButtonElement).toBe(true);
        if (localeTrigger instanceof HTMLButtonElement) {
          fireEvent.keyDown(localeTrigger, { key: 'ArrowDown' });
        }
        fireEvent.click(await screen.findByRole('option', { name: /简体中文/ }));
        expect(i18nCtrl.service.getSnapshot().locale).toBe('zh-CN');
        expect(screen.getByRole('button', { name: '返回工作区' })).toBeTruthy();

        // Switch back to en-US to verify bidirectional live localization.
        const updatedLocaleTrigger = view.container.querySelector(
          '[data-locale-select-trigger="true"]',
        );
        expect(updatedLocaleTrigger instanceof HTMLButtonElement).toBe(true);
        if (updatedLocaleTrigger instanceof HTMLButtonElement) {
          fireEvent.keyDown(updatedLocaleTrigger, { key: 'ArrowDown' });
        }
        fireEvent.click(await screen.findByRole('option', { name: /English/ }));
        expect(i18nCtrl.service.getSnapshot().locale).toBe('en-US');

        // 2. Switch to Models & Providers section: zero standalone Gemini hero quick-connect card;
        // main view shows enabled providers only and collapses dormant providers behind AddProviderDialog.
        const settingsNav = screen.getByRole('navigation', { name: 'Settings sections' });
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Models & Providers/i }));
        await waitFor(() => {
          expect(screen.getByText('Default Model Route')).toBeTruthy();
        });
        expect(screen.queryByText(/Quick Connect/i)).toBeNull();
        expect(screen.queryByText(/Connect & Enable Google AI Studio/i)).toBeNull();
        expect(screen.getByText('DEEPSEEK_API_KEY')).toBeTruthy();
        expect(screen.queryByText('GEMINI_API_KEY')).toBeNull();
        expect(screen.queryByText('ANTHROPIC_API_KEY')).toBeNull();

        // Open Add Provider dialog -> surfaces Google neutrally alongside dormant peers.
        const openAddProviderBtn = view.container.querySelector('[data-open-add-provider="true"]');
        expect(openAddProviderBtn instanceof HTMLButtonElement).toBe(true);
        if (openAddProviderBtn instanceof HTMLButtonElement) {
          fireEvent.click(openAddProviderBtn);
        }
        const addDialog = document.querySelector('[data-add-provider-dialog="true"]');
        expect(addDialog instanceof HTMLElement).toBe(true);
        if (addDialog instanceof HTMLElement) {
          expect(within(addDialog).getByText('GEMINI_API_KEY')).toBeTruthy();
          expect(within(addDialog).getByText('ANTHROPIC_API_KEY')).toBeTruthy();

          // Pressing Escape while focused inside provider search input does NOT exit Settings.
          const searchInput = within(addDialog).getByRole('textbox', {
            name: 'Search model providers',
          });
          searchInput.focus();
          fireEvent.keyDown(searchInput, { key: 'Escape' });
          expect(navStore.getSnapshot().activePanel).toBe('settings');

          // Close modal cleanly before navigating to other Settings sections
          const closeDialogBtn = within(addDialog).getByRole('button', { name: 'Close' });
          fireEvent.click(closeDialogBtn);
        }

        // 3. Switch to Plugins & Extensions section: shows local dropzone + installed bundles.
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Plugins & Extensions/i }));
        await waitFor(() => {
          expect(screen.getByText('Local Package Import')).toBeTruthy();
          expect(screen.getByText('@community/dice-kit')).toBeTruthy();
        });

        // 4. Switch to Credentials section: shows credential status table.
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Credentials/i }));
        await waitFor(() => {
          expect(screen.getByText('Write or Update Credential')).toBeTruthy();
          expect(screen.getByText('sk-...99')).toBeTruthy();
        });
      } finally {
        view.unmount();
      }
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('dedicates CanvasPage strictly to Prompt Layer Algebra Observability (no KV Cache tab) with stack expansion, provenance, and Live Trigger Probe', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();

    const loreDep: PromptLayerDef = {
      id: parseLayerId('mistport-lore'),
      version: '1.0.0',
      title: 'Mistport Lore',
      kind: 'vlayer',
      sections: {
        'world:tone': { order: 100, title: 'World Tone', content: 'Fog over harbor brass.' },
      },
      triggers: {
        'mem-rain-bus': {
          order: 10,
          anchors: ['rain'],
          cue: 'Waiting for the last bus in the rain',
          content: 'She remembers sharing an umbrella at the bus stop.',
        },
      },
    };

    const storyEntry: PromptLayerDef = {
      id: parseLayerId('mistport-dm-chronicle'),
      version: '1.0.0',
      title: 'Mistport Chronicle',
      kind: 'vrecipe',
      includes: [loreDep.id],
      capabilities: { [BUILTIN_CAPABILITY_IDS.dramaXml]: true },
      sections: {
        'world:tone': { mode: 'append', content: 'Lanterns hum in the drizzle.' },
      },
    };

    const probeCalls: unknown[] = [];
    const launchedStacks: unknown[] = [];
    let activatedSession: SessionId | undefined;
    let navigatedPanel = 'canvas';

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [loreDep, storyEntry] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [loreDep, storyEntry],
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [loreDep, storyEntry],
              folded: foldLayerStack([loreDep, storyEntry]),
              compiledTier0:
                '<section id="world:tone">Fog over harbor brass.\nLanterns hum in the drizzle.</section>',
              estimatedPrefixTokens: 42,
            },
          };
        }
        if (endpoint === 'triggers/probe') {
          probeCalls.push(payload);
          return {
            ok: true,
            value: {
              activeScorerIds: ['builtin:bm25', 'plugin:vector-mini'],
              budgetUsedTokens: 140,
              budgetLimitTokens: 1600,
              items: [
                {
                  id: 'mem-rain-bus',
                  channel: 'lore',
                  guardPassed: true,
                  inCooldown: false,
                  pinned: true,
                  score: 0.92,
                  matchedBy: ['anchor', 'builtin:bm25'],
                  estimatedTokens: 140,
                  selected: true,
                  droppedByBudget: false,
                  contentPreview: 'She remembers sharing an umbrella...',
                },
              ],
            },
          };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'sessions/createFromLayers') {
          launchedStacks.push(payload);
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-from-canvas'),
              primaryLayerId: storyEntry.id,
              layerOrder: [loreDep.id, storyEntry.id],
              mode: 'dm',
              activeToolNames: [],
            },
          };
        }
        return { ok: false, error: { code: 'UNHANDLED', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: (panel) => {
        navigatedPanel = panel;
      },
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: (sid) => {
        activatedSession = sid;
      },
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await waitFor(() => {
        expect(container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
      });
      await switchCanvasToEngineeringIde(container);

      // Wave 2 Project-Centric IDE auto-opens the first top-level Project (`Mistport Chronicle`)
      // with the Projects & Modules catalog tucked into an on-demand popup
      await waitFor(() => {
        expect(container.querySelector('[data-studio-explorer="true"]')).toBeNull();
        const titleEl = container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Mistport Chronicle');
        expect(container.querySelector('[data-stack-total-layers="2"]')).not.toBeNull();
      });

      // Zero KV Cache Diagnostics tab inside CanvasPage (strict Prompt vs Conversation Observability split)
      expect(screen.queryByText(/Cache Waterline Diagnostics/i)).toBeNull();
      expect(container.querySelector('[data-cache-diagnostics="true"]')).toBeNull();

      // Base stack displays `mistport-lore` underneath pinned `★ Mistport Chronicle`
      const stackItems = container.querySelectorAll('[data-stack-layer-id]');
      expect(Array.from(stackItems).map((el) => el.getAttribute('data-stack-layer-id'))).toEqual([
        'mistport-lore',
      ]);

      // Switch to Merged Overview (Final) to inspect cross-layer provenance, overrides & inline diff
      const mergedBtn = container.querySelector('[data-select-merged-overview="true"]');
      expect(mergedBtn).not.toBeNull();
      if (mergedBtn instanceof HTMLElement) {
        fireEvent.click(mergedBtn);
      }

      await waitFor(() => {
        expect(
          screen.getAllByText('Mistport Lore → Mistport Chronicle').length,
        ).toBeGreaterThanOrEqual(1);
      });

      // Low-information FilmMatrixTable is replaced by actionable CrossLayerOverridesBar
      expect(container.querySelector('[data-film-matrix="true"]')).toBeNull();
      const overridesBar = container.querySelector('[data-cross-layer-overrides="active"]');
      expect(overridesBar).not.toBeNull();
      const toneOverridePill = container.querySelector(
        '[data-override-pill="sections:world:tone"]',
      );
      expect(toneOverridePill?.textContent).toContain(
        'System Prompt · World Tone: Mistport Lore → Mistport Chronicle (appended)',
      );

      // Section card displays inline cross-layer Git diff for appended content
      const inlineDiff = container.querySelector('[data-section-inline-diff="world:tone"]');
      expect(inlineDiff).not.toBeNull();
      expect(inlineDiff?.textContent).toContain('Mistport Lore → Mistport Chronicle');

      // On-demand CompilePreviewDialog renders live host-compiled Tier 0 output, 0 tools, and Trigger Probe
      expect(container.querySelector('[data-runtime-projection-pane="true"]')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Compile Preview' }));

      await waitFor(() => {
        const dialogEl = document.querySelector('[data-compile-preview-dialog="true"]');
        expect(dialogEl).not.toBeNull();
        const compiledEl = dialogEl?.querySelector('[data-compiled-tier0-text="true"]');
        expect(compiledEl?.textContent).toContain('Lanterns hum in the drizzle.');
        expect(screen.getByText('Host Compiled')).toBeTruthy();
        expect(screen.getByText('0 Tools')).toBeTruthy();
      });

      // Switch CompilePreviewDialog to Trigger Probe tab and run Live Trigger Probe
      const probeTab = screen.getByRole('tab', { name: /Trigger Probe/i });
      fireEvent.mouseDown(probeTab);
      fireEvent.click(probeTab);

      const probeInput = await screen.findByRole('textbox', { name: 'Trigger probe test message' });
      fireEvent.change(probeInput, { target: { value: 'It is raining at the bus stop' } });
      fireEvent.click(screen.getByRole('button', { name: 'Run Trigger Probe' }));

      await waitFor(() => {
        expect(probeCalls).toHaveLength(1);
        expect(screen.getByText('plugin:vector-mini')).toBeTruthy();
        expect(screen.getByText('Selected')).toBeTruthy();
        expect(screen.getByText('Injection Budget 140 / 1,600 tok')).toBeTruthy();
      });

      // Close CompilePreviewDialog and launch session via 1-Click Test Play
      const dialogToClose = document.querySelector('[data-compile-preview-dialog="true"]');
      if (dialogToClose instanceof HTMLElement) {
        const closeBtn = within(dialogToClose).getAllByRole('button', { name: 'Close' })[0];
        if (closeBtn !== undefined) {
          fireEvent.click(closeBtn);
        }
      }
      fireEvent.click(screen.getByRole('button', { name: 'Test Run' }));
      await waitFor(() => {
        expect(launchedStacks).toHaveLength(1);
        expect(activatedSession).toBe(SessionId('sess-from-canvas'));
        expect(navigatedPanel).toBe('chat');
      });
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders unified in-stage StoryStageWidget (zero right state sidebar) separately from DebugObservabilityPanel and natural Markdown companion bubbles in TurnRow', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();
    const sid = SessionId('sess-companion-1');
    const linWanId = parseCharacterId('lin-wan');
    const linWanChar = {
      id: linWanId,
      version: '1.0.0',
      name: 'Lin Wan',
      persona: { coreIdentity: 'Warm late-night friend', speechStyle: 'Gentle and unhurried' },
      presentation: {
        avatar: formatCasAssetUri(parseCasSha256('b'.repeat(64))),
        accentHue: 28,
      },
    };
    const sampleTurn = {
      turn: 1,
      status: 'completed' as const,
      userText: 'It has been a long rainy day.',
      reasoning: [],
      segments: [
        {
          kind: 'narration' as const,
          id: 'seg-0',
          markdown: 'Here is a mug of warm cocoa for you.',
          closed: true,
        },
      ],
      roomEntries: [],
      toolCalls: [],
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'diagnostics/turnCache') {
          return {
            ok: true,
            value: {
              sessionId: sid,
              diagnostics: [
                {
                  turn: 1,
                  step: 1,
                  provider: 'deepseek',
                  model: 'deepseek-chat',
                  inputTokens: 300,
                  cacheReadTokens: 1200,
                  cacheWriteTokens: 0,
                  outputTokens: 180,
                  reasoningTokens: 0,
                  missAttribution: 'normal-incremental',
                  activatedLoreIds: ['mem-cocoa'],
                  activatedRuleIds: [],
                  triggerHits: [
                    {
                      id: 'mem-cocoa',
                      channel: 'lore',
                      pinned: false,
                      score: 0.87,
                      matchedBy: ['builtin:bm25'],
                      estimatedTokens: 120,
                    },
                  ],
                  budgetUsedTokens: 120,
                  budgetLimitTokens: 1600,
                },
              ],
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: sid,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              activeToolCount={0}
              data={{
                sessionId: sid,
                mode: 'dm',
                worldTitle: 'Lin Wan',
                hasStateTracking: false,
                conversation: {
                  turns: [sampleTurn],
                  isStreaming: false,
                  streamError: null,
                  dramaXmlEnabled: false,
                  generatedImages: {},
                },
                characters: { [linWanId]: linWanChar },
                worldState: {
                  publicState: {},
                  recentChanges: {},
                  latestTurn: 1,
                  pendingSummaries: [],
                  revision: 1,
                },
                hudSurfaces: [],
                a2uiSurfaces: {},
              }}
              actions={{
                sendTurn: async () => ({ ok: true }),
                cancelTurn: async () => ({ ok: true }),
                clearHighlights: () => undefined,
                submitLocalAction: async () => undefined,
                regenerateTurn: async () => undefined,
                editAndForkTurn: async () => undefined,
                switchBranch: () => undefined,
              }}
              parts={{
                conversationStream: (
                  <TurnRow
                    sessionId={sid}
                    dramaXmlEnabled={false}
                    characters={{ [linWanId]: linWanChar }}
                    turn={sampleTurn}
                  />
                ),
                composer: <div data-test-composer="true" />,
              }}
            />
            <DebugObservabilityPanel
              sessionId={sid}
              mode="dm"
              dramaXmlEnabled={false}
              activeModelLabel="DeepSeek Chat"
              activeToolNames={[]}
              layerOrder={[parseLayerId('lin-wan-companion')]}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. StoryStageWidget is a unified <section> stage (NOT a right-hand <aside> state sidebar!) containing both HUD presence & conversation
      const storyStageEl = container.querySelector('[data-story-stage="true"]');
      expect(storyStageEl).not.toBeNull();
      expect(storyStageEl?.tagName.toLowerCase()).toBe('section');
      expect(container.querySelector('aside[data-story-stage="true"]')).toBeNull();
      expect(storyStageEl?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
      if (storyStageEl instanceof HTMLElement) {
        expect(within(storyStageEl).getByText('Stateless')).toBeTruthy();
        expect(within(storyStageEl).getByText('Gentle and unhurried')).toBeTruthy();
        expect(within(storyStageEl).getByText('Here is a mug of warm cocoa for you.')).toBeTruthy();
        expect(storyStageEl.querySelector('[data-cache-diagnostics="true"]')).toBeNull();
        // Zero-state companion session hides unnecessary State Panel toggle button
        expect(storyStageEl.querySelector('[data-toggle-world-sheet="true"]')).toBeNull();
      }

      // 2. DebugObservabilityPanel owns runtime context + compact 2-level KV Cache waterline & triggerHits telemetry
      const debugEl = container.querySelector('[data-debug-observability="true"]');
      expect(debugEl).not.toBeNull();
      await waitFor(() => {
        expect(within(debugEl as HTMLElement).getByText('0 Tools')).toBeTruthy();
        expect(debugEl?.querySelector('[data-cache-turn-toggle="1-1"]')).not.toBeNull();
      });
      // Level 2 details are collapsed by default; Level 1 shows trigger count pill
      expect(debugEl?.querySelector('[data-cache-turn-details="1-1"]')).toBeNull();
      expect(
        debugEl?.querySelector('[data-cache-turn-trigger-pill="true"]')?.textContent,
      ).toContain('1 trig');
      const turnToggleBtn = debugEl?.querySelector('[data-cache-turn-toggle="1-1"]');
      if (turnToggleBtn instanceof HTMLElement) {
        fireEvent.click(turnToggleBtn);
      }
      await waitFor(() => {
        expect(debugEl?.querySelector('[data-cache-turn-details="1-1"]')).not.toBeNull();
        expect(screen.getByText('Entry: mem-cocoa')).toBeTruthy();
        expect(screen.getByText('builtin:bm25')).toBeTruthy();
        expect(screen.getByText('Injection Budget 120 / 1,600 tok')).toBeTruthy();
      });
      expect(container.querySelectorAll('[data-cache-diagnostics="true"]')).toHaveLength(1);

      // 3. Natural Markdown TurnRow renders warm persona bubble instead of TRPG Narrator bar
      expect(container.querySelector('[data-natural-markdown-bubble="true"]')).not.toBeNull();
      expect(screen.getAllByText('Lin Wan').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('Narrator')).toBeNull();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('hands unified Conversation + WorldState to Story UI renderers in ChatPage (zero right state sidebar) and supports full Visual Novel plugin takeover + reversible fallback', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();
    const sid = SessionId('sess-mistport-story');
    const elenaId = parseCharacterId('elena');

    const localActionsSubmitted: unknown[] = [];
    const promptsSubmitted: unknown[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [],
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'sessions/listBranches') {
          return {
            ok: true,
            value: {
              branches: [],
            },
          };
        }
        if (endpoint === 'sessions/submitLocalAction') {
          localActionsSubmitted.push(payload);
          return {
            ok: true,
            value: {
              ok: true,
              publicWorldState: { hp: 16, maxHp: 20, gold: 45 },
              reconciledNotes: [],
              pendingSummaries: ['Bought lantern oil (-5 gold)'],
            },
          };
        }
        if (endpoint === 'diagnostics/turnCache') {
          return {
            ok: true,
            value: {
              sessionId: sid,
              diagnostics: [],
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              {
                sessionId: sid,
                running: false,
                projections: { values: { title: 'Mistport Harbor Watch' } },
              },
            ],
            hasMore: false,
          },
        }),
        prompt: async (req: unknown) => {
          promptsSubmitted.push(req);
          return { ok: true, value: {} };
        },
        cancel: async () => ({ ok: true, value: {} }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'snapshot',
              records: [
                {
                  event: {
                    type: 'plugin:virtualism/scenario-lock',
                    data: {
                      schemaVersion: 1,
                      scenarioId: 'mistport-dm-chronicle',
                      mode: 'dm',
                      characterSnapshots: {
                        [elenaId]: {
                          id: elenaId,
                          version: '1.0.0',
                          name: 'Elena Vance',
                          persona: { coreIdentity: 'Keeper of the brass lighthouse' },
                          presentation: {
                            avatar: formatCasAssetUri(parseCasSha256('c'.repeat(64))),
                            accentHue: 205,
                          },
                        },
                      },
                      selectedOpening: {
                        id: 'pier-arrival',
                        title: 'Fog at Pier Nine',
                        segments: [
                          {
                            kind: 'speech',
                            id: 'open-1',
                            characterId: elenaId,
                            attributes: { emotion: 'calm' },
                            markdown: 'Keep your ledger dry tonight.',
                            closed: true,
                          },
                        ],
                      },
                      initialWorldState: { hp: 16, maxHp: 20, gold: 50 },
                      mergedStateContract: {
                        fields: {
                          hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
                          maxHp: { kind: 'integer', min: 1, max: 100 },
                          gold: { kind: 'integer', min: 0, max: 999 },
                        },
                        initialState: { hp: 16, maxHp: 20, gold: 50 },
                      },
                      hasStateTracking: true,
                      activeToolNames: ['commit_turn_effects', 'resolve_mechanic'],
                      layerOrder: ['mistport-dm-chronicle'],
                    },
                  },
                },
              ],
            };
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
              },
            ],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const navStore = createShellNavigationStore({
      initialPanel: 'chat',
    });
    navStore.setActiveSessionId(sid);

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          storyUI={storyUI}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={(slotName, _props, opts) =>
            slotName === 'tavern.main.panel' && opts?.entryKey === 'chat' ? <ChatPage /> : null
          }
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      // 1. Default render: NO right-hand state sidebar! Both in-stage HUD vitals (16 / 20) AND conversation dialogue render inside unified StoryStageWidget
      await waitFor(() => {
        expect(screen.getAllByText('16 / 20').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Keep your ledger dry tonight.')).toBeTruthy();
      });
      const storyEl = view.container.querySelector('[data-story-stage="true"]');
      expect(storyEl?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
      expect(view.container.querySelector('[data-story-hud-deck="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-debug-observability="true"]')).toBeNull();
      // Only 1 <aside> exists on screen (the left Sessions list) — ZERO right-hand state sidebar!
      expect(view.container.querySelectorAll('aside')).toHaveLength(1);

      // 2. Visual Novel / Custom Stage Plugin takes over BOTH Conversation AND World State as one whole!
      const disposeVnPlugin = storyUI.registerRenderer({
        id: 'plugin:vn-full-stage',
        label: 'Visual Novel Stage',
        component: ({ data, actions }) => {
          const latestLine =
            data.conversation.turns.at(-1)?.segments.at(-1)?.markdown ?? 'No dialogue';
          return (
            <div data-custom-vn-stage="true">
              <span>{`VN Dialogue: ${latestLine}`}</span>
              <span>{`VN Gold: ${String(data.worldState.publicState['gold'])}`}</span>
              <button
                type="button"
                onClick={() => {
                  void actions.submitLocalAction({
                    surfaceId: 'vn-shop',
                    actionId: 'buy-oil',
                    stateMerge: { gold: { $delta: -5 } },
                    summaryForNextTurn: 'Bought lantern oil (-5 gold)',
                  });
                }}
              >
                VN Buy Lantern Oil
              </button>
              <button
                type="button"
                onClick={() => {
                  void actions.sendTurn('Step onto the fog-shrouded pier.');
                }}
              >
                VN Advance Choice
              </button>
            </div>
          );
        },
      });

      await waitFor(() => {
        expect(storyEl?.getAttribute('data-story-renderer-id')).toBe('plugin:vn-full-stage');
        expect(screen.getByText('Visual Novel Stage')).toBeTruthy();
        expect(screen.getByText('VN Dialogue: Keep your ledger dry tonight.')).toBeTruthy();
        expect(screen.getByText('VN Gold: 50')).toBeTruthy();
      });

      // Custom plugin mutates World State locally AND submits a Conversation turn!
      fireEvent.click(screen.getByRole('button', { name: 'VN Buy Lantern Oil' }));
      await waitFor(() => {
        expect(localActionsSubmitted).toHaveLength(1);
        expect(screen.getByText('VN Gold: 45')).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: 'VN Advance Choice' }));
      await waitFor(() => {
        expect(promptsSubmitted).toHaveLength(1);
      });

      // 3. Disposing the plugin reversibly restores DefaultStoryRenderer (inline -5 pill + expandable in-stage World Sheet + conversation!)
      disposeVnPlugin();
      await waitFor(() => {
        expect(storyEl?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
        expect(screen.getByText('Keep your ledger dry tonight.')).toBeTruthy();
        expect(screen.getAllByText('-5').length).toBeGreaterThanOrEqual(1);
      });

      // Expand the in-stage World Sheet to inspect queued local actions inline
      const sheetToggle = view.container.querySelector('[data-toggle-world-sheet="true"]');
      expect(sheetToggle).not.toBeNull();
      if (sheetToggle instanceof HTMLElement) {
        fireEvent.click(sheetToggle);
      }
      await waitFor(() => {
        expect(screen.getByText('Bought lantern oil (-5 gold)')).toBeTruthy();
      });

      // 4. Toggling Debug Observability opens the independent debug drawer without affecting Story Stage
      const debugToggle = view.container.querySelector('[data-toggle-debug-observability="true"]');
      expect(debugToggle).not.toBeNull();
      if (debugToggle instanceof HTMLElement) {
        fireEvent.click(debugToggle);
      }

      await waitFor(() => {
        expect(view.container.querySelector('[data-debug-observability="true"]')).not.toBeNull();
        expect(screen.getByText('Runtime Context')).toBeTruthy();
        expect(screen.getByText('commit_turn_effects')).toBeTruthy();
      });

      view.unmount();
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('provides unified 3-pane IDE Studio Explorer with nested folders, #tag filtering, UrlImportDialog, layers/moveFolder, .vrecipe/.vlayer export, stack injection, and delete', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();

    const companionLayer: PromptLayerDef = {
      id: parseLayerId('lin-wan-companion'),
      version: '1.0.0',
      title: 'Lin Wan · Late-Night Cocoa',
      summary: '1v1 gentle companion with 0 tools and natural Markdown.',
      kind: 'vrecipe',
      folder: 'companions',
      tags: ['cozy', '1v1'],
      sections: {
        'persona:lin-wan': { order: 100, content: 'You are Lin Wan.' },
      },
      triggers: {
        'mem:rain': { cue: 'Rainy night', content: 'She shares an umbrella.' },
      },
    };
    const brickElena: PromptLayerDef = {
      id: parseLayerId('elena'),
      version: '1.0.0',
      title: 'Elena · Innkeeper Brick',
      kind: 'vlayer',
      folder: 'mistport/characters',
      tags: ['harbor', 'npc'],
      sections: {
        'persona:elena': { order: 200, content: 'Elena wipes a glass behind the bar.' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [parseCharacterId('elena')]: {
              id: parseCharacterId('elena'),
              name: 'Elena',
              presentation: { accentHue: 35 },
            },
          },
        },
      },
    };
    const brickSrdRules: PromptLayerDef = {
      id: parseLayerId('dnd-5e-srd-rules'),
      version: '1.0.0',
      title: 'SRD Rules Engine',
      kind: 'vlayer',
      folder: 'dnd5e/rules',
      tags: ['trpg', 'rules'],
      state: {
        fieldsPatch: { hp: { kind: 'integer', min: 0 } },
        initialStateMerge: { hp: 20 },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
      },
    };

    let catalogLayers: PromptLayerDef[] = [companionLayer, brickElena, brickSrdRules];
    const moveFolderCalls: unknown[] = [];
    const exportCalls: unknown[] = [];
    const urlImportCalls: unknown[] = [];
    const deleteCalls: string[] = [];
    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...catalogLayers] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [...catalogLayers],
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [companionLayer],
              folded: foldLayerStack([companionLayer]),
              compiledTier0: 'Compiled preview',
              estimatedPrefixTokens: 20,
            },
          };
        }
        if (endpoint === 'layers/save') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/save'].request.parse(payload);
          catalogLayers = [
            ...catalogLayers.filter((item) => item.id !== parsed.layer.id),
            parsed.layer,
          ];
          return { ok: true, value: { layer: parsed.layer } };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          for (const layer of parsed.layers) {
            catalogLayers = [...catalogLayers.filter((item) => item.id !== layer.id), layer];
          }
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'layers/moveFolder') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].request.parse(payload);
          moveFolderCalls.push(parsed);
          const nextFolder = parsed.folder.trim().length > 0 ? parsed.folder.trim() : undefined;
          catalogLayers = catalogLayers.map((item) => {
            if (!parsed.layerIds.includes(item.id)) {
              return item;
            }
            const { folder: _prev, ...rest } = item;
            return nextFolder !== undefined ? { ...rest, folder: nextFolder } : rest;
          });
          return {
            ok: true,
            value: {
              updatedCount: parsed.layerIds.length,
              ...(nextFolder !== undefined ? { folder: nextFolder } : {}),
            },
          };
        }
        if (endpoint === 'layers/delete') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse(payload);
          deleteCalls.push(parsed.layerId);
          catalogLayers = catalogLayers.filter((item) => item.id !== parsed.layerId);
          return { ok: true, value: { deleted: true, layerId: parsed.layerId } };
        }
        if (endpoint === 'assets/exportBundle') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].request.parse(payload);
          exportCalls.push(parsed);
          return {
            ok: true,
            value: {
              fileName: `${parsed.targetId}.${parsed.format}`,
              mimeType: 'application/octet-stream',
              bytesBase64: 'UEsDBAoAAAAA',
              sha256: parseCasSha256('b'.repeat(64)),
            },
          };
        }
        if (endpoint === 'assets/importFromUrl') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].request.parse(payload);
          urlImportCalls.push(parsed);
          const importedLayer: PromptLayerDef = {
            id: parseLayerId('remote-harbor-pack'),
            version: '1.0.0',
            title: 'Remote Harbor Pack',
            kind: 'vrecipe',
            ...(parsed.targetFolder !== undefined ? { folder: parsed.targetFolder } : {}),
            tags: ['remote'],
          };
          catalogLayers = [...catalogLayers, importedLayer];
          return {
            ok: true,
            value: {
              kind: 'imported-fast',
              packageId: 'pkg-remote-harbor',
              packageName: 'remote-harbor-pack',
              version: '1.0.0',
              archiveSha256: parseCasSha256('c'.repeat(64)),
              layerIds: [importedLayer.id],
              ingestedMediaCount: 0,
              resolvedRemoteInputsCount: 2,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: navStore.setActivePanel,
      openSettings: navStore.openSettings,
      setSettingsSection: navStore.setSettingsSection,
      exitSettings: navStore.exitSettings,
      activeSessionId: undefined,
      setActiveSessionId: navStore.setActiveSessionId,
      openCanvasNewLayer: navStore.openCanvasNewLayer,
      openCanvasEditLayer: navStore.openCanvasEditLayer,
      openCanvasPushLayer: navStore.openCanvasPushLayer,
      openCanvasWithStack: navStore.openCanvasWithStack,
      openCanvasWithRecipe: navStore.openCanvasWithRecipe,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(container);
      await openWorkspaceCatalogPopup(container);

      // Projects & Modules popup opens on `My Projects` tab, and switching to `Modules` tab reveals shared library folders & layers
      await waitFor(() => {
        expect(container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="lin-wan-companion"]')).not.toBeNull();
      });
      const switchToLibraryTab = (): void => {
        const tab = container.querySelector('[data-explorer-tab="library"]');
        if (tab instanceof HTMLElement) {
          fireEvent.click(tab);
        }
      };
      const switchToProjectsTab = (): void => {
        const tab = container.querySelector('[data-explorer-tab="projects"]');
        if (tab instanceof HTMLElement) {
          fireEvent.click(tab);
        }
      };
      switchToLibraryTab();
      await waitFor(() => {
        expect(
          container.querySelector('[data-explorer-folder="mistport/characters"]'),
        ).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="elena"]')).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="dnd-5e-srd-rules"]')).not.toBeNull();
      });

      // Toggle Projects & Modules catalog popup closed & reopened via StudioHeaderBar's canonical trigger (with no duplicate in StudioBottomBar)
      expect(
        container.querySelector('[data-studio-bottom-bar="true"] [data-toggle-studio-explorer]'),
      ).toBeNull();
      const catalogTriggerBtn = container.querySelector('[data-open-workspace-catalog="true"]');
      expect(catalogTriggerBtn).not.toBeNull();
      if (catalogTriggerBtn instanceof HTMLElement) {
        fireEvent.click(catalogTriggerBtn);
        expect(container.querySelector('[data-studio-explorer="true"]')).toBeNull();
        fireEvent.click(catalogTriggerBtn);
        expect(container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
      }

      // Clicking a folder in Modules tab selects it, and clicking `+ New Module` pre-fills that folder inside the DocPropertiesDrawer modal
      switchToLibraryTab();
      const mistportCharsFolder = container.querySelector(
        '[data-explorer-folder="mistport/characters"]',
      );
      if (mistportCharsFolder instanceof HTMLElement) {
        fireEvent.click(mistportCharsFolder);
      }
      const explorerNewBtn = container.querySelector('[data-explorer-new-btn="true"]');
      if (explorerNewBtn instanceof HTMLElement) {
        fireEvent.click(explorerNewBtn);
      }
      expect(document.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      const docPropsToggle = container.querySelector('[data-toggle-doc-properties="true"]');
      if (docPropsToggle instanceof HTMLElement) {
        fireEvent.click(docPropsToggle);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-doc-properties-drawer="true"]')).not.toBeNull();
        const folderField = document.querySelector('[data-layer-folder-input="true"]');
        expect(folderField instanceof HTMLInputElement ? folderField.value : '').toBe(
          'mistport/characters',
        );
      });
      const closeDocPropsBtn = document.querySelector('[data-doc-properties-close="true"]');
      expect(closeDocPropsBtn).not.toBeNull();
      if (closeDocPropsBtn instanceof HTMLElement) {
        fireEvent.click(closeDocPropsBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      });

      // Per-file `⋯` menu: Add to Base Stack, Export .vrecipe / .vlayer, Move to Folder…, and Delete
      switchToLibraryTab();
      const elenaMenuBtn = container.querySelector('[data-explorer-file-menu="elena"]');
      if (elenaMenuBtn instanceof HTMLElement) {
        fireEvent.click(elenaMenuBtn);
      }
      const addElenaBaseBtn = container.querySelector('[data-file-action-add-base="elena"]');
      expect(addElenaBaseBtn).not.toBeNull();
      if (addElenaBaseBtn instanceof HTMLElement) {
        fireEvent.click(addElenaBaseBtn);
      }
      await waitFor(() => {
        expect(container.querySelector('[data-stack-layer-id="elena"]')).not.toBeNull();
      });

      // Export `.vrecipe` from `lin-wan-companion` (Projects tab) and `.vlayer` from `elena` (Modules tab)
      switchToProjectsTab();
      const companionMenuBtn = container.querySelector(
        '[data-explorer-file-menu="lin-wan-companion"]',
      );
      if (companionMenuBtn instanceof HTMLElement) {
        fireEvent.click(companionMenuBtn);
      }
      const exportRecipeBtn = container.querySelector(
        '[data-file-action-export="lin-wan-companion"]',
      );
      expect(exportRecipeBtn?.getAttribute('data-export-format')).toBe('vrecipe');
      if (exportRecipeBtn instanceof HTMLElement) {
        fireEvent.click(exportRecipeBtn);
      }
      await waitFor(() => {
        expect(exportCalls).toEqual([{ format: 'vrecipe', targetId: 'lin-wan-companion' }]);
      });

      switchToLibraryTab();
      const elenaMenuBtn2 = container.querySelector('[data-explorer-file-menu="elena"]');
      if (elenaMenuBtn2 instanceof HTMLElement) {
        fireEvent.click(elenaMenuBtn2);
      }
      const exportLayerBtn = container.querySelector('[data-file-action-export="elena"]');
      expect(exportLayerBtn?.getAttribute('data-export-format')).toBe('vlayer');
      if (exportLayerBtn instanceof HTMLElement) {
        fireEvent.click(exportLayerBtn);
      }
      await waitFor(() => {
        expect(exportCalls).toEqual([
          { format: 'vrecipe', targetId: 'lin-wan-companion' },
          { format: 'vlayer', targetId: 'elena' },
        ]);
      });

      // Move Elena into `archive/npcs` via `layers/moveFolder`
      const elenaMenuBtn3 = container.querySelector('[data-explorer-file-menu="elena"]');
      if (elenaMenuBtn3 instanceof HTMLElement) {
        fireEvent.click(elenaMenuBtn3);
      }
      const moveElenaBtn = container.querySelector('[data-file-action-move="elena"]');
      expect(moveElenaBtn).not.toBeNull();
      if (moveElenaBtn instanceof HTMLElement) {
        fireEvent.click(moveElenaBtn);
      }
      const moveDialog = await waitFor(() => {
        const el = document.querySelector('[data-move-folder-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (moveDialog instanceof HTMLElement) {
        const folderInput = moveDialog.querySelector('[data-move-folder-input="true"]');
        if (folderInput instanceof HTMLInputElement) {
          fireEvent.change(folderInput, { target: { value: 'archive/npcs' } });
        }
        const confirmBtn = moveDialog.querySelector('[data-move-folder-confirm="true"]');
        if (confirmBtn instanceof HTMLElement) {
          fireEvent.click(confirmBtn);
        }
      }
      await waitFor(() => {
        expect(moveFolderCalls).toEqual([{ layerIds: ['elena'], folder: 'archive/npcs' }]);
      });

      // 2-tab Explorer removes the `#tag` pill cloud, supports free-text search (including tags),
      // and switches cleanly between full-height Projects and Modules tab panels
      expect(container.querySelector('[data-explorer-tag-bar="true"]')).toBeNull();
      const explorerSearch = container.querySelector('[data-explorer-search="true"]');
      expect(explorerSearch).not.toBeNull();
      if (explorerSearch instanceof HTMLInputElement) {
        fireEvent.change(explorerSearch, { target: { value: 'trpg' } });
      }
      await waitFor(() => {
        expect(container.querySelector('[data-explorer-file="dnd-5e-srd-rules"]')).not.toBeNull();
      });
      switchToProjectsTab();
      expect(container.querySelector('[data-explorer-file="lin-wan-companion"]')).toBeNull();
      if (explorerSearch instanceof HTMLInputElement) {
        fireEvent.change(explorerSearch, { target: { value: '' } });
      }
      await waitFor(() => {
        expect(container.querySelector('[data-explorer-file="lin-wan-companion"]')).not.toBeNull();
      });

      const projectsTabBtn = container.querySelector('[data-explorer-tab="projects"]');
      const libraryTabBtn = container.querySelector('[data-explorer-tab="library"]');
      expect(projectsTabBtn?.getAttribute('aria-selected')).toBe('true');
      expect(libraryTabBtn?.getAttribute('aria-selected')).toBe('false');
      expect(container.querySelector('[data-explorer-projects-section="true"]')).not.toBeNull();
      expect(container.querySelector('[data-explorer-library-section="true"]')).toBeNull();

      switchToLibraryTab();
      await waitFor(() => {
        expect(libraryTabBtn?.getAttribute('aria-selected')).toBe('true');
        expect(container.querySelector('[data-explorer-projects-section="true"]')).toBeNull();
        expect(
          container
            .querySelector('[data-explorer-library-section="true"]')
            ?.querySelector('[data-explorer-file="dnd-5e-srd-rules"]'),
        ).not.toBeNull();
      });

      switchToProjectsTab();
      await waitFor(() => {
        expect(projectsTabBtn?.getAttribute('aria-selected')).toBe('true');
        expect(
          container
            .querySelector('[data-explorer-projects-section="true"]')
            ?.querySelector('[data-explorer-file="lin-wan-companion"]'),
        ).not.toBeNull();
      });

      // Open `Import ▾` popover -> `From Remote URL…` -> UrlImportDialog pulls a remote `.vrecipe`
      const importMenuBtn = container.querySelector('[data-explorer-import-btn="true"]');
      expect(importMenuBtn).not.toBeNull();
      if (importMenuBtn instanceof HTMLElement) {
        fireEvent.click(importMenuBtn);
      }
      const openUrlImportBtn = container.querySelector('[data-open-url-import="true"]');
      expect(openUrlImportBtn).not.toBeNull();
      if (openUrlImportBtn instanceof HTMLElement) {
        fireEvent.click(openUrlImportBtn);
      }
      const urlDialog = await waitFor(() => {
        const el = document.querySelector('[data-url-import-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (urlDialog instanceof HTMLElement) {
        const urlInput = urlDialog.querySelector('[data-url-import-url="true"]');
        const folderInput = urlDialog.querySelector('[data-url-import-folder="true"]');
        if (urlInput instanceof HTMLInputElement) {
          fireEvent.change(urlInput, { target: { value: 'https://example.org/harbor.vrecipe' } });
        }
        if (folderInput instanceof HTMLInputElement) {
          fireEvent.change(folderInput, { target: { value: 'imported/harbor' } });
        }
        const submitBtn = urlDialog.querySelector('[data-url-import-submit="true"]');
        if (submitBtn instanceof HTMLElement) {
          fireEvent.click(submitBtn);
        }
      }
      await waitFor(() => {
        expect(urlImportCalls).toEqual([
          { url: 'https://example.org/harbor.vrecipe', targetFolder: 'imported/harbor' },
        ]);
        expect(container.querySelector('[data-explorer-file="remote-harbor-pack"]')).not.toBeNull();
        expect(
          container.querySelector('[data-studio-status-notice="true"]')?.textContent,
        ).toContain('2 remote dependencies');
      });

      // Delete `dnd-5e-srd-rules` via Explorer file `⋯` menu on Modules tab
      switchToLibraryTab();
      const srdMenuBtn = container.querySelector('[data-explorer-file-menu="dnd-5e-srd-rules"]');
      if (srdMenuBtn instanceof HTMLElement) {
        fireEvent.click(srdMenuBtn);
      }
      const deleteSrdBtn = container.querySelector('[data-file-action-delete="dnd-5e-srd-rules"]');
      if (deleteSrdBtn instanceof HTMLElement) {
        fireEvent.click(deleteSrdBtn);
      }
      await waitFor(() => {
        expect(deleteCalls).toEqual(['dnd-5e-srd-rules']);
      });
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('supports unified 3-pane IDE Studio with 48px inline title bar, collapsible DocPropertiesDrawer, on-demand CompilePreviewDialog, recursive StateTreeDiffExplorer, and full 5-tab layer authoring', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const studioService = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studioService, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();

    const companionLayer: PromptLayerDef = {
      id: parseLayerId('lin-wan-companion'),
      version: '1.0.0',
      title: 'Lin Wan',
      kind: 'vrecipe',
      folder: 'companions',
      tags: ['cozy'],
      sections: {
        'persona:lin-wan': { order: 100, content: 'You are Lin Wan.' },
      },
      state: {
        fieldsPatch: {
          pc: {
            kind: 'object',
            visibility: 'public',
            properties: {
              name: { kind: 'string' },
              hp: { kind: 'integer', min: 0, max: 100 },
            },
          },
          legacyFlag: { kind: 'boolean' },
        },
        initialStateMerge: {
          pc: { name: 'Traveler', hp: 12 },
          legacyFlag: true,
        },
      },
    };
    const toneTweak: PromptLayerDef = {
      id: parseLayerId('cozy-rain'),
      version: '1.0.0',
      title: 'Cozy Rain',
      kind: 'vlayer',
      folder: 'tweaks',
      tags: ['rain'],
      sections: {
        'persona:lin-wan': { mode: 'append', content: 'Rain taps softly on the glass.' },
      },
      state: {
        initialStateMerge: {
          pc: { name: 'Valen', hp: 28 },
          legacyFlag: null,
        },
      },
    };
    const existingRecipe: PromptLayerDef = {
      id: parseLayerId('saved-noir-mix'),
      version: '1.0.0',
      title: 'Saved Noir Mix',
      kind: 'vrecipe',
      folder: 'recipes',
      tags: ['noir'],
      includes: [companionLayer.id],
      capabilities: { [BUILTIN_CAPABILITY_IDS.dramaXml]: true },
    };

    let storedLayers: PromptLayerDef[] = [companionLayer, toneTweak, existingRecipe];
    const savedLayers: PromptLayerDef[] = [];
    const deletedLayerIds: string[] = [];
    const createSessionPayloads: unknown[] = [];
    const sandboxTestCalls: unknown[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...storedLayers] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: [...storedLayers],
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'layers/save') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/save'].request.parse(payload);
          savedLayers.push(parsed.layer);
          storedLayers = [
            ...storedLayers.filter((item) => item.id !== parsed.layer.id),
            parsed.layer,
          ];
          return { ok: true, value: { layer: parsed.layer } };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          for (const layer of parsed.layers) {
            savedLayers.push(layer);
            storedLayers = [...storedLayers.filter((item) => item.id !== layer.id), layer];
          }
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'layers/delete') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse(payload);
          deletedLayerIds.push(parsed.layerId);
          storedLayers = storedLayers.filter((item) => item.id !== parsed.layerId);
          return { ok: true, value: { deleted: true, layerId: parsed.layerId } };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [companionLayer],
              folded: foldLayerStack([companionLayer]),
              compiledTier0: 'Compiled preview',
              estimatedPrefixTokens: 25,
            },
          };
        }
        if (endpoint === 'sandbox/getPermissions') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['sandbox/getPermissions'].request.parse(payload);
          return { ok: true, value: { targetId: parsed.targetId, granted: {} } };
        }
        if (endpoint === 'sandbox/setPermissions') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['sandbox/setPermissions'].request.parse(payload);
          return { ok: true, value: { targetId: parsed.targetId, granted: parsed.granted } };
        }
        if (endpoint === 'sandbox/testScript') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['sandbox/testScript'].request.parse(payload);
          sandboxTestCalls.push(parsed);
          return {
            ok: true,
            value: {
              ok: true,
              data: { roll: 18, passed: true },
              nextWorldState: { warmth: 85 },
              durationMs: 4,
            },
          };
        }
        if (endpoint === 'sessions/createFromLayers') {
          createSessionPayloads.push(payload);
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-studio-1'),
              primaryLayerId: companionLayer.id,
              layerOrder: [companionLayer.id],
              mode: 'dm',
              activeToolNames: [],
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });

    const makeShellValue = (): TavernShellContextValue => {
      const snap = navStore.getSnapshot();
      return {
        theme: themeCtrl.service,
        i18n: i18nCtrl.service,
        a2ui,
        tavernStudio: studioService,
        liveSession,
        rpc,
        remote: {} as TavernShellContextValue['remote'],
        activePanel: snap.activePanel,
        previousWorkspacePanel: snap.previousWorkspacePanel,
        activeSettingsSection: snap.activeSettingsSection,
        setActivePanel: navStore.setActivePanel,
        openSettings: navStore.openSettings,
        setSettingsSection: navStore.setSettingsSection,
        exitSettings: navStore.exitSettings,
        activeSessionId: snap.activeSessionId,
        setActiveSessionId: navStore.setActiveSessionId,
        ...(snap.canvasIntent !== undefined ? { canvasIntent: snap.canvasIntent } : {}),
        ...(snap.canvasLayerStack !== undefined ? { canvasLayerStack: snap.canvasLayerStack } : {}),
        ...(snap.canvasRecipeId !== undefined ? { canvasRecipeId: snap.canvasRecipeId } : {}),
        openCanvasNewLayer: navStore.openCanvasNewLayer,
        openCanvasEditLayer: navStore.openCanvasEditLayer,
        openCanvasPushLayer: navStore.openCanvasPushLayer,
        openCanvasWithStack: navStore.openCanvasWithStack,
        openCanvasWithRecipe: navStore.openCanvasWithRecipe,
        renderSlot: () => null,
        SessionProvider: ({ children }) => <>{children}</>,
      };
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShellValue()}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(view.container);

      // 1. Project-Centric IDE auto-opens the first top-level Project (`Lin Wan`) with 5 domain-agnostic tabs
      await waitFor(() => {
        expect(view.container.querySelector('[data-studio-header-bar="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-studio-explorer="true"]')).toBeNull();
        expect(view.container.querySelector('[data-active-stack-section="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-stack-total-layers="1"]')).not.toBeNull();
        const titleEl = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Lin Wan');
      });
      expect(document.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      expect(view.container.querySelector('[data-studio-telemetry="true"]')).toBeNull();
      expect(view.container.querySelector('[data-runtime-projection-pane="true"]')).toBeNull();
      const stackTopActions = view.container.querySelector('[data-stack-top-actions="true"]');
      const baseStackEmpty = view.container.querySelector('[data-base-stack-empty="true"]');
      expect(stackTopActions).not.toBeNull();
      expect(baseStackEmpty).not.toBeNull();
      if (stackTopActions !== null && baseStackEmpty !== null) {
        expect(Boolean(stackTopActions.compareDocumentPosition(baseStackEmpty) & 4)).toBe(true);
      }

      // Verify strictly 5 domain-agnostic tabs exist (zero hardcoded `cast` tab, zero duplicate `includes` editor)
      expect(view.container.querySelector('[data-primitive-tab="sections"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="triggers"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="state"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="scripts"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="capabilities"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="cast"]')).toBeNull();
      expect(view.container.querySelector('[data-includes-editor="true"]')).toBeNull();

      // Create a fresh persisted Project via Projects & Modules popup [+ New Project] -> Template Dialog (`blank`)
      await openWorkspaceCatalogPopup(view.container);
      const createFirstProjBtn = view.container.querySelector('[data-explorer-new-project="true"]');
      expect(createFirstProjBtn).not.toBeNull();
      if (createFirstProjBtn instanceof HTMLElement) {
        fireEvent.click(createFirstProjBtn);
      }
      await confirmProjectTemplateDialog('blank');
      await waitFor(() => {
        const titleEl = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Untitled Project');
      });

      // 2. Open single-purpose `add-base` LayerPickerDialog via [+ Import External Module]
      const openBasePickerBtn = view.container.querySelector('[data-open-base-picker="true"]');
      expect(openBasePickerBtn).not.toBeNull();
      if (openBasePickerBtn instanceof HTMLElement) {
        fireEvent.click(openBasePickerBtn);
      }
      const pickerDialog = await waitFor(() => {
        const el = document.querySelector('[data-layer-picker-mode="add-base"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (pickerDialog instanceof HTMLElement) {
        expect(pickerDialog.querySelector('[data-picker-open-doc]')).toBeNull();
        const recipeAddBtn = pickerDialog.querySelector('[data-picker-add-base="saved-noir-mix"]');
        expect(recipeAddBtn).not.toBeNull();
        if (recipeAddBtn instanceof HTMLElement) {
          fireEvent.click(recipeAddBtn);
        }
        const cozyAddBtn = pickerDialog.querySelector('[data-picker-add-base="cozy-rain"]');
        expect(cozyAddBtn).not.toBeNull();
        if (cozyAddBtn instanceof HTMLElement) {
          fireEvent.click(cozyAddBtn);
        }
        const closeBtn = within(pickerDialog).getAllByRole('button', { name: 'Close' })[0];
        if (closeBtn !== undefined) {
          fireEvent.click(closeBtn);
        }
      }

      // 4 total layers: ★ Project Entry + saved-noir-mix (includes lin-wan-companion) + cozy-rain
      // AND `saved-noir-mix` (`vrecipe`) defaults to COLLAPSED as a black-box package until expanded!
      await waitFor(() => {
        expect(view.container.querySelector('[data-stack-total-layers="4"]')).not.toBeNull();
        expect(
          view.container.querySelector('[data-vrecipe-blackbox-badge="saved-noir-mix"]'),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-stack-layer-id="lin-wan-companion"]'),
        ).toBeNull();
      });

      // Clicking the chevron toggle expands `saved-noir-mix` to reveal `lin-wan-companion`
      const expandNoirBtn = view.container.querySelector('[data-tree-toggle="saved-noir-mix"]');
      expect(expandNoirBtn).not.toBeNull();
      if (expandNoirBtn instanceof HTMLElement) {
        fireEvent.click(expandNoirBtn);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-stack-layer-id="lin-wan-companion"]'),
        ).not.toBeNull();
      });

      // 3. Switch to Merged Overview -> CrossLayerOverridesBar + StateTreeDiffExplorer
      const mergedOverviewBtn = view.container.querySelector(
        '[data-select-merged-overview="true"]',
      );
      if (mergedOverviewBtn instanceof HTMLElement) {
        fireEvent.click(mergedOverviewBtn);
      }

      await waitFor(() => {
        expect(view.container.querySelector('[data-merged-context-banner="true"]')).not.toBeNull();
        const secPill = view.container.querySelector(
          '[data-override-pill="sections:persona:lin-wan"]',
        );
        expect(secPill).not.toBeNull();
        expect(secPill?.textContent).toContain(
          'System Prompt · persona:lin-wan: Lin Wan → Cozy Rain (appended)',
        );
      });

      const stateOverridePill = await waitFor(() => {
        const el = view.container.querySelector('[data-override-pill="state:pc"]');
        expect(el).not.toBeNull();
        expect(el?.textContent).toContain('Lin Wan → Cozy Rain');
        expect(el?.textContent).toContain('name, hp');
        return el;
      });

      if (stateOverridePill instanceof HTMLElement) {
        fireEvent.click(stateOverridePill);
      }

      await waitFor(() => {
        const explorer = view.container.querySelector('[data-tree-diff-explorer="folded-state"]');
        expect(explorer).not.toBeNull();
        const nameOld = explorer?.querySelector('[data-tree-diff-old="pc.name"]');
        const nameNew = explorer?.querySelector('[data-tree-diff-new="pc.name"]');
        expect(nameOld?.textContent).toContain('"Traveler"');
        expect(nameOld?.textContent).toContain('Lin Wan');
        expect(nameNew?.textContent).toContain('"Valen"');
        expect(nameNew?.textContent).toContain('Cozy Rain');
        const hpOld = explorer?.querySelector('[data-tree-diff-old="pc.hp"]');
        const hpNew = explorer?.querySelector('[data-tree-diff-new="pc.hp"]');
        expect(hpOld?.textContent).toContain('12');
        expect(hpNew?.textContent).toContain('28');
        const deletedFlag = explorer?.querySelector('[data-tree-diff-node="legacyFlag"]');
        expect(deletedFlag?.getAttribute('data-tree-diff-status')).toBe('removed');
        expect(deletedFlag?.textContent).toContain('Deleted by Cozy Rain');
      });

      // Rename the active Project inline -> auto-save flushes cleanly before Test Play!
      const mixTitleEl = view.container.querySelector('[data-studio-inline-title="true"]');
      if (mixTitleEl instanceof HTMLInputElement) {
        fireEvent.change(mixTitleEl, { target: { value: 'Rainy Cafe Mix' } });
      }
      fireEvent.click(screen.getByRole('button', { name: 'Test Run' }));
      await waitFor(() => {
        expect(createSessionPayloads).toHaveLength(1);
        const launch = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse(
          createSessionPayloads[0],
        );
        expect(launch.entryLayerIds).toHaveLength(1);
        const persistedMix = storedLayers.find((item) => item.id === launch.entryLayerIds[0]);
        expect(persistedMix?.title).toBe('Rainy Cafe Mix');
        expect(persistedMix?.includes).toEqual(['saved-noir-mix', 'cozy-rain']);
      });

      // 3c. Click base layer row `cozy-rain` -> BaseLayerReadonlyView (zero edit buttons) -> [Open Shared Source ↗] switches root!
      const selectCozyBase = view.container.querySelector('[data-select-layer="cozy-rain"]');
      expect(selectCozyBase).not.toBeNull();
      if (selectCozyBase instanceof HTMLElement) {
        fireEvent.click(selectCozyBase);
      }
      const readonlyView = await waitFor(() => {
        const el = view.container.querySelector('[data-base-layer-readonly-view="cozy-rain"]');
        expect(el).not.toBeNull();
        expect(el?.querySelector('[data-base-readonly-banner="cozy-rain"]')).not.toBeNull();
        return el;
      });
      if (readonlyView instanceof HTMLElement) {
        expect(within(readonlyView).queryByRole('button', { name: 'Edit' })).toBeNull();

        // Clicking Properties while an external base layer is focused (`focus.kind === 'base'`)
        // still opens the Project Properties modal cleanly for the active root project.
        const docPropsWhileBase = view.container.querySelector(
          '[data-toggle-doc-properties="true"]',
        );
        expect(docPropsWhileBase).not.toBeNull();
        expect(docPropsWhileBase?.querySelectorAll('svg')).toHaveLength(1);
        if (docPropsWhileBase instanceof HTMLElement) {
          fireEvent.click(docPropsWhileBase);
        }
        await waitFor(() => {
          expect(document.querySelector('[data-doc-properties-drawer="true"]')).not.toBeNull();
          expect(screen.getByText('Project Properties')).toBeTruthy();
        });
        const closePropsWhileBase = document.querySelector('[data-doc-properties-close="true"]');
        if (closePropsWhileBase instanceof HTMLElement) {
          fireEvent.click(closePropsWhileBase);
        }
        await waitFor(() => {
          expect(document.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
        });

        const openStandaloneBtn = readonlyView.querySelector(
          '[data-open-base-standalone="cozy-rain"]',
        );
        expect(openStandaloneBtn).not.toBeNull();
        if (openStandaloneBtn instanceof HTMLElement) {
          fireEvent.click(openStandaloneBtn);
        }
      }
      await waitFor(() => {
        const titleEl = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Cozy Rain');
        expect(
          view.container.querySelector('[data-studio-autosave-status="saved"]'),
        ).not.toBeNull();
      });

      // 3d. On-demand CompilePreviewDialog opens from header bar and renders RuntimeProjectionPane
      fireEvent.click(screen.getByRole('button', { name: 'Compile Preview' }));
      const compileDialog = await waitFor(() => {
        const el = document.querySelector('[data-compile-preview-dialog="true"]');
        expect(el).not.toBeNull();
        expect(el?.querySelector('[data-runtime-projection-pane="true"]')).not.toBeNull();
        return el;
      });
      if (compileDialog instanceof HTMLElement) {
        const closeBtn = within(compileDialog).getAllByRole('button', { name: 'Close' })[0];
        if (closeBtn !== undefined) {
          fireEvent.click(closeBtn);
        }
      }

      // 4. Opening standalone module `cozy-rain` auto-synced Projects & Modules popup to `Modules`; switch back to `My Projects` and click [+ New Project]
      await openWorkspaceCatalogPopup(view.container);
      expect(
        view.container
          .querySelector('[data-explorer-tab="library"]')
          ?.getAttribute('aria-selected'),
      ).toBe('true');
      const projectsTabBtn = view.container.querySelector('[data-explorer-tab="projects"]');
      expect(projectsTabBtn).not.toBeNull();
      if (projectsTabBtn instanceof HTMLElement) {
        fireEvent.click(projectsTabBtn);
      }
      const newProjectBtn = view.container.querySelector('[data-explorer-new-project="true"]');
      expect(newProjectBtn).not.toBeNull();
      if (newProjectBtn instanceof HTMLElement) {
        fireEvent.click(newProjectBtn);
      }
      await confirmProjectTemplateDialog('blank');
      await waitFor(() => {
        const titleEl = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Untitled Project');
      });

      const inlineTitleInput = view.container.querySelector('[data-studio-inline-title="true"]');
      expect(inlineTitleInput).not.toBeNull();
      if (inlineTitleInput instanceof HTMLInputElement) {
        fireEvent.change(inlineTitleInput, { target: { value: 'Moonlit Teahouse' } });
      }

      // Open Document Properties modal (`Properties`) to edit folder & `#tags`
      const toggleDocPropsBtn = view.container.querySelector('[data-toggle-doc-properties="true"]');
      expect(toggleDocPropsBtn).not.toBeNull();
      if (toggleDocPropsBtn instanceof HTMLElement) {
        fireEvent.click(toggleDocPropsBtn);
      }
      const folderInput = await waitFor(() => {
        const el = document.querySelector('[data-layer-folder-input="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (folderInput instanceof HTMLInputElement) {
        fireEvent.change(folderInput, { target: { value: 'scifi/teahouse' } });
      }
      const tagDraftInput = document.querySelector('[data-tag-draft-input="true"]');
      expect(tagDraftInput).not.toBeNull();
      if (tagDraftInput instanceof HTMLInputElement) {
        fireEvent.change(tagDraftInput, { target: { value: 'cozy, orbital' } });
        fireEvent.keyDown(tagDraftInput, { key: 'Enter' });
      }
      await waitFor(() => {
        expect(document.querySelector('[data-draft-tag-chip="cozy"]')).not.toBeNull();
        expect(document.querySelector('[data-draft-tag-chip="orbital"]')).not.toBeNull();
      });
      const closeDocPropsAfterMeta = document.querySelector('[data-doc-properties-close="true"]');
      if (closeDocPropsAfterMeta instanceof HTMLElement) {
        fireEvent.click(closeDocPropsAfterMeta);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      });

      // Tab 1: System Prompts
      fireEvent.click(screen.getByRole('button', { name: 'Add System Prompt' }));
      const secDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (secDialog instanceof HTMLElement) {
        expect(within(secDialog).getByText('Prompt Slot')).toBeTruthy();
        expect(secDialog.querySelector('[data-order-presets]')).toBeNull();
        expect(secDialog.querySelector('#vt-section-dialog-order')).toBeNull();
        const preambleSlotBtn = secDialog.querySelector('[data-slot-option="preamble"]');
        expect(preambleSlotBtn).not.toBeNull();
        if (preambleSlotBtn instanceof HTMLElement) {
          fireEvent.click(preambleSlotBtn);
          expect(preambleSlotBtn.getAttribute('data-selected')).toBe('true');
        }
        const toggleAnchorsBtn = secDialog.querySelector('[data-toggle-relative-anchors="true"]');
        expect(toggleAnchorsBtn).not.toBeNull();
        if (toggleAnchorsBtn instanceof HTMLElement) {
          fireEvent.click(toggleAnchorsBtn);
        }
        const afterInput = secDialog.querySelector('[data-input-after-anchor="true"]');
        const addAfterBtn = secDialog.querySelector('[data-add-after-anchor-btn="true"]');
        if (afterInput instanceof HTMLInputElement && addAfterBtn instanceof HTMLElement) {
          fireEvent.change(afterInput, { target: { value: 'world:intro' } });
          fireEvent.click(addAfterBtn);
        }
        fireEvent.change(within(secDialog).getByRole('textbox', { name: 'System prompt ID' }), {
          target: { value: 'teahouse:premise' },
        });
        fireEvent.change(
          within(secDialog).getByRole('textbox', { name: 'System prompt content' }),
          {
            target: { value: 'Warm lantern light fills the orbital teahouse.' },
          },
        );
        fireEvent.click(within(secDialog).getByRole('button', { name: 'Save' }));
      }
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-draft-section="teahouse:premise"]'),
        ).not.toBeNull();
      });

      // Tab 2: Triggers
      const triggersTab = view.container.querySelector('[data-primitive-tab="triggers"]');
      if (triggersTab instanceof HTMLElement) {
        fireEvent.mouseDown(triggersTab);
        fireEvent.click(triggersTab);
      }
      fireEvent.click(await screen.findByRole('button', { name: 'Add Trigger' }));
      const trigDialog = await waitFor(() => {
        const el = document.querySelector('[data-trigger-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (trigDialog instanceof HTMLElement) {
        expect(trigDialog.querySelector('[data-order-presets]')).toBeNull();
        expect(trigDialog.querySelector('#vt-trigger-dialog-order')).toBeNull();
        fireEvent.change(within(trigDialog).getByRole('textbox', { name: 'Trigger ID' }), {
          target: { value: 'mem-oolong' },
        });
        fireEvent.change(within(trigDialog).getByRole('textbox', { name: 'Trigger anchors' }), {
          target: { value: 'oolong, kettle' },
        });
        fireEvent.change(within(trigDialog).getByRole('textbox', { name: 'Trigger content' }), {
          target: { value: 'The brass kettle whistles when old friends return.' },
        });
        fireEvent.click(within(trigDialog).getByRole('button', { name: 'Save' }));
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-draft-trigger="mem-oolong"]')).not.toBeNull();
      });

      // Tab 3: State & Data (Dynamic World State + Static Lookup Tables)
      const stateTab = view.container.querySelector('[data-primitive-tab="state"]');
      if (stateTab instanceof HTMLElement) {
        fireEvent.mouseDown(stateTab);
        fireEvent.click(stateTab);
      }
      expect(view.container.querySelector('[data-state-emergent-banner="zero"]')).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Add State Field' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'State field key' }), {
        target: { value: 'warmth' },
      });
      const fieldForm = view.container.querySelector('[data-state-field-form="true"]');
      if (fieldForm instanceof HTMLElement) {
        fireEvent.click(within(fieldForm).getByRole('button', { name: 'Save' }));
      }
      fireEvent.change(screen.getByRole('textbox', { name: 'Initial state JSON' }), {
        target: { value: '{"warmth": 80}' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Validate & Apply JSON' }));
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-state-emergent-banner="active"]'),
        ).not.toBeNull();
      });

      const addTableBtn = view.container.querySelector('[data-add-sandbox-table="true"]');
      expect(addTableBtn).not.toBeNull();
      if (addTableBtn instanceof HTMLElement) {
        fireEvent.click(addTableBtn);
      }
      const tableEditor = await waitFor(() => {
        const el = view.container.querySelector('[data-sandbox-table-editor="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (tableEditor instanceof HTMLElement) {
        const keyInput = tableEditor.querySelector('[data-sandbox-table-key="true"]');
        const jsonInput = tableEditor.querySelector('[data-sandbox-table-json="true"]');
        if (keyInput instanceof HTMLInputElement) {
          fireEvent.change(keyInput, { target: { value: 'tea_menu' } });
        }
        if (jsonInput instanceof HTMLTextAreaElement) {
          fireEvent.change(jsonInput, { target: { value: '{"oolong": 5}' } });
        }
        const saveTableBtn = tableEditor.querySelector('[data-save-sandbox-table="true"]');
        if (saveTableBtn instanceof HTMLElement) {
          fireEvent.click(saveTableBtn);
        }
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-sandbox-table-row="tea_menu"]')).not.toBeNull();
      });

      // Tab 4: Scripts & UI (Sandbox Rule Script + live test)
      const scriptsTab = view.container.querySelector('[data-primitive-tab="scripts"]');
      expect(scriptsTab).not.toBeNull();
      if (scriptsTab instanceof HTMLElement) {
        fireEvent.mouseDown(scriptsTab);
        fireEvent.click(scriptsTab);
      }
      const addScriptBtn = await waitFor(() => {
        const el = view.container.querySelector('[data-add-sandbox-script="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (addScriptBtn instanceof HTMLElement) {
        fireEvent.click(addScriptBtn);
      }
      const scriptEditor = await waitFor(() => {
        const el = view.container.querySelector('[data-sandbox-script-editor="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (scriptEditor instanceof HTMLElement) {
        const idEl = scriptEditor.querySelector('[data-sandbox-script-id="true"]');
        const codeEl = scriptEditor.querySelector('[data-sandbox-script-code="true"]');
        if (idEl instanceof HTMLInputElement) {
          fireEvent.change(idEl, { target: { value: 'brew_tea' } });
        }
        if (codeEl instanceof HTMLTextAreaElement) {
          fireEvent.change(codeEl, {
            target: { value: 'return { roll: 18, statePatch: { warmth: 85 } };' },
          });
        }
        const testBtn = scriptEditor.querySelector('[data-test-sandbox-script="true"]');
        if (testBtn instanceof HTMLElement) {
          fireEvent.click(testBtn);
        }
        await waitFor(() => {
          expect(sandboxTestCalls).toHaveLength(1);
          expect(scriptEditor.querySelector('[data-sandbox-test-result="ok"]')).not.toBeNull();
        });
        const saveScriptBtn = scriptEditor.querySelector('[data-save-sandbox-script="true"]');
        if (saveScriptBtn instanceof HTMLElement) {
          fireEvent.click(saveScriptBtn);
        }
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-sandbox-script-row="brew_tea"]')).not.toBeNull();
      });

      // Tab 5: Capabilities Host -> mount `cast`, `openings`, and `multi-actor` on demand via Picker
      const capTab = view.container.querySelector('[data-primitive-tab="capabilities"]');
      expect(capTab).not.toBeNull();
      if (capTab instanceof HTMLElement) {
        fireEvent.mouseDown(capTab);
        fireEvent.click(capTab);
      }
      const mountCapability = async (capId: string): Promise<void> => {
        const mountBtn = view.container.querySelector('[data-mount-capability-btn="true"]');
        expect(mountBtn).not.toBeNull();
        if (mountBtn instanceof HTMLElement) {
          fireEvent.click(mountBtn);
        }
        const picker = await waitFor(() => {
          const el = document.querySelector('[data-capability-picker="true"]');
          expect(el).not.toBeNull();
          return el;
        });
        const opt = picker?.querySelector(`[data-mount-capability-option="${capId}"]`);
        expect(opt).not.toBeNull();
        if (opt instanceof HTMLElement) {
          fireEvent.click(opt);
        }
      };

      await mountCapability('cast');
      fireEvent.click(await screen.findByRole('button', { name: 'Add Character' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Character ID' }), {
        target: { value: 'aria' },
      });
      fireEvent.change(screen.getByRole('textbox', { name: 'Character display name' }), {
        target: { value: 'Aria' },
      });
      const actorFormEl = view.container.querySelector('[data-cast-actor-form="true"]');
      if (actorFormEl instanceof HTMLElement) {
        fireEvent.click(within(actorFormEl).getByRole('button', { name: 'Save' }));
      }
      fireEvent.change(screen.getByRole('textbox', { name: 'User profile name' }), {
        target: { value: 'Traveler' },
      });

      await mountCapability('openings');
      fireEvent.click(screen.getByRole('button', { name: 'Add Opening Branch' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Opening branch title' }), {
        target: { value: 'First Dawn' },
      });
      fireEvent.change(screen.getByRole('textbox', { name: 'Opening segment text' }), {
        target: { value: 'Soft steam curls above the ceramic cups.' },
      });
      const openFormEl = view.container.querySelector('[data-opening-editor-form="true"]');
      if (openFormEl instanceof HTMLElement) {
        fireEvent.click(within(openFormEl).getByRole('button', { name: 'Save' }));
      }

      await mountCapability('multi-actor');
      const multiPanel = await waitFor(() => {
        const el = view.container.querySelector('[data-capability-panel="multi-actor"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (multiPanel instanceof HTMLElement) {
        fireEvent.click(within(multiPanel).getByRole('button', { name: '3' }));
      }

      // Immediate flush via Ctrl+S persists every tab edit cleanly via `layers/saveBatch`
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });

      await waitFor(() => {
        const teahouse = storedLayers.find((item) => item.title === 'Moonlit Teahouse');
        expect(teahouse).toBeDefined();
        expect(teahouse?.kind).toBe('vrecipe');
        expect(teahouse?.folder).toBe('scifi/teahouse');
        expect(teahouse?.tags).toEqual(['cozy', 'orbital']);
        expect(teahouse?.tables?.['tea_menu']).toEqual({ oolong: 5 });
        expect(teahouse?.scripts?.['brew_tea']?.id).toBe('brew_tea');
        expect(teahouse?.sections?.['teahouse:premise']?.content).toContain('orbital teahouse');
        expect(teahouse?.sections?.['teahouse:premise']?.slot).toBe('preamble');
        expect(teahouse?.sections?.['teahouse:premise']?.after).toEqual(['world:intro']);
        expect(teahouse?.sections?.['teahouse:premise']?.order).toBeUndefined();
        expect(teahouse?.triggers?.['mem-oolong']?.anchors).toEqual(['oolong', 'kettle']);
        expect(teahouse?.triggers?.['mem-oolong']?.order).toBeUndefined();
        expect(teahouse?.state?.initialStateMerge).toEqual({ warmth: 80 });
        expect(teahouse?.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor]).toEqual({
          maxActorsPerTurn: 3,
        });
        expect(teahouse?.capabilities?.[BUILTIN_CAPABILITY_IDS.cast]).toBeDefined();
        expect(teahouse?.capabilities?.[BUILTIN_CAPABILITY_IDS.openings]).toBeDefined();
      });

      // Save As Copy… button lives inside the DocPropertiesDrawer modal and forks under a fresh ID
      const reopenDocPropsBtn = view.container.querySelector('[data-toggle-doc-properties="true"]');
      expect(reopenDocPropsBtn).not.toBeNull();
      if (reopenDocPropsBtn instanceof HTMLElement) {
        fireEvent.click(reopenDocPropsBtn);
      }
      const saveCopyBtn = await waitFor(() => {
        const el = document.querySelector('[data-studio-save-copy-btn="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (saveCopyBtn instanceof HTMLElement) {
        fireEvent.click(saveCopyBtn);
      }
      const copyDialog = await waitFor(() => {
        const el = document.querySelector('[data-work-save-mode="save-copy"]');
        expect(el).not.toBeNull();
        return el;
      });
      const countBeforeCopy = savedLayers.length;
      if (copyDialog instanceof HTMLElement) {
        const copySubmit = copyDialog.querySelector('[data-work-save-submit="true"]');
        expect(copySubmit).not.toBeNull();
        if (copySubmit instanceof HTMLElement) {
          fireEvent.click(copySubmit);
        }
      }
      const copiedLayer = await waitFor(() => {
        expect(savedLayers.length).toBeGreaterThan(countBeforeCopy);
        const latest = savedLayers.at(-1);
        expect(latest?.title).toContain('Moonlit Teahouse');
        return latest;
      });

      // Test Play launches cleanly from the saved copied project
      fireEvent.click(screen.getByRole('button', { name: 'Test Run' }));
      await waitFor(() => {
        expect(createSessionPayloads).toHaveLength(2);
        const launch = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse(
          createSessionPayloads[1],
        );
        expect(launch.entryLayerIds).toEqual([copiedLayer?.id]);
      });

      // Open `lin-wan-companion` from Projects & Modules popup (which auto-closes on selection), then verify cycle guard blocks `saved-noir-mix`
      await openWorkspaceCatalogPopup(view.container);
      const openLinWanExplorer = view.container.querySelector(
        '[data-explorer-file="lin-wan-companion"]',
      );
      expect(openLinWanExplorer).not.toBeNull();
      if (openLinWanExplorer instanceof HTMLElement) {
        fireEvent.click(openLinWanExplorer);
      }
      await waitFor(() => {
        const titleEl = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Lin Wan');
      });
      const basePickerForCycle = view.container.querySelector('[data-open-base-picker="true"]');
      if (basePickerForCycle instanceof HTMLElement) {
        fireEvent.click(basePickerForCycle);
      }
      const cycleDialog = await waitFor(() => {
        const el = document.querySelector('[data-layer-picker-mode="add-base"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (cycleDialog instanceof HTMLElement) {
        const selfRow = cycleDialog.querySelector('[data-catalog-layer-id="lin-wan-companion"]');
        expect(selfRow?.textContent).toContain('Current Self');
        const cycleRow = cycleDialog.querySelector('[data-catalog-layer-id="saved-noir-mix"]');
        expect(cycleRow?.textContent).toContain('Cycle Blocked');
        expect(cycleRow?.querySelector('[data-picker-add-base]')).toBeNull();
        const closeBtn = within(cycleDialog).getAllByRole('button', { name: 'Close' })[0];
        if (closeBtn !== undefined) {
          fireEvent.click(closeBtn);
        }
      }

      // Delete `Saved Noir Mix` cleanly via Projects & Modules popup per-file `⋯` menu
      await openWorkspaceCatalogPopup(view.container);
      const noirMenuBtn = view.container.querySelector(
        '[data-explorer-file-menu="saved-noir-mix"]',
      );
      expect(noirMenuBtn).not.toBeNull();
      if (noirMenuBtn instanceof HTMLElement) {
        fireEvent.click(noirMenuBtn);
      }
      const deleteNoirBtn = view.container.querySelector(
        '[data-file-action-delete="saved-noir-mix"]',
      );
      expect(deleteNoirBtn).not.toBeNull();
      if (deleteNoirBtn instanceof HTMLElement) {
        fireEvent.click(deleteNoirBtn);
      }
      await waitFor(() => {
        expect(deletedLayerIds).toEqual(['saved-noir-mix']);
      });

      view.unmount();
    } finally {
      disposeRpCaps();
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders data-driven ChatPage quick-start buttons dynamically from generic layer metadata without hardcoded demo IDs', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();

    const syntheticLayers: readonly PromptLayerDef[] = [
      {
        id: parseLayerId('custom-persona-aria'),
        version: '1.0.0',
        title: 'Aria Quiet Tea',
        kind: 'vrecipe',
        folder: 'companions',
        tags: ['tea', '1v1'],
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.openings]: {
            items: {
              'open-aria': {
                id: 'open-aria',
                title: 'Tea House',
                segments: [{ kind: 'narration', id: 'n1', markdown: 'Steam rises.', closed: true }],
              },
            },
          },
        },
      },
      {
        id: parseLayerId('custom-tactical-rules'),
        version: '1.0.0',
        title: 'Generic Tactical Rules',
        kind: 'vlayer',
        folder: 'rules',
        capabilities: { [BUILTIN_CAPABILITY_IDS.mechanics]: true },
      },
      {
        id: parseLayerId('custom-campaign-recipe'),
        version: '1.0.0',
        title: 'Clockwork Spire',
        kind: 'vrecipe',
        folder: 'campaigns/clockwork',
        tags: ['tactical'],
        includes: [parseLayerId('custom-tactical-rules')],
      },
      {
        id: parseLayerId('custom-story-voyage'),
        version: '1.0.0',
        title: 'Starlight Crossing',
        kind: 'vrecipe',
        folder: 'voyages',
      },
      {
        id: parseLayerId('custom-local-scene'),
        version: '1.0.0',
        title: 'Internal Local Scene',
        kind: 'vlayer',
        ownerProjectId: parseLayerId('custom-campaign-recipe'),
      },
    ];

    const createdPayloads: unknown[] = [];
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: syntheticLayers } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              packages: [],
              layers: syntheticLayers,
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'sessions/createFromLayers') {
          createdPayloads.push(payload);
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-quick-1'),
              primaryLayerId: parseLayerId('custom-campaign-recipe'),
              layerOrder: [
                parseLayerId('custom-tactical-rules'),
                parseLayerId('custom-campaign-recipe'),
              ],
              mode: 'dm',
              activeToolNames: ['resolve_mechanic'],
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        prompt: async () => ({ ok: true, value: {} }),
        cancel: async () => ({ ok: true, value: {} }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'mock', model: 'mock-1' },
            routableProviders: ['mock'],
            groups: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock 1' }] }],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const navStore = createShellNavigationStore({ initialPanel: 'chat' });

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          storyUI={storyUI}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={(slotName, _props, opts) =>
            slotName === 'tavern.main.panel' && opts?.entryKey === 'chat' ? <ChatPage /> : null
          }
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      await waitFor(() => {
        expect(view.container.querySelector('[data-theater-story-launcher="true"]')).not.toBeNull();
        expect(
          view.container.querySelector('[data-theater-story-card="custom-persona-aria"]'),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-theater-story-card="custom-campaign-recipe"]'),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-theater-story-card="custom-story-voyage"]'),
        ).not.toBeNull();
        expect(view.container.querySelector('[data-theater-pure-chat-card="true"]')).not.toBeNull();
        expect(screen.getByText('Blank Chat')).toBeTruthy();
        expect(view.container.querySelector('[data-theater-tag="tactical"]')).not.toBeNull();
      });

      // Strict Pure Theater Anti-Clutter: ZERO vlayer bricks, ZERO project-local sub-layers, ZERO folder paths, ZERO raw IDs!
      expect(screen.queryByText(/Generic Tactical Rules/)).toBeNull();
      expect(screen.queryByText(/Internal Local Scene/)).toBeNull();
      expect(
        view.container.querySelector('[data-theater-story-card="custom-local-scene"]'),
      ).toBeNull();
      expect(screen.queryByText(/campaigns\/clockwork/)).toBeNull();
      expect(screen.queryByText(/custom-campaign-recipe/)).toBeNull();

      // Single-row #tag filter pill narrows playable stories cleanly
      const tacticalTagBtn = view.container.querySelector('[data-theater-tag="tactical"]');
      if (tacticalTagBtn instanceof HTMLElement) {
        fireEvent.click(tacticalTagBtn);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-theater-story-card="custom-campaign-recipe"]'),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-theater-story-card="custom-story-voyage"]'),
        ).toBeNull();
      });

      // Clicking Start on a story card launches a new session via sessions/createFromLayers
      const startCampaignBtn = view.container.querySelector(
        '[data-theater-start-story="custom-campaign-recipe"]',
      );
      expect(startCampaignBtn).not.toBeNull();
      if (startCampaignBtn instanceof HTMLElement) {
        fireEvent.click(startCampaignBtn);
      }
      await waitFor(() => {
        expect(createdPayloads).toEqual([{ entryLayerIds: ['custom-campaign-recipe'] }]);
        expect(navStore.getSnapshot().activeSessionId).toBe(SessionId('sess-quick-1'));
      });

      // Clicking `+` (New Story) in the left session sidebar returns to the Pure Story Launcher
      const newStoryBtn = view.container.querySelector('[data-theater-new-story="true"]');
      expect(newStoryBtn).not.toBeNull();
      if (newStoryBtn instanceof HTMLElement) {
        fireEvent.click(newStoryBtn);
      }
      await waitFor(() => {
        expect(navStore.getSnapshot().activeSessionId).toBeUndefined();
        expect(view.container.querySelector('[data-theater-story-launcher="true"]')).not.toBeNull();
      });

      // Subtle `Open Studio →` button navigates cleanly to IDE Studio (`canvas`)
      const gotoStudioBtn = view.container.querySelector('[data-theater-goto-studio="true"]');
      expect(gotoStudioBtn).not.toBeNull();
      if (gotoStudioBtn instanceof HTMLElement) {
        fireEvent.click(gotoStudioBtn);
      }
      expect(navStore.getSnapshot().activePanel).toBe('canvas');

      view.unmount();
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders localized DSH primitives (SafeMarkdown, TavernDiffBlock, TavernJsonTree, TavernCodeBlock) cleanly in happy-dom', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <SafeMarkdown content={'### 标题\n\n带有 **加粗** 与 `inline_code` 的正文。'} />
            <TavernDiffBlock
              diffs={[
                {
                  path: '基础层 → 微调层',
                  oldText: '旧台词第一行\n共同行',
                  newText: '新台词第一行\n共同行\n追加行',
                },
              ]}
            />
            <TavernJsonTree
              data={{ trust: 42, mood: 'calm', tags: ['rain', 'tea'] }}
              label="世界状态树"
            />
            <TavernCodeBlock
              code={'<section id="world:tone">Lanterns glow</section>'}
              lang="xml"
              lineNumbers={true}
              wrap={true}
            />
          </div>
        </LocalizationProvider>,
      );

      expect(screen.getByText('标题')).toBeTruthy();
      expect(screen.getByText('加粗')).toBeTruthy();
      expect(screen.getByText('inline_code')).toBeTruthy();
      expect(container.querySelector('[data-diff]')).not.toBeNull();
      expect(container.textContent).toContain('基础层 → 微调层');
      expect(container.textContent).toContain('新台词第一行');
      expect(container.textContent).toContain('trust');
      expect(container.textContent).toContain('42');
      expect(container.querySelector('[data-code-block-content]')).not.toBeNull();
      expect(container.textContent).toContain('Lanterns glow');
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });

  it('expands long prompts in place without Edit mode, opens stable modal Edit Dialogs with Preview/Diff tabs, and renders drag handles on stack rows', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();

    const longPromptText = [
      '第一行：雨夜港口笼罩在浓雾之中。',
      '第二行：煤油灯在石阶尽头缓缓摇曳。',
      '第三行：远处钟楼敲响午夜十二声。',
      '第四行：守夜人记录每一艘靠岸的船只。',
      '第五行：海风带着咸涩与旧纸墨香。',
      '第六行：秘密档案藏在灯塔顶层的铜盒里。',
      '第七行：唯有持有青铜钥匙的人才能开启。',
    ].join('\n');

    const baseLayer: PromptLayerDef = {
      id: parseLayerId('harbor-base'),
      version: '1.0.0',
      title: '港口底层',
      kind: 'vlayer',
      sections: {
        'world:long-lore': {
          order: 100,
          title: '港口长篇设定',
          content: longPromptText,
        },
      },
      triggers: {
        'mem:lighthouse': {
          order: 50,
          anchors: ['灯塔'],
          cue: '提起港口灯塔与铜盒',
          content: longPromptText,
        },
      },
    };

    const overlayLayer: PromptLayerDef = {
      id: parseLayerId('harbor-overlay'),
      version: '1.0.0',
      title: '雨夜滤镜',
      kind: 'vlayer',
      sections: {
        'world:tone': {
          order: 200,
          title: '雨夜氛围',
          content: '保持克制而细腻的叙事笔触。',
        },
      },
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [baseLayer, overlayLayer] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [baseLayer, overlayLayer], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [baseLayer, overlayLayer],
              folded: foldLayerStack([baseLayer, overlayLayer]),
              compiledTier0: '<section id="world:long-lore">preview</section>',
              estimatedPrefixTokens: 64,
            },
          };
        }
        return { ok: false, error: { code: 'UNHANDLED', message: endpoint, details: {} } };
      },
    });

    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });
    navStore.openCanvasWithStack([baseLayer.id, overlayLayer.id]);

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: navStore.setActivePanel,
      openSettings: navStore.openSettings,
      setSettingsSection: navStore.setSettingsSection,
      exitSettings: navStore.exitSettings,
      activeSessionId: undefined,
      setActiveSessionId: navStore.setActiveSessionId,
      ...(navStore.getSnapshot().canvasIntent !== undefined
        ? { canvasIntent: navStore.getSnapshot().canvasIntent }
        : {}),
      ...(navStore.getSnapshot().canvasLayerStack !== undefined
        ? { canvasLayerStack: navStore.getSnapshot().canvasLayerStack }
        : {}),
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(container);

      // Wait for stack and long section card to render
      const longCard = await waitFor(() => {
        const el = container.querySelector('[data-section-card="world:long-lore"]');
        expect(el).not.toBeNull();
        return el;
      });

      // Drag handles rendered on both explicit stack rows
      expect(container.querySelector('[data-stack-drag-handle="harbor-base"]')).not.toBeNull();
      expect(container.querySelector('[data-stack-drag-handle="harbor-overlay"]')).not.toBeNull();

      // 1. Long prompt expands in-place via [展开全文（共 7 行）] WITHOUT opening Edit dialog
      if (longCard instanceof HTMLElement) {
        const bodyWrapper = longCard.querySelector('[data-expandable-prompt-body]');
        expect(bodyWrapper?.getAttribute('data-expandable-prompt-body')).toBe('collapsed');
        const expandBtn = within(longCard).getByRole('button', { name: '展开全文（共 7 行）' });
        fireEvent.click(expandBtn);

        expect(
          longCard
            .querySelector('[data-expandable-prompt-body]')
            ?.getAttribute('data-expandable-prompt-body'),
        ).toBe('expanded');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(longCard.textContent).toContain('第七行：唯有持有青铜钥匙的人才能开启。');

        // Collapse button restores collapsed state
        fireEvent.click(within(longCard).getByRole('button', { name: '收起全文' }));
        expect(
          longCard
            .querySelector('[data-expandable-prompt-body]')
            ?.getAttribute('data-expandable-prompt-body'),
        ).toBe('collapsed');

        // 2. Clicking [编辑] opens dedicated pop-up modal dialog WITHOUT replacing the card inline
        fireEvent.click(within(longCard).getByRole('button', { name: '编辑' }));
      }

      const editDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      // Original card remains mounted & untouched in the list (zero inline layout drift!)
      expect(container.querySelector('[data-section-card="world:long-lore"]')).not.toBeNull();
      expect(container.querySelector('[data-section-editor-form="true"]')).toBeNull();

      if (editDialog instanceof HTMLElement) {
        const contentBox = within(editDialog).getByRole('textbox', { name: '提示词段正文' });
        fireEvent.change(contentBox, {
          target: { value: `${longPromptText}\n第八行：已通过弹窗微调更新。` },
        });

        // Switch to Diff tab inside the modal to confirm TavernDiffBlock renders against lower layer
        const diffTab = editDialog.querySelector('[data-edit-tab="diff"]');
        expect(diffTab).not.toBeNull();
        if (diffTab instanceof HTMLElement) {
          fireEvent.mouseDown(diffTab);
          fireEvent.click(diffTab);
        }
        await waitFor(() => {
          expect(editDialog.querySelector('[data-diff]')).not.toBeNull();
          expect(editDialog.textContent).toContain('第八行：已通过弹窗微调更新。');
        });

        // Save stack-top override from the dialog
        fireEvent.click(within(editDialog).getByRole('button', { name: '保存' }));
      }

      await waitFor(() => {
        expect(document.querySelector('[data-section-editor-dialog="true"]')).toBeNull();
        const updatedCard = container.querySelector('[data-section-card="world:long-lore"]');
        expect(updatedCard?.textContent).toContain('第八行：已通过弹窗微调更新。');
        expect(
          updatedCard?.querySelector('[data-section-inline-diff="world:long-lore"]'),
        ).not.toBeNull();
      });

      // 2b. Switch to Triggers tab on Merged Overview: expand long trigger & edit via TriggerEditDialog
      const mergedTriggersTab = container.querySelector('[data-primitive-tab="triggers"]');
      if (mergedTriggersTab instanceof HTMLElement) {
        fireEvent.mouseDown(mergedTriggersTab);
        fireEvent.click(mergedTriggersTab);
      }
      const triggerCard = await waitFor(() => {
        const el = container.querySelector('[data-trigger-card="mem:lighthouse"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (triggerCard instanceof HTMLElement) {
        fireEvent.click(within(triggerCard).getByRole('button', { name: '展开全文（共 7 行）' }));
        expect(
          triggerCard
            .querySelector('[data-expandable-prompt-body]')
            ?.getAttribute('data-expandable-prompt-body'),
        ).toBe('expanded');
        expect(screen.queryByRole('dialog')).toBeNull();

        fireEvent.click(within(triggerCard).getByRole('button', { name: '编辑' }));
      }
      const trigEditDialog = await waitFor(() => {
        const el = document.querySelector('[data-trigger-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      expect(container.querySelector('[data-trigger-card="mem:lighthouse"]')).not.toBeNull();
      if (trigEditDialog instanceof HTMLElement) {
        const trigBody = within(trigEditDialog).getByRole('textbox', { name: '触发词条正文' });
        fireEvent.change(trigBody, {
          target: { value: `${longPromptText}\n补充线索：灯塔顶层藏着旧航日志。` },
        });
        fireEvent.click(within(trigEditDialog).getByRole('button', { name: '保存' }));
      }
      await waitFor(() => {
        expect(document.querySelector('[data-trigger-editor-dialog="true"]')).toBeNull();
        const updatedTrigCard = container.querySelector('[data-trigger-card="mem:lighthouse"]');
        expect(updatedTrigCard?.textContent).toContain('补充线索：灯塔顶层藏着旧航日志。');
      });

      // 2c. Verify direct write-through: switching to ★ Self Layer immediately reflects BOTH Merged Overview edits!
      const selectSelfBtn = container.querySelector('[data-select-self-layer="true"]');
      expect(selectSelfBtn).not.toBeNull();
      if (selectSelfBtn instanceof HTMLElement) {
        fireEvent.click(selectSelfBtn);
      }
      await waitFor(() => {
        const selfTrig = container.querySelector('[data-draft-trigger="mem:lighthouse"]');
        expect(selfTrig).not.toBeNull();
        expect(selfTrig?.textContent).toContain('补充线索：灯塔顶层藏着旧航日志。');
      });
      const selfSectionsTab = container.querySelector('[data-primitive-tab="sections"]');
      if (selfSectionsTab instanceof HTMLElement) {
        fireEvent.mouseDown(selfSectionsTab);
        fireEvent.click(selfSectionsTab);
      }
      await waitFor(() => {
        const selfSec = container.querySelector('[data-draft-section="world:long-lore"]');
        expect(selfSec).not.toBeNull();
        expect(selfSec?.textContent).toContain('第八行：已通过弹窗微调更新。');
      });

      // 3. Clicking base layer row `harbor-base` opens BaseLayerReadonlyView (expand works read-only, ZERO edit buttons)
      const selectBaseBtn = container.querySelector('[data-select-layer="harbor-base"]');
      if (selectBaseBtn instanceof HTMLElement) {
        fireEvent.click(selectBaseBtn);
      }

      const readonlyBase = await waitFor(() => {
        const el = container.querySelector('[data-base-layer-readonly-view="harbor-base"]');
        expect(el).not.toBeNull();
        expect(el?.querySelector('[data-base-readonly-banner="harbor-base"]')).not.toBeNull();
        return el;
      });
      if (readonlyBase instanceof HTMLElement) {
        expect(within(readonlyBase).queryByRole('button', { name: '编辑' })).toBeNull();
        const readonlySec = readonlyBase.querySelector('[data-readonly-section="world:long-lore"]');
        expect(readonlySec).not.toBeNull();
        if (readonlySec instanceof HTMLElement) {
          fireEvent.click(within(readonlySec).getByRole('button', { name: '展开全文（共 7 行）' }));
          expect(
            readonlySec
              .querySelector('[data-expandable-prompt-body]')
              ?.getAttribute('data-expandable-prompt-body'),
          ).toBe('expanded');
          expect(screen.queryByRole('dialog')).toBeNull();
        }

        // Clicking [单独打开编辑此图层 ↗] switches Top Document Bar to `harbor-base` for full editing
        const openStandaloneBtn = readonlyBase.querySelector(
          '[data-open-base-standalone="harbor-base"]',
        );
        expect(openStandaloneBtn).not.toBeNull();
        if (openStandaloneBtn instanceof HTMLElement) {
          fireEvent.click(openStandaloneBtn);
        }
      }

      await waitFor(() => {
        const titleEl = container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toContain('港口底层');
      });

      const draftSectionLi = await waitFor(() => {
        const el = container.querySelector('[data-draft-section="world:long-lore"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (draftSectionLi instanceof HTMLElement) {
        fireEvent.click(
          within(draftSectionLi).getByRole('button', { name: '展开全文（共 7 行）' }),
        );
        expect(
          draftSectionLi
            .querySelector('[data-expandable-prompt-body]')
            ?.getAttribute('data-expandable-prompt-body'),
        ).toBe('expanded');
        expect(screen.queryByRole('dialog')).toBeNull();

        fireEvent.click(within(draftSectionLi).getByRole('button', { name: '编辑' }));
      }

      const layerEditDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      expect(container.querySelector('[data-draft-section="world:long-lore"]')).not.toBeNull();
      if (layerEditDialog instanceof HTMLElement) {
        fireEvent.click(within(layerEditDialog).getByRole('button', { name: '取消' }));
      }
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('mounts cross-origin-isolated SandboxUiFrame inside StoryStageWidget when scenarioLock provides sandboxUiSnapshot', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();

    const localActions: unknown[] = [];
    const sentPrompts: string[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return { ok: true, value: { packages: [], layers: [], pendingCodeTrust: [] } };
        }
        if (endpoint === 'sessions/submitLocalAction') {
          localActions.push(payload);
          return {
            ok: true,
            value: {
              ok: true,
              publicWorldState: { hp: 25 },
              reconciledNotes: [],
              pendingSummaries: ['Rested at camp'],
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const sessId = SessionId('sess-sandbox-ui-1');
    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              {
                sessionId: sessId,
                running: false,
                projections: { values: { title: 'Sandbox HUD Run' } },
              },
            ],
            hasMore: false,
          },
        }),
        prompt: async (req: { readonly content?: ReadonlyArray<{ readonly text?: string }> }) => {
          const text = req.content?.[0]?.text;
          if (typeof text === 'string') {
            sentPrompts.push(text);
          }
          return { ok: true, value: {} };
        },
        cancel: async () => ({ ok: true, value: {} }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'snapshot',
              records: [
                {
                  event: {
                    type: PLUGIN_RECORD_TYPES.scenarioLock,
                    data: {
                      schemaVersion: 1,
                      scenarioId: parseScenarioId('sandbox-hud-scenario'),
                      compiledTier0: 'You are a narrator.',
                      characterSnapshots: {},
                      initialWorldState: { hp: 15 },
                      sandboxUiSnapshot: {
                        title: 'Campfire Status HUD',
                        heightPx: 220,
                        html: '<div id="camp">Campfire HUD</div>',
                      },
                      mode: 'dm',
                      tailPlacement: 'after-user',
                    },
                  },
                },
              ],
            };
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'mock', model: 'mock-1' },
            routableProviders: ['mock'],
            groups: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock 1' }] }],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const navStore = createShellNavigationStore({ initialPanel: 'chat' });
    navStore.setActiveSessionId(sessId);

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          storyUI={storyUI}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={(slotName, _props, opts) =>
            slotName === 'tavern.main.panel' && opts?.entryKey === 'chat' ? <ChatPage /> : null
          }
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      const iframe = await waitFor(() => {
        const frameHost = view.container.querySelector('[data-sandbox-ui-frame="true"]');
        expect(frameHost).not.toBeNull();
        expect(frameHost?.textContent).toContain('Campfire Status HUD');
        const el = frameHost?.querySelector('iframe');
        expect(el).not.toBeNull();
        return el;
      });

      expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(iframe?.getAttribute('sandbox')).not.toContain('allow-same-origin');

      const fakeIframeWindow = {
        postMessage: () => undefined,
      } as unknown as Window;
      if (iframe !== null && iframe !== undefined) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
      }

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:local-action',
            actionId: 'camp_rest',
            stateMerge: { hp: 25 },
            summaryForNextTurn: 'Rested at camp',
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:prompt',
            prompt: 'Look toward the misty ridge.',
          },
        }),
      );

      await waitFor(() => {
        expect(localActions).toEqual([
          {
            sessionId: sessId,
            surfaceId: 'sandbox-ui',
            actionId: 'camp_rest',
            stateMerge: { hp: 25 },
            summaryForNextTurn: 'Rested at camp',
          },
        ]);
        expect(sentPrompts).toEqual(['Look toward the misty ridge.']);
      });

      view.unmount();
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('enforces zero RP/Persona leakage in core Studio and hosts pluggable TavernStudioService capabilities with generic JSON fallback', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const studioService = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studioService, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();

    const cleanProject: PromptLayerDef = {
      id: parseLayerId('proj-clean-agent'),
      version: '1.0.0',
      title: 'Clean Productivity Agent',
      kind: 'vrecipe',
    };
    let persistedLayers: PromptLayerDef[] = [cleanProject];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...persistedLayers] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [...persistedLayers], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          for (const layer of parsed.layers) {
            persistedLayers = [...persistedLayers.filter((l) => l.id !== layer.id), layer];
          }
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: persistedLayers,
              folded: foldLayerStack(persistedLayers),
              compiledTier0: '',
              estimatedPrefixTokens: 0,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });
    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: navStore.setActivePanel,
      openSettings: navStore.openSettings,
      setSettingsSection: navStore.setSettingsSection,
      exitSettings: navStore.exitSettings,
      activeSessionId: undefined,
      setActiveSessionId: navStore.setActiveSessionId,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(view.container);

      // 1. Strictly 5 domain-agnostic tabs — ZERO `cast` / `角色与开场` tab!
      await waitFor(() => {
        const tabs = Array.from(view.container.querySelectorAll('[data-primitive-tab]')).map((el) =>
          el.getAttribute('data-primitive-tab'),
        );
        expect(tabs).toEqual(['sections', 'triggers', 'state', 'scripts', 'capabilities']);
      });

      // 2. Clean non-RP project hides `actor` input completely in SectionEditDialog & TriggerEditDialog
      fireEvent.click(screen.getByRole('button', { name: 'Add System Prompt' }));
      const cleanSecDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      expect(cleanSecDialog?.querySelector('[data-section-actor-input="true"]')).toBeNull();
      fireEvent.click(
        within(cleanSecDialog as HTMLElement).getByRole('button', { name: 'Cancel' }),
      );

      const triggersTab = view.container.querySelector('[data-primitive-tab="triggers"]');
      if (triggersTab instanceof HTMLElement) {
        fireEvent.mouseDown(triggersTab);
        fireEvent.click(triggersTab);
      }
      fireEvent.click(await screen.findByRole('button', { name: 'Add Trigger' }));
      const cleanTrigDialog = await waitFor(() => {
        const el = document.querySelector('[data-trigger-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      expect(cleanTrigDialog?.querySelector('[data-trigger-actor-input="true"]')).toBeNull();
      fireEvent.click(
        within(cleanTrigDialog as HTMLElement).getByRole('button', { name: 'Cancel' }),
      );

      // 3. Capabilities tab starts 100% empty with 0 RP forms and a clean [+ Mount Capability] button
      const capTab = view.container.querySelector('[data-primitive-tab="capabilities"]');
      if (capTab instanceof HTMLElement) {
        fireEvent.mouseDown(capTab);
        fireEvent.click(capTab);
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-capabilities-empty="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-capability-panel="cast"]')).toBeNull();
        expect(view.container.querySelector('[data-capability-panel="openings"]')).toBeNull();
      });

      // 4. Dynamically register a 3rd-party custom plugin capability with a custom PanelComponent
      const disposeCustomCap = studioService.registerCapability({
        capabilityId: 'plugin-telemetry',
        label: () => 'Telemetry Plugin',
        description: () => 'Custom third-party telemetry panel.',
        defaultValue: () => ({ sampleRate: 1 }),
        PanelComponent: ({ config }) => (
          <div data-custom-plugin-panel="plugin-telemetry">
            {`Custom Telemetry Active: ${JSON.stringify(config)}`}
          </div>
        ),
      });

      // Open Capability Picker and mount `cast`, `plugin-telemetry`, and an unregistered custom ID
      const openPicker = async (): Promise<HTMLElement> => {
        const btn = view.container.querySelector('[data-mount-capability-btn="true"]');
        expect(btn).not.toBeNull();
        if (btn instanceof HTMLElement) {
          fireEvent.click(btn);
        }
        const el = await waitFor(() => {
          const dlg = document.querySelector('[data-capability-picker="true"]');
          expect(dlg).not.toBeNull();
          return dlg;
        });
        return el as HTMLElement;
      };

      const picker1 = await openPicker();
      const mountCastOpt = picker1.querySelector('[data-mount-capability-option="cast"]');
      expect(mountCastOpt).not.toBeNull();
      if (mountCastOpt instanceof HTMLElement) {
        fireEvent.click(mountCastOpt);
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-capability-panel="cast"]')).not.toBeNull();
      });

      // Mounting `cast` (`enablesActorScoping: true`) dynamically unlocks the `actor` input in SectionEditDialog!
      const sectionsTab = view.container.querySelector('[data-primitive-tab="sections"]');
      if (sectionsTab instanceof HTMLElement) {
        fireEvent.mouseDown(sectionsTab);
        fireEvent.click(sectionsTab);
      }
      fireEvent.click(await screen.findByRole('button', { name: 'Add System Prompt' }));
      const rpSecDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      expect(rpSecDialog?.querySelector('[data-section-actor-input="true"]')).not.toBeNull();
      fireEvent.click(within(rpSecDialog as HTMLElement).getByRole('button', { name: 'Cancel' }));

      // Return to Capabilities tab, mount 3rd-party `plugin-telemetry` & unregistered custom ID `custom-weather`
      if (capTab instanceof HTMLElement) {
        fireEvent.mouseDown(capTab);
        fireEvent.click(capTab);
      }
      const picker2 = await openPicker();
      const mountTelemetryOpt = picker2.querySelector(
        '[data-mount-capability-option="plugin-telemetry"]',
      );
      expect(mountTelemetryOpt).not.toBeNull();
      if (mountTelemetryOpt instanceof HTMLElement) {
        fireEvent.click(mountTelemetryOpt);
      }
      await waitFor(() => {
        const customPanel = view.container.querySelector(
          '[data-custom-plugin-panel="plugin-telemetry"]',
        );
        expect(customPanel?.textContent).toContain('Custom Telemetry Active: {"sampleRate":1}');
      });

      // Mount unregistered custom capability ID -> renders generic TavernJsonTree + JSON editor fallback
      const picker3 = await openPicker();
      const customIdInput = picker3.querySelector('[data-custom-capability-input="true"]');
      const customJsonInput = picker3.querySelector('[data-custom-capability-json-input="true"]');
      if (customIdInput instanceof HTMLInputElement) {
        fireEvent.change(customIdInput, { target: { value: 'custom-weather' } });
      }
      if (customJsonInput instanceof HTMLTextAreaElement) {
        fireEvent.change(customJsonInput, { target: { value: '{"season":"autumn"}' } });
      }
      const mountCustomBtn = picker3.querySelector('[data-mount-custom-capability-btn="true"]');
      expect(mountCustomBtn).not.toBeNull();
      if (mountCustomBtn instanceof HTMLElement) {
        fireEvent.click(mountCustomBtn);
      }
      await waitFor(() => {
        const fallback = view.container.querySelector(
          '[data-capability-generic-fallback="custom-weather"]',
        );
        expect(fallback).not.toBeNull();
        expect(fallback?.textContent).toContain('autumn');
      });

      // Disposing the 3rd-party plugin reversibly falls back `plugin-telemetry` to generic JSON tree!
      disposeCustomCap();
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-custom-plugin-panel="plugin-telemetry"]'),
        ).toBeNull();
        expect(
          view.container.querySelector('[data-capability-generic-fallback="plugin-telemetry"]'),
        ).not.toBeNull();
      });

      view.unmount();
    } finally {
      disposeRpCaps();
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('runs Project-Centric real-time auto-saving IDE with Project-Local in-place editing, 1-click Fork, Publish to Library, pre-launch flush, and F5 refresh survival', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const studioService = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studioService, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();

    const sharedWorldModule: PromptLayerDef = {
      id: parseLayerId('shared-harbor-world'),
      version: '1.0.0',
      title: 'Shared Harbor World',
      kind: 'vlayer',
      sections: {
        'world:setting': {
          order: 100,
          title: 'Harbor Setting',
          content: 'Salt mist over brass lamps.',
        },
      },
    };
    const starterProject: PromptLayerDef = {
      id: parseLayerId('proj-starter'),
      version: '1.0.0',
      title: 'Starter Story',
      kind: 'vrecipe',
      includes: [sharedWorldModule.id],
    };

    const backendDb = new Map<string, PromptLayerDef>([
      [sharedWorldModule.id, sharedWorldModule],
      [starterProject.id, starterProject],
    ]);
    const saveCalls: PromptLayerDef[] = [];
    const saveBatchCalls: (readonly PromptLayerDef[])[] = [];
    const rpcCallOrder: string[] = [];
    const launchedPayloads: unknown[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        rpcCallOrder.push(endpoint);
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...backendDb.values()] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [...backendDb.values()], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'layers/save') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/save'].request.parse(payload);
          backendDb.set(parsed.layer.id, parsed.layer);
          saveCalls.push(parsed.layer);
          return { ok: true, value: { layer: parsed.layer } };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          for (const layer of parsed.layers) {
            backendDb.set(layer.id, layer);
          }
          saveBatchCalls.push(parsed.layers);
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'layers/delete') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse(payload);
          const deletedLocalLayerIds: PromptLayerDef['id'][] = [];
          backendDb.delete(parsed.layerId);
          if (parsed.cascadeProjectLocal) {
            for (const item of [...backendDb.values()]) {
              if (item.ownerProjectId === parsed.layerId) {
                backendDb.delete(item.id);
                deletedLocalLayerIds.push(item.id);
              }
            }
          }
          return {
            ok: true,
            value: {
              deleted: true,
              layerId: parsed.layerId,
              ...(deletedLocalLayerIds.length > 0 ? { deletedLocalLayerIds } : {}),
            },
          };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [starterProject],
              folded: foldLayerStack([starterProject]),
              compiledTier0: 'preview',
              estimatedPrefixTokens: 12,
            },
          };
        }
        if (endpoint === 'sessions/createFromLayers') {
          launchedPayloads.push(payload);
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-ide-launch'),
              primaryLayerId: starterProject.id,
              layerOrder: [starterProject.id],
              mode: 'dm',
              activeToolNames: [],
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });
    const makeShell = (): TavernShellContextValue => ({
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: navStore.setActivePanel,
      openSettings: navStore.openSettings,
      setSettingsSection: navStore.setSettingsSection,
      exitSettings: navStore.exitSettings,
      activeSessionId: undefined,
      setActiveSessionId: navStore.setActiveSessionId,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    });

    try {
      const view1 = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell()}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(view1.container);
      await openWorkspaceCatalogPopup(view1.container);

      // 1. 2-Tab Projects & Modules popup: `My Projects` vs `Modules`, auto-opening `Starter Story`
      await waitFor(() => {
        const projectsSec = view1.container.querySelector(
          '[data-explorer-projects-section="true"]',
        );
        expect(projectsSec?.querySelector('[data-explorer-file="proj-starter"]')).not.toBeNull();
        expect(projectsSec?.querySelector('[data-explorer-file="shared-harbor-world"]')).toBeNull();
      });
      const v1LibraryTab = view1.container.querySelector('[data-explorer-tab="library"]');
      if (v1LibraryTab instanceof HTMLElement) {
        fireEvent.click(v1LibraryTab);
      }
      await waitFor(() => {
        const librarySec = view1.container.querySelector('[data-explorer-library-section="true"]');
        expect(
          librarySec?.querySelector('[data-explorer-file="shared-harbor-world"]'),
        ).not.toBeNull();
        expect(librarySec?.querySelector('[data-explorer-file="proj-starter"]')).toBeNull();
      });
      const v1ProjectsTab = view1.container.querySelector('[data-explorer-tab="projects"]');
      if (v1ProjectsTab instanceof HTMLElement) {
        fireEvent.click(v1ProjectsTab);
      }

      // 2. Click external Shared Library module in Column 2 -> read-only view -> 1-click Fork into Project!
      const externalRowBtn = view1.container.querySelector(
        '[data-select-layer="shared-harbor-world"]',
      );
      expect(externalRowBtn).not.toBeNull();
      if (externalRowBtn instanceof HTMLElement) {
        fireEvent.click(externalRowBtn);
      }
      const forkBtn = await waitFor(() => {
        expect(
          view1.container.querySelector('[data-base-layer-readonly-view="shared-harbor-world"]'),
        ).not.toBeNull();
        const btn = view1.container.querySelector(
          '[data-fork-base-into-project="shared-harbor-world"]',
        );
        expect(btn).not.toBeNull();
        return btn;
      });
      if (forkBtn instanceof HTMLElement) {
        fireEvent.click(forkBtn);
      }

      // Fork atomically saves `[forkedLocal, updatedProject]` via `layers/saveBatch` and opens in-place!
      const forkedLocalId = await waitFor(() => {
        expect(saveBatchCalls.length).toBeGreaterThanOrEqual(1);
        const batch = saveBatchCalls.at(-1);
        const local = batch?.find((l) => l.ownerProjectId === starterProject.id);
        expect(local).toBeDefined();
        expect(local?.kind).toBe('vlayer');
        expect(
          view1.container.querySelector(`[data-local-layer-banner="${local?.id ?? ''}"]`),
        ).not.toBeNull();
        return local?.id;
      });
      expect(forkedLocalId).toBeDefined();

      // Verify forked local layer appears nested under `Starter Story` and NEVER leaks into `Modules` tab
      const projectsSection = view1.container.querySelector(
        '[data-explorer-projects-section="true"]',
      );
      expect(
        projectsSection?.querySelector(
          `[data-explorer-project-children="proj-starter"] [data-explorer-file="${forkedLocalId ?? ''}"]`,
        ),
      ).not.toBeNull();
      if (v1LibraryTab instanceof HTMLElement) {
        fireEvent.click(v1LibraryTab);
      }
      const librarySection = view1.container.querySelector(
        '[data-explorer-library-section="true"]',
      );
      expect(
        librarySection?.querySelector(`[data-explorer-file="${forkedLocalId ?? ''}"]`),
      ).toBeNull();
      if (v1ProjectsTab instanceof HTMLElement) {
        fireEvent.click(v1ProjectsTab);
      }

      // 3. Create another Project-Local Layer (`+ New Project Layer`) -> edits in-place -> auto-saves!
      const createLocalBtn = view1.container.querySelector('[data-create-project-layer="true"]');
      expect(createLocalBtn).not.toBeNull();
      if (createLocalBtn instanceof HTMLElement) {
        fireEvent.click(createLocalBtn);
      }
      const newLocalId = await waitFor(() => {
        const banner = view1.container.querySelector('[data-local-layer-banner]');
        const id = banner?.getAttribute('data-local-layer-banner');
        expect(id).toBeTruthy();
        expect(id).not.toBe(forkedLocalId);
        return id as string;
      });

      // Edit the local layer's title via header breadcrumb inline input & verify Local Layer Properties modal
      expect(
        view1.container.querySelector('[data-studio-breadcrumb-project="true"]'),
      ).not.toBeNull();
      const localPropsBtn = view1.container.querySelector('[data-toggle-doc-properties="true"]');
      expect(localPropsBtn).not.toBeNull();
      if (localPropsBtn instanceof HTMLElement) {
        fireEvent.click(localPropsBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-doc-properties-drawer="true"]')).not.toBeNull();
        expect(screen.getByText('Local Layer Properties')).toBeTruthy();
      });
      const closeLocalPropsBtn = document.querySelector('[data-doc-properties-close="true"]');
      if (closeLocalPropsBtn instanceof HTMLElement) {
        fireEvent.click(closeLocalPropsBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      });
      const titleInput = view1.container.querySelector('[data-studio-inline-title="true"]');
      if (titleInput instanceof HTMLInputElement) {
        fireEvent.change(titleInput, { target: { value: 'Harbor Weather Local' } });
      }
      fireEvent.click(screen.getByRole('button', { name: 'Add System Prompt' }));
      const secDialog = await waitFor(() => {
        const dlg = document.querySelector('[data-section-editor-dialog="true"]');
        expect(dlg).not.toBeNull();
        return dlg as HTMLElement;
      });
      fireEvent.change(within(secDialog).getByRole('textbox', { name: 'System prompt ID' }), {
        target: { value: 'weather:fog' },
      });
      fireEvent.change(within(secDialog).getByRole('textbox', { name: 'System prompt content' }), {
        target: { value: 'Thick coastal fog rolls in at midnight.' },
      });
      fireEvent.click(within(secDialog).getByRole('button', { name: 'Save' }));

      // Wait for 300ms real-time auto-save to commit via `layers/saveBatch`
      await waitFor(
        () => {
          const savedLocal = backendDb.get(newLocalId);
          expect(savedLocal?.title).toBe('Harbor Weather Local');
          expect(savedLocal?.sections?.['weather:fog']?.content).toBe(
            'Thick coastal fog rolls in at midnight.',
          );
          expect(
            view1.container.querySelector('[data-studio-autosave-status="saved"]'),
          ).not.toBeNull();
        },
        { timeout: 2500 },
      );

      // 4. Publish the Project-Local Layer to Shared Library -> creates standalone copy without leaving Project
      const publishBtn = view1.container.querySelector(
        `[data-publish-local-to-library="${newLocalId}"]`,
      );
      expect(publishBtn).not.toBeNull();
      if (publishBtn instanceof HTMLElement) {
        fireEvent.click(publishBtn);
      }
      const publishedCopy = await waitFor(() => {
        const published = saveCalls.find(
          (l) => l.title === 'Harbor Weather Local' && l.ownerProjectId === undefined,
        );
        expect(published).toBeDefined();
        return published;
      });
      if (v1LibraryTab instanceof HTMLElement) {
        fireEvent.click(v1LibraryTab);
      }
      await waitFor(() => {
        expect(
          view1.container
            .querySelector('[data-explorer-library-section="true"]')
            ?.querySelector(`[data-explorer-file="${publishedCopy?.id ?? ''}"]`),
        ).not.toBeNull();
      });
      if (v1ProjectsTab instanceof HTMLElement) {
        fireEvent.click(v1ProjectsTab);
      }
      await closeWorkspaceCatalogPopup(view1.container);

      // 5. Switch to Triggers tab, make a rapid edit, and immediately click `Test Play` BEFORE 300ms timer fires!
      const triggersTab = view1.container.querySelector('[data-primitive-tab="triggers"]');
      if (triggersTab instanceof HTMLElement) {
        fireEvent.mouseDown(triggersTab);
        fireEvent.click(triggersTab);
      }
      fireEvent.click(await screen.findByRole('button', { name: 'Add Trigger' }));
      const trigDialog = await waitFor(() => {
        const dlg = document.querySelector('[data-trigger-editor-dialog="true"]');
        expect(dlg).not.toBeNull();
        return dlg as HTMLElement;
      });
      fireEvent.change(within(trigDialog).getByRole('textbox', { name: 'Trigger ID' }), {
        target: { value: 'trig-foghorn' },
      });
      fireEvent.change(within(trigDialog).getByRole('textbox', { name: 'Trigger anchors' }), {
        target: { value: 'foghorn' },
      });
      fireEvent.change(within(trigDialog).getByRole('textbox', { name: 'Trigger content' }), {
        target: { value: 'A distant foghorn echoes twice.' },
      });
      fireEvent.click(within(trigDialog).getByRole('button', { name: 'Save' }));

      rpcCallOrder.length = 0;
      fireEvent.click(screen.getByRole('button', { name: 'Test Run' }));
      await waitFor(() => {
        expect(launchedPayloads).toHaveLength(1);
        const saveIdx = rpcCallOrder.indexOf('layers/saveBatch');
        const launchIdx = rpcCallOrder.indexOf('sessions/createFromLayers');
        expect(saveIdx).toBeGreaterThanOrEqual(0);
        expect(launchIdx).toBeGreaterThan(saveIdx);
        expect(backendDb.get(newLocalId)?.triggers?.['trig-foghorn']?.content).toBe(
          'A distant foghorn echoes twice.',
        );
      });

      // 6. Simulate Browser F5 Refresh: unmount completely & remount a brand-new <CanvasPage />!
      view1.unmount();

      const view2 = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell()}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // Restores exact active project, `local-layer` focus, `triggers` tab, AND all auto-saved content!
      await waitFor(() => {
        expect(
          view2.container.querySelector(`[data-local-layer-banner="${newLocalId}"]`),
        ).not.toBeNull();
        const restoredTitle = view2.container.querySelector('[data-studio-inline-title="true"]');
        expect(restoredTitle instanceof HTMLInputElement ? restoredTitle.value : '').toBe(
          'Harbor Weather Local',
        );
        expect(view2.container.querySelector('[data-draft-trigger="trig-foghorn"]')).not.toBeNull();
      });

      // Switch back to prompts tab and confirm the auto-saved section survived refresh intact!
      const restoredSecTab = view2.container.querySelector('[data-primitive-tab="sections"]');
      if (restoredSecTab instanceof HTMLElement) {
        fireEvent.mouseDown(restoredSecTab);
        fireEvent.click(restoredSecTab);
      }
      await waitFor(() => {
        expect(view2.container.querySelector('[data-draft-section="weather:fog"]')).not.toBeNull();
      });

      // 7. Open Projects & Modules popup on view2, switch to Modules tab, and create a new standalone Shared Library module via `+ New Module`
      await openWorkspaceCatalogPopup(view2.container);
      const v2LibraryTab = view2.container.querySelector('[data-explorer-tab="library"]');
      expect(v2LibraryTab).not.toBeNull();
      if (v2LibraryTab instanceof HTMLElement) {
        fireEvent.click(v2LibraryTab);
      }
      const newLibBtn = view2.container.querySelector('[data-explorer-new-library-layer="true"]');
      expect(newLibBtn).not.toBeNull();
      if (newLibBtn instanceof HTMLElement) {
        fireEvent.click(newLibBtn);
      }
      await waitFor(() => {
        const titleEl = view2.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Untitled Module');
        const createdLib = saveCalls.find(
          (l) =>
            l.title === 'Untitled Module' && l.kind === 'vlayer' && l.ownerProjectId === undefined,
        );
        expect(createdLib).toBeDefined();
      });

      view2.unmount();
    } finally {
      disposeRpCaps();
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('exercises end-to-end Settings flows through display:contents slot wrapper, synchronous dshTheme, section banner cleanup, hidden unmounted pluginMarket discover tab, and real Host upload envelope', async () => {
    const osColorScheme: 'light' | 'dark' = 'light';
    let dshPreference: 'light' | 'dark' | 'system' = 'system';
    let dshActiveScheme: 'light' | 'dark' = osColorScheme;
    const dshListeners = new Set<
      (snapshot: {
        preference: 'light' | 'dark' | 'system';
        active: { id: string; colorScheme: 'light' | 'dark'; tokens: Record<string, string> };
      }) => void
    >();
    const emitDsh = () => {
      const snap = {
        preference: dshPreference,
        active: { id: dshActiveScheme, colorScheme: dshActiveScheme, tokens: {} },
      };
      for (const listener of dshListeners) {
        listener(snap);
      }
    };
    const syncDshBridge: DshThemeBridge = {
      getTheme: () => ({
        preference: dshPreference,
        active: { id: dshActiveScheme, colorScheme: dshActiveScheme, tokens: {} },
      }),
      setTheme(id) {
        if (id === 'light' || id === 'dark' || id === 'system') {
          dshPreference = id;
          dshActiveScheme = id === 'system' ? osColorScheme : id;
          emitDsh();
        }
      },
      overrideTokens() {
        emitDsh();
        return () => {
          emitDsh();
        };
      },
      subscribe(listener) {
        dshListeners.add(listener);
        return () => {
          dshListeners.delete(listener);
        };
      },
    };

    const themeCtrl = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      dshTheme: syncDshBridge,
      targetDocument: document,
    });
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({ initialPanel: 'chat' });

    let defaultModel = 'deepseek-chat';
    let failNextSettingsDescribe = false;

    const rpc = createTavernRpcClient(
      {
        async call(_channel, endpoint, payload) {
          if (endpoint === 'assets/list') {
            return {
              ok: true,
              value: { packages: [], layers: [], pendingCodeTrust: [] },
            };
          }
          if (endpoint === 'layers/list') {
            return { ok: true, value: { layers: [] } };
          }
          if (endpoint === 'models/setDefault') {
            const parsed = VIRTUALISM_RPC_SCHEMAS['models/setDefault'].request.parse(payload);
            defaultModel = parsed.model;
            return {
              ok: true,
              value: { provider: parsed.provider, model: parsed.model },
            };
          }
          return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
        },
      },
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              ok: true,
              outcome: {
                kind: 'imported-fast',
                packageId: 'pkg-lantern-v2',
                packageName: 'lantern-pack',
                version: '1.3.0',
                archiveSha256: 'c'.repeat(64),
                layerIds: ['lantern-world', 'lantern-cast'],
                ingestedMediaCount: 2,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      },
    );

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: defaultModel },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [
                  { id: 'deepseek-chat', name: 'DeepSeek Chat' },
                  { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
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
          value: {
            status: 'signed-out',
            links: { usageUrl: 'https://platform.deepseek.com/usage' },
          },
        }),
      },
      settings: {
        describe: async () =>
          failNextSettingsDescribe
            ? {
                ok: false,
                error: { code: 'settings/unavailable', message: 'Host settings store offline' },
              }
            : {
                ok: true,
                value: { writable: true, hasDocument: true, namespaces: [] },
              },
      },
      llm: {
        listProviders: async () => ({ ok: true, value: [{ id: 'deepseek', name: 'DeepSeek' }] }),
        listConfigurableProviders: async () => ({
          ok: true,
          value: [
            {
              provider: 'deepseek',
              displayName: 'DeepSeek',
              settingsNs: 'llm-deepseek',
              settingsPath: [],
              declared: false,
              nativeAuth: { env: ['DEEPSEEK_API_KEY'], oauth: false },
            },
          ],
        }),
      },
      credentials: {
        describe: async () => ({
          ok: true,
          value: {
            DEEPSEEK_API_KEY: { configured: true, writable: true, masked: 'sk-...77' },
          },
        }),
      },
      pluginManager: {
        listBundles: async () => ({
          ok: true,
          value: [
            {
              name: '@virtualism/core-pack',
              version: '1.0.0',
              enabled: true,
              official: true,
              removable: false,
            },
          ],
        }),
      },
      pluginMarket: {
        listIndexes: async () => ({
          ok: false,
          error: {
            code: 'gateway/invocation-unavailable',
            message: 'typert gateway: pluginMarket/listIndexes: no active Remote method',
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const renderSlot: TavernShellContextValue['renderSlot'] = (slotName, _props, options) => {
      if (slotName === 'tavern.main.panel') {
        const key = options?.entryKey;
        const content =
          key === 'chat' ? <ChatPage /> : key === 'settings' ? <SettingsPage /> : <CanvasPage />;
        return (
          <div data-slot="tavern.main.panel" style={{ display: 'contents' }}>
            {content}
          </div>
        );
      }
      return null;
    };

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={renderSlot}
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      try {
        // 1. Click NavRail Settings button and verify flex layout through display:contents slot wrapper
        const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
        fireEvent.click(within(nav).getByRole('button', { name: 'Settings' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('settings');
        });
        expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();

        const mainEl = view.container.querySelector('main');
        expect(mainEl?.className).toContain('[&>[data-slot]>*]:flex-1');
        expect(mainEl?.className).toContain('[&>[data-slot]>*]:min-h-0');
        const slotWrapper = view.container.querySelector('[data-slot="tavern.main.panel"]');
        expect(slotWrapper?.firstElementChild?.className).toContain('flex-1');

        // 2. Toggle Light -> Dark -> System & Parchment with synchronous dshTheme callbacks
        const schemeGroup = screen.getByRole('radiogroup', { name: 'Appearance Mode' });

        fireEvent.click(within(schemeGroup).getByRole('radio', { name: /Light/i }));
        expect(themeCtrl.service.getSnapshot().preference).toBe('light');
        expect(themeCtrl.service.getSnapshot().resolvedScheme).toBe('light');
        expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('light');

        fireEvent.click(within(schemeGroup).getByRole('radio', { name: /Dark/i }));
        expect(themeCtrl.service.getSnapshot().preference).toBe('dark');
        expect(themeCtrl.service.getSnapshot().resolvedScheme).toBe('dark');
        expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('dark');

        fireEvent.click(within(schemeGroup).getByRole('radio', { name: /System/i }));
        expect(themeCtrl.service.getSnapshot().preference).toBe('system');
        expect(themeCtrl.service.getSnapshot().resolvedScheme).toBe('light');
        expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('light');

        const themeTrigger = view.container.querySelector('[data-theme-combobox-trigger="true"]');
        expect(themeTrigger instanceof HTMLButtonElement).toBe(true);
        if (themeTrigger instanceof HTMLButtonElement) {
          fireEvent.click(themeTrigger);
        }
        fireEvent.click(screen.getByRole('option', { name: /Parchment/i }));
        expect(themeCtrl.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
        expect(themeCtrl.service.getSnapshot().preference).toBe('system');
        expect(themeCtrl.service.getSnapshot().resolvedScheme).toBe('light');
        expect(document.documentElement.getAttribute('data-vt-theme')).toBe('parchment');
        expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('light');

        // 3. Models section: set default model via 3-tier cascade -> statusNotice appears -> switching section clears it
        const settingsNav = screen.getByRole('navigation', { name: 'Settings sections' });
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Models & Providers/i }));
        await waitFor(() => {
          expect(view.container.querySelector('[data-default-route-model="true"]')).not.toBeNull();
        });

        const modelTrigger = view.container.querySelector('[data-default-route-model="true"]');
        if (modelTrigger instanceof HTMLElement) {
          fireEvent.keyDown(modelTrigger, { key: 'ArrowDown' });
        }
        fireEvent.click(await screen.findByRole('option', { name: 'DeepSeek Reasoner' }));
        await waitFor(() => {
          expect(
            screen.getByText(/Applied settings update: deepseek \/ deepseek-reasoner/),
          ).toBeTruthy();
        });

        // Also confirm loadSettingsState surfaces non-ok errors when refresh fails
        failNextSettingsDescribe = true;
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        await waitFor(() => {
          expect(screen.getByText(/Host settings store offline/)).toBeTruthy();
        });
        failNextSettingsDescribe = false;

        // 4. Switch to Plugins & Extensions: clears stale statusNotice & errorMessage, hides `discover` tab, and uploads a local package via real Host `{ ok: true, outcome }`
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Plugins & Extensions/i }));
        await waitFor(() => {
          expect(screen.getByText('Local Package Import')).toBeTruthy();
          expect(screen.getByText('@virtualism/core-pack')).toBeTruthy();
        });
        expect(screen.queryByText(/Applied settings update:/)).toBeNull();
        expect(screen.queryByText(/Host settings store offline/)).toBeNull();

        // Unmounted host pluginMarket hides `Extension Indexes` tab cleanly with no error banner
        await waitFor(() => {
          expect(screen.queryByRole('tab', { name: /Extension Indexes/i })).toBeNull();
        });
        expect(screen.getByRole('tab', { name: /Installed/i })).toBeTruthy();
        expect(screen.getByRole('tab', { name: /Static Feeds/i })).toBeTruthy();
        expect(screen.queryByText(/Request failed/i)).toBeNull();
        expect(screen.getByText(/\.vrecipe.*\.vlayer.*\.vtavern.*\.json.*\.png/)).toBeTruthy();

        // Upload local package through BundleDropzone with real Host `{ ok: true, outcome }`
        const fileInput = view.container.querySelector('input[type="file"]');
        expect(fileInput instanceof HTMLInputElement).toBe(true);
        if (fileInput instanceof HTMLInputElement) {
          const packFile = new File([JSON.stringify({ id: 'lantern' })], 'lantern.vrecipe', {
            type: 'application/json',
          });
          fireEvent.change(fileInput, { target: { files: [packFile] } });
        }
        await waitFor(() => {
          expect(screen.getByText(/Imported "lantern-pack" \(1\.3\.0\)/)).toBeTruthy();
        });

        // 5. Return to workspace and confirm NavRail is restored
        fireEvent.click(screen.getByRole('button', { name: 'Back to Workspace' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('chat');
        });
        expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeTruthy();
      } finally {
        view.unmount();
      }
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('integrates Studio AI Copilot in CanvasPage (toggle, @layer & @cas upload/mention, live studio_design_frontend sync, 1-click Preview UI) and filters Studio sessions out of ChatPage', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const a2ui = createTavernA2UIService();
    const studioService = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studioService, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });

    const projId = parseLayerId('proj-starlight');
    const sharedId = parseLayerId('shared-rules');
    const uploadedSha = parseCasSha256('d'.repeat(64));
    const studioSessionId = SessionId('vt-studio-copilot-e2e');
    const storySessionId = SessionId('story-e2e-1');

    const starterProject: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: 'Starlight Chronicle',
      kind: 'vrecipe',
      sections: {
        'world:seed': {
          title: 'Observatory Seed',
          mode: 'replace',
          content: 'A floating astronomical observatory.',
        },
      },
      triggers: {
        'lore:star-map': {
          channel: 'lore',
          anchors: ['constellation', 'map'],
          content: 'Ancient bronze celestial sphere in the dome.',
        },
      },
      state: {
        fieldsPatch: {
          pc: {
            kind: 'object',
            properties: {
              hp: { kind: 'integer', description: 'Vitality' },
            },
          },
        },
        initialStateMerge: { pc: { hp: 20 } },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              id: parseCharacterId('elena'),
              name: 'Elena',
              presentation: {},
            },
          },
        },
      },
    };
    const sharedLayer: PromptLayerDef = {
      id: sharedId,
      version: '1.0.0',
      title: 'Shared Dice Rules',
      kind: 'vlayer',
    };
    const mutatedProject: PromptLayerDef = {
      ...starterProject,
      sections: {
        ...starterProject.sections,
        'stage:guide': { mode: 'replace', content: 'Custom starlight stage narrative guide.' },
      },
      sandboxUi: {
        mode: 'stage',
        title: 'Starlight Observatory Stage',
        html: '<main id="starlight-stage">Observatory Deck</main>',
      },
    };

    const uploadedAsset = {
      sha256: uploadedSha,
      uri: formatCasAssetUri(uploadedSha),
      mimeType: 'image/png',
      sizeBytes: 32,
      label: 'observatory.png',
      tags: [] as string[],
      createdAtMs: 5000,
    };

    const backendLayers = new Map<string, PromptLayerDef>([
      [starterProject.id, starterProject],
      [sharedLayer.id, sharedLayer],
    ]);
    const mediaLibrary: Array<typeof uploadedAsset> = [];
    const sentPrompts: Array<{ readonly sessionId: string; readonly text: string }> = [];

    type FollowStream = ReturnType<ClientRemote['session']['follow']>;
    type FollowFrame = FollowStream extends AsyncIterable<infer F> ? F : never;

    const studioBuffered: FollowFrame[] = [];
    const studioWaiters: Array<(res: IteratorResult<FollowFrame>) => void> = [];
    let studioClosed = false;
    const pushStudioFrame = (frame: FollowFrame): void => {
      if (studioClosed) {
        return;
      }
      const waiter = studioWaiters.shift();
      if (waiter !== undefined) {
        waiter({ value: frame, done: false });
      } else {
        studioBuffered.push(frame);
      }
    };
    const closeStudioQueue = (): void => {
      studioClosed = true;
      while (studioWaiters.length > 0) {
        studioWaiters.shift()?.({ value: undefined as unknown as FollowFrame, done: true });
      }
    };
    const studioIterable: AsyncIterable<FollowFrame> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            const item = studioBuffered.shift();
            if (item !== undefined) {
              return Promise.resolve({ value: item, done: false });
            }
            if (studioClosed) {
              return Promise.resolve({ value: undefined as unknown as FollowFrame, done: true });
            }
            return new Promise<IteratorResult<FollowFrame>>((resolve) => {
              studioWaiters.push(resolve);
            });
          },
        };
      },
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...backendLayers.values()] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [...backendLayers.values()], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [...mediaLibrary] } };
        }
        if (endpoint === 'assets/uploadMedia') {
          VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse(payload);
          if (!mediaLibrary.some((item) => item.sha256 === uploadedAsset.sha256)) {
            mediaLibrary.unshift(uploadedAsset);
          }
          return { ok: true, value: { asset: uploadedAsset, deduplicated: false } };
        }
        if (endpoint === 'studio/createSession') {
          return {
            ok: true,
            value: { sessionId: studioSessionId, title: 'Studio: Starlight Chronicle' },
          };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse(payload);
          return { ok: true, value: { updated: true } };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [],
              folded: foldLayerStack([...backendLayers.values()]),
              compiledTier0: '<world />',
              estimatedPrefixTokens: 42,
            },
          };
        }
        if (endpoint === 'sandbox/getPermissions') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['sandbox/getPermissions'].request.parse(payload);
          return { ok: true, value: { targetId: parsed.targetId, granted: {} } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const studioSummary = {
      sessionId: studioSessionId,
      running: false,
      updatedAt: 9000,
      projections: {
        kind: 'exact',
        asOfSeq: 0,
        values: {
          title: 'Studio: Starlight Chronicle',
          virtualismStudioSession: {
            schemaVersion: 1,
            activeProjectId: projId,
            createdAtMs: 9000,
          },
        },
      },
    } as unknown as SessionSummary;

    const storySummary = {
      sessionId: storySessionId,
      running: false,
      updatedAt: 8000,
      projections: {
        kind: 'exact',
        asOfSeq: 0,
        values: {
          title: 'Playable Story Session',
          virtualismStudioSession: null,
        },
      },
    } as unknown as SessionSummary;

    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: { items: [studioSummary, storySummary], hasMore: false },
        }),
        follow: (req: { readonly address: { readonly sessionId: string } }) => {
          if (req.address.sessionId === studioSessionId) {
            return studioIterable as unknown as FollowStream;
          }
          // Empty finite stream for Story session when testing ChatPage
          return {
            async *[Symbol.asyncIterator]() {
              yield { type: 'snapshot', records: [] } as unknown as FollowFrame;
            },
          } as unknown as FollowStream;
        },
        prompt: async (req: {
          readonly sessionId: string;
          readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>;
        }) => {
          const text = req.content.map((b) => b.text ?? '').join('');
          sentPrompts.push({ sessionId: req.sessionId, text });
          return { ok: true, value: { accepted: true } };
        },
        cancel: async () => ({ ok: true, value: { cancelled: true } }),
        selectModel: async () => ({ ok: true, value: { selected: true } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
              },
            ],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    let activeChatSessionId: ReturnType<typeof SessionId> | undefined;
    const makeShell = (): TavernShellContextValue => ({
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote,
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: navStore.setActivePanel,
      openSettings: navStore.openSettings,
      setSettingsSection: navStore.setSettingsSection,
      exitSettings: navStore.exitSettings,
      activeSessionId: activeChatSessionId,
      setActiveSessionId: (sid) => {
        activeChatSessionId = sid;
        navStore.setActiveSessionId(sid);
      },
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    });

    try {
      // 1. Mount CanvasPage and toggle AI Copilot dock open
      const canvasView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell()}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(canvasView.container);

      const toggleBtn = await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-draft-section="world:seed"]'),
        ).not.toBeNull();
        const btn = canvasView.container.querySelector('[data-toggle-studio-agent="true"]');
        expect(btn).not.toBeNull();
        return btn as HTMLElement;
      });
      fireEvent.click(toggleBtn);

      const agentPane = await waitFor(() => {
        const pane = canvasView.container.querySelector('[data-studio-agent-pane="true"]');
        expect(pane).not.toBeNull();
        return pane as HTMLElement;
      });

      // 2. Upload PNG media asset -> inserts `@cas:<sha>` into composer
      const mediaFileInput = agentPane.querySelector(
        '[data-studio-upload-media-input="true"]',
      ) as HTMLInputElement;
      const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'observatory.png', {
        type: 'image/png',
      });
      fireEvent.change(mediaFileInput, { target: { files: [pngFile] } });

      const composerInput = agentPane.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      await waitFor(() => {
        expect(composerInput.value).toContain(`@cas:${uploadedSha}`);
      });

      // 3. Open categorized AssetMentionPopover -> verify live workspace categories, filter tabs, and insert `@project:`, `@section:`, `@state:`, `@actor:`
      const openAtText = `${composerInput.value}@`;
      fireEvent.change(composerInput, {
        target: { value: openAtText, selectionStart: openAtText.length },
      });
      const mentionPopover = await waitFor(() => {
        const el = agentPane.querySelector('[data-studio-mention-popover="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(
        mentionPopover.querySelector('[data-studio-mention-category-tab="sections"]'),
      ).not.toBeNull();
      expect(
        mentionPopover.querySelector('[data-studio-mention-category-tab="state"]'),
      ).not.toBeNull();
      expect(
        mentionPopover.querySelector('[data-studio-mention-category-tab="capabilities"]'),
      ).not.toBeNull();
      expect(
        mentionPopover.querySelector('[data-studio-mention-category-tab="layers"]'),
      ).not.toBeNull();

      // Filter to `state` category tab and pick `@state:pc.hp`
      fireEvent.click(
        mentionPopover.querySelector('[data-studio-mention-category-tab="state"]') as HTMLElement,
      );
      const stateOption = await waitFor(() => {
        const el = agentPane.querySelector('[data-studio-mention-item="state:pc.hp"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      fireEvent.click(stateOption);

      // Type `@starlight` to pick top-level `@project:proj-starlight`
      const typedWithProject = `${composerInput.value}@starlight`;
      fireEvent.change(composerInput, {
        target: { value: typedWithProject, selectionStart: typedWithProject.length },
      });
      const projectOption = await waitFor(() => {
        const el = agentPane.querySelector(`[data-studio-mention-item="project:${projId}"]`);
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      fireEvent.click(projectOption);

      // Type `@actor:elena` and `@section:world:seed` into composer
      const withExtraMentions = `${composerInput.value}@actor:elena @section:world:seed`;
      fireEvent.change(composerInput, {
        target: { value: withExtraMentions, selectionStart: withExtraMentions.length },
      });

      await waitFor(() => {
        expect(composerInput.value).toContain(`@project:${projId}`);
        expect(composerInput.value).toContain('@state:pc.hp');
        expect(composerInput.value).toContain('@actor:elena');
        expect(composerInput.value).toContain('@section:world:seed');
        expect(composerInput.value).toContain(`@cas:${uploadedSha}`);
      });

      // 4. Send prompt -> auto-creates Studio session and sends prompt containing all categorized mentions
      const sendBtn = agentPane.querySelector('[data-studio-agent-send="true"]') as HTMLElement;
      fireEvent.click(sendBtn);

      await waitFor(() => {
        expect(sentPrompts).toHaveLength(1);
        expect(sentPrompts[0]?.sessionId).toBe(studioSessionId);
        expect(sentPrompts[0]?.text).toContain(`@project:${projId}`);
        expect(sentPrompts[0]?.text).toContain('@state:pc.hp');
        expect(sentPrompts[0]?.text).toContain('@actor:elena');
        expect(sentPrompts[0]?.text).toContain('@section:world:seed');
        expect(sentPrompts[0]?.text).toContain(`@cas:${uploadedSha}`);
      });

      // 5. Emit live follow events including synthetic studio-context + studio_design_frontend tool result
      backendLayers.set(mutatedProject.id, mutatedProject);
      pushStudioFrame({
        type: 'event',
        event: { type: 'turn/start', data: { turn: 1 } },
      } as unknown as FollowFrame);
      pushStudioFrame({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'user' },
            content: [{ type: 'text', text: sentPrompts[0]?.text ?? '' }],
          },
        },
      } as unknown as FollowFrame);
      pushStudioFrame({
        type: 'event',
        event: {
          type: 'user/message',
          data: {
            source: { kind: 'virtualism:studio-context', turn: 1 },
            content: [
              { type: 'text', text: '<studio_context>SYNTHETIC_INTERNAL</studio_context>' },
            ],
          },
        },
      } as unknown as FollowFrame);
      pushStudioFrame({
        type: 'event',
        event: {
          type: 'tool/call',
          data: {
            turn: 1,
            step: 1,
            callId: 'e2e-design-1',
            name: 'studio_design_frontend',
            arguments: JSON.stringify({ layerId: projId, mode: 'stage' }),
          },
        },
      } as unknown as FollowFrame);
      pushStudioFrame({
        type: 'event',
        event: {
          type: 'tool/result',
          data: {
            turn: 1,
            step: 1,
            message: {
              source: { callId: 'e2e-design-1' },
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    layerId: projId,
                    mode: 'stage',
                    mutatedLayers: [mutatedProject],
                    referencedCasUris: [uploadedAsset.uri],
                  }),
                },
              ],
            },
          },
        },
      } as unknown as FollowFrame);
      pushStudioFrame({
        type: 'event',
        event: {
          type: 'assistant/message',
          data: {
            turn: 1,
            step: 1,
            message: {
              content: [{ type: 'text', text: 'Designed the full-stage Observatory UI.' }],
            },
          },
        },
      } as unknown as FollowFrame);
      pushStudioFrame({
        type: 'event',
        event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      } as unknown as FollowFrame);

      // 6. Verify Studio IDE updated LIVE (new section + Header UI Preview button visible immediately) & synthetic context never rendered
      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-draft-section="stage:guide"]'),
        ).not.toBeNull();
        expect(
          canvasView.container.querySelector('[data-open-frontend-preview="true"]'),
        ).not.toBeNull();
        expect(
          agentPane.querySelector(`[data-studio-preview-frontend="${projId}"]`),
        ).not.toBeNull();
      });
      expect(agentPane.textContent).not.toContain('SYNTHETIC_INTERNAL');

      // 6b. Verify clickable semantic mention chips navigate the Studio IDE straight to each primitive tab!
      const stateChip = agentPane.querySelector(
        '[data-studio-mention-chip="@state:pc.hp"]',
      ) as HTMLElement | null;
      const actorChip = agentPane.querySelector(
        '[data-studio-mention-chip="@actor:elena"]',
      ) as HTMLElement | null;
      const sectionChip = agentPane.querySelector(
        '[data-studio-mention-chip="@section:world:seed"]',
      ) as HTMLElement | null;
      expect(stateChip?.textContent).toContain('State · pc.hp');
      expect(actorChip?.textContent).toContain('Character · Elena');
      expect(sectionChip?.textContent).toContain('Prompt · Observatory Seed');

      if (stateChip !== null) {
        fireEvent.click(stateChip);
      }
      await waitFor(() => {
        expect(
          canvasView.container
            .querySelector('[data-primitive-tab="state"]')
            ?.getAttribute('data-state'),
        ).toBe('active');
      });

      if (actorChip !== null) {
        fireEvent.click(actorChip);
      }
      await waitFor(() => {
        expect(
          canvasView.container
            .querySelector('[data-primitive-tab="capabilities"]')
            ?.getAttribute('data-state'),
        ).toBe('active');
      });

      if (sectionChip !== null) {
        fireEvent.click(sectionChip);
      }
      await waitFor(() => {
        expect(
          canvasView.container
            .querySelector('[data-primitive-tab="sections"]')
            ?.getAttribute('data-state'),
        ).toBe('active');
      });

      // 7. Click 1-click `Preview UI` -> focuses Tab 4 (`scripts`) AND opens full-window FrontendPreviewDialog!
      const previewUiBtn = agentPane.querySelector(
        `[data-studio-preview-frontend="${projId}"]`,
      ) as HTMLElement;
      fireEvent.click(previewUiBtn);

      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-sandbox-ui-live-preview="true"]'),
        ).not.toBeNull();
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-stage-viewport="true"]'),
        ).not.toBeNull();
        const modal = document.body.querySelector('[data-frontend-preview-dialog="true"]');
        expect(modal).not.toBeNull();
        expect(modal?.querySelector('iframe[sandbox="allow-scripts"]')).not.toBeNull();
        expect(modal?.querySelector('iframe')?.getAttribute('srcdoc')).toContain(
          'Observatory Deck',
        );
      });

      // Switch viewport presets inside the full-window FrontendPreviewDialog
      const previewModal = document.body.querySelector(
        '[data-frontend-preview-dialog="true"]',
      ) as HTMLElement;
      const mobilePresetBtn = previewModal.querySelector(
        '[data-preview-viewport-btn="mobile"]',
      ) as HTMLElement;
      expect(mobilePresetBtn).not.toBeNull();
      fireEvent.click(mobilePresetBtn);
      expect(previewModal.querySelector('[data-preview-viewport="mobile"]')).not.toBeNull();

      canvasView.unmount();

      // 8. Mount ChatPage (`Theater`) and verify Studio Agent session is filtered out & NEVER auto-opened!
      const chatView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell()}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(within(chatView.container).getByText('Playable Story Session')).toBeTruthy();
      });
      expect(within(chatView.container).queryByText('Studio: Starlight Chronicle')).toBeNull();
      expect(activeChatSessionId).toBe(storySessionId);

      chatView.unmount();
    } finally {
      closeStudioQueue();
      disposeRpCaps();
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
      clearPersistedWorkspace();
    }
  });

  it('renders WYSIWYG host dialogue preview across modes, surfaces missing-bridge warnings & uniform @ui AI reference action in Studio, and live-syncs sandboxUi + auto-collapses sessions in ChatPage', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const studio = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studio, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({ initialPanel: 'canvas' });

    const projId = parseLayerId('proj-dialogue-bridge');
    const incompleteSidebarProject: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: 'Neon Dispatch',
      kind: 'vrecipe',
      sandboxUi: {
        mode: 'sidebar',
        title: 'Dispatch Phone',
        html: '<aside id="dispatch-phone">Phone Panel Only</aside>',
      },
    };
    const backendLayers = new Map<string, PromptLayerDef>([
      [incompleteSidebarProject.id, incompleteSidebarProject],
    ]);

    const storySessionId = SessionId('sess-live-sync-1');

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...backendLayers.values()] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [...backendLayers.values()], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        if (endpoint === 'sandbox/getPermissions') {
          return { ok: true, value: { targetId: projId, granted: {} } };
        }
        if (endpoint === 'layers/previewStack') {
          const layers = [...backendLayers.values()];
          const folded = foldLayerStack(layers);
          return {
            ok: true,
            value: {
              linearizedLayers: layers,
              folded,
              compiledTier0: '',
              estimatedPrefixTokens: 0,
            },
          };
        }
        if (endpoint === 'layers/saveBatch') {
          const req = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          for (const layer of req.layers) {
            backendLayers.set(layer.id, layer);
          }
          return { ok: true, value: { layers: req.layers } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              {
                sessionId: storySessionId,
                running: false,
                updatedAt: 1000,
                projections: { values: { title: 'Neon Dispatch Run' } },
              } as unknown as SessionSummary,
            ],
            hasMore: false,
          },
        }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'snapshot',
              records: [
                {
                  event: {
                    type: PLUGIN_RECORD_TYPES.scenarioLock,
                    data: {
                      schemaVersion: 1,
                      scenarioId: parseScenarioId('proj-dialogue-bridge'),
                      layerOrder: [projId],
                      compiledTier0: 'Dispatch system prompt.',
                      characterSnapshots: {},
                      initialWorldState: {},
                      // Deliberately older frozen `hud` snapshot in scenarioLock to test live hot-sync!
                      sandboxUiSnapshot: {
                        mode: 'hud',
                        title: 'Stale Frozen HUD',
                        heightPx: 180,
                        html: '<div>Stale HUD</div>',
                      },
                      mode: 'dm',
                      tailPlacement: 'after-user',
                    },
                  },
                },
              ],
            };
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
        prompt: async () => ({ ok: true, value: {} }),
        cancel: async () => ({ ok: true, value: {} }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'mock', model: 'mock-1' },
            routableProviders: ['mock'],
            groups: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock 1' }] }],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const makeShell = (activeSession?: SessionId): TavernShellContextValue => ({
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      tavernStudio: studio,
      liveSession,
      rpc,
      remote,
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: activeSession,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    });

    try {
      // 1. Mount Studio (`CanvasPage`), switch to Project Root -> Tab 4 (`scripts`)
      const canvasView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell()}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(canvasView.container);

      await waitFor(() => {
        expect(canvasView.container.querySelector('[data-primitive-tab="scripts"]')).not.toBeNull();
      });

      const scriptsTab = canvasView.container.querySelector(
        '[data-primitive-tab="scripts"]',
      ) as HTMLElement;
      fireEvent.mouseDown(scriptsTab);
      fireEvent.click(scriptsTab);

      // 2. Sidebar preview renders WYSIWYG simulated host main dialogue box & submits test actions
      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-sidebar-viewport="true"]'),
        ).not.toBeNull();
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-host-chat="true"]'),
        ).not.toBeNull();
      });

      const hostChatInput = canvasView.container.querySelector(
        '[data-sandbox-preview-host-chat-input="true"]',
      ) as HTMLInputElement;
      const hostChatSend = canvasView.container.querySelector(
        '[data-sandbox-preview-host-chat-send="true"]',
      ) as HTMLElement;
      fireEvent.change(hostChatInput, { target: { value: 'Answer the dispatch radio' } });
      fireEvent.click(hostChatSend);
      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-host-chat="true"]')
            ?.textContent,
        ).toContain('Answer the dispatch radio');
      });

      // 3. Switch mode to `hud`: still renders simulated host dialogue box below top strip
      const hudModeBtn = canvasView.container.querySelector(
        '[data-sandbox-ui-mode="hud"]',
      ) as HTMLElement;
      fireEvent.click(hudModeBtn);
      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-hud-viewport="true"]'),
        ).not.toBeNull();
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-host-chat="true"]'),
        ).not.toBeNull();
      });

      // 4. Switch incomplete HTML to `stage`: shows missing-bridge warning AND keeps simulated host chat in preview!
      const stageModeBtn = canvasView.container.querySelector(
        '[data-sandbox-ui-mode="stage"]',
      ) as HTMLElement;
      fireEvent.click(stageModeBtn);
      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-stage-missing-bridge-warning="true"]'),
        ).not.toBeNull();
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-missing-bridge-notice="true"]'),
        ).not.toBeNull();
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-host-chat="true"]'),
        ).not.toBeNull();
      });

      // 5. Legacy bespoke full-stage AI button is removed; uniform "Reference in AI Chat" button opens Copilot & injects @ui:<projId> non-destructively
      expect(canvasView.container.querySelector('[data-ai-design-full-stage="true"]')).toBeNull();
      const uiRefBtn = canvasView.container.querySelector(
        `[data-reference-mention="@ui:${projId}"]`,
      ) as HTMLElement | null;
      expect(uiRefBtn).not.toBeNull();
      if (uiRefBtn !== null) {
        fireEvent.click(uiRefBtn);
      }

      await waitFor(() => {
        const agentInput = canvasView.container.querySelector(
          '[data-studio-agent-input="true"]',
        ) as HTMLTextAreaElement | null;
        expect(agentInput).not.toBeNull();
        expect(agentInput?.value).toBe(`@ui:${projId} `);
      });

      // 6. Upgrade HTML to include `turns` + `sendPrompt` -> missing-bridge warning & simulated host chat disappear (100% full-bleed preview!)
      const htmlTextarea = canvasView.container.querySelector(
        '[data-sandbox-ui-html="true"]',
      ) as HTMLTextAreaElement;
      fireEvent.change(htmlTextarea, {
        target: {
          value:
            '<main id="full-stage">Live Stage</main><script>window.Virtualism.onState(s => s.turns); window.Virtualism.sendPrompt("go");</script>',
        },
      });
      await waitFor(() => {
        expect(
          canvasView.container.querySelector('[data-stage-missing-bridge-warning="true"]'),
        ).toBeNull();
        expect(
          canvasView.container.querySelector('[data-sandbox-preview-host-chat="true"]'),
        ).toBeNull();
      });

      canvasView.unmount();

      // 7. Update backend layer to full-stage UI and mount ChatPage on existing session whose scenarioLock had stale `hud`:
      // Verify live sandboxUi hot-sync upgrades it to `stage` AND auto-collapses left Sessions drawer!
      backendLayers.set(projId, {
        ...incompleteSidebarProject,
        sandboxUi: {
          mode: 'stage',
          title: 'Live Hot-Synced Stage',
          html: '<main>Hot Synced</main><script>window.Virtualism.onState(s => s.turns); window.Virtualism.sendPrompt("go");</script>',
        },
      });

      const chatView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(storySessionId)}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          chatView.container
            .querySelector('[data-default-story-renderer="true"]')
            ?.getAttribute('data-story-stage-mode'),
        ).toBe('stage');
        expect(chatView.container.querySelector('header h2')?.textContent).toBe('Neon Dispatch');
        expect(chatView.container.querySelector('iframe')?.getAttribute('srcdoc')).toContain(
          'Hot Synced',
        );
        // Left Sessions sidebar (`<aside>`) auto-collapsed on `stage` session
        expect(chatView.container.querySelector('aside')).toBeNull();
      });

      // User can still manually re-open the Sessions drawer via PanelLeft toggle button
      const toggleSessionsBtn = within(chatView.container).getByRole('button', {
        name: 'Toggle sessions sidebar',
      });
      fireEvent.click(toggleSessionsBtn);
      await waitFor(() => {
        expect(chatView.container.querySelector('aside')).not.toBeNull();
      });

      chatView.unmount();

      // 8. Pure zero-character standard TurnRow labels assistant bubbles "Assistant" / "助手" (never Companion)
      const pureTurnView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(storySessionId)}>
            <TurnRow
              sessionId={storySessionId}
              dramaXmlEnabled={false}
              characters={{}}
              turn={{
                turn: 1,
                status: 'completed',
                reasoning: [],
                segments: [
                  {
                    kind: 'narration',
                    id: 'pure-seg-1',
                    markdown: 'Service ready.',
                    closed: true,
                  },
                ],
                toolCalls: [],
                roomEntries: [],
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      expect(pureTurnView.container.textContent).toContain('Assistant');
      expect(pureTurnView.container.textContent).not.toContain('Companion');
      pureTurnView.unmount();
    } finally {
      disposeRpCaps();
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
      clearPersistedWorkspace();
    }
  });

  it('supports anytime live Model + Thinking Effort switching (launcher & active session), left-side Sessions toggle, and full left/right sidebar collapse on immersive fullscreen', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();
    const sessionId = SessionId('sess-ux-live-1');

    const setDefaultCalls: Array<Record<string, unknown>> = [];
    const selectModelCalls: Array<Record<string, unknown>> = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'models/setDefault') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['models/setDefault'].request.parse(payload);
          setDefaultCalls.push(parsed as unknown as Record<string, unknown>);
          return { ok: true, value: parsed };
        }
        if (endpoint === 'diagnostics/turnCache') {
          return { ok: true, value: { sessionId, diagnostics: [] } };
        }
        if (endpoint === 'branches/listSiblings') {
          return { ok: true, value: { siblings: [] } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [],
            hasMore: false,
          },
        }),
        follow: () => ({
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'snapshot',
              records: [
                {
                  seq: 0,
                  event: {
                    type: PLUGIN_RECORD_TYPES.scenarioLock,
                    data: {
                      schemaVersion: 1,
                      scenarioId: 'stage-ux-demo',
                      mode: 'dm',
                      compiledTier0: 'System prompt.',
                      initialWorldState: {},
                      characterSnapshots: {},
                      hasStateTracking: false,
                      activeToolNames: [],
                      sandboxUiSnapshot: {
                        title: 'WIP Stage Canvas',
                        mode: 'stage',
                        html: '<main id="wip-ux">Stage without turns bridge</main>',
                      },
                    },
                  },
                },
                {
                  seq: 1,
                  event: {
                    type: 'model/selection',
                    data: {
                      provider: 'deepseek',
                      model: 'deepseek-reasoner',
                      reasoningEffort: 'medium',
                    },
                  },
                },
              ],
            };
          },
        }),
        selectModel: async (req: Record<string, unknown>) => {
          selectModelCalls.push(req);
          return {
            ok: true,
            value: {
              selected: {
                provider: req['provider'],
                model: req['model'],
                ...(req['reasoningEffort'] !== undefined
                  ? { reasoningEffort: req['reasoningEffort'] }
                  : {}),
              },
            },
          };
        },
        prompt: async () => ({ ok: true, value: { accepted: true } }),
        cancel: async () => ({ ok: true, value: { cancelled: true } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek', 'openai'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [
                  { id: 'deepseek-chat', name: 'DeepSeek Chat' },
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
    } as unknown as TavernShellContextValue['remote'];

    const makeShell = (activeSid: SessionId | undefined): TavernShellContextValue => ({
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote,
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: activeSid,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    });

    try {
      // 1. Story Launcher (`activeSessionId === undefined`): live Model + Thinking Effort switch calls `models/setDefault`
      const launcherView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(undefined)}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        const trigger = launcherView.container.querySelector('[data-chat-model-select="true"]');
        expect(trigger?.textContent).toContain('DeepSeek Chat');
      });
      expect(
        launcherView.container
          .querySelector('[data-chat-thinking-select="true"]')
          ?.getAttribute('data-thinking-configurable'),
      ).toBe('false');
      expect(
        launcherView.container.querySelector('header [data-toggle-chat-sessions="true"]'),
      ).not.toBeNull();

      // Open model dropdown and choose DeepSeek Reasoner (reasoning model -> enables thinking selector with defaultEffort 'medium')
      const launcherModelTrigger = launcherView.container.querySelector(
        '[data-chat-model-select="true"]',
      );
      if (launcherModelTrigger instanceof HTMLElement) {
        fireEvent.keyDown(launcherModelTrigger, { key: 'ArrowDown' });
      }
      const reasonerOption = await screen.findByRole('option', { name: 'DeepSeek Reasoner' });
      fireEvent.click(reasonerOption);

      await waitFor(() => {
        expect(setDefaultCalls).toHaveLength(1);
      });
      expect(setDefaultCalls[0]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'medium',
      });
      expect(
        launcherView.container
          .querySelector('[data-chat-thinking-select="true"]')
          ?.getAttribute('data-thinking-configurable'),
      ).toBe('true');

      // Switch thinking effort from Medium -> High on launcher
      const launcherThinkingTrigger = launcherView.container.querySelector(
        '[data-chat-thinking-select="true"]',
      );
      if (launcherThinkingTrigger instanceof HTMLElement) {
        fireEvent.keyDown(launcherThinkingTrigger, { key: 'ArrowDown' });
      }
      const highEffortOption = await screen.findByRole('option', { name: 'High' });
      fireEvent.click(highEffortOption);

      await waitFor(() => {
        expect(setDefaultCalls).toHaveLength(2);
      });
      expect(setDefaultCalls[1]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
      });

      launcherView.unmount();

      // 2. Active Session: left-side Sessions toggle, live `remote.session.selectModel`, and immersive sidebar collapse
      const activeView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(sessionId)}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          activeView.container.querySelector('[data-chat-model-select="true"]')?.textContent,
        ).toContain('DeepSeek Reasoner');
        expect(
          activeView.container.querySelector('[data-chat-thinking-select="true"]')?.textContent,
        ).toContain('Medium');
      });

      // Left sidebar toggle resides in the far-left `leadingControls` cluster of StoryStageWidget's header
      const stageHeader = activeView.container.querySelector('[data-story-stage="true"] > header');
      expect(stageHeader).not.toBeNull();
      const leftCluster = stageHeader?.firstElementChild;
      expect(leftCluster?.querySelector('[data-toggle-chat-sessions="true"]')).not.toBeNull();

      // Switch thinking effort to High -> calls `remote.session.selectModel` with sessionId + reasoningEffort
      const activeThinkingTrigger = activeView.container.querySelector(
        '[data-chat-thinking-select="true"]',
      );
      if (activeThinkingTrigger instanceof HTMLElement) {
        fireEvent.keyDown(activeThinkingTrigger, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'High' }));

      await waitFor(() => {
        expect(selectModelCalls).toHaveLength(1);
      });
      expect(selectModelCalls[0]).toEqual({
        sessionId,
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
      });

      // Switch model to OpenAI o3 -> retains 'high' effort supported by o3
      const activeModelTrigger = activeView.container.querySelector(
        '[data-chat-model-select="true"]',
      );
      if (activeModelTrigger instanceof HTMLElement) {
        fireEvent.keyDown(activeModelTrigger, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'OpenAI o3' }));

      await waitFor(() => {
        expect(selectModelCalls).toHaveLength(2);
      });
      expect(selectModelCalls[1]).toEqual({
        sessionId,
        provider: 'openai',
        model: 'o3',
        reasoningEffort: 'high',
      });

      // Switch back to non-reasoning DeepSeek Chat -> omits reasoningEffort cleanly and disables thinking pill
      const activeModelTrigger2 = activeView.container.querySelector(
        '[data-chat-model-select="true"]',
      );
      if (activeModelTrigger2 instanceof HTMLElement) {
        fireEvent.keyDown(activeModelTrigger2, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'DeepSeek Chat' }));

      await waitFor(() => {
        expect(selectModelCalls).toHaveLength(3);
      });
      expect(selectModelCalls[2]).toEqual({
        sessionId,
        provider: 'deepseek',
        model: 'deepseek-chat',
      });
      expect(
        activeView.container
          .querySelector('[data-chat-thinking-select="true"]')
          ?.getAttribute('data-thinking-configurable'),
      ).toBe('false');

      // 3. Open BOTH left Sessions `<aside>` AND right `DebugObservabilityPanel` alongside the right fallback dialogue pane,
      // then enter Immersive Fullscreen -> ALL 3 sidebars collapse and ceiling pull-tab mounts without occluding the stage!
      const toggleSessions = activeView.container.querySelector(
        '[data-toggle-chat-sessions="true"]',
      );
      const toggleDebug = activeView.container.querySelector(
        '[data-toggle-debug-observability="true"]',
      );
      if (toggleSessions instanceof HTMLElement) {
        fireEvent.click(toggleSessions);
      }
      if (toggleDebug instanceof HTMLElement) {
        fireEvent.click(toggleDebug);
      }

      await waitFor(() => {
        expect(
          activeView.container.querySelector('[data-debug-observability="true"]'),
        ).not.toBeNull();
        expect(
          activeView.container.querySelector('[data-stage-fallback-narrative-pane="true"]'),
        ).not.toBeNull();
        // Left Sessions `<aside>` (distinct from Debug `<aside>`) is open
        expect(
          activeView.container.querySelectorAll('aside:not([data-debug-observability="true"])'),
        ).toHaveLength(1);
      });

      const enterImmersiveBtn = activeView.container.querySelector(
        '[data-toggle-immersive-stage="true"]',
      );
      expect(enterImmersiveBtn).not.toBeNull();
      if (enterImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(enterImmersiveBtn);
      }

      await waitFor(() => {
        expect(activeView.container.querySelector('[data-debug-observability="true"]')).toBeNull();
        expect(
          activeView.container.querySelector('[data-stage-fallback-narrative-pane="true"]'),
        ).toBeNull();
        expect(activeView.container.querySelector('aside')).toBeNull();
        expect(
          activeView.container.querySelector('[data-immersive-floating-bar="true"]'),
        ).not.toBeNull();
        expect(
          activeView.container.querySelector('[data-exit-immersive-stage="true"]'),
        ).not.toBeNull();
      });

      // Pressing Escape exits immersive fullscreen cleanly and losslessly restores workspace sidebars
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(
          activeView.container.querySelector('[data-story-stage="true"] > header'),
        ).not.toBeNull();
        expect(
          activeView.container.querySelector('[data-immersive-floating-bar="true"]'),
        ).toBeNull();
        expect(
          activeView.container.querySelector('[data-debug-observability="true"]'),
        ).not.toBeNull();
        expect(
          activeView.container.querySelectorAll('aside:not([data-debug-observability="true"])'),
        ).toHaveLength(1);
      });

      activeView.unmount();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('hides left NavRail in TavernRootProviders during immersive fullscreen, auto-resets on panel/session transitions, and treats pluginMarket 404 errors as optional', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({ initialPanel: 'chat' });

    // 1. ShellNavigationStore automatically resets immersiveFullscreen across panel/session transitions,
    //    while preserving it across in-tree branch transitions when `preserveImmersive: true` is passed.
    expect(navStore.getSnapshot().immersiveFullscreen).toBe(false);
    navStore.setImmersiveFullscreen(true);
    expect(navStore.getSnapshot().immersiveFullscreen).toBe(true);
    navStore.setActiveSessionId(SessionId('sess-nav-branch-1'), { preserveImmersive: true });
    expect(navStore.getSnapshot().immersiveFullscreen).toBe(true);
    navStore.setActiveSessionId(SessionId('sess-nav-reset-1'));
    expect(navStore.getSnapshot().immersiveFullscreen).toBe(false);

    navStore.setImmersiveFullscreen(true);
    navStore.openCanvasNewLayer();
    expect(navStore.getSnapshot().immersiveFullscreen).toBe(false);

    navStore.setActivePanel('chat');
    navStore.setImmersiveFullscreen(true);
    navStore.openSettings('plugins');
    expect(navStore.getSnapshot().immersiveFullscreen).toBe(false);
    navStore.exitSettings();
    expect(navStore.getSnapshot().activePanel).toBe('chat');

    // 2. TavernRootProviders hides NavRail while immersiveFullscreen is true and restores it on exit,
    //    and Plugins & Extensions treats HTTP 404 / thrown listIndexes cleanly without rendering an error banner
    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              worlds: [],
              characters: [],
              scenarios: [],
              pendingCodeTrust: [],
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    let throwListIndexes = false;
    const remote = {
      pluginManager: {
        listBundles: async () => ({
          ok: true,
          value: [
            {
              name: '@virtualism/core-pack',
              version: '1.0.0',
              enabled: true,
              official: true,
              removable: false,
            },
          ],
        }),
      },
      pluginMarket: {
        listIndexes: async () => {
          if (throwListIndexes) {
            throw new Error('HTTP 404 Not Found');
          }
          return {
            ok: false,
            error: {
              code: 'gateway/internal',
              message: 'client api: pluginMarket/listIndexes failed: HTTP 404 Not Found',
            },
          };
        },
      },
    } as unknown as TavernShellContextValue['remote'];

    const renderSlot: TavernShellContextValue['renderSlot'] = (slotName, _props, options) => {
      if (slotName === 'tavern.main.panel') {
        return options?.entryKey === 'settings' ? (
          <SettingsPage />
        ) : (
          <div data-test-chat-root="true">Chat Panel</div>
        );
      }
      return null;
    };

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={renderSlot}
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeTruthy();

      // Enter immersive fullscreen -> left NavRail disappears completely
      act(() => {
        navStore.setImmersiveFullscreen(true);
      });
      await waitFor(() => {
        expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();
      });

      // Exit immersive fullscreen -> left NavRail reappears
      act(() => {
        navStore.setImmersiveFullscreen(false);
      });
      await waitFor(() => {
        expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeTruthy();
      });

      // Open Plugins & Extensions with HTTP 404 result from pluginMarket.listIndexes -> no red error banner
      act(() => {
        navStore.openSettings('plugins');
      });
      await waitFor(() => {
        expect(screen.getByText('@virtualism/core-pack')).toBeTruthy();
      });
      expect(screen.queryByRole('tab', { name: /Market Indexes/i })).toBeNull();
      expect(screen.queryByText(/Extension market request failed/i)).toBeNull();

      // Refresh with thrown 404 rejection from pluginMarket.listIndexes -> still clean, bundles preserved
      throwListIndexes = true;
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      await waitFor(() => {
        expect(screen.getByText('@virtualism/core-pack')).toBeTruthy();
      });
      expect(screen.queryByText(/Extension market request failed/i)).toBeNull();

      view.unmount();
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('references every Prompt Studio element non-destructively in AI Chat with deduplication and removes legacy full-stage AI buttons across all views', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const studio = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studio, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();

    const projId = parseLayerId('proj-ref-studio');
    const localId = parseLayerId('local-harbor-pack');
    const sharedId = parseLayerId('shared-world-rules');
    const assetSha = parseCasSha256('b'.repeat(64));
    const openSettingsCalls: string[] = [];

    const sharedLayer: PromptLayerDef = {
      id: sharedId,
      version: '1.0.0',
      title: '共享世界规则',
      kind: 'vlayer',
      sections: {
        'rules:base': {
          slot: 'preamble',
          title: '底层守则',
          content: '始终保持世界观一致。',
        },
      },
      triggers: {
        'lore:moon': {
          channel: 'lore',
          anchors: ['月光'],
          content: '银色月光洒在港湾之上。',
        },
      },
      state: {
        fieldsPatch: {
          sanity: { kind: 'integer', visibility: 'public', min: 0, max: 100 },
        },
      },
      tables: {
        weather_table: { clear: '晴朗', rain: '阵雨' },
      },
      scripts: {
        base_roll: {
          id: 'base_roll',
          description: '基础骰子检定',
          code: 'return { ok: true };',
        },
      },
      sandboxUi: {
        mode: 'hud',
        title: '基础状态栏',
        html: '<div id="base-hud">Base HUD</div>',
      },
    };

    const localLayer: PromptLayerDef = {
      id: localId,
      version: '1.0.0',
      title: '港口局部层',
      kind: 'vlayer',
      ownerProjectId: projId,
      sections: {
        'local:harbor': {
          slot: 'postamble',
          title: '港口风物',
          content: '咸湿海风吹过灯塔。',
        },
      },
    };

    const rootProject: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: '星海港湾',
      kind: 'vrecipe',
      includes: [sharedId, localId],
      sections: {
        'intro:main': {
          slot: 'preamble',
          title: '主设定',
          content: '星海港湾是冒险的起点。',
        },
      },
      triggers: {
        'rule:storm': {
          channel: 'rule',
          anchors: ['风暴'],
          content: '风暴来袭时能见度降低。',
        },
      },
      state: {
        fieldsPatch: {
          hp: { kind: 'integer', visibility: 'public', min: 0, max: 100 },
        },
        initialStateMerge: { hp: 80, sanity: 90 },
      },
      tables: {
        loot_table: { common: '星辉徽章' },
      },
      scripts: {
        combat_roll: {
          id: 'combat_roll',
          description: '执行战斗骰子检定',
          code: 'return { hit: true };',
        },
      },
      sandboxUi: {
        mode: 'hud',
        title: '星海舞台界面',
        html: '<main id="harbor-ui">Harbor UI</main>',
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              id: 'elena',
              name: '艾琳娜',
              presentation: {},
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'opening-harbor': {
              id: 'opening-harbor',
              title: '雨夜归港',
              segments: [
                { kind: 'narration', id: 'seg-1', markdown: '欢迎回到星海港湾。', closed: true },
              ],
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.imageGen]: {
          routeId: 'google-gemini',
          defaultAspectRatio: '16:9',
          maxImagesPerTurn: 1,
        },
      },
    };

    const allLayers = [rootProject, localLayer, sharedLayer];
    const mediaAssets = [
      {
        sha256: assetSha,
        uri: formatCasAssetUri(assetSha),
        mimeType: 'image/png',
        sizeBytes: 1024,
        label: '星海港湾海报',
        tags: ['poster'],
        createdAtMs: 1000,
      },
    ];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: allLayers } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: allLayers, pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: mediaAssets } };
        }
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
        if (endpoint === 'sandbox/getPermissions') {
          return { ok: true, value: { targetId: projId, granted: {} } };
        }
        if (endpoint === 'layers/previewStack') {
          const folded = foldLayerStack([sharedLayer, localLayer, rootProject]);
          return {
            ok: true,
            value: {
              linearizedLayers: [sharedLayer, localLayer, rootProject],
              folded,
              compiledTier0: '',
              estimatedPrefixTokens: 42,
            },
          };
        }
        if (endpoint === 'workspace/getSnapshot') {
          return {
            ok: true,
            value: {
              snapshot: {
                scope: 'project',
                ownerId: projId,
                revision: 1,
                tree: [
                  {
                    kind: 'directory',
                    name: 'assets',
                    relPath: parseWorkspaceRelPath('assets'),
                    children: [
                      {
                        kind: 'file',
                        name: 'banner.png',
                        relPath: parseWorkspaceRelPath('assets/banner.png'),
                        role: 'asset',
                        sizeBytes: 512,
                        updatedAtMs: 1_700_000_000_000,
                        isBinary: true,
                        mimeType: 'image/png',
                      },
                    ],
                  },
                ],
                compiledLayers: [rootProject],
                sourceMap: {
                  scope: 'project',
                  ownerId: projId,
                  manifestPath: parseWorkspaceRelPath('project.yaml'),
                  sections: {},
                  triggers: {},
                  actors: {},
                  openings: {},
                  tables: {},
                  scripts: {},
                  uiFiles: [],
                },
                diagnostics: [],
              },
              workspaceRevision: 1,
            },
          };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
        prompt: async () => ({ ok: true, value: {} }),
        cancel: async () => ({ ok: true, value: {} }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'mock', model: 'mock-1' },
            routableProviders: ['mock'],
            groups: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock 1' }] }],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const shell: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      tavernStudio: studio,
      liveSession,
      rpc,
      remote,
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'models',
      setActivePanel: () => undefined,
      openSettings: (section) => {
        openSettingsCalls.push(section ?? 'default');
      },
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(view.container);

      // Wait for Studio workspace to hydrate
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@project:${projId}"]`),
        ).not.toBeNull();
      });

      const clickRef = (mention: string): void => {
        const btn = view.container.querySelector(`[data-reference-mention="${mention}"]`);
        expect(btn, `Expected reference button for ${mention}`).toBeInstanceOf(HTMLButtonElement);
        if (btn instanceof HTMLButtonElement) {
          fireEvent.click(btn);
        }
      };

      const switchPrimitiveTab = (tab: string): void => {
        const tabBtn = view.container.querySelector(`[data-primitive-tab="${tab}"]`);
        expect(tabBtn, `Expected primitive tab ${tab}`).toBeInstanceOf(HTMLElement);
        if (tabBtn instanceof HTMLElement) {
          fireEvent.mouseDown(tabBtn);
          fireEvent.click(tabBtn);
        }
      };

      // 1. Click header @project reference -> opens Studio Agent and inserts @project:<projId>
      clickRef(`@project:${projId}`);
      const getAgentInput = () =>
        view.container.querySelector(
          '[data-studio-agent-input="true"]',
        ) as HTMLTextAreaElement | null;

      await waitFor(() => {
        expect(getAgentInput()?.value).toBe(`@project:${projId} `);
      });

      // 2. User types custom text -> subsequent clicks preserve it non-destructively and deduplicate repeats!
      const inputEl = getAgentInput();
      expect(inputEl).not.toBeNull();
      if (inputEl !== null) {
        fireEvent.change(inputEl, { target: { value: `请联合优化 @project:${projId} 和` } });
      }
      // Repeat click on @project:<projId> must NOT duplicate the token
      clickRef(`@project:${projId}`);
      await waitFor(() => {
        expect(getAgentInput()?.value).toBe(`请联合优化 @project:${projId} 和`);
      });

      // 3. Click on-disk Project File asset (`@file:assets/banner.png`), stack layer, and all 5 primitive tab elements in Self view
      const filesNavTab = view.container.querySelector('[data-engineering-nav-tab="files"]');
      if (filesNavTab instanceof HTMLElement) {
        fireEvent.click(filesNavTab);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-reference-mention="@file:assets/banner.png"]'),
        ).not.toBeNull();
      });
      clickRef('@file:assets/banner.png');
      await waitFor(() => {
        expect(getAgentInput()?.value).toContain('@file:assets/banner.png ');
      });
      const layersNavTab = view.container.querySelector('[data-engineering-nav-tab="layers"]');
      if (layersNavTab instanceof HTMLElement) {
        fireEvent.click(layersNavTab);
      }

      clickRef(`@layer:${localId}`);
      await waitFor(() => {
        expect(getAgentInput()?.value).toContain(`@layer:${localId} `);
      });

      // Tab 1: Section
      clickRef(`@section:${projId}/intro:main`);
      await waitFor(() => {
        expect(getAgentInput()?.value).toContain(`@section:${projId}/intro:main `);
      });

      // Tab 2: Trigger
      switchPrimitiveTab('triggers');
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@trigger:${projId}/rule:storm"]`),
        ).not.toBeNull();
      });
      clickRef(`@trigger:${projId}/rule:storm`);
      await waitFor(() => {
        expect(getAgentInput()?.value).toContain(`@trigger:${projId}/rule:storm `);
      });

      // Tab 3: State field & Static table
      switchPrimitiveTab('state');
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@state:${projId}/hp"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(`[data-reference-mention="@table:${projId}/loot_table"]`),
        ).not.toBeNull();
      });
      clickRef(`@state:${projId}/hp`);
      clickRef(`@table:${projId}/loot_table`);
      await waitFor(() => {
        expect(getAgentInput()?.value).toContain(`@state:${projId}/hp `);
        expect(getAgentInput()?.value).toContain(`@table:${projId}/loot_table `);
      });

      // Tab 4: Script & Custom Sandbox UI (legacy button absent!)
      switchPrimitiveTab('scripts');
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@script:${projId}/combat_roll"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(`[data-reference-mention="@ui:${projId}"]`),
        ).not.toBeNull();
      });
      expect(view.container.querySelector('[data-ai-design-full-stage="true"]')).toBeNull();
      clickRef(`@script:${projId}/combat_roll`);
      clickRef(`@ui:${projId}`);
      await waitFor(() => {
        expect(getAgentInput()?.value).toContain(`@script:${projId}/combat_roll `);
        expect(getAgentInput()?.value).toContain(`@ui:${projId} `);
      });

      // Tab 5: Capabilities — Cast actor, Opening, Image Gen model route
      switchPrimitiveTab('capabilities');
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@actor:${projId}/elena"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(
            `[data-reference-mention="@opening:${projId}/opening-harbor"]`,
          ),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-reference-mention="@image-model:google-gemini"]'),
        ).not.toBeNull();
      });
      clickRef(`@actor:${projId}/elena`);
      clickRef(`@opening:${projId}/opening-harbor`);
      clickRef('@image-model:google-gemini');
      await waitFor(() => {
        const finalText = getAgentInput()?.value ?? '';
        expect(finalText.startsWith(`请联合优化 @project:${projId} 和`)).toBe(true);
        expect(finalText).toContain(`@actor:${projId}/elena `);
        expect(finalText).toContain(`@opening:${projId}/opening-harbor `);
        expect(finalText).toContain('@image-model:google-gemini ');
      });

      // 4. Switch to Merged Overview -> State tab exposes @state & @table in folded view, Scripts tab has NO legacy full-stage button and exposes @ui:<projId>
      const mergedBtn = view.container.querySelector('[data-select-merged-overview="true"]');
      expect(mergedBtn).toBeInstanceOf(HTMLElement);
      if (mergedBtn instanceof HTMLElement) {
        fireEvent.click(mergedBtn);
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-folded-primitives-view="true"]')).not.toBeNull();
      });
      switchPrimitiveTab('state');
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@state:${projId}/hp"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(`[data-reference-mention="@table:${projId}/loot_table"]`),
        ).not.toBeNull();
      });
      switchPrimitiveTab('scripts');
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-reference-mention="@ui:${projId}"]`),
        ).not.toBeNull();
      });
      expect(view.container.querySelector('[data-ai-design-full-stage="true"]')).toBeNull();

      // 5. Inspect Read-Only Shared Base Layer -> exposes @ui & @script buttons cleanly without legacy button
      const baseBtn = view.container.querySelector(`[data-select-layer="${sharedId}"]`);
      expect(baseBtn).toBeInstanceOf(HTMLElement);
      if (baseBtn instanceof HTMLElement) {
        fireEvent.click(baseBtn);
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-base-layer-readonly-view="${sharedId}"]`),
        ).not.toBeNull();
      });
      expect(
        view.container.querySelector(`[data-reference-mention="@ui:${sharedId}"]`),
      ).not.toBeNull();
      expect(
        view.container.querySelector(`[data-reference-mention="@script:${sharedId}/base_roll"]`),
      ).not.toBeNull();
      expect(view.container.querySelector('[data-ai-design-full-stage="true"]')).toBeNull();

      expect(openSettingsCalls).toEqual([]);
      view.unmount();
    } finally {
      disposeRpCaps();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('strictly scopes Media Assets and Studio AI Assistant sessions to the active project across Explorer switches, uploads, and persistence', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const studio = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studio, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();

    const changanId = parseLayerId('changan-lantern-case');
    const projBId = parseLayerId('proj-moon-b');
    const projCId = parseLayerId('proj-blank-c');

    const changanProject: PromptLayerDef = {
      id: changanId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: '长安诡事录',
      sections: { 'world:changan': { content: '长安城夜雨绵绵。' } },
    };
    const projB: PromptLayerDef = {
      id: projBId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: '月海迷踪',
      sections: { 'world:moon': { content: '银色月海潮起。' } },
    };
    const projC: PromptLayerDef = {
      id: projCId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: '空白新作',
      sections: {},
    };
    const allLayers = [changanProject, projB, projC];

    const sessionChangan = SessionId('vt-studio-changan-1');
    const sessionB = SessionId('vt-studio-moon-1');

    const changanSha = parseCasSha256('1'.repeat(64));
    const moonSha = parseCasSha256('2'.repeat(64));
    const uploadedExplorerSha = parseCasSha256('3'.repeat(64));
    const uploadedAgentSha = parseCasSha256('4'.repeat(64));

    const mediaLibrary: MediaAssetSummary[] = [
      {
        sha256: changanSha,
        uri: formatCasAssetUri(changanSha),
        mimeType: 'image/png',
        sizeBytes: 1024,
        label: '长安朱雀门夜景',
        tags: ['changan'],
        createdAtMs: 1000,
        projectIds: [changanId],
      },
      {
        sha256: moonSha,
        uri: formatCasAssetUri(moonSha),
        mimeType: 'image/png',
        sizeBytes: 1024,
        label: '月海航路海图',
        tags: ['moon'],
        createdAtMs: 2000,
        projectIds: [projBId],
      },
    ];

    const setContextCalls: Array<Record<string, unknown>> = [];
    const uploadCalls: Array<Record<string, unknown>> = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: allLayers } };
        }
        if (endpoint === 'assets/list') {
          return { ok: true, value: { packages: [], layers: allLayers, pendingCodeTrust: [] } };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [...mediaLibrary] } };
        }
        if (endpoint === 'assets/uploadMedia') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse(payload);
          uploadCalls.push(parsed);
          const nextSha = parsed.label.includes('explorer')
            ? uploadedExplorerSha
            : uploadedAgentSha;
          const nextAsset: MediaAssetSummary = {
            sha256: nextSha,
            uri: formatCasAssetUri(nextSha),
            mimeType: parsed.mimeType ?? 'image/png',
            sizeBytes: 256,
            label: parsed.label,
            tags: parsed.tags ?? [],
            createdAtMs: Date.now(),
            projectIds: parsed.projectId !== undefined ? [parsed.projectId] : [],
          };
          if (!mediaLibrary.some((item) => item.sha256 === nextAsset.sha256)) {
            mediaLibrary.unshift(nextAsset);
          }
          return { ok: true, value: { asset: nextAsset, deduplicated: false } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request.parse(payload);
          setContextCalls.push(parsed);
          return { ok: true, value: { updated: true } };
        }
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: { defaultRouteId: 'auto', routes: [] } };
        }
        if (endpoint === 'sandbox/getPermissions') {
          return { ok: true, value: { targetId: changanId, granted: {} } };
        }
        if (endpoint === 'layers/previewStack') {
          const folded = foldLayerStack([changanProject]);
          return {
            ok: true,
            value: {
              linearizedLayers: [changanProject],
              folded,
              compiledTier0: '',
              estimatedPrefixTokens: 20,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const studioSummaries = [
      {
        sessionId: sessionChangan,
        running: false,
        updatedAt: 5000,
        projections: {
          kind: 'exact',
          asOfSeq: 0,
          values: {
            title: '长安诡事录创作会话',
            virtualismStudioSession: {
              schemaVersion: 1,
              activeProjectId: changanId,
              createdAtMs: 5000,
            },
          },
        },
      } as unknown as SessionSummary,
      {
        sessionId: sessionB,
        running: false,
        updatedAt: 6000,
        projections: {
          kind: 'exact',
          asOfSeq: 0,
          values: {
            title: '月海迷踪创作会话',
            virtualismStudioSession: {
              schemaVersion: 1,
              activeProjectId: projBId,
              createdAtMs: 6000,
            },
          },
        },
      } as unknown as SessionSummary,
    ];

    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: { items: studioSummaries, hasMore: false },
        }),
        follow: (
          req: { readonly address: { readonly sessionId: string } },
          signal?: AbortSignal,
        ) => {
          const turnText =
            req.address.sessionId === sessionChangan
              ? '请润色长安上元夜开场。'
              : '请为月海迷踪设计航海日志。';
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                type: 'snapshot',
                records: [
                  { event: { type: 'turn/start', data: { turn: 1 } } },
                  {
                    event: {
                      type: 'user/message',
                      data: {
                        source: { kind: 'user' },
                        content: [{ type: 'text', text: turnText }],
                      },
                    },
                  },
                  {
                    event: {
                      type: 'turn/end',
                      data: { turn: 1, reason: { kind: 'completed' } },
                    },
                  },
                ],
              };
              await new Promise<void>((resolve) => {
                if (signal?.aborted) {
                  resolve();
                  return;
                }
                signal?.addEventListener('abort', () => resolve(), { once: true });
              });
            },
          };
        },
        prompt: async () => ({ ok: true, value: { accepted: true } }),
        cancel: async () => ({ ok: true, value: { cancelled: true } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'mock', model: 'mock-1' },
            routableProviders: ['mock'],
            groups: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock 1' }] }],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const shell: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      tavernStudio: studio,
      liveSession,
      rpc,
      remote,
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      await switchCanvasToEngineeringIde(view.container);

      // 1. Default active project is `changan-lantern-case`; legacy CAS media drawer is gone from Explorer
      expect(view.container.querySelector('[data-explorer-media-section="true"]')).toBeNull();

      // Open Studio AI Copilot -> follows `sessionChangan`, displays its Turn 1, and `@` mentions suggest ONLY changanPoster
      const toggleAgentBtn = view.container.querySelector(
        '[data-toggle-studio-agent="true"]',
      ) as HTMLButtonElement;
      fireEvent.click(toggleAgentBtn);

      await waitFor(() => {
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('长安诡事录创作会话');
        expect(view.container.querySelector('[data-studio-turn-user="1"]')?.textContent).toContain(
          '请润色长安上元夜开场。',
        );
      });

      const agentInput = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      fireEvent.change(agentInput, { target: { value: '@cas:', selectionStart: 5 } });
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${changanSha}"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${moonSha}"]`),
        ).toBeNull();
      });

      // 2. Switch to Project B (`proj-moon-b`) via Projects & Modules popup (auto-closes on project switch)
      await openWorkspaceCatalogPopup(view.container);
      const projBBtn = view.container.querySelector(
        `[data-explorer-file="${projBId}"]`,
      ) as HTMLButtonElement;
      fireEvent.click(projBBtn);
      expect(view.container.querySelector('[data-studio-explorer="true"]')).toBeNull();

      await waitFor(() => {
        // AI Copilot switches to sessionB with Project B's Turn 1
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('月海迷踪创作会话');
        expect(view.container.querySelector('[data-studio-turn-user="1"]')?.textContent).toContain(
          '请为月海迷踪设计航海日志。',
        );
      });

      // CRITICAL: switching away from changan NEVER called `studio/setWorkspaceContext` on `sessionChangan`!
      expect(setContextCalls.filter((c) => c['sessionId'] === sessionChangan)).toEqual([]);

      // `@` media autocomplete in Project B shows ONLY moonMap
      fireEvent.change(agentInput, { target: { value: '@cas:', selectionStart: 5 } });
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${moonSha}"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${changanSha}"]`),
        ).toBeNull();
      });

      // Upload media in AI Assistant while on Project B -> passes `projectId: projBId`
      const agentUploadInput = view.container.querySelector(
        '[data-studio-upload-media-input="true"]',
      ) as HTMLInputElement;
      fireEvent.change(agentUploadInput, {
        target: {
          files: [
            new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'agent-moon.png', {
              type: 'image/png',
            }),
          ],
        },
      });
      await waitFor(() => {
        expect(uploadCalls).toHaveLength(1);
        expect(uploadCalls[0]?.['projectId']).toBe(projBId);
      });

      // 3. Switch to brand-new Project C (`proj-blank-c`) -> clean empty AI conversation & 0 media assets!
      await openWorkspaceCatalogPopup(view.container);
      const projCBtn = view.container.querySelector(
        `[data-explorer-file="${projCId}"]`,
      ) as HTMLButtonElement;
      fireEvent.click(projCBtn);

      await waitFor(() => {
        expect(view.container.querySelector('[data-studio-agent-empty="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-studio-turn-user="1"]')).toBeNull();
        expect(
          view.container.querySelector('[data-studio-agent-session-select="true"]'),
        ).toBeNull();
      });
      fireEvent.change(agentInput, { target: { value: '@cas:', selectionStart: 5 } });
      expect(
        view.container.querySelector(`[data-studio-mention-item="cas:${changanSha}"]`),
      ).toBeNull();
      expect(
        view.container.querySelector(`[data-studio-mention-item="cas:${moonSha}"]`),
      ).toBeNull();

      // 4. Switch back to `changan-lantern-case` -> immediately restores `sessionChangan` and ChangAn media!
      await openWorkspaceCatalogPopup(view.container);
      const changanBtn = view.container.querySelector(
        `[data-explorer-file="${changanId}"]`,
      ) as HTMLButtonElement;
      fireEvent.click(changanBtn);

      await waitFor(() => {
        const trigger = view.container.querySelector('[data-studio-agent-session-select="true"]');
        expect(trigger?.getAttribute('title')).toBe('长安诡事录创作会话');
        expect(view.container.querySelector('[data-studio-turn-user="1"]')?.textContent).toContain(
          '请润色长安上元夜开场。',
        );
      });
      fireEvent.change(agentInput, { target: { value: '@cas:', selectionStart: 5 } });
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${changanSha}"]`),
        ).not.toBeNull();
        expect(
          view.container.querySelector(`[data-studio-mention-item="cas:${moonSha}"]`),
        ).toBeNull();
      });

      // Verify per-project session map persisted into localStorage
      const persisted = readPersistedWorkspace();
      expect(persisted?.studioAgentSessionsByRoot).toEqual({
        [changanId]: sessionChangan,
        [projBId]: sessionB,
      });

      view.unmount();
    } finally {
      disposeRpCaps();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('opens 3-column Zero-Scare Agentic Studio View by default on CanvasPage with collapsible semantic file tree, visual story editors, and Engineering IDE view switching', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const studio = createTavernStudioService();
    const disposeRpCaps = registerBuiltInRpCapabilities(studio, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();

    const projId = parseLayerId('proj-agentic-default');
    const peiId = parseCharacterId('pei-zhao');
    const manifestRel = parseWorkspaceRelPath('project.yaml');
    const introRel = parseWorkspaceRelPath('prompts/world-intro.md');
    const castRel = parseWorkspaceRelPath('cast/pei-zhao.yaml');
    const uiEntryRel = parseWorkspaceRelPath('ui/index.html');
    const extRel = parseWorkspaceRelPath('extensions/custom-hook.ts');

    const projLayer: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: '长安上元夜绘卷',
      summary: '零代码沉浸互动故事工坊',
      kind: 'vrecipe',
      sections: {
        'world:intro': {
          title: '世界观导言',
          content: '上元灯火照彻朱雀大街。',
          slot: 'preamble',
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [peiId]: {
              id: peiId,
              name: '裴昭',
              presentation: {},
            },
          },
        },
      },
      sandboxUi: {
        mode: 'stage',
        title: '上元灯会主舞台',
        entryPath: uiEntryRel,
        html: '<!doctype html><html><body><div>Stage</div></body></html>',
      },
    };

    const snapshot: WorkspaceUnitSnapshot = {
      scope: 'project',
      ownerId: projId,
      revision: 1,
      tree: [
        {
          kind: 'file',
          name: 'project.yaml',
          relPath: manifestRel,
          role: 'manifest',
          sizeBytes: 180,
          updatedAtMs: 1_700_000_000_000,
          isBinary: false,
        },
        {
          kind: 'directory',
          name: 'prompts',
          relPath: parseWorkspaceRelPath('prompts'),
          children: [
            {
              kind: 'file',
              name: 'world-intro.md',
              relPath: introRel,
              role: 'prompt',
              sizeBytes: 120,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
        {
          kind: 'directory',
          name: 'cast',
          relPath: parseWorkspaceRelPath('cast'),
          children: [
            {
              kind: 'file',
              name: 'pei-zhao.yaml',
              relPath: castRel,
              role: 'cast',
              sizeBytes: 140,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
        {
          kind: 'directory',
          name: 'ui',
          relPath: parseWorkspaceRelPath('ui'),
          children: [
            {
              kind: 'file',
              name: 'index.html',
              relPath: uiEntryRel,
              role: 'ui',
              sizeBytes: 96,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
        {
          kind: 'directory',
          name: 'extensions',
          relPath: parseWorkspaceRelPath('extensions'),
          children: [
            {
              kind: 'file',
              name: 'custom-hook.ts',
              relPath: extRel,
              role: 'other',
              sizeBytes: 64,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
      ],
      compiledLayers: [projLayer],
      sourceMap: {
        scope: 'project',
        ownerId: projId,
        manifestPath: manifestRel,
        sections: { 'world:intro': introRel },
        triggers: {},
        actors: { [peiId]: castRel },
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [uiEntryRel],
        uiEntryPath: uiEntryRel,
      },
      diagnostics: [],
    };

    const createUnitCalls: Array<{
      readonly scope: string;
      readonly title: string;
      readonly template?: string;
    }> = [];
    const scifiCreatedId = parseLayerId('helios-beacon-scifi');
    const scifiCreatedLayer: PromptLayerDef = {
      id: scifiCreatedId,
      version: '0.1.0',
      kind: 'vrecipe',
      title: '深空信标 · 赫利俄斯号',
      includes: [],
      sections: {},
      triggers: {},
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'workspace/createUnit') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspace/createUnit'].request.parse(payload);
          createUnitCalls.push(parsed);
          return {
            ok: true,
            value: {
              layer: scifiCreatedLayer,
              snapshot: {
                ...snapshot,
                ownerId: scifiCreatedId,
                compiledLayers: [scifiCreatedLayer],
              },
            },
          };
        }
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [projLayer] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [projLayer], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [projLayer],
              folded: foldLayerStack([projLayer]),
              compiledTier0: '',
              estimatedPrefixTokens: 48,
            },
          };
        }
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot, workspaceRevision: 1 } };
        }
        if (endpoint === 'workspace/readFile') {
          return {
            ok: true,
            value: {
              kind: 'text',
              relPath: extRel,
              role: 'other',
              mimeType: 'text/plain',
              sizeBytes: 64,
              updatedAtMs: 1_700_000_000_000,
              content: '/** 自定义叙事钩子扩展 */\nexport const hook = true;\n',
            },
          };
        }
        if (endpoint === 'sandbox/getPermissions') {
          return { ok: true, value: { targetId: projId, granted: {} } };
        }
        if (endpoint === 'imageGen/getConfig') {
          return {
            ok: true,
            value: { defaultRouteId: 'auto', routes: [] },
          };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
        prompt: async () => ({ ok: true, value: {} }),
        cancel: async () => ({ ok: true, value: {} }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'mock', model: 'mock-1' },
            routableProviders: ['mock'],
            groups: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock 1' }] }],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const shell: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      tavernStudio: studio,
      liveSession,
      rpc,
      remote,
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Fresh CanvasPage opens 3-Column Agentic Studio View by default (full-height primary AI chat + middle semantic file tree + right visual canvas)
      await waitFor(() => {
        expect(view.container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-agentic-project-select]')).toBeNull();
        expect(view.container.querySelector('[data-studio-agent-pane="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-studio-agent-close="true"]')).toBeNull();
        expect(view.container.querySelector('[data-agentic-file-tree="expanded"]')).not.toBeNull();
        expect(view.container.querySelector('[data-visual-editor="ui-stage"]')).not.toBeNull();
        expect(view.container.querySelector('[data-studio-bottom-bar="true"]')).not.toBeNull();
      });

      // Semantic tree displays friendly localized story titles instead of intimidating raw extensions
      const castFileNode = await waitFor(() => {
        const el = view.container.querySelector('[data-agentic-select-file="cast/pei-zhao.yaml"]');
        if (!(el instanceof HTMLElement)) {
          throw new Error('Expected cast file node');
        }
        return el;
      });
      expect(castFileNode.textContent).toContain('裴昭');
      fireEvent.click(castFileNode);

      await waitFor(() => {
        expect(view.container.querySelector('[data-visual-editor="cast-actor"]')).not.toBeNull();
      });

      // Out-of-boundary engineer extension file renders friendly zero-code AI module card without exposing code
      const extNode = view.container.querySelector(
        '[data-agentic-select-file="extensions/custom-hook.ts"]',
      );
      expect(extNode).toBeInstanceOf(HTMLElement);
      if (extNode instanceof HTMLElement) {
        fireEvent.click(extNode);
      }
      await waitFor(() => {
        const card = view.container.querySelector('[data-visual-editor="fallback-ai-module"]');
        expect(card).not.toBeNull();
        expect(card?.textContent).toContain('自定义叙事钩子扩展');
        expect(card?.textContent).not.toContain('export const hook');
      });

      // Middle semantic file tree collapses and expands cleanly (both inline and via StudioBottomBar)
      const bottomToggleTreeBtn = view.container.querySelector('[data-toggle-agentic-tree="true"]');
      expect(bottomToggleTreeBtn).toBeInstanceOf(HTMLElement);
      if (bottomToggleTreeBtn instanceof HTMLElement) {
        fireEvent.click(bottomToggleTreeBtn);
      }
      expect(view.container.querySelector('[data-agentic-file-tree="collapsed"]')).not.toBeNull();
      const expandBtn = view.container.querySelector('[data-agentic-expand-tree="true"]');
      if (expandBtn instanceof HTMLElement) {
        fireEvent.click(expandBtn);
      }
      expect(view.container.querySelector('[data-agentic-file-tree="expanded"]')).not.toBeNull();

      // Popping open Projects & Modules from Agentic View allows creating a cross-genre starter template (`scifi`)
      await openWorkspaceCatalogPopup(view.container);
      const newProjInAgentic = view.container.querySelector('[data-explorer-new-project="true"]');
      if (newProjInAgentic instanceof HTMLElement) {
        fireEvent.click(newProjInAgentic);
      }
      await confirmProjectTemplateDialog('scifi');
      await waitFor(() => {
        expect(createUnitCalls).toEqual([
          {
            scope: 'project',
            title: '深空信标 · 赫利俄斯号',
            template: 'scifi',
          },
        ]);
        const inlineTitle = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(inlineTitle instanceof HTMLInputElement ? inlineTitle.value : '').toBe(
          '深空信标 · 赫利俄斯号',
        );
      });

      // Top-bar mode switcher switches seamlessly to IDE View and back to Agentic View
      await switchCanvasToEngineeringIde(view.container);
      await waitFor(() => {
        expect(view.container.querySelector('[data-geometric-studio-grid="true"]')).not.toBeNull();
      });
      const agenticModeBtn = view.container.querySelector('[data-studio-view-mode="agentic"]');
      if (agenticModeBtn instanceof HTMLElement) {
        fireEvent.click(agenticModeBtn);
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
      });

      view.unmount();
    } finally {
      disposeRpCaps();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('surfaces max-tokens alerts in Classic TurnRow & Custom Stage, refreshes DebugObservabilityPanel on error/max-tokens turns, and wires Request Parameters in ChatModelToolbar & Settings', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();
    const sessionId = SessionId('sess-params-debug-1');

    let globalParams: {
      temperature?: number;
      maxTokens?: number;
      stopSequences?: readonly string[];
    } = {};
    let sessionOverrides:
      | { temperature?: number; maxTokens?: number; stopSequences?: readonly string[] }
      | undefined;
    const setParamsCalls: Array<Record<string, unknown>> = [];
    let diagFetchCount = 0;
    let swipeCalls = 0;

    // Live controllable session stream so we can push a live `turn/end: max-tokens` event
    // and assert `DebugObservabilityPanel` auto-refreshes on non-completed terminal turns!
    let pushLiveFrame: ((frame: Record<string, unknown>) => void) | undefined;
    let finishLiveStream: (() => void) | undefined;

    const computeEffective = () => ({
      ...globalParams,
      ...(sessionOverrides ?? {}),
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return { ok: true, value: { packages: [], layers: [], pendingCodeTrust: [] } };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return { ok: true, value: { items: [] } };
        }
        if (endpoint === 'imageGen/getConfig') {
          return {
            ok: true,
            value: { defaultRouteId: 'auto', routes: [] },
          };
        }
        if (endpoint === 'branches/listSiblings') {
          return {
            ok: true,
            value: { lineageRootId: sessionId, turn: 1, activeIndex: 0, siblings: [] },
          };
        }
        if (endpoint === 'branches/swipeTurn') {
          swipeCalls += 1;
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-params-debug-fork'),
              parentSessionId: sessionId,
              lineageRootId: sessionId,
              forkTurn: 1,
              forkAnchorSeq: 0,
            },
          };
        }
        if (endpoint === 'diagnostics/turnCache') {
          diagFetchCount += 1;
          return {
            ok: true,
            value: {
              sessionId,
              diagnostics:
                diagFetchCount >= 2
                  ? [
                      {
                        turn: 1,
                        step: 1,
                        provider: 'google',
                        model: 'gemini-4-hydrogen',
                        inputTokens: 1200,
                        cacheReadTokens: 0,
                        cacheWriteTokens: 0,
                        outputTokens: 65543,
                        reasoningTokens: 65543,
                        missAttribution: 'cold-start',
                        activatedLoreIds: [],
                        activatedRuleIds: [],
                        turnOutcome: 'max-tokens',
                        emptyVisibleOutput: true,
                        maxTokens: 8192,
                      },
                    ]
                  : [],
            },
          };
        }
        if (endpoint === 'models/getGenerationParams') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].request.parse(
            payload ?? {},
          );
          const hasSess = parsed.sessionId !== undefined && sessionOverrides !== undefined;
          return {
            ok: true,
            value: {
              globalDefaults: globalParams,
              ...(hasSess ? { sessionOverrides } : {}),
              effective: parsed.sessionId !== undefined ? computeEffective() : globalParams,
            },
          };
        }
        if (endpoint === 'models/setGenerationParams') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['models/setGenerationParams'].request.parse(payload);
          setParamsCalls.push(parsed as unknown as Record<string, unknown>);
          if (parsed.scope === 'global') {
            globalParams = parsed.params ?? {};
          } else {
            sessionOverrides =
              parsed.params !== null && Object.keys(parsed.params).length > 0
                ? parsed.params
                : undefined;
          }
          const hasSess = parsed.sessionId !== undefined && sessionOverrides !== undefined;
          return {
            ok: true,
            value: {
              globalDefaults: globalParams,
              ...(hasSess ? { sessionOverrides } : {}),
              effective: parsed.sessionId !== undefined ? computeEffective() : globalParams,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: () => ({
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'snapshot',
              records: [
                {
                  seq: 0,
                  event: {
                    type: PLUGIN_RECORD_TYPES.scenarioLock,
                    data: {
                      schemaVersion: 1,
                      scenarioId: 'stage-alert-demo',
                      mode: 'dm',
                      compiledTier0: 'System prompt.',
                      initialWorldState: {},
                      characterSnapshots: {},
                      hasStateTracking: false,
                      activeToolNames: [],
                      sandboxUiSnapshot: {
                        title: 'Interactive Stage',
                        mode: 'stage',
                        html: '<main><script>window.Virtualism.onState(s=>{s.turns;});window.Virtualism.sendPrompt;</script></main>',
                      },
                    },
                  },
                },
              ],
            };
            const queue: Array<Record<string, unknown>> = [];
            let resolver: (() => void) | null = null;
            let done = false;
            pushLiveFrame = (frame) => {
              queue.push(frame);
              resolver?.();
              resolver = null;
            };
            finishLiveStream = () => {
              done = true;
              resolver?.();
              resolver = null;
            };
            while (!done || queue.length > 0) {
              if (queue.length === 0) {
                await new Promise<void>((resolve) => {
                  resolver = resolve;
                });
              }
              while (queue.length > 0) {
                const next = queue.shift();
                if (next !== undefined) {
                  yield next;
                }
              }
            }
          },
        }),
        selectModel: async () => ({ ok: true, value: {} }),
        prompt: async () => ({ ok: true, value: { accepted: true } }),
        cancel: async () => ({ ok: true, value: { cancelled: true } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
              },
            ],
            failures: [],
          },
        }),
      },
      account: {
        getState: async () => ({
          ok: true,
          value: { status: 'signed-out', links: { usageUrl: 'https://example.test/usage' } },
        }),
      },
      settings: {
        describe: async () => ({ ok: true, value: { writable: true, namespaces: [] } }),
      },
      llm: {
        listProviders: async () => ({ ok: true, value: [] }),
        listConfigurableProviders: async () => ({ ok: true, value: [] }),
      },
      credentials: {
        describe: async () => ({ ok: true, value: {} }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const makeShell = (
      activeSid: SessionId | undefined,
      panel: 'chat' | 'settings' = 'chat',
    ): TavernShellContextValue => ({
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote,
      activePanel: panel,
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'models',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: activeSid,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    });

    try {
      // 1. Classic TurnRow renders dedicated max-tokens-empty danger alert & max-tokens-partial warning alert
      const rowView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(sessionId)}>
            <TurnRow
              sessionId={sessionId}
              turn={{
                turn: 1,
                status: 'error',
                stopReason: 'max-tokens',
                truncationNotice: 'max-tokens-empty',
                reasoning: [],
                segments: [],
                roomEntries: [],
                toolCalls: [],
              }}
              characters={{}}
            />
            <TurnRow
              sessionId={sessionId}
              turn={{
                turn: 2,
                status: 'completed',
                stopReason: 'max-tokens',
                truncationNotice: 'max-tokens-partial',
                reasoning: [],
                segments: [
                  { kind: 'narration', id: 'seg-p1', markdown: 'Half finished...', closed: true },
                ],
                roomEntries: [],
                toolCalls: [],
              }}
              characters={{}}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(
        rowView.container.querySelector('[data-turn-truncation-notice="max-tokens-empty"]'),
      ).not.toBeNull();
      expect(
        rowView.container.querySelector('[data-turn-truncation-notice="max-tokens-partial"]'),
      ).not.toBeNull();
      rowView.unmount();

      // 2. ChatPage with Custom Stage + Request Params Popover + Debug panel live refresh on max-tokens error turn
      const chatView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(sessionId)}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          chatView.container.querySelector('[data-chat-request-params-trigger="true"]'),
        ).not.toBeNull();
      });

      // Open Request Parameters popover, enable Temperature, select 8K Max Output Tokens preset
      const paramsTrigger = chatView.container.querySelector(
        '[data-chat-request-params-trigger="true"]',
      );
      if (paramsTrigger instanceof HTMLElement) {
        fireEvent.click(paramsTrigger);
      }
      await waitFor(() => {
        expect(
          chatView.container.querySelector('[data-chat-request-params-popover="true"]'),
        ).not.toBeNull();
        expect(
          chatView.container
            .querySelector('[data-chat-request-params-popover="true"]')
            ?.getAttribute('data-request-params-scope'),
        ).toBe('session');
      });

      const tempSwitch = chatView.container.querySelector(
        '[data-request-params-temp-switch="true"]',
      );
      if (tempSwitch instanceof HTMLElement) {
        fireEvent.click(tempSwitch);
      }
      await waitFor(() => {
        expect(setParamsCalls).toHaveLength(1);
      });
      expect(setParamsCalls[0]).toEqual({
        scope: 'session',
        sessionId,
        params: { temperature: 0.7 },
      });

      const preset8k = chatView.container.querySelector('[data-request-params-max-preset="8192"]');
      if (preset8k instanceof HTMLElement) {
        fireEvent.click(preset8k);
      }
      await waitFor(() => {
        expect(setParamsCalls).toHaveLength(2);
        expect(
          chatView.container.querySelector('[data-chat-request-params-summary="true"]')
            ?.textContent,
        ).toBe('T 0.7 · 8K');
      });

      // Promote session params to global defaults
      const promoteBtn = chatView.container.querySelector(
        '[data-request-params-promote-global="true"]',
      );
      if (promoteBtn instanceof HTMLElement) {
        fireEvent.click(promoteBtn);
      }
      await waitFor(() => {
        expect(globalParams).toEqual({ temperature: 0.7, maxTokens: 8192 });
        expect(sessionOverrides).toBeUndefined();
      });

      // Open Debug Observability Panel before pushing a live failed max-tokens turn
      const debugToggle = chatView.container.querySelector(
        '[data-toggle-debug-observability="true"]',
      );
      if (debugToggle instanceof HTMLElement) {
        fireEvent.click(debugToggle);
      }
      await waitFor(() => {
        expect(diagFetchCount).toBe(1);
      });

      // Push live turn/start + reasoning-only assistant/message + turn/end: max-tokens!
      pushLiveFrame?.({ type: 'event', event: { type: 'turn/start', seq: 1, data: { turn: 1 } } });
      pushLiveFrame?.({
        type: 'event',
        event: {
          type: 'assistant/message',
          seq: 2,
          data: {
            turn: 1,
            step: 1,
            message: { role: 'assistant', content: [{ type: 'reasoning', text: 'Thinking...' }] },
            stream: [],
          },
        },
      });
      pushLiveFrame?.({
        type: 'event',
        event: { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'max-tokens' } } },
      });

      // Verify: (a) Custom Stage floating alert banner appears with quick Regenerate + Classic View + Dismiss actions
      //         (b) DebugObservabilityPanel auto-refreshes despite status === 'error' (refreshKey blind spot fixed!)
      await waitFor(() => {
        const alertBanner = chatView.container.querySelector(
          '[data-story-stage-alert-banner="true"]',
        );
        expect(alertBanner).not.toBeNull();
        expect(alertBanner?.getAttribute('data-stage-alert-kind')).toBe('max-tokens-empty');
        expect(diagFetchCount).toBeGreaterThanOrEqual(2);
        expect(
          chatView.container.querySelector('[data-cache-turn-outcome="max-tokens"]'),
        ).not.toBeNull();
      });

      // Quick Regenerate action on custom stage alert invokes branches/swipeTurn
      const regenBtn = chatView.container.querySelector('[data-stage-alert-regenerate="true"]');
      if (regenBtn instanceof HTMLElement) {
        fireEvent.click(regenBtn);
      }
      await waitFor(() => {
        expect(swipeCalls).toBe(1);
      });

      // Dismiss hides the floating alert cleanly
      const dismissBtn = chatView.container.querySelector('[data-stage-alert-dismiss="true"]');
      if (dismissBtn instanceof HTMLElement) {
        fireEvent.click(dismissBtn);
      }
      await waitFor(() => {
        expect(
          chatView.container.querySelector('[data-story-stage-alert-banner="true"]'),
        ).toBeNull();
      });

      finishLiveStream?.();
      chatView.unmount();

      // 3. Settings -> ModelsSection mounts Default Request Parameters card backed by global RPC
      const settingsView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShell(undefined, 'settings')}>
            <SettingsPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          settingsView.container.querySelector('[data-request-params-settings-card="true"]'),
        ).not.toBeNull();
      });

      const stopInput = settingsView.container.querySelector(
        '[data-request-params-settings-card="true"] [data-request-params-stop-input="true"]',
      );
      expect(stopInput).toBeInstanceOf(HTMLTextAreaElement);
      if (stopInput instanceof HTMLTextAreaElement) {
        fireEvent.change(stopInput, { target: { value: '</end>, ---' } });
      }
      const saveSettingsBtn = settingsView.container.querySelector(
        '[data-request-params-settings-save="true"]',
      );
      if (saveSettingsBtn instanceof HTMLElement) {
        fireEvent.click(saveSettingsBtn);
      }
      await waitFor(() => {
        expect(globalParams).toEqual({
          temperature: 0.7,
          maxTokens: 8192,
          stopSequences: ['</end>', '---'],
        });
      });

      settingsView.unmount();
    } finally {
      finishLiveStream?.();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('auto-detects outdated prompt version in ChatPage header, surfaces outdated sync pill in immersive mode, and syncs via RPC without wiping history/worldState/A2UI', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    registerBuiltInA2UICatalog(a2ui);
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const sessionId = SessionId('sess-prompt-sync-1');
    const scenarioLayerId = parseLayerId('clockwork-sync-demo');
    let isOutdated = true;
    let statusQueryCount = 0;
    let syncCalls = 0;
    let pushLiveFrame: ((frame: Record<string, unknown>) => void) | undefined;
    let finishLiveStream: (() => void) | undefined;

    const projectLayerV2: PromptLayerDef = {
      id: scenarioLayerId,
      version: '2.0.0',
      title: 'Clockwork Sync Demo',
      kind: 'vrecipe',
      sections: { 'world:premise': { content: 'V2 prompt.' } },
      sandboxUi: {
        title: 'Custom Stage V2',
        mode: 'stage',
        html: '<main><script>window.Virtualism.onState(s=>{s.turns;});window.Virtualism.sendPrompt;</script></main>',
      },
    };

    const hudSurface = {
      surfaceId: 'sync-hud-1',
      slot: 'hud' as const,
      rootId: 'root',
      components: {
        root: { id: 'root', component: 'Text', props: { content: 'HUD Active' } },
      },
      dataModel: {},
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [projectLayerV2] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [projectLayerV2], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return { ok: true, value: { items: [] } };
        }
        if (endpoint === 'models/getGenerationParams') {
          return { ok: true, value: { globalDefaults: {}, effective: {} } };
        }
        if (endpoint === 'sessions/getScenarioSyncStatus') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].request.parse(payload);
          statusQueryCount += 1;
          return {
            ok: true,
            value: {
              sessionId: parsed.sessionId,
              canSync: true,
              isOutdated,
              scenarioId: scenarioLayerId,
              layerOrder: [scenarioLayerId],
              lockedFingerprint: isOutdated ? 'sha256:v1' : 'sha256:v2',
              latestFingerprint: 'sha256:v2',
            },
          };
        }
        if (endpoint === 'sessions/syncScenarioPrompt') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].request.parse(payload);
          syncCalls += 1;
          isOutdated = false;
          // Emit the live preserveWorldState scenario-lock event just as the Host session store does.
          pushLiveFrame?.({
            type: 'event',
            event: {
              type: PLUGIN_RECORD_TYPES.scenarioLock,
              seq: 5,
              data: {
                schemaVersion: 1,
                scenarioId: scenarioLayerId,
                compiledTier0: 'V2 prompt.',
                characterSnapshots: {},
                mergedStateContract: {
                  fields: {
                    points: { kind: 'integer', min: 0, max: 100 },
                    reputation: { kind: 'integer', min: 0, max: 100 },
                  },
                  initialState: { points: 100, reputation: 45 },
                },
                initialWorldState: { points: 100, reputation: 45 },
                selectedOpening: {
                  id: 'opening-v2',
                  title: 'MUST NOT CLOBBER TURN 0',
                  segments: [
                    {
                      kind: 'narration',
                      id: 'seg-0',
                      markdown: 'Clobbered opening',
                      closed: true,
                    },
                  ],
                },
                layerOrder: [scenarioLayerId],
                capabilities: { [BUILTIN_CAPABILITY_IDS.dramaXml]: true },
                hasStateTracking: true,
                activeToolNames: ['commit_turn_effects'],
                sandboxUiSnapshot: projectLayerV2.sandboxUi,
                preserveWorldState: true,
                mode: 'dm',
                tailPlacement: 'after-user',
              },
            },
          });
          return {
            ok: true,
            value: {
              sessionId: parsed.sessionId,
              updated: true,
              scenarioId: scenarioLayerId,
              layerOrder: [scenarioLayerId],
              activeToolNames: ['commit_turn_effects'],
              fingerprint: 'sha256:v2',
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({
          ok: true,
          value: {
            items: [
              {
                agentAvailable: true,
                sessionId,
                updatedAt: 1000,
                running: false,
                blank: false,
              },
            ],
            hasMore: false,
          },
        }),
        follow: () => ({
          async *[Symbol.asyncIterator]() {
            yield {
              type: 'snapshot',
              records: [
                {
                  seq: 0,
                  event: {
                    type: PLUGIN_RECORD_TYPES.scenarioLock,
                    data: {
                      schemaVersion: 1,
                      scenarioId: scenarioLayerId,
                      compiledTier0: 'V1 prompt.',
                      characterSnapshots: {},
                      mergedStateContract: {
                        fields: { points: { kind: 'integer', min: 0, max: 100 } },
                        initialState: { points: 100 },
                      },
                      initialWorldState: { points: 100 },
                      selectedOpening: {
                        id: 'opening-v1',
                        title: 'Original Opening',
                        segments: [
                          {
                            kind: 'narration',
                            id: 'seg-0',
                            markdown: 'Original Turn 0 narration.',
                            closed: true,
                          },
                        ],
                      },
                      layerOrder: [scenarioLayerId],
                      capabilities: { [BUILTIN_CAPABILITY_IDS.dramaXml]: true },
                      hasStateTracking: true,
                      activeToolNames: ['commit_turn_effects'],
                      sandboxUiSnapshot: {
                        title: 'Custom Stage V1',
                        mode: 'stage',
                        html: '<main><script>window.Virtualism.onState(s=>{s.turns;});window.Virtualism.sendPrompt;</script></main>',
                      },
                      mode: 'dm',
                      tailPlacement: 'after-user',
                    },
                  },
                },
                {
                  seq: 1,
                  event: { type: 'turn/start', data: { turn: 1 } },
                },
                {
                  seq: 2,
                  event: {
                    type: 'user/message',
                    data: {
                      role: 'user',
                      content: [{ type: 'text', text: 'Inspect the clocktower.' }],
                      source: { kind: 'user' },
                    },
                  },
                },
                {
                  seq: 3,
                  event: {
                    type: PLUGIN_RECORD_TYPES.turnEffects,
                    data: {
                      turn: 1,
                      step: 1,
                      worldState: { points: 80 },
                      a2uiSurfaces: { 'sync-hud-1': hudSurface },
                      pendingSummaries: [],
                    },
                  },
                },
                {
                  seq: 4,
                  event: {
                    type: 'assistant/message',
                    data: {
                      turn: 1,
                      step: 1,
                      message: {
                        role: 'assistant',
                        content: [
                          { type: 'text', text: '<narration>Turn 1 brass gears turn.</narration>' },
                        ],
                      },
                      stream: [],
                    },
                  },
                },
                {
                  seq: 5,
                  event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
                },
              ],
            };
            const queue: Array<Record<string, unknown>> = [];
            let resolver: (() => void) | null = null;
            let done = false;
            pushLiveFrame = (frame) => {
              queue.push(frame);
              resolver?.();
              resolver = null;
            };
            finishLiveStream = () => {
              done = true;
              resolver?.();
              resolver = null;
            };
            while (!done || queue.length > 0) {
              if (queue.length === 0) {
                await new Promise<void>((resolve) => {
                  resolver = resolve;
                });
              }
              while (queue.length > 0) {
                const next = queue.shift();
                if (next !== undefined) {
                  yield next;
                }
              }
            }
          },
        }),
        selectModel: async () => ({ ok: true, value: {} }),
        prompt: async () => ({ ok: true, value: { accepted: true } }),
        cancel: async () => ({ ok: true, value: { cancelled: true } }),
      },
      models: {
        catalog: async () => ({
          ok: true,
          value: {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek'],
            groups: [
              {
                id: 'deepseek',
                name: 'DeepSeek',
                models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
              },
            ],
            failures: [],
          },
        }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const shell: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote,
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'models',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: sessionId,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Outdated prompt pill renders in Custom Stage header with zh-CN copy
      await waitFor(() => {
        const btn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(btn).not.toBeNull();
        expect(btn?.getAttribute('data-sync-outdated')).toBe('true');
        expect(btn?.textContent).toContain('更新提示词');
        expect(statusQueryCount).toBeGreaterThanOrEqual(1);
      });

      // 2. Entering immersive fullscreen hides the header while surfacing the outdated sync pill in the floating bar; exiting restores header chrome
      const enterImmersive = view.container.querySelector('[data-toggle-immersive-stage="true"]');
      expect(enterImmersive).toBeInstanceOf(HTMLElement);
      if (enterImmersive instanceof HTMLElement) {
        fireEvent.click(enterImmersive);
      }
      await waitFor(() => {
        expect(view.container.querySelector('header')).toBeNull();
        const floatingSyncBtn = view.container.querySelector(
          '[data-immersive-floating-bar="true"] [data-sync-scenario-prompt="true"]',
        );
        expect(floatingSyncBtn).not.toBeNull();
        expect(floatingSyncBtn?.getAttribute('data-sync-outdated')).toBe('true');
      });
      const exitImmersive = view.container.querySelector('[data-exit-immersive-stage="true"]');
      if (exitImmersive instanceof HTMLElement) {
        fireEvent.click(exitImmersive);
      }
      await waitFor(() => {
        expect(view.container.querySelector('header')).not.toBeNull();
        expect(
          view.container.querySelector('header [data-sync-scenario-prompt="true"]'),
        ).not.toBeNull();
      });

      // 3. Switching to Classic Chat view keeps the sync button visible AND shows Turn 0 + Turn 1 prose
      const switchClassic = view.container.querySelector('[data-toggle-stage-classic="true"]');
      expect(switchClassic).toBeInstanceOf(HTMLElement);
      if (switchClassic instanceof HTMLElement) {
        fireEvent.click(switchClassic);
      }
      await waitFor(() => {
        expect(view.container.textContent).toContain('Original Turn 0 narration.');
        expect(view.container.textContent).toContain('Turn 1 brass gears turn.');
        expect(
          view.container
            .querySelector('[data-sync-scenario-prompt="true"]')
            ?.getAttribute('data-sync-outdated'),
        ).toBe('true');
      });

      // 4. Button remains clickable while a turn is actively streaming, so clicking mid-stream
      // immediately invokes sessions/syncScenarioPrompt in place WITHOUT interrupting the active turn,
      // and transitions to synced feedback while preserving history + worldState + A2UI!
      pushLiveFrame?.({ type: 'event', event: { type: 'turn/start', seq: 6, data: { turn: 2 } } });
      await waitFor(() => {
        const btn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(btn).toBeInstanceOf(HTMLButtonElement);
        expect((btn as HTMLButtonElement).disabled).toBe(false);
        expect(btn?.getAttribute('title')).toContain('不会中断当前回合');
      });

      // 5. Clicking mid-stream invokes sessions/syncScenarioPrompt, transitions to synced feedback,
      // keeps the active turn streaming (Stop button stays active), and preserves history + worldState + A2UI!
      const syncBtn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
      expect(syncBtn).toBeInstanceOf(HTMLElement);
      if (syncBtn instanceof HTMLElement) {
        fireEvent.click(syncBtn);
      }

      await waitFor(() => {
        expect(syncCalls).toBe(1);
        const btn = view.container.querySelector('[data-sync-scenario-prompt="true"]');
        expect(btn?.getAttribute('data-sync-outdated')).toBe('false');
        expect(btn?.getAttribute('data-sync-state')).toBe('synced');
        expect(btn?.textContent).toContain('已同步最新设定');
        // Active turn stays streaming uninterrupted (Stop button remains rendered)
        expect(view.queryByRole('button', { name: /停止|stop/i })).not.toBeNull();
        // Mutated Turn 1 worldState (`points: 80`) & `a2uiSurfaces` preserved, new v2 `reputation: 45` backfilled!
        expect(liveSession.getSnapshot().publicWorldState).toEqual({
          points: 80,
          reputation: 45,
        });
        expect(liveSession.getSnapshot().a2uiSurfaces['sync-hud-1']).toEqual(hudSurface);
        // Existing Turn 0 & Turn 1 narrative prose untouched!
        expect(view.container.textContent).toContain('Original Turn 0 narration.');
        expect(view.container.textContent).toContain('Turn 1 brass gears turn.');
        expect(view.container.textContent).not.toContain('Clobbered opening');
      });

      finishLiveStream?.();
      view.unmount();
    } finally {
      finishLiveStream?.();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('reconciles isStreaming via remote.session.state on follow snapshot with an open tool-running turn and guards against stale state overwrites after turn/end', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

    const sessionId = SessionId('sess-reconnect-tool-stream');
    let pushLiveFrame: ((frame: unknown) => void) | undefined;
    let finishLiveStream: (() => void) | undefined;
    let resolveStateQuery:
      | ((val: {
          ok: true;
          value: {
            cursor: number;
            active: boolean;
            running: boolean;
            queue: null;
            pendingInput: [];
          };
        }) => void)
      | undefined;
    let stateQueryCount = 0;

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return { ok: true, value: { packages: [], layers: [], pendingCodeTrust: [] } };
        }
        if (endpoint === 'sessions/listCatalogMeta') {
          return { ok: true, value: { items: [] } };
        }
        if (endpoint === 'sessions/getScenarioSyncStatus') {
          return {
            ok: true,
            value: { sessionId, canSync: false, isOutdated: false },
          };
        }
        if (endpoint === 'models/getGenerationParams') {
          return { ok: true, value: { globalDefaults: {}, effective: {} } };
        }
        return { ok: false, error: { code: 'UNHANDLED', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({
          ok: true as const,
          value: {
            items: [
              {
                sessionId,
                title: 'Image Gen Turn',
                updatedAt: 1_700_000_000_000,
                createdAt: 1_700_000_000_000,
                active: true,
                running: true,
              },
            ],
          },
        }),
        state: async () => {
          stateQueryCount += 1;
          return new Promise((resolve) => {
            resolveStateQuery = resolve;
          });
        },
        follow: () => {
          const queue: unknown[] = [];
          let notifyNext: (() => void) | undefined;
          let closed = false;
          pushLiveFrame = (frame: unknown) => {
            queue.push(frame);
            const wake = notifyNext;
            notifyNext = undefined;
            wake?.();
          };
          finishLiveStream = () => {
            closed = true;
            const wake = notifyNext;
            notifyNext = undefined;
            wake?.();
          };
          return {
            async *[Symbol.asyncIterator]() {
              // Snapshot arrives mid-turn while generate_image is running (activeAttempt is undefined!)
              yield {
                type: 'snapshot',
                records: [
                  {
                    event: {
                      type: 'turn/start',
                      seq: 1,
                      time: 1001,
                      data: { turn: 1 },
                    },
                  },
                  {
                    event: {
                      type: 'user/message',
                      seq: 2,
                      time: 1002,
                      data: {
                        role: 'user',
                        content: [{ type: 'text', text: 'Paint the moonlit harbor.' }],
                        source: { kind: 'user' },
                      },
                    },
                  },
                ],
                assistantStream: {},
              };
              while (!closed || queue.length > 0) {
                if (queue.length > 0) {
                  yield queue.shift();
                  continue;
                }
                await new Promise<void>((resolve) => {
                  notifyNext = resolve;
                });
              }
            },
          };
        },
      },
    } as unknown as TavernShellContextValue['remote'];

    const shell: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote,
      activePanel: 'chat',
      previousWorkspacePanel: 'chat',
      activeSettingsSection: 'models',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: sessionId,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <ChatPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Snapshot with open turn queries remote.session.state; running: true restores Stop button (isStreaming = true)
      await waitFor(() => {
        expect(stateQueryCount).toBe(1);
      });
      resolveStateQuery?.({
        ok: true,
        value: { cursor: 2, active: true, running: true, queue: null, pendingInput: [] },
      });
      await waitFor(() => {
        expect(view.queryByRole('button', { name: /stop/i })).not.toBeNull();
      });

      // 2. Second snapshot triggers another state query, but turn/end arrives BEFORE state resolves -> stale running: true MUST NOT overwrite turn/end!
      pushLiveFrame?.({
        type: 'snapshot',
        records: [{ event: { type: 'turn/start', seq: 1, time: 1001, data: { turn: 1 } } }],
        assistantStream: {},
      });
      await waitFor(() => {
        expect(stateQueryCount).toBe(2);
      });
      const staleResolve = resolveStateQuery;

      pushLiveFrame?.({
        type: 'event',
        event: {
          type: 'turn/end',
          seq: 3,
          time: 1005,
          data: { turn: 1, reason: { kind: 'completed' } },
        },
      });
      await waitFor(() => {
        expect(view.queryByRole('button', { name: /stop/i })).toBeNull();
      });

      // Resolving the stale state query with running: true must NOT flip isStreaming back to true!
      staleResolve?.({
        ok: true,
        value: { cursor: 2, active: true, running: true, queue: null, pendingInput: [] },
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(view.queryByRole('button', { name: /stop/i })).toBeNull();

      finishLiveStream?.();
      view.unmount();
    } finally {
      finishLiveStream?.();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('completes end-to-end new-user onboarding: ChatPage Hero 1-click blank card -> Agentic View (collapsed tree, focused empty input, auto-expand on new file) and template picker flow', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const studio = createTavernStudioService();
    const disposeRp = registerBuiltInRpCapabilities(studio, i18nCtrl.service);
    const liveSession = createTavernLiveSessionBridge();
    const navStore = createShellNavigationStore({ initialPanel: 'chat' });

    const createdId = parseLayerId('untitled-story-card-e2e');
    const createdLayer: PromptLayerDef = {
      id: createdId,
      version: '0.1.0',
      title: '未命名故事卡',
      kind: 'vrecipe',
      includes: [],
      sections: {},
      triggers: {},
    };
    const manifestRel = parseWorkspaceRelPath('project.yaml');
    const promptsDirRel = parseWorkspaceRelPath('prompts');
    const worldPromptRel = parseWorkspaceRelPath('prompts/world.md');

    let workspaceRevision = 1;
    let currentTree: WorkspaceUnitSnapshot['tree'] = [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: manifestRel,
        role: 'manifest',
        sizeBytes: 42,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
      },
      {
        kind: 'directory',
        name: 'prompts',
        relPath: promptsDirRel,
        children: [],
      },
    ];
    const storedLayers: PromptLayerDef[] = [];
    const createUnitCalls: Array<{
      readonly scope: string;
      readonly title: string;
      readonly template?: string;
    }> = [];

    const buildSnapshot = (): WorkspaceUnitSnapshot => ({
      scope: 'project',
      ownerId: createdId,
      revision: workspaceRevision,
      tree: currentTree,
      compiledLayers: [createdLayer],
      sourceMap: {
        scope: 'project',
        ownerId: createdId,
        manifestPath: manifestRel,
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'sessions/listCatalogMeta') {
          return { ok: true, value: { items: [] } };
        }
        if (endpoint === 'models/getGenerationParams') {
          return { ok: true, value: { globalDefaults: {}, effective: {} } };
        }
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...storedLayers] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: { packages: [], layers: [...storedLayers], pendingCodeTrust: [] },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        if (endpoint === 'workspace/createUnit') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspace/createUnit'].request.parse(payload);
          createUnitCalls.push(parsed);
          if (!storedLayers.some((item) => item.id === createdLayer.id)) {
            storedLayers.push(createdLayer);
          }
          return {
            ok: true,
            value: {
              layer: createdLayer,
              snapshot: buildSnapshot(),
            },
          };
        }
        if (endpoint === 'workspace/getRevision') {
          return {
            ok: true,
            value: {
              workspaceRevision,
              unitRevisions: { [createdId]: workspaceRevision },
            },
          };
        }
        if (endpoint === 'workspace/getSnapshot') {
          return {
            ok: true,
            value: {
              snapshot: buildSnapshot(),
              workspaceRevision,
            },
          };
        }
        if (endpoint === 'workspaceGit/getStatus') {
          return {
            ok: true,
            value: {
              kind: 'git-unavailable',
              scope: 'project',
              ownerId: createdId,
              unitDir: `/tmp/workspace/projects/${createdId}`,
              reason: 'not-git',
            },
          };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [createdLayer],
              folded: foldLayerStack([createdLayer]),
              compiledTier0: '',
              estimatedPrefixTokens: 0,
            },
          };
        }
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: { defaultRouteId: 'auto', routes: [] } };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
        prompt: async () => ({ ok: true, value: {} }),
        cancel: async () => ({ ok: true, value: {} }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const renderSlot: TavernShellContextValue['renderSlot'] = (slotKey, _props, opts) => {
      if (slotKey === 'tavern.main.panel') {
        if (opts?.entryKey === 'canvas') {
          return <CanvasPage />;
        }
        return <ChatPage />;
      }
      return null;
    };

    try {
      const view = render(
        <TavernRootProviders
          theme={themeCtrl.service}
          i18n={i18nCtrl.service}
          a2ui={a2ui}
          storyUI={storyUI}
          tavernStudio={studio}
          liveSession={liveSession}
          rpc={rpc}
          remote={remote}
          navigationStore={navStore}
          renderSlot={renderSlot}
          SessionProvider={({ children }) => <>{children}</>}
        />,
      );

      // 1. ChatPage Story Launcher renders the prominent Create Story Card Hero
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-theater-create-card-hero="true"]'),
        ).not.toBeNull();
      });

      const createCardBtn = view.container.querySelector('[data-theater-create-story-card="true"]');
      expect(createCardBtn).toBeInstanceOf(HTMLButtonElement);
      if (createCardBtn instanceof HTMLButtonElement) {
        fireEvent.click(createCardBtn);
      }

      // 2. Navigates straight to Studio Agentic View, creates blank card without modal, collapses empty tree, and focuses empty composer
      await waitFor(() => {
        expect(navStore.getSnapshot().activePanel).toBe('canvas');
        expect(createUnitCalls).toEqual([
          {
            scope: 'project',
            title: '未命名故事卡',
            template: 'blank',
          },
        ]);
        expect(view.container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-agentic-file-tree="collapsed"]')).not.toBeNull();
        expect(
          view.container.querySelector('[data-agentic-blank-card-callout="true"]'),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-studio-onboarding-guide="true"]'),
        ).not.toBeNull();
      });
      expect(document.querySelector('[data-create-project-template-dialog="true"]')).toBeNull();
      expect(view.container.querySelector('[data-copilot-quick-full-stage]')).toBeNull();
      expect(view.container.querySelector('[data-studio-starter-prompt]')).toBeNull();

      const agentTextarea = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      expect(agentTextarea).toBeInstanceOf(HTMLTextAreaElement);
      expect(agentTextarea.value).toBe('');
      await waitFor(() => {
        expect(document.activeElement).toBe(agentTextarea);
      });

      // 3. Once new project files arrive on disk (e.g., AI writes prompts/world.md), the tree auto-expands on the next revision poll
      workspaceRevision = 2;
      currentTree = [
        {
          kind: 'file',
          name: 'project.yaml',
          relPath: manifestRel,
          role: 'manifest',
          sizeBytes: 42,
          updatedAtMs: 1_700_000_000_000,
          isBinary: false,
        },
        {
          kind: 'directory',
          name: 'prompts',
          relPath: promptsDirRel,
          children: [
            {
              kind: 'file',
              name: 'world.md',
              relPath: worldPromptRel,
              role: 'prompt',
              sizeBytes: 120,
              updatedAtMs: 1_700_000_001_000,
              isBinary: false,
            },
          ],
        },
      ];

      await waitFor(
        () => {
          expect(
            view.container.querySelector('[data-agentic-file-tree="expanded"]'),
          ).not.toBeNull();
        },
        { timeout: 5000 },
      );

      // 4. Returning to ChatPage and clicking "Start from Genre Template…" opens Studio with CreateProjectTemplateDialog visible
      act(() => {
        navStore.setActivePanel('chat');
      });
      await waitFor(() => {
        expect(view.container.querySelector('[data-theater-open-templates="true"]')).not.toBeNull();
      });
      const openTemplatesBtn = view.container.querySelector('[data-theater-open-templates="true"]');
      if (openTemplatesBtn instanceof HTMLButtonElement) {
        fireEvent.click(openTemplatesBtn);
      }

      await waitFor(() => {
        expect(navStore.getSnapshot().activePanel).toBe('canvas');
        expect(
          document.querySelector('[data-create-project-template-dialog="true"]'),
        ).not.toBeNull();
      });

      view.unmount();
    } finally {
      navStore.dispose();
      disposeRp();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  }, 10_000);
});
