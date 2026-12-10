// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import * as CordisNamespace from '@deepseek-ai/cordis';
import { Context, type Plugin } from '@deepseek-ai/cordis';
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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  formatCasAssetUri,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  parseThemeId,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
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
import {
  createTavernThemeService,
  OBSIDIAN_THEME_ID,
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
import { DefaultStoryRenderer, StoryStageWidget } from '../widgets/story-stage.tsx';
import { registerBuiltInSliceI18nResources } from './i18n-bootstrap.ts';
import { createShellNavigationStore } from './navigation-store.ts';
import { TavernRootProviders } from './providers.tsx';
import * as shellPlugin from './shell-plugin.ts';

describe('app Phase 3 & 4 integration (i18n, theme DOM sync, dynamic slots, A2UI & UI)', () => {
  afterEach(() => {
    cleanup();
  });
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
    expect(formatFluentMessage(zh, 'chat-theater-launcher-title')).toContain('选择一个故事开始');
    expect(formatFluentMessage(zh, 'settings-title')).toContain('设置');
    expect(formatFluentMessage(zh, 'market-title')).toContain('市场');
    expect(formatFluentMessage(zh, 'canvas-title')).toBe('图层工坊');
    expect(formatFluentMessage(zh, 'a2ui-modal-title')).toContain('交互');
    expect(formatFluentMessage(zh, 'lanes-tier0-heading')).toBe('常驻提示词');
    expect(formatFluentMessage(zh, 'lanes-prim-tab-cast')).toBe('角色与开场');
    expect(formatFluentMessage(zh, 'lanes-prim-tab-advanced')).toBe('脚本与高级');
    expect(formatFluentMessage(zh, 'lanes-explorer-heading')).toBe('资源目录');
    expect(formatFluentMessage(zh, 'lanes-tools-heading')).toBe('自动挂载工具');
    expect(formatFluentMessage(zh, 'lanes-studio-identity-title')).toBe('纯净原生对话');
    expect(formatFluentMessage(zh, 'cache-diag-title')).toContain('水位线');

    i18nController.service.setLocale('en-US');
    const en = i18nController.service.getSnapshot().l10n;
    expect(formatFluentAttribute(en, 'chat-composer-input', 'placeholder')).toContain(
      'Describe your action',
    );
    expect(formatFluentMessage(en, 'chat-theater-launcher-title')).toBe('Choose a Story to Begin');
    expect(formatFluentMessage(en, 'lanes-tier0-heading')).toBe('System Prompts');
    expect(formatFluentMessage(en, 'lanes-prim-tab-cast')).toBe('Cast & Openings');
    expect(formatFluentMessage(en, 'lanes-prim-tab-advanced')).toBe('Scripts & Advanced');
    expect(formatFluentMessage(en, 'lanes-explorer-heading')).toBe('Explorer');
    expect(formatFluentMessage(en, 'lanes-tools-heading')).toBe('Auto-Mounted Tools');
    expect(formatFluentMessage(en, 'lanes-studio-identity-title')).toBe('Pure Native Chat');
    expect(formatFluentMessage(en, 'cache-diag-title')).toContain('KV Cache');
    expect(formatFluentMessage(en, 'chat-composer-visibility-public')).toContain('Public');
    expect(
      formatFluentMessage(en, 'bundle-trust-dialog-desc', { pkgName: 'mod-x', entryCount: 1 }),
    ).toContain('1 executable code entry');
    expect(
      formatFluentMessage(en, 'bundle-trust-dialog-desc', { pkgName: 'mod-x', entryCount: 4 }),
    ).toContain('4 executable code entries');

    disposeSlices();
    i18nController.dispose();
  });

  it('syncs data-vt-theme & data-vt-scheme on documentElement and body and handles dynamic theme disposal', () => {
    const controller = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      initialPreference: 'dark',
      targetDocument: document,
    });

    expect(document.documentElement.getAttribute('data-vt-theme')).toBe('obsidian');
    expect(document.documentElement.getAttribute('data-vt-scheme')).toBe('dark');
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
      expect(document.documentElement.getAttribute('data-vt-theme')).toBe('obsidian');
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
    expect(screen.getByText('Clue unlocked: vault.code')).toBeTruthy();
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
      expect(screen.getByText('Mechanic: fate_compass')).toBeTruthy();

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
        expect(screen.getByText('Mechanic: fate_compass')).toBeTruthy();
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
    expect(slotCore.entries('root')).toHaveLength(1);
    expect(slotCore.entries('tavern.main.panel')).toHaveLength(4);
    expect(slotCore.entries('tavern.message.inline')).toHaveLength(1);
    expect(slotCore.entries('tavern.sidebar.right')).toHaveLength(1);
    expect(slotCore.entries('tavern.overlay.modal')).toHaveLength(1);
    expect(slotCore.spec('tavern.message.bubble.addon')).toBeDefined();
    expect(slotCore.spec('tavern.sidebar.right')).toBeDefined();

    await shellFork.dispose();
    expect(rootCtx.get('tavernTheme')).toBeUndefined();
    expect(rootCtx.get('tavernI18n')).toBeUndefined();
    expect(rootCtx.get('tavernA2UI')).toBeUndefined();
    expect(rootCtx.get('tavernStoryUI')).toBeUndefined();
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
    expect(screen.getAllByText(/Private Whisper · .*Elena/)).toHaveLength(2);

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
        expect(view.getByPlaceholderText(/Describe your action/i)).toBeTruthy();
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
        // 1. NavRail holds strictly the 2 pure spaces (Theater & Studio) + bottom Settings entry.
        const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
        const navButtons = within(nav).getAllByRole('button');
        expect(navButtons.map((btn) => btn.getAttribute('aria-label'))).toEqual([
          'Theater',
          'Studio',
          'Settings',
        ]);
        expect(within(nav).queryByRole('button', { name: /Layer Shelf/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /Market/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /color scheme/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /interface language/i })).toBeNull();

        // 2. ChatPage header has no model combobox dropdown or settings gear icon.
        await waitFor(() => {
          expect(screen.getByText('DeepSeek Chat')).toBeTruthy();
        });
        expect(screen.queryByRole('combobox')).toBeNull();

        // 2b. Legacy 'library' navigation normalizes smoothly to 'canvas' (IDE Studio).
        navStore.setActivePanel('library');
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('canvas');
          expect(navStore.getSnapshot().previousWorkspacePanel).toBe('canvas');
        });

        // Switch back to chat, then click Studio -> enter Settings -> NavRail disappears.
        fireEvent.click(within(nav).getByRole('button', { name: 'Theater' }));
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

  it('switches Theme, Color Scheme, and Language via radio selection cards and navigates all 4 Settings sections neutrally', async () => {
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
        // 1. Appearance section uses strictly radio selection cards (no select dropdowns).
        expect(screen.queryByRole('combobox')).toBeNull();
        const themeGroup = screen.getByRole('radiogroup', { name: 'Theme Presets' });
        const schemeGroup = screen.getByRole('radiogroup', { name: 'Color Scheme' });
        const localeGroup = screen.getByRole('radiogroup', { name: 'Interface Language' });

        const parchmentCard = within(themeGroup).getByRole('radio', { name: /Parchment/i });
        expect(parchmentCard.matches(':checked')).toBe(false);
        fireEvent.click(parchmentCard);
        expect(themeCtrl.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
        expect(parchmentCard.matches(':checked')).toBe(true);

        const lightCard = within(schemeGroup).getByRole('radio', { name: /Light/i });
        fireEvent.click(lightCard);
        expect(themeCtrl.service.getSnapshot().preference).toBe('light');
        expect(themeCtrl.service.getSnapshot().resolvedScheme).toBe('light');
        expect(lightCard.matches(':checked')).toBe(true);

        const zhCard = within(localeGroup).getByRole('radio', { name: /简体中文/i });
        fireEvent.click(zhCard);
        expect(i18nCtrl.service.getSnapshot().locale).toBe('zh-CN');
        expect(screen.getByRole('button', { name: '返回工作区' })).toBeTruthy();

        // Switch back to en-US to verify bidirectional live localization.
        const updatedLocaleGroup = screen.getByRole('radiogroup', { name: '界面语言' });
        fireEvent.click(within(updatedLocaleGroup).getByRole('radio', { name: /English/i }));
        expect(i18nCtrl.service.getSnapshot().locale).toBe('en-US');

        // 2. Switch to Models & Providers section: zero standalone Gemini hero quick-connect card.
        const settingsNav = screen.getByRole('navigation', { name: 'Settings sections' });
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Models & Providers/i }));
        await waitFor(() => {
          expect(screen.getByText('Active Model Catalog & Default Route')).toBeTruthy();
        });
        expect(screen.queryByText(/Quick Connect/i)).toBeNull();
        expect(screen.queryByText(/Connect & Enable Google AI Studio/i)).toBeNull();
        // Unified provider directory still surfaces Google neutrally alongside peers.
        expect(screen.getByText('GEMINI_API_KEY')).toBeTruthy();
        expect(screen.getByText('ANTHROPIC_API_KEY')).toBeTruthy();

        // Pressing Escape while focused inside provider search input does NOT exit Settings.
        const searchInput = screen.getByRole('textbox', { name: 'Search model providers' });
        searchInput.focus();
        fireEvent.keyDown(searchInput, { key: 'Escape' });
        expect(navStore.getSnapshot().activePanel).toBe('settings');

        // 3. Switch to Plugins & Extensions section: shows local dropzone + installed bundles.
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Plugins & Extensions/i }));
        await waitFor(() => {
          expect(screen.getByText('Local Package Import')).toBeTruthy();
          expect(screen.getByText('@community/dice-kit')).toBeTruthy();
        });

        // 4. Switch to Credential Vault section: shows credential status table.
        fireEvent.click(within(settingsNav).getByRole('button', { name: /Credential Vault/i }));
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
        expect(container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
        expect(container.querySelector('[data-studio-inline-title="true"]')).not.toBeNull();
        expect(container.querySelector('[data-stack-total-layers="1"]')).not.toBeNull();
      });

      // Open `mistport-dm-chronicle` directly from Left IDE Resource Explorer
      const explorerStoryBtn = await waitFor(() => {
        const el = container.querySelector('[data-explorer-file="mistport-dm-chronicle"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (explorerStoryBtn instanceof HTMLElement) {
        fireEvent.click(explorerStoryBtn);
      }

      await waitFor(() => {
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
        expect(screen.getByText('0 Tools (Pure Conversation)')).toBeTruthy();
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
        expect(screen.getByText('Tail Budget 140 / 1,600 tok')).toBeTruthy();
      });

      // Close CompilePreviewDialog and launch session via 1-Click Test Play
      const dialogToClose = document.querySelector('[data-compile-preview-dialog="true"]');
      if (dialogToClose instanceof HTMLElement) {
        const closeBtn = within(dialogToClose).getAllByRole('button', { name: 'Close' })[0];
        if (closeBtn !== undefined) {
          fireEvent.click(closeBtn);
        }
      }
      fireEvent.click(screen.getByRole('button', { name: 'Test Play' }));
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
        expect(within(storyStageEl).getByText('Freeform')).toBeTruthy();
        expect(within(storyStageEl).getByText('Gentle and unhurried')).toBeTruthy();
        expect(within(storyStageEl).getByText('Here is a mug of warm cocoa for you.')).toBeTruthy();
        expect(storyStageEl.querySelector('[data-cache-diagnostics="true"]')).toBeNull();
        // Zero-state companion session hides unnecessary World Sheet toggle button
        expect(storyStageEl.querySelector('[data-toggle-world-sheet="true"]')).toBeNull();
      }

      // 2. DebugObservabilityPanel owns runtime context + KV Cache waterline & triggerHits telemetry
      const debugEl = container.querySelector('[data-debug-observability="true"]');
      expect(debugEl).not.toBeNull();
      await waitFor(() => {
        expect(screen.getByText('Lore: mem-cocoa')).toBeTruthy();
        expect(screen.getByText('builtin:bm25')).toBeTruthy();
        expect(screen.getByText('Tail Budget 120 / 1,600 tok')).toBeTruthy();
        expect(screen.getByText('0 Tools (Pure Conversation)')).toBeTruthy();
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
        expect(screen.getByText('Runtime Execution Context')).toBeTruthy();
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

      // Left Explorer opens by default with nested folders & files (no giant dropzone card)
      await waitFor(() => {
        expect(container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
        expect(
          container.querySelector('[data-explorer-folder="mistport/characters"]'),
        ).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="lin-wan-companion"]')).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="elena"]')).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="dnd-5e-srd-rules"]')).not.toBeNull();
      });

      // Toggle Explorer collapsed & expanded cleanly via the 48px IDE top bar
      const toggleExplorerBtn = container.querySelector('[data-toggle-studio-explorer="true"]');
      expect(toggleExplorerBtn).not.toBeNull();
      if (toggleExplorerBtn instanceof HTMLElement) {
        fireEvent.click(toggleExplorerBtn);
        expect(container.querySelector('[data-studio-explorer="true"]')).toBeNull();
        fireEvent.click(toggleExplorerBtn);
        expect(container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
      }

      // Clicking a folder selects it, and clicking `+ New` pre-fills that folder inside the collapsible DocPropertiesDrawer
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
      expect(container.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      const docPropsToggle = container.querySelector('[data-toggle-doc-properties="true"]');
      if (docPropsToggle instanceof HTMLElement) {
        fireEvent.click(docPropsToggle);
      }
      await waitFor(() => {
        const folderField = container.querySelector('[data-layer-folder-input="true"]');
        expect(folderField instanceof HTMLInputElement ? folderField.value : '').toBe(
          'mistport/characters',
        );
      });
      if (docPropsToggle instanceof HTMLElement) {
        fireEvent.click(docPropsToggle);
      }

      // Per-file `⋯` menu: Add to Base Stack, Export .vrecipe / .vlayer, Move to Folder…, and Delete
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

      // Export `.vrecipe` from `lin-wan-companion` and `.vlayer` from `elena`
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

      // Filter Explorer tree by `#trpg` tag -> shows only SRD Rules Engine
      const trpgTagChip = container.querySelector('[data-explorer-tag="trpg"]');
      expect(trpgTagChip).not.toBeNull();
      if (trpgTagChip instanceof HTMLElement) {
        fireEvent.click(trpgTagChip);
      }
      await waitFor(() => {
        expect(container.querySelector('[data-explorer-file="dnd-5e-srd-rules"]')).not.toBeNull();
        expect(container.querySelector('[data-explorer-file="lin-wan-companion"]')).toBeNull();
      });
      if (trpgTagChip instanceof HTMLElement) {
        fireEvent.click(trpgTagChip);
      }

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

      // Delete `dnd-5e-srd-rules` via Explorer file `⋯` menu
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

      // 1. Unified Cold-Start Blank Work: 1 layer (never 0!), sleek 48px inline title bar,
      // hidden-by-default DocPropertiesDrawer, zero permanent telemetry badges in top bar
      await waitFor(() => {
        expect(view.container.querySelector('[data-studio-header-bar="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-active-stack-section="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-stack-total-layers="1"]')).not.toBeNull();
        expect(
          view.container.querySelector('[data-select-self-layer="true"]')?.textContent,
        ).toContain('Untitled Layer');
      });
      expect(view.container.querySelector('[data-doc-properties-drawer="true"]')).toBeNull();
      expect(view.container.querySelector('[data-studio-telemetry="true"]')).toBeNull();
      expect(view.container.querySelector('[data-stack-identity="true"]')).toBeNull();
      expect(view.container.querySelector('[data-create-blank-layer="true"]')).toBeNull();
      expect(view.container.querySelector('[data-runtime-projection-pane="true"]')).toBeNull();
      expect(view.container.querySelector('[data-base-stack-empty="true"]')).not.toBeNull();

      // Verify all 5 clean progressive-disclosure tabs exist (and zero duplicate `includes` editor)
      expect(view.container.querySelector('[data-primitive-tab="sections"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="triggers"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="state"]')).not.toBeNull();
      expect(view.container.querySelector('[data-primitive-tab="cast"]')).not.toBeNull();
      const initialAdvTab = view.container.querySelector('[data-primitive-tab="advanced"]');
      expect(initialAdvTab).not.toBeNull();
      if (initialAdvTab instanceof HTMLElement) {
        fireEvent.mouseDown(initialAdvTab);
        fireEvent.click(initialAdvTab);
      }
      expect(view.container.querySelector('[data-includes-editor="true"]')).toBeNull();

      // 2. Open single-purpose `add-base` LayerPickerDialog via [+ Add Base Layer]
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
        // Single-purpose `add-base` mode has zero secondary Edit buttons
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

      // 4 total layers: ★ Self Layer + saved-noir-mix (includes lin-wan-companion) + cozy-rain
      // AND `saved-noir-mix` (`vrecipe`) defaults to COLLAPSED as a black-box package until expanded!
      await waitFor(() => {
        expect(view.container.querySelector('[data-stack-total-layers="4"]')).not.toBeNull();
        expect(
          view.container.querySelector('[data-vrecipe-blackbox-badge="saved-noir-mix"]'),
        ).not.toBeNull();
        // Child `lin-wan-companion` is hidden while `saved-noir-mix` is default-collapsed!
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

      // 3. Switch to Merged Overview -> CrossLayerOverridesBar + StateTreeDiffExplorer + direct write-through into ★ Self Layer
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

      // 3b. Transient Test Play without saving first passes `[saved-noir-mix, cozy-rain]` directly!
      fireEvent.click(screen.getByRole('button', { name: 'Test Play' }));
      await waitFor(() => {
        expect(createSessionPayloads).toHaveLength(1);
        const launch = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse(
          createSessionPayloads[0],
        );
        expect(launch.entryLayerIds).toEqual(['saved-noir-mix', 'cozy-rain']);
        expect(launch.draftTopLayer).toBeUndefined();
      });

      // 3b-ii. Untitled Save -> opens WorkSaveDialog with `vrecipe` defaulted ON (since bases exist) -> submit persists work!
      const headerSaveBtn = view.container.querySelector('[data-studio-save-btn="true"]');
      expect(headerSaveBtn).not.toBeNull();
      if (headerSaveBtn instanceof HTMLElement) {
        fireEvent.click(headerSaveBtn);
      }
      const untitledSaveDialog = await waitFor(() => {
        const el = document.querySelector('[data-work-save-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (untitledSaveDialog instanceof HTMLElement) {
        const recipeKindBtn = untitledSaveDialog.querySelector('[data-save-kind-option="vrecipe"]');
        expect(recipeKindBtn?.getAttribute('aria-pressed')).toBe('true');
        fireEvent.change(within(untitledSaveDialog).getByRole('textbox', { name: 'Work title' }), {
          target: { value: 'Rainy Cafe Mix' },
        });
        const submitBtn = untitledSaveDialog.querySelector('[data-work-save-submit="true"]');
        expect(submitBtn).not.toBeNull();
        if (submitBtn instanceof HTMLElement) {
          fireEvent.click(submitBtn);
        }
      }
      await waitFor(() => {
        expect(savedLayers).toHaveLength(1);
        expect(savedLayers[0]?.title).toBe('Rainy Cafe Mix');
        expect(savedLayers[0]?.kind).toBe('vrecipe');
        expect(savedLayers[0]?.includes).toEqual(['saved-noir-mix', 'cozy-rain']);
        const titleEl = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(titleEl instanceof HTMLInputElement ? titleEl.value : '').toBe('Rainy Cafe Mix');
      });

      // 3c. Click base layer row `cozy-rain` -> BaseLayerReadonlyView (zero edit buttons) -> [Open Layer to Edit ↗] switches activeWork!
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
        expect(view.container.querySelector('[data-studio-doc-status="saved"]')).not.toBeNull();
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

      // 4. Create a brand-new work via Explorer [+ New] across all 5 clean tabs!
      const newBlankBtn = view.container.querySelector('[data-explorer-new-btn="true"]');
      expect(newBlankBtn).not.toBeNull();
      if (newBlankBtn instanceof HTMLElement) {
        fireEvent.click(newBlankBtn);
      }
      // Inline editable document title directly in the 48px IDE top bar
      const inlineTitleInput = view.container.querySelector('[data-studio-inline-title="true"]');
      expect(inlineTitleInput).not.toBeNull();
      if (inlineTitleInput instanceof HTMLInputElement) {
        fireEvent.change(inlineTitleInput, { target: { value: 'Moonlit Teahouse' } });
      }

      // Open collapsible Document Properties drawer (`Properties ▾`) to edit folder & `#tags`
      const toggleDocPropsBtn = view.container.querySelector('[data-toggle-doc-properties="true"]');
      expect(toggleDocPropsBtn).not.toBeNull();
      if (toggleDocPropsBtn instanceof HTMLElement) {
        fireEvent.click(toggleDocPropsBtn);
      }
      const folderInput = await waitFor(() => {
        const el = view.container.querySelector('[data-layer-folder-input="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (folderInput instanceof HTMLInputElement) {
        fireEvent.change(folderInput, { target: { value: 'scifi/teahouse' } });
      }
      const tagDraftInput = view.container.querySelector('[data-tag-draft-input="true"]');
      expect(tagDraftInput).not.toBeNull();
      if (tagDraftInput instanceof HTMLInputElement) {
        fireEvent.change(tagDraftInput, { target: { value: 'cozy, orbital' } });
        fireEvent.keyDown(tagDraftInput, { key: 'Enter' });
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-draft-tag-chip="cozy"]')).not.toBeNull();
        expect(view.container.querySelector('[data-draft-tag-chip="orbital"]')).not.toBeNull();
      });

      // Tab 1: System Prompts (opens dedicated modal dialog, zero inline card shift)
      fireEvent.click(screen.getByRole('button', { name: 'Add System Prompt' }));
      const secDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (secDialog instanceof HTMLElement) {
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

      // Tab 2: Triggers (opens dedicated modal dialog)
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

      // Tab 3: State & Data (Dynamic World State + progressive-disclosure Static Tables)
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
      fireEvent.change(screen.getByRole('textbox', { name: 'Initial world state JSON' }), {
        target: { value: '{"warmth": 80}' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Validate & Apply JSON' }));
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-state-emergent-banner="active"]'),
        ).not.toBeNull();
      });

      // Add a Static Lookup Table from the quiet divider bar in Tab 3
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

      // Tab 4: Cast & Openings (direct narrative authoring — no tri-state toggle card!)
      const castTab = view.container.querySelector('[data-primitive-tab="cast"]');
      expect(castTab).not.toBeNull();
      if (castTab instanceof HTMLElement) {
        fireEvent.mouseDown(castTab);
        fireEvent.click(castTab);
      }
      fireEvent.click(await screen.findByRole('button', { name: 'Add Actor' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Actor character ID' }), {
        target: { value: 'aria' },
      });
      fireEvent.change(screen.getByRole('textbox', { name: 'Actor display name' }), {
        target: { value: 'Aria' },
      });
      const actorFormEl = view.container.querySelector('[data-cast-actor-form="true"]');
      if (actorFormEl instanceof HTMLElement) {
        fireEvent.click(within(actorFormEl).getByRole('button', { name: 'Save' }));
      }
      fireEvent.change(screen.getByRole('textbox', { name: 'Player persona name' }), {
        target: { value: 'Traveler' },
      });

      // While kind === 'vlayer', `openings` is gated behind `data-openings-vrecipe-gate="true"`
      expect(view.container.querySelector('[data-openings-vrecipe-gate="true"]')).not.toBeNull();
      const promoteOpeningsBtn = view.container.querySelector(
        '[data-promote-to-vrecipe-openings="true"]',
      );
      expect(promoteOpeningsBtn).not.toBeNull();
      if (promoteOpeningsBtn instanceof HTMLElement) {
        fireEvent.click(promoteOpeningsBtn);
      }
      await waitFor(() => {
        expect(view.container.querySelector('[data-openings-vrecipe-gate="true"]')).toBeNull();
        expect(view.container.querySelector('[data-capability-panel="openings"]')).not.toBeNull();
      });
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

      // Tab 5: Scripts & Advanced (Sandbox Rule Script + live test + compact 4-switch Runtime Protocol card)
      const advTab = view.container.querySelector('[data-primitive-tab="advanced"]');
      expect(advTab).not.toBeNull();
      if (advTab instanceof HTMLElement) {
        fireEvent.mouseDown(advTab);
        fireEvent.click(advTab);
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

      const enableMultiBtn = view.container.querySelector('[data-cap-tri="multi-actor:enable"]');
      if (enableMultiBtn instanceof HTMLElement) {
        fireEvent.click(enableMultiBtn);
      }
      const multiPanel = await waitFor(() => {
        const el = view.container.querySelector('[data-capability-panel="multi-actor"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (multiPanel instanceof HTMLElement) {
        fireEvent.click(within(multiPanel).getByRole('button', { name: '3' }));
      }

      // 1-click Save via Top IDE Bar (titled work saves directly without modal!)
      const saveDirectBtn = view.container.querySelector('[data-studio-save-btn="true"]');
      expect(saveDirectBtn).not.toBeNull();
      if (saveDirectBtn instanceof HTMLElement) {
        fireEvent.click(saveDirectBtn);
      }

      await waitFor(() => {
        expect(savedLayers).toHaveLength(2);
        const saved = savedLayers[1];
        expect(saved?.title).toBe('Moonlit Teahouse');
        expect(saved?.kind).toBe('vrecipe');
        expect(saved?.folder).toBe('scifi/teahouse');
        expect(saved?.tags).toEqual(['cozy', 'orbital']);
        expect(saved?.tables?.['tea_menu']).toEqual({ oolong: 5 });
        expect(saved?.scripts?.['brew_tea']?.id).toBe('brew_tea');
        expect(saved?.sections?.['teahouse:premise']?.content).toContain('orbital teahouse');
        expect(saved?.triggers?.['mem-oolong']?.anchors).toEqual(['oolong', 'kettle']);
        expect(saved?.state?.initialStateMerge).toEqual({ warmth: 80 });
        expect(saved?.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor]).toEqual({
          maxActorsPerTurn: 3,
        });
        expect(saved?.capabilities?.[BUILTIN_CAPABILITY_IDS.cast]).toBeDefined();
        expect(saved?.capabilities?.[BUILTIN_CAPABILITY_IDS.openings]).toBeDefined();
      });

      // Save As Copy… button lives inside the DocPropertiesDrawer and forks under a fresh ID
      const saveCopyBtn = await waitFor(() => {
        const el = view.container.querySelector('[data-studio-save-copy-btn="true"]');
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
      if (copyDialog instanceof HTMLElement) {
        const copySubmit = copyDialog.querySelector('[data-work-save-submit="true"]');
        expect(copySubmit).not.toBeNull();
        if (copySubmit instanceof HTMLElement) {
          fireEvent.click(copySubmit);
        }
      }
      await waitFor(() => {
        expect(savedLayers).toHaveLength(3);
        expect(savedLayers[2]?.title).toContain('Moonlit Teahouse');
        expect(savedLayers[2]?.id).not.toBe(savedLayers[1]?.id);
      });

      // Test Play launches cleanly from the saved single layer
      fireEvent.click(screen.getByRole('button', { name: 'Test Play' }));
      await waitFor(() => {
        expect(createSessionPayloads).toHaveLength(2);
        const launch = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse(
          createSessionPayloads[1],
        );
        expect(launch.entryLayerIds).toEqual([savedLayers[2]?.id]);
      });

      // Open `lin-wan-companion` from Left IDE Explorer, then verify cycle guard blocks `saved-noir-mix`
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

      // Delete `Saved Noir Mix` cleanly via Explorer per-file `⋯` menu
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
        expect(screen.getByText('Pure Native Chat')).toBeTruthy();
        expect(view.container.querySelector('[data-theater-tag="tactical"]')).not.toBeNull();
      });

      // Strict Pure Theater Anti-Clutter: ZERO vlayer bricks, ZERO folder paths, ZERO raw IDs/versions!
      expect(screen.queryByText(/Generic Tactical Rules/)).toBeNull();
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
});
