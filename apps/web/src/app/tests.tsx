// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import * as CordisNamespace from '@deepseek-ai/cordis';
import { Context, type Plugin } from '@deepseek-ai/cordis';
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
  type PromptLayerDef,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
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
import { LibraryPage } from '../pages/library.tsx';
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
import { type TavernShellContextValue, TavernShellProvider } from '../shared/ui.ts';
import { A2UISurfaceHost } from '../widgets/a2ui-surface-host.tsx';
import { DebugObservabilityPanel } from '../widgets/cache-diagnostics.tsx';
import { TurnRow } from '../widgets/chat-thread.tsx';
import {
  createDndCrpgRendererRegistration,
  DND5E_CRPG_RENDERER_ID,
} from '../widgets/dnd-story-stage.tsx';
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
    expect(formatFluentMessage(zh, 'library-title')).toContain('层包');
    expect(formatFluentMessage(zh, 'settings-title')).toContain('设置');
    expect(formatFluentMessage(zh, 'market-title')).toContain('市场');
    expect(formatFluentMessage(zh, 'canvas-title')).toContain('组合器');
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

  it('renders MechanicRollCard for dnd_ability_check and dnd_attack_roll via Fluent in en-US and zh-CN', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);

    const { rerender } = render(
      <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
        <div>
          <MechanicRollCard
            invocation={{
              callId: 'dnd-1',
              name: 'resolve_mechanic',
              argumentsRaw:
                '{"mechanicId":"dnd_ability_check","params":{"ability":"int","skill":"Arcana","dc":13,"mode":"advantage"}}',
              status: 'success',
              resultJson: {
                mechanicId: 'dnd_ability_check',
                ok: true,
                valid: true,
                ability: 'int',
                skill: 'Arcana',
                mode: 'advantage',
                d20Rolls: [9, 17],
                keptD20: 17,
                abilityScore: 17,
                abilityMod: 3,
                proficiency: 'expertise',
                appliedProfBonus: 4,
                bonus: 0,
                total: 24,
                dc: 13,
                outcome: 'success',
              },
            }}
          />
          <MechanicRollCard
            invocation={{
              callId: 'dnd-2',
              name: 'resolve_mechanic',
              argumentsRaw:
                '{"mechanicId":"dnd_attack_roll","params":{"attacker":"Valen","target":"Sir Vaelgor","weaponOrSpell":"Longsword + Divine Smite","targetAc":16,"damageDice":"3d8+3"}}',
              status: 'success',
              resultJson: {
                mechanicId: 'dnd_attack_roll',
                ok: true,
                valid: true,
                attacker: 'Valen',
                target: 'Sir Vaelgor',
                weaponOrSpell: 'Longsword + Divine Smite',
                mode: 'normal',
                d20Rolls: [20],
                keptD20: 20,
                attackBonus: 5,
                toHitTotal: 25,
                targetAc: 16,
                hitOutcome: 'critical_hit',
                damageFormula: '6d8+3',
                damageRolls: [6, 5, 7, 4, 8, 3],
                damageModifier: 3,
                damageTotal: 36,
                damageType: 'Radiant',
              },
            }}
          />
        </div>
      </LocalizationProvider>,
    );

    expect(screen.getByText('D&D Ability Check')).toBeTruthy();
    expect(screen.getByText('INT · Arcana')).toBeTruthy();
    expect(screen.getByText('Advantage')).toBeTruthy();
    expect(screen.getByText('Total 24')).toBeTruthy();
    expect(screen.getByText('DC 13')).toBeTruthy();
    expect(screen.getByText('D&D Attack Roll')).toBeTruthy();
    expect(screen.getByText('Valen · Longsword + Divine Smite → Sir Vaelgor')).toBeTruthy();
    expect(screen.getByText('To Hit 25 vs AC 16')).toBeTruthy();
    expect(screen.getByText('Critical Hit! (Nat 20)')).toBeTruthy();
    expect(screen.getByText('Deals 36 Radiant damage')).toBeTruthy();

    i18nCtrl.service.setLocale('zh-CN');
    rerender(
      <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
        <div>
          <MechanicRollCard
            invocation={{
              callId: 'dnd-1-zh',
              name: 'resolve_mechanic',
              argumentsRaw: '{}',
              status: 'success',
              resultJson: {
                mechanicId: 'dnd_ability_check',
                ok: true,
                valid: true,
                ability: 'con',
                skill: '死亡豁免检定',
                mode: 'normal',
                d20Rolls: [20],
                keptD20: 20,
                abilityScore: 14,
                abilityMod: 2,
                proficiency: 'none',
                appliedProfBonus: 0,
                bonus: 0,
                total: 22,
                dc: 10,
                outcome: 'critical_success',
              },
            }}
          />
          <MechanicRollCard
            invocation={{
              callId: 'dnd-2-zh',
              name: 'resolve_mechanic',
              argumentsRaw: '{}',
              status: 'success',
              resultJson: {
                mechanicId: 'dnd_attack_roll',
                ok: true,
                valid: true,
                attacker: '瓦伦',
                target: '哥布林伏击者',
                weaponOrSpell: '长剑',
                mode: 'normal',
                d20Rolls: [1],
                keptD20: 1,
                attackBonus: 5,
                toHitTotal: 6,
                targetAc: 13,
                hitOutcome: 'critical_miss',
                damageFormula: '1d8+3',
                damageRolls: [],
                damageModifier: 3,
                damageTotal: 0,
                damageType: '挥砍',
              },
            }}
          />
        </div>
      </LocalizationProvider>,
    );

    expect(screen.getByText('D&D 属性检定')).toBeTruthy();
    expect(screen.getByText('大成功 (Nat 20)')).toBeTruthy();
    expect(screen.getByText('D&D 攻击检定')).toBeTruthy();
    expect(screen.getByText('失手 (Nat 1)')).toBeTruthy();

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
    const storyUI = rootCtx.get('tavernStoryUI');
    expect(storyUI).toBeDefined();
    expect(storyUI?.listRendererIds()).toEqual([DND5E_CRPG_RENDERER_ID]);
    expect(slotCore.entries('root')).toHaveLength(1);
    expect(slotCore.entries('tavern.main.panel')).toHaveLength(5);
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
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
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
        if (key === 'library') return <LibraryPage />;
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
        // 1. NavRail holds strictly the 3 creative workspaces + bottom-left Settings entry (no market, no theme/locale toggles).
        const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
        const navButtons = within(nav).getAllByRole('button');
        expect(navButtons.map((btn) => btn.getAttribute('aria-label'))).toEqual([
          'Narrative Tavern',
          'Layer Shelf',
          'Prompt Canvas',
          'Settings',
        ]);
        expect(within(nav).queryByRole('button', { name: /Market/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /color scheme/i })).toBeNull();
        expect(within(nav).queryByRole('button', { name: /interface language/i })).toBeNull();

        // 2. ChatPage header has no model combobox dropdown or settings gear icon.
        await waitFor(() => {
          expect(screen.getByText('DeepSeek Chat')).toBeTruthy();
        });
        expect(screen.queryByRole('combobox')).toBeNull();

        // 3. Switch workspace chat -> library -> enter Settings -> NavRail disappears.
        fireEvent.click(within(nav).getByRole('button', { name: 'Layer Shelf' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('library');
          expect(navStore.getSnapshot().previousWorkspacePanel).toBe('library');
        });

        fireEvent.click(within(nav).getByRole('button', { name: 'Settings' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('settings');
        });
        expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();

        // 4. Clicking top-left Back returns cleanly to 'library' (previous workspace panel) and restores NavRail.
        const backBtn = screen.getByRole('button', { name: 'Back to Workspace' });
        fireEvent.click(backBtn);
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('library');
        });
        expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeTruthy();

        // 5. Re-enter Settings and verify Escape exits when not focused inside an input.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('settings');
        });

        fireEvent.keyDown(window, { key: 'Escape' });
        await waitFor(() => {
          expect(navStore.getSnapshot().activePanel).toBe('library');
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
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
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
      archetype: 'lore',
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
      archetype: 'story',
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
              layers: [loreDep, storyEntry],
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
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
        expect(screen.getByText('Prompt Composer')).toBeTruthy();
        expect(screen.getByText('Active Stack (2 layers)')).toBeTruthy();
      });

      // Zero KV Cache Diagnostics tab inside CanvasPage (strict Prompt vs Conversation Observability split)
      expect(screen.queryByText(/Cache Waterline Diagnostics/i)).toBeNull();
      expect(container.querySelector('[data-cache-diagnostics="true"]')).toBeNull();

      // Includes expansion & provenance badge (`mistport-lore → mistport-dm-chronicle`)
      const stackItems = container.querySelectorAll('[data-stack-layer-id]');
      expect(Array.from(stackItems).map((el) => el.getAttribute('data-stack-layer-id'))).toEqual([
        'mistport-dm-chronicle',
        'mistport-lore',
      ]);
      expect(screen.getByText('mistport-lore → mistport-dm-chronicle')).toBeTruthy();
      expect(screen.getByText('0 Tools (Pure Conversation)')).toBeTruthy();

      // Switch to Compiled Prefix Preview tab and verify host-compiled Tier 0 output
      const compiledTab = screen.getByRole('tab', { name: /Compiled Prefix Preview/i });
      fireEvent.mouseDown(compiledTab);
      fireEvent.click(compiledTab);
      await waitFor(() => {
        expect(screen.getByText(/Lanterns hum in the drizzle\./)).toBeTruthy();
        expect(screen.getByText('Host Compiled')).toBeTruthy();
      });

      // Switch to Trigger Probe Lab tab and run Live Trigger Probe
      const probeTab = screen.getByRole('tab', { name: /Trigger Probe Lab/i });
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

      // 1-Click Start Session from Stack
      fireEvent.click(screen.getByRole('button', { name: 'Start Session from Stack' }));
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
              layers: [],
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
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
                      worldSnapshot: { title: 'Mistport Harbor' },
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

  it('launches a 0-tool companion session in 1 click from LibraryPage Layers shelf via sessions/createFromLayers', async () => {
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
      archetype: 'persona',
      sections: {
        'persona:lin-wan': { order: 100, content: 'You are Lin Wan.' },
      },
    };
    const tweakLayer: PromptLayerDef = {
      id: parseLayerId('rainy-tweak'),
      version: '1.0.0',
      title: 'Rainy Night Tweak',
      archetype: 'tweak',
      sections: {
        'persona:lin-wan': { mode: 'append', content: 'Gentle rain taps the window.' },
      },
    };

    const createCalls: unknown[] = [];
    let activeSid: SessionId | undefined;
    let activePanel = 'library';

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [companionLayer, tweakLayer] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              layers: [companionLayer, tweakLayer],
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'sessions/createFromLayers') {
          createCalls.push(payload);
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-lin-wan-1'),
              primaryLayerId: companionLayer.id,
              layerOrder: [companionLayer.id, tweakLayer.id],
              mode: 'dm',
              activeToolNames: [],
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
      activePanel: 'library',
      previousWorkspacePanel: 'library',
      activeSettingsSection: 'appearance',
      setActivePanel: (panel) => {
        activePanel = panel;
      },
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: (sid) => {
        activeSid = sid;
      },
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <LibraryPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText('Lin Wan · Late-Night Cocoa')).toBeTruthy();
        expect(screen.getAllByText('Natural Markdown · 0 Tools').length).toBeGreaterThanOrEqual(1);
      });

      // Add companion (#1) and tweak (#2) into the homogeneous composition stack, then launch from the stack tray
      const companionCard = container.querySelector('[data-layer-card="lin-wan-companion"]');
      expect(companionCard).not.toBeNull();
      if (companionCard instanceof HTMLElement) {
        fireEvent.click(within(companionCard).getByRole('button', { name: 'Add to Stack' }));
      }

      const tweakCard = container.querySelector('[data-layer-card="rainy-tweak"]');
      expect(tweakCard).not.toBeNull();
      if (tweakCard instanceof HTMLElement) {
        fireEvent.click(within(tweakCard).getByRole('button', { name: 'Add to Stack' }));
      }

      const stackTray = container.querySelector('[data-library-layer-stack="true"]');
      expect(stackTray).not.toBeNull();
      if (stackTray instanceof HTMLElement) {
        fireEvent.click(within(stackTray).getByRole('button', { name: 'Start Chat from Stack' }));
      }

      await waitFor(() => {
        expect(createCalls).toEqual([{ entryLayerIds: ['lin-wan-companion', 'rainy-tweak'] }]);
        expect(activeSid).toBe(SessionId('sess-lin-wan-1'));
        expect(activePanel).toBe('chat');
      });
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('saves, edits in place, launches with draftTopLayer, and opens Recipes from LibraryPage into CanvasPage', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();

    const companionLayer: PromptLayerDef = {
      id: parseLayerId('lin-wan-companion'),
      version: '1.0.0',
      title: 'Lin Wan',
      archetype: 'persona',
      sections: {
        'persona:lin-wan': { order: 100, content: 'You are Lin Wan.' },
      },
    };
    const toneTweak: PromptLayerDef = {
      id: parseLayerId('cozy-rain'),
      version: '1.0.0',
      title: 'Cozy Rain',
      archetype: 'tweak',
      sections: {
        'persona:lin-wan': { mode: 'append', content: 'Rain taps softly on the glass.' },
      },
    };

    let storedLayers: PromptLayerDef[] = [companionLayer, toneTweak];
    const savedLayers: PromptLayerDef[] = [];
    const deletedLayerIds: string[] = [];
    const createSessionPayloads: unknown[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [...storedLayers] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              layers: [...storedLayers],
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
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
        if (endpoint === 'sessions/createFromLayers') {
          createSessionPayloads.push(payload);
          return {
            ok: true,
            value: {
              sessionId: SessionId('sess-recipe-1'),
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
        ...(snap.canvasLayerStack !== undefined ? { canvasLayerStack: snap.canvasLayerStack } : {}),
        ...(snap.canvasRecipeId !== undefined ? { canvasRecipeId: snap.canvasRecipeId } : {}),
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

      // Wait for catalog & default stack (`lin-wan-companion`), then add `cozy-rain` from catalog
      await waitFor(() => {
        expect(view.container.querySelector('[data-catalog-layer-id="cozy-rain"]')).not.toBeNull();
      });

      const cozyCatalogRow = view.container.querySelector('[data-catalog-layer-id="cozy-rain"]');
      if (cozyCatalogRow instanceof HTMLElement) {
        fireEvent.click(within(cozyCatalogRow).getByRole('button', { name: 'Add' }));
      }

      // Toggle a capability so an unsaved inline tweak exists, then launch -> sends draftTopLayer!
      const mechanicsSwitch = screen.getByRole('switch', {
        name: 'Narrative Mechanics & Dice (mechanics)',
      });
      fireEvent.click(mechanicsSwitch);

      fireEvent.click(screen.getByRole('button', { name: 'Start Session from Stack' }));
      await waitFor(() => {
        expect(createSessionPayloads).toHaveLength(1);
        const firstLaunch = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse(
          createSessionPayloads[0],
        );
        expect(firstLaunch.entryLayerIds).toEqual(['lin-wan-companion', 'cozy-rain']);
        expect(firstLaunch.draftTopLayer?.capabilities).toEqual({ mechanics: true });
      });

      // Open Save Recipe Dialog and save with a pure Chinese title (auto-derived deterministic slug)
      fireEvent.click(screen.getByRole('button', { name: 'Save Recipe' }));
      const titleInput = await screen.findByRole('textbox', { name: 'Recipe or tweak name' });
      fireEvent.change(titleInput, { target: { value: '雨夜热可可配方' } });

      const dialogEl = document.querySelector('[data-recipe-save-dialog="true"]');
      expect(dialogEl).not.toBeNull();
      if (dialogEl instanceof HTMLElement) {
        fireEvent.click(within(dialogEl).getByRole('button', { name: 'Save Recipe' }));
      }

      await waitFor(() => {
        expect(savedLayers).toHaveLength(1);
        const saved = savedLayers[0];
        expect(saved?.archetype).toBe('recipe');
        expect(saved?.title).toBe('雨夜热可可配方');
        expect(saved?.id.startsWith('recipe-')).toBe(true);
        expect(saved?.includes).toEqual(['lin-wan-companion', 'cozy-rain']);
        expect(saved?.capabilities).toEqual({ mechanics: true });
      });

      // Clean saved recipe launches directly via `[editingRecipe.id]` without `draftTopLayer`
      fireEvent.click(screen.getByRole('button', { name: 'Start Session from Stack' }));
      await waitFor(() => {
        expect(createSessionPayloads).toHaveLength(2);
        const secondLaunch = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse(
          createSessionPayloads[1],
        );
        expect(secondLaunch.entryLayerIds).toEqual([savedLayers[0]?.id]);
        expect(secondLaunch.draftTopLayer).toBeUndefined();
      });

      view.unmount();

      // Verify LibraryPage shows `My Recipes (1)` filter and `Edit Recipe` routes to `openCanvasWithRecipe`
      const libView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShellValue()}>
            <LibraryPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'My Recipes (1)' })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole('button', { name: 'My Recipes (1)' }));

      const recipeCardId = savedLayers[0]?.id ?? '';
      await waitFor(() => {
        expect(
          libView.container.querySelector(`[data-layer-card="${recipeCardId}"]`),
        ).not.toBeNull();
      });

      const recipeCard = libView.container.querySelector(`[data-layer-card="${recipeCardId}"]`);
      if (recipeCard instanceof HTMLElement) {
        fireEvent.click(within(recipeCard).getByRole('button', { name: 'Edit Recipe' }));
      }

      expect(navStore.getSnapshot().activePanel).toBe('canvas');
      expect(navStore.getSnapshot().canvasRecipeId).toBe(savedLayers[0]?.id);
      libView.unmount();

      // Re-mount CanvasPage with `canvasRecipeId` -> automatically unpacks recipe for in-place editing
      const editCanvasView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={makeShellValue()}>
            <CanvasPage />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText('Editing Recipe: 雨夜热可可配方')).toBeTruthy();
        expect(screen.getByText('Saved')).toBeTruthy();
      });

      // Toggle a2ui capability -> recipe becomes dirty, then update in place preserving its ID
      const a2uiSwitch = screen.getByRole('switch', { name: 'Generative UI Surfaces (a2ui)' });
      fireEvent.click(a2uiSwitch);
      await waitFor(() => {
        expect(screen.getByText('Unsaved edits')).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Save Recipe' }));
      const updateDialog = await waitFor(() => {
        const el = document.querySelector('[data-recipe-save-dialog="true"]');
        expect(el).not.toBeNull();
        return el;
      });
      if (updateDialog instanceof HTMLElement) {
        fireEvent.click(
          within(updateDialog).getByRole('button', { name: 'Update Current Recipe' }),
        );
      }

      await waitFor(() => {
        expect(savedLayers).toHaveLength(2);
        expect(savedLayers[1]?.id).toBe(savedLayers[0]?.id);
        expect(savedLayers[1]?.capabilities).toEqual({ mechanics: true, a2ui: true });
      });

      // Delete the saved recipe from the Saved Recipes pane
      const deleteBtn = screen.getByRole('button', {
        name: 'Delete recipe "雨夜热可可配方"',
      });
      fireEvent.click(deleteBtn);
      await waitFor(() => {
        expect(deletedLayerIds).toEqual([savedLayers[0]?.id]);
        expect(
          editCanvasView.container.querySelector('[data-saved-recipes-section="true"]'),
        ).toBeNull();
      });
      editCanvasView.unmount();
    } finally {
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('automatically activates DndCrpgStageRenderer for D&D 5e sessions with enemy target locking, Paladin class hotbar, clickable ability checks, and zero-LLM healing potions', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = registerBuiltInSliceI18nResources(i18nCtrl.service);
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const disposeDndRenderer = storyUI.registerRenderer(
      createDndCrpgRendererRegistration({
        label: () =>
          formatFluentMessage(i18nCtrl.service.getSnapshot().l10n, 'dnd-stage-renderer-badge'),
      }),
    );
    const liveSession = createTavernLiveSessionBridge();
    const sid = SessionId('sess-dnd-citadel');
    const seraphinaId = parseCharacterId('seraphina');

    const localActionsSubmitted: unknown[] = [];
    const promptsSubmitted: Array<{ readonly text: string }> = [];

    const initialWorldState = {
      pc: {
        name: 'Valen',
        classTitle: 'Dawn Paladin (Lv.3)',
        level: 3,
        hp: 18,
        maxHp: 28,
        ac: 18,
        gold: 35,
        proficiencyBonus: 2,
        spellSlots1: 3,
        maxSpellSlots1: 3,
        potions: 2,
        abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
        conditions: ['Bless (+1d4)'],
        inventory: ['Longsword (1d8+3)', 'Dawn Crest Shield (+2 AC)', 'Holy Symbol'],
      },
      combat: {
        active: true,
        round: 1,
        zone: 'Collapsed Drawbridge',
        enemies: {
          goblin_1: {
            name: 'Goblin Scout',
            hp: 9,
            maxHp: 9,
            ac: 13,
            note: 'Perched on broken pillar with shortbow',
          },
          goblin_2: {
            name: 'Goblin Cutthroat',
            hp: 9,
            maxHp: 9,
            ac: 13,
            note: 'Charging the bridgehead with scimitar',
          },
        },
      },
      quest: {
        stage: 'Bridge Ambush',
        companionTrust: 28,
        clues: ['Silvermoon arrowhead found at pier'],
      },
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/list') {
          return { ok: true, value: { layers: [] } };
        }
        if (endpoint === 'assets/list') {
          return {
            ok: true,
            value: {
              layers: [],
              worlds: [],
              characters: [],
              scenarios: [],
              overlays: [],
              pendingCodeTrust: [],
            },
          };
        }
        if (endpoint === 'sessions/listBranches') {
          return { ok: true, value: { branches: [] } };
        }
        if (endpoint === 'sessions/submitLocalAction') {
          localActionsSubmitted.push(payload);
          return {
            ok: true,
            value: {
              ok: true,
              publicWorldState: {
                ...initialWorldState,
                pc: {
                  ...initialWorldState.pc,
                  hp: 25,
                  potions: 1,
                },
              },
              reconciledNotes: [],
              pendingSummaries: ['Quaffed a healing potion, restoring 7 HP'],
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
                projections: { values: { title: 'The Sunken Star-Citadel' } },
              },
            ],
            hasMore: false,
          },
        }),
        prompt: async (req: { readonly content?: ReadonlyArray<{ readonly text?: string }> }) => {
          const text = req.content?.[0]?.text ?? '';
          promptsSubmitted.push({ text });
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
                      scenarioId: 'dnd-campaign-sunken-citadel',
                      mode: 'dm',
                      worldSnapshot: { title: 'The Sunken Star-Citadel' },
                      characterSnapshots: {
                        [seraphinaId]: {
                          id: seraphinaId,
                          version: '1.0.0',
                          name: 'Seraphina',
                          persona: { coreIdentity: 'Silvermoon Gloom Stalker' },
                          presentation: {
                            avatar: formatCasAssetUri(parseCasSha256('d'.repeat(64))),
                            accentHue: 152,
                          },
                        },
                      },
                      selectedOpening: {
                        id: 'opening-bridge-ambush',
                        title: 'Ambush on the Drawbridge',
                        segments: [
                          {
                            kind: 'speech',
                            id: 'dnd-open-s1',
                            characterId: seraphinaId,
                            attributes: { emotion: 'serious' },
                            markdown: 'I will pin the archer—hold the bridgehead!',
                            closed: true,
                          },
                        ],
                      },
                      initialWorldState,
                      hasStateTracking: true,
                      activeToolNames: ['commit_turn_effects', 'resolve_mechanic', 'render_a2ui'],
                      layerOrder: [
                        'dnd-5e-srd-rules',
                        'dnd-world-sunken-citadel',
                        'dnd-companion-seraphina',
                        'dnd-pc-valen-paladin',
                      ],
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

    const navStore = createShellNavigationStore({ initialPanel: 'chat' });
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

      // 1. Full-screen D&D 5e Game UI mounts with Center Narrative Box + Bottom Skill Dock and ZERO permanent textarea!
      await waitFor(() => {
        expect(screen.getByText('D&D 5e Game UI')).toBeTruthy();
        expect(screen.getByText('Combat · Round 1')).toBeTruthy();
        expect(screen.getByText('18 / 28')).toBeTruthy();
        expect(screen.getByText('I will pin the archer—hold the bridgehead!')).toBeTruthy();
      });
      const storyEl = view.container.querySelector('[data-story-stage="true"]');
      expect(storyEl?.getAttribute('data-story-renderer-id')).toBe(DND5E_CRPG_RENDERER_ID);
      expect(view.container.querySelector('[data-dnd-crpg-stage="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-dnd-center-narrative-box="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-dnd-bottom-skill-dock="true"]')).not.toBeNull();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(document.querySelector('[data-dnd-hero-sheet="true"]')).toBeNull();

      // 2. Click second enemy card (`goblin_2`) on floating enemy stage to lock target, then fire Paladin's Divine Smite tile!
      const goblin2SelectBtn = view.container.querySelector('[data-dnd-enemy-select="goblin_2"]');
      expect(goblin2SelectBtn).not.toBeNull();
      if (goblin2SelectBtn instanceof HTMLElement) {
        fireEvent.click(goblin2SelectBtn);
      }
      await waitFor(() => {
        expect(screen.getByText('Target: Goblin Cutthroat')).toBeTruthy();
      });

      const smiteBtn = view.container.querySelector('[data-dnd-action="divine-smite"]');
      expect(smiteBtn).not.toBeNull();
      if (smiteBtn instanceof HTMLElement) {
        fireEvent.click(smiteBtn);
      }
      await waitFor(() => {
        expect(promptsSubmitted).toHaveLength(1);
        expect(promptsSubmitted[0]?.text).toContain('Divine Smite');
        expect(promptsSubmitted[0]?.text).toContain('Goblin Cutthroat');
        expect(promptsSubmitted[0]?.text).toContain('Longsword');
      });

      // 3. Click 1-click zero-LLM Quick Potion Belt Tile on bottom skill dock -> immediate heal to 25 / 28 (+7)!
      const hotbarPotionBtn = view.container.querySelector('[data-dnd-hotbar-potion="true"]');
      expect(hotbarPotionBtn).not.toBeNull();
      if (hotbarPotionBtn instanceof HTMLElement) {
        fireEvent.click(hotbarPotionBtn);
      }
      await waitFor(() => {
        expect(localActionsSubmitted).toHaveLength(1);
        expect(screen.getByText('25 / 28')).toBeTruthy();
        expect(screen.getByText('+7')).toBeTruthy();
        expect(screen.getByText('Queued: Quaffed a healing potion, restoring 7 HP')).toBeTruthy();
      });

      // 4. Open Character Sheet modal on demand -> check Party & Quest bond, then click STR ability check (auto-closes modal!)
      const openSheetBtn = view.container.querySelector('[data-dnd-open-sheet-modal="true"]');
      expect(openSheetBtn).not.toBeNull();
      if (openSheetBtn instanceof HTMLElement) {
        fireEvent.click(openSheetBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-dnd-hero-sheet="true"]')).not.toBeNull();
      });

      const partyTab = screen.getByRole('tab', { name: /Party & Quest/i });
      fireEvent.mouseDown(partyTab);
      fireEvent.click(partyTab);
      await waitFor(() => {
        expect(screen.getAllByText('Elven Oath').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('28 / 100')).toBeTruthy();
      });

      const strTile = document.querySelector('[data-dnd-ability="str"]');
      expect(strTile).not.toBeNull();
      if (strTile instanceof HTMLElement) {
        fireEvent.click(strTile);
      }
      await waitFor(() => {
        expect(promptsSubmitted).toHaveLength(2);
        expect(promptsSubmitted[1]?.text).toContain('STR');
        expect(document.querySelector('[data-dnd-hero-sheet="true"]')).toBeNull();
      });

      // 5. Click [Free Action] tile on bottom skill dock -> pops up input modal ONLY on demand & auto-closes on submit!
      const openInputBtn = view.container.querySelector('[data-dnd-open-input-modal="true"]');
      expect(openInputBtn).not.toBeNull();
      if (openInputBtn instanceof HTMLElement) {
        fireEvent.click(openInputBtn);
      }
      const actionTextbox = await screen.findByRole('textbox');
      expect(document.querySelector('[data-dnd-input-dialog="true"]')).not.toBeNull();

      fireEvent.change(actionTextbox, {
        target: { value: 'Vault over the broken stone railing' },
      });
      fireEvent.keyDown(actionTextbox, { key: 'Enter', code: 'Enter' });

      await waitFor(() => {
        expect(promptsSubmitted).toHaveLength(3);
        expect(promptsSubmitted[2]?.text).toBe('Vault over the broken stone railing');
        expect(screen.queryByRole('textbox')).toBeNull();
      });

      view.unmount();
    } finally {
      disposeDndRenderer();
      navStore.dispose();
      disposeSlices();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});
