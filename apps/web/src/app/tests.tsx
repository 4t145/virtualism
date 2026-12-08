// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import * as CordisNamespace from '@deepseek-ai/cordis';
import { Context, type Plugin } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {
  SlotCore as ClientSlotCore,
  SessionAreaProps,
  StandardSourceBinding,
} from '@deepseek-ai/dsh-client-ui-slots/client';
import * as UiSlotsNamespace from '@deepseek-ai/dsh-client-ui-slots/src/client/index.ts';
import { SlotCore as RawSlotCore } from '@deepseek-ai/dsh-client-ui-slots/src/client/index.ts';
import { LocalizationProvider } from '@fluent/react';
import * as ReactVirtualNamespace from '@tanstack/react-virtual';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  formatCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseThemeId,
  SessionId,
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
import {
  createTavernI18nService,
  formatFluentAttribute,
  formatFluentMessage,
} from '../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../shared/live-session.ts';
import { createTavernRpcClient, resolveCasAssetUrl } from '../shared/rpc-client.ts';
import { TAVERN_CHILD_SLOT_SPECS, type TavernChildSlotKey } from '../shared/slots.ts';
import {
  createTavernThemeService,
  OBSIDIAN_THEME_ID,
  PARCHMENT_THEME_ID,
  type ThemePresetDefinition,
} from '../shared/theme.ts';
import { type TavernShellContextValue, TavernShellProvider } from '../shared/ui.ts';
import { A2UISurfaceHost } from '../widgets/a2ui-surface-host.tsx';
import { TurnRow } from '../widgets/chat-thread.tsx';
import { registerBuiltInSliceI18nResources } from './i18n-bootstrap.ts';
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
    expect(formatFluentMessage(zh, 'library-title')).toContain('资产');
    expect(formatFluentMessage(zh, 'settings-title')).toContain('设置');
    expect(formatFluentMessage(zh, 'market-title')).toContain('市场');
    expect(formatFluentMessage(zh, 'canvas-title')).toContain('三泳道');
    expect(formatFluentMessage(zh, 'a2ui-modal-title')).toContain('交互');
    expect(formatFluentMessage(zh, 'lanes-tier0-heading')).toContain('Tier 0');
    expect(formatFluentMessage(zh, 'cache-diag-title')).toContain('水位线');

    i18nController.service.setLocale('en-US');
    const en = i18nController.service.getSnapshot().l10n;
    expect(formatFluentAttribute(en, 'chat-composer-input', 'placeholder')).toContain(
      'Describe your action',
    );
    expect(formatFluentMessage(en, 'lanes-tier0-heading')).toContain('Tier 0');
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
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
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

    const badRes = await rpcClient.call('overlays/list', {});
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error.code).toBe('INVALID_RPC_RESPONSE');
    }
  });

  it('activates app/shell-plugin on Cordis Context, mounts all 9 slots & 5 pages, and cleanly tears down', async () => {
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
    expect(slotCore.entries('root')).toHaveLength(1);
    expect(slotCore.entries('tavern.main.panel')).toHaveLength(5);
    expect(slotCore.entries('tavern.message.inline')).toHaveLength(1);
    expect(slotCore.entries('tavern.sidebar.right')).toHaveLength(2);
    expect(slotCore.entries('tavern.overlay.modal')).toHaveLength(1);
    expect(slotCore.spec('tavern.message.bubble.addon')).toBeDefined();
    expect(slotCore.spec('tavern.sidebar.right')).toBeDefined();

    await shellFork.dispose();
    expect(rootCtx.get('tavernTheme')).toBeUndefined();
    expect(rootCtx.get('tavernI18n')).toBeUndefined();
    expect(rootCtx.get('tavernA2UI')).toBeUndefined();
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
      setActivePanel: () => undefined,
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
    const retainedScopes = new Set<SessionId>();
    const releasedScopes: SessionId[] = [];

    slots.installScope('session', {
      current: absentSource,
      bindingSource: (target) => {
        if (target === undefined || typeof target !== 'object' || target === null) {
          return absentSource;
        }
        const sid = Reflect.get(target, 'sessionId');
        if (typeof sid !== 'string' || !retainedScopes.has(SessionId(sid))) {
          return absentSource;
        }
        const activeBinding: StandardSourceBinding = {
          key: sid,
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
          retainedScopes.add(id);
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
});
