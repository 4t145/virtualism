// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  formatCasAssetUri,
  formatWorkspaceAssetUri,
  type ImageGenGenerateInput,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  parseWorkspaceRelPath,
  type SandboxUiSurfaceDef,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import narrativeTurnEnUs from '../../entities/narrative-turn/i18n/en-US.ftl';
import narrativeTurnZhCn from '../../entities/narrative-turn/i18n/zh-CN.ftl';
import sandboxHudEnUs from '../../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../../entities/sandbox-hud/i18n/zh-CN.ftl';
import { createTavernI18nService, formatFluentMessage } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import {
  createTavernStoryUIService,
  DEFAULT_STORY_RENDERER_ID,
  type StoryRenderActions,
  type StoryRenderData,
  type StoryStageParts,
} from '../../shared/story-ui.ts';
import { createTavernThemeService } from '../../shared/theme.ts';
import { type TavernShellContextValue, TavernShellProvider } from '../../shared/ui.ts';
import { StoryStageWidget } from '../story-stage.tsx';
import storyStageEnUs from './i18n/en-US.ftl';
import storyStageZhCn from './i18n/zh-CN.ftl';
import {
  buildStageScopeKey,
  createInitialStageViewState,
  reduceStageViewState,
  resolveStageView,
  type StageSurfaceCapabilities,
} from './model/stage-view-state.ts';
import { DefaultStoryRenderer } from './ui/default-story-renderer.tsx';

afterEach(() => {
  cleanup();
});

function createStubActions(): StoryRenderActions {
  return {
    sendTurn: vi.fn(async () => ({ ok: true })),
    cancelTurn: vi.fn(async () => ({ ok: true })),
    submitLocalAction: vi.fn(async () => undefined),
    clearHighlights: vi.fn(),
    regenerateTurn: vi.fn(async () => undefined),
    editAndForkTurn: vi.fn(async () => undefined),
    switchBranch: vi.fn(() => undefined),
  };
}

function createStageData(
  sandboxUi: SandboxUiSurfaceDef | undefined,
  sessionRaw = 'sess-stage-1',
): StoryRenderData {
  const elenaId = parseCharacterId('elena');
  return {
    sessionId: SessionId(sessionRaw),
    mode: 'dm',
    worldTitle: 'Lantern Harbor',
    hasStateTracking: true,
    conversation: {
      turns: [
        {
          turn: 1,
          status: 'completed',
          userText: 'Look across the docks.',
          reasoning: [],
          segments: [
            {
              kind: 'narration',
              id: 'seg-1',
              markdown: 'Fog rolls across the quay.',
              closed: true,
            },
          ],
          roomEntries: [],
          toolCalls: [],
        },
      ],
      isStreaming: false,
      streamError: null,
      dramaXmlEnabled: true,
      generatedImages: {},
    },
    characters: {
      [elenaId]: {
        id: elenaId,
        version: '1.0.0',
        name: 'Elena',
        persona: { coreIdentity: 'Harbor guide' },
        presentation: { accentHue: 45 },
      },
    },
    worldState: {
      publicState: { hp: 20, lanternLit: true },
      recentChanges: {},
      latestTurn: 1,
      pendingSummaries: [],
      revision: 1,
    },
    hudSurfaces: [],
    a2uiSurfaces: {},
    ...(sandboxUi !== undefined ? { sandboxUi } : {}),
  };
}

describe('widgets/story-stage DefaultStoryRenderer stage & hud modes', () => {
  it('renders full-viewport stage mode with 1-click Classic View escape hatch, return-to-stage button, and session reset', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });

    const actions = createStubActions();
    const parts: StoryStageParts = {
      conversationStream: <div data-test-stream="true">Classic Stream</div>,
      composer: <div data-test-composer="true">Classic Composer</div>,
      extensionsSlot: <div data-test-extensions="true">Slot</div>,
    };

    const stageSurface: SandboxUiSurfaceDef = {
      title: 'Custom Harbor VN',
      mode: 'stage',
      html: '<main id="vn-root">Stage Canvas</main><script>window.Virtualism.onState(s => s.turns); const go = (t) => window.Virtualism.sendPrompt(t);</script>',
    };

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <DefaultStoryRenderer
            data={createStageData(stageSurface, 'sess-stage-1')}
            actions={actions}
            parts={parts}
          />
        </LocalizationProvider>,
      );

      // Full-viewport stage mode takes over the viewport; classic stream & composer are hidden
      expect(
        container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('stage');
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).toBeNull();
      expect(
        container
          .querySelector('[data-sandbox-ui-frame="true"]')
          ?.getAttribute('data-sandbox-layout-mode'),
      ).toBe('stage');
      expect(container.querySelector('[data-test-stream="true"]')).toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).toBeNull();
      // Cordis extensionsSlot remains mounted inside hidden wrapper
      expect(container.querySelector('[data-test-extensions="true"]')).not.toBeNull();

      // Verify turns, isStreaming, and worldTitle are forwarded to the stage iframe on load
      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframe);
      }
      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          worldTitle: 'Lantern Harbor',
          isStreaming: false,
          turns: [
            expect.objectContaining({
              turn: 1,
              status: 'completed',
              userText: 'Look across the docks.',
            }),
          ],
        }),
        '*',
      );

      // Verify full-parity cancelTurn & regenerateTurn bridge messages route cleanly to story actions
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:cancel-turn' },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:regenerate-turn', turn: 1 },
        }),
      );
      expect(actions.cancelTurn).toHaveBeenCalledTimes(1);
      expect(actions.regenerateTurn).toHaveBeenCalledWith(1);

      // 1-click escape hatch switches to Classic View with stream, composer, and return bar
      const switchClassicBtn = container.querySelector('[data-toggle-stage-classic="true"]');
      expect(switchClassicBtn).not.toBeNull();
      expect(switchClassicBtn?.textContent).toContain('Standard Chat View');
      if (switchClassicBtn instanceof HTMLElement) {
        fireEvent.click(switchClassicBtn);
      }

      expect(
        container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('classic');
      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();
      expect(container.querySelector('[data-sandbox-ui-frame="true"]')).toBeNull();

      const returnStageBtn = container.querySelector('[data-return-custom-stage="true"]');
      expect(returnStageBtn).not.toBeNull();
      expect(returnStageBtn?.textContent).toContain('Return to Custom UI');

      // Clicking Return to Custom Stage restores full-viewport stage mode
      if (returnStageBtn instanceof HTMLElement) {
        fireEvent.click(returnStageBtn);
      }
      expect(
        container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('stage');

      // Switching back to classic then changing sessionId resets override back to stage mode
      const switchAgain = container.querySelector('[data-toggle-stage-classic="true"]');
      if (switchAgain instanceof HTMLElement) {
        fireEvent.click(switchAgain);
      }
      expect(
        container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('classic');

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <DefaultStoryRenderer
            data={createStageData(stageSurface, 'sess-stage-2')}
            actions={actions}
            parts={parts}
          />
        </LocalizationProvider>,
      );

      expect(
        container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('stage');
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
    }
  });

  it('keeps inline HUD mode alongside classic conversation stream and still forwards turns and worldTitle', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });

    const actions = createStubActions();
    const parts: StoryStageParts = {
      conversationStream: <div data-test-stream="true">Classic Stream</div>,
      composer: <div data-test-composer="true">Classic Composer</div>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <DefaultStoryRenderer
            data={createStageData({
              title: 'Inline Status HUD',
              mode: 'hud',
              heightPx: 220,
              html: '<div id="hud">HUD</div>',
            })}
            actions={actions}
            parts={parts}
          />
        </LocalizationProvider>,
      );

      expect(
        container
          .querySelector('[data-sandbox-ui-frame="true"]')
          ?.getAttribute('data-sandbox-layout-mode'),
      ).toBe('hud');
      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();
      expect(container.querySelector('[data-toggle-stage-classic="true"]')).toBeNull();

      const iframe = container.querySelector('iframe');
      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframe);
      }
      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          worldTitle: 'Lantern Harbor',
          isStreaming: false,
          turns: [expect.objectContaining({ turn: 1 })],
        }),
        '*',
      );
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
    }
  });

  it('renders mode="sidebar" side-by-side split stage alongside native conversation stream and composer', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });

    const actions = createStubActions();
    const parts: StoryStageParts = {
      conversationStream: <div data-test-stream="true">Native Stream</div>,
      composer: <div data-test-composer="true">Native Composer</div>,
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <DefaultStoryRenderer
            data={createStageData({
              title: 'Companion Phone',
              mode: 'sidebar',
              heightPx: 200,
              html: '<aside id="phone">Messages</aside>',
            })}
            actions={actions}
            parts={parts}
          />
        </LocalizationProvider>,
      );

      const rootRenderer = container.querySelector('[data-default-story-renderer="true"]');
      expect(rootRenderer?.getAttribute('data-story-stage-mode')).toBe('sidebar');
      expect(rootRenderer?.className).toContain('md:flex-row');
      expect(container.querySelector('[data-story-sidebar-pane="true"]')).not.toBeNull();
      expect(container.querySelector('[data-story-narrative-pane="true"]')).not.toBeNull();
      expect(
        container
          .querySelector('[data-sandbox-ui-frame="true"]')
          ?.getAttribute('data-sandbox-layout-mode'),
      ).toBe('sidebar');
      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe?.style.height).toBe('');

      // Collapsing & re-expanding sidebar keeps narrative stream & composer uninterrupted
      const collapseSidebarBtn = container.querySelector(
        '[data-toggle-story-sidebar="true"]',
      ) as HTMLElement | null;
      expect(collapseSidebarBtn).not.toBeNull();
      if (collapseSidebarBtn !== null) {
        fireEvent.click(collapseSidebarBtn);
      }
      expect(container.querySelector('[data-story-sidebar-collapsed="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();

      const expandSidebarBtn = container.querySelector(
        '[data-toggle-story-sidebar="true"]',
      ) as HTMLElement | null;
      if (expandSidebarBtn !== null) {
        fireEvent.click(expandSidebarBtn);
      }
      expect(container.querySelector('[data-story-sidebar-pane="true"]')).not.toBeNull();
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
    }
  });

  it('preserves native main dialogue box automatically when mode="stage" HTML omits turns/sendPrompt, with hide/restore controls', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });

    const actions = createStubActions();
    const parts: StoryStageParts = {
      conversationStream: <div data-test-stream="true">Native Main Stream</div>,
      composer: <div data-test-composer="true">Native Main Composer</div>,
    };

    const incompleteStageSurface: SandboxUiSurfaceDef = {
      title: 'Phone Widget Only',
      mode: 'stage',
      html: '<aside id="phone-only">Stats and Phone Widget</aside>',
    };

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <DefaultStoryRenderer
            data={createStageData(incompleteStageSurface, 'sess-fallback-1')}
            actions={actions}
            parts={parts}
          />
        </LocalizationProvider>,
      );

      // Native main dialogue column is automatically preserved alongside the custom stage frame
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).not.toBeNull();
      expect(container.querySelector('[data-stage-fallback-banner="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();
      expect(container.querySelector('iframe')).not.toBeNull();

      // Creator can hide the fallback column temporarily and restore it via floating pill
      const hideBtn = container.querySelector('[data-hide-stage-fallback-chat="true"]');
      expect(hideBtn).not.toBeNull();
      if (hideBtn instanceof HTMLElement) {
        fireEvent.click(hideBtn);
      }
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).toBeNull();

      const restoreBtn = container.querySelector('[data-restore-stage-fallback-chat="true"]');
      expect(restoreBtn).not.toBeNull();
      if (restoreBtn instanceof HTMLElement) {
        fireEvent.click(restoreBtn);
      }
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();

      // Upgrading HTML to integrate turns + sendPrompt transitions cleanly to 100% full-bleed stage
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <DefaultStoryRenderer
            data={createStageData(
              {
                title: 'Upgraded Full Stage',
                mode: 'stage',
                html: '<main><script>window.Virtualism.onState(s => s.turns); window.Virtualism.sendPrompt("hi");</script></main>',
              },
              'sess-fallback-1',
            )}
            actions={actions}
            parts={parts}
          />
        </LocalizationProvider>,
      );
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).toBeNull();
      expect(container.querySelector('[data-restore-stage-fallback-chat="true"]')).toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).toBeNull();
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
    }
  });

  it('StoryStageWidget prioritizes project sandboxUi (mode="stage", full-bleed hideChrome) over a matching plugin renderer with 1-click header switching', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();

    const disposePlugin = storyUI.registerRenderer({
      id: 'plugin:custom-tabletop',
      label: 'Tabletop Plugin',
      match: () => true,
      component: () => <div data-plugin-tabletop-stage="true">Plugin Tabletop Stage</div>,
    });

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

    const actions = createStubActions();
    const parts = {
      conversationStream: <div data-test-stream="true">Classic Stream</div>,
      composer: <div data-test-composer="true">Classic Composer</div>,
    };

    const stageSurface: SandboxUiSurfaceDef = {
      title: 'Agent Custom Stage',
      mode: 'stage',
      html: '<main id="custom">Custom Full-Bleed UI</main><script>window.Virtualism.onState(s => s.turns); window.Virtualism.sendPrompt("go");</script>',
    };

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={createStageData(stageSurface, 'sess-priority-1')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Project `sandboxUi` wins over the matching plugin renderer in default auto mode
      const stageSection = container.querySelector('[data-story-stage="true"]');
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
      expect(container.querySelector('[data-plugin-tabletop-stage="true"]')).toBeNull();
      expect(
        container
          .querySelector('[data-sandbox-ui-frame="true"]')
          ?.getAttribute('data-sandbox-chrome-hidden'),
      ).toBe('true');
      // Full-bleed edge-to-edge iframe with zero redundant inner chrome bar
      expect(container.querySelector('[data-sandbox-ui-header="true"]')).toBeNull();
      expect(container.querySelector('iframe')).not.toBeNull();

      // 1b. Immersive Fullscreen hides the 48px header and exposes ONLY the fixed-geometry exit pill
      const header = container.querySelector('header');
      const immersiveBtn = header?.querySelector('[data-toggle-immersive-stage="true"]');
      expect(immersiveBtn).not.toBeNull();
      if (immersiveBtn instanceof HTMLElement) {
        fireEvent.click(immersiveBtn);
      }

      expect(stageSection?.getAttribute('data-story-immersive')).toBe('true');
      expect(container.querySelector('header')).toBeNull();
      const floatingBar = container.querySelector('[data-immersive-floating-bar="true"]');
      expect(floatingBar).not.toBeNull();
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(1);
      expect(floatingBar?.querySelector('[data-toggle-stage-classic="true"]')).toBeNull();
      expect(floatingBar?.querySelector('[data-immersive-move-corner="true"]')).toBeNull();

      const exitImmersiveBtn = floatingBar?.querySelector('[data-exit-immersive-stage="true"]');
      expect(exitImmersiveBtn).not.toBeNull();
      if (exitImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(exitImmersiveBtn);
      }
      expect(stageSection?.getAttribute('data-story-immersive')).toBe('false');
      expect(container.querySelector('header')).not.toBeNull();
      // Exiting immersive strictly preserves the non-native project stage (never falls back to classic)
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
      expect(container.querySelector('iframe')).not.toBeNull();
      expect(container.querySelector('[data-test-stream="true"]')).toBeNull();

      // 2. Top 48px header hosts 1-click Switch to Classic View button
      const restoredHeader = container.querySelector('header');
      const classicBtn = restoredHeader?.querySelector('[data-toggle-stage-classic="true"]');
      expect(classicBtn).not.toBeNull();
      if (classicBtn instanceof HTMLElement) {
        fireEvent.click(classicBtn);
      }

      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();
      expect(container.querySelector('iframe')).toBeNull();
      // Controlled by StoryStageWidget header -> no duplicate return bar inside DefaultStoryRenderer
      expect(container.querySelector('[data-story-stage-return-bar="true"]')).toBeNull();
      expect(restoredHeader?.querySelector('[data-return-custom-stage="true"]')).not.toBeNull();

      // 3. Top 48px header allows switching to the matching plugin renderer on demand
      const pluginBtn = restoredHeader?.querySelector('[data-toggle-plugin-renderer="true"]');
      expect(pluginBtn).not.toBeNull();
      if (pluginBtn instanceof HTMLElement) {
        fireEvent.click(pluginBtn);
      }
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-tabletop');
      expect(container.querySelector('[data-plugin-tabletop-stage="true"]')).not.toBeNull();

      // 4. Clicking Return to Custom Stage restores full-bleed custom stage immediately
      const returnBtn = restoredHeader?.querySelector('[data-return-custom-stage="true"]');
      expect(returnBtn).not.toBeNull();
      if (returnBtn instanceof HTMLElement) {
        fireEvent.click(returnBtn);
      }
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
      expect(container.querySelector('[data-plugin-tabletop-stage="true"]')).toBeNull();
      expect(
        container
          .querySelector('[data-sandbox-ui-frame="true"]')
          ?.getAttribute('data-sandbox-chrome-hidden'),
      ).toBe('true');
    } finally {
      disposePlugin();
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('keeps pure zero-character standard sessions domain-neutral (no 1v1 Companion or 0 Tools copy in StoryStageWidget, and Assistant label in narrative-turn)', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
    const disposeNarrative = i18nCtrl.service.registerResources({
      namespace: 'entities.narrative-turn',
      resources: { 'en-US': narrativeTurnEnUs, 'zh-CN': narrativeTurnZhCn },
    });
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

    const pureServiceData: StoryRenderData = {
      sessionId: SessionId('sess-pure-service-1'),
      mode: 'dm',
      hasStateTracking: false,
      conversation: {
        turns: [],
        isStreaming: false,
        streamError: null,
        dramaXmlEnabled: false,
        generatedImages: {},
      },
      characters: {},
      worldState: {
        publicState: {},
        recentChanges: {},
        latestTurn: 0,
        pendingSummaries: [],
        revision: 0,
      },
      hudSurfaces: [],
      a2uiSurfaces: {},
    };

    try {
      // zh-CN check
      const zhL10n = i18nCtrl.service.getSnapshot().l10n;
      const { container, rerender } = render(
        <LocalizationProvider l10n={zhL10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              activeToolCount={0}
              data={pureServiceData}
              actions={createStubActions()}
              parts={{
                conversationStream: <div data-test-stream="true" />,
                composer: <div data-test-composer="true" />,
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const zhHeaderText = container.querySelector('header')?.textContent ?? '';
      expect(zhHeaderText).toContain('Virtualism');
      expect(zhHeaderText).not.toContain('酒馆');
      expect(zhHeaderText).not.toContain('1v1');
      expect(zhHeaderText).not.toContain('陪伴');
      expect(zhHeaderText).not.toContain('0 工具');
      expect(formatFluentMessage(zhL10n, 'narrative-role-companion')).toBe('助手');

      // en-US check
      i18nCtrl.service.setLocale('en-US');
      const enL10n = i18nCtrl.service.getSnapshot().l10n;
      rerender(
        <LocalizationProvider l10n={enL10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              activeToolCount={0}
              data={pureServiceData}
              actions={createStubActions()}
              parts={{
                conversationStream: <div data-test-stream="true" />,
                composer: <div data-test-composer="true" />,
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const enHeaderText = container.querySelector('header')?.textContent ?? '';
      expect(enHeaderText).toContain('Virtualism');
      expect(enHeaderText).not.toContain('Tavern');
      expect(enHeaderText).not.toContain('Companion');
      expect(enHeaderText).not.toContain('0 Tools');
      expect(formatFluentMessage(enL10n, 'narrative-role-companion')).toBe('Assistant');
    } finally {
      disposeNarrative();
      disposeStage();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders leadingControls on far left of header, collapses fallback narrative pane in immersive fullscreen, exposes a fixed-geometry single-purpose exit pill, syncs shell immersiveFullscreen, and exits via parent or iframe Escape', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();
    const immersiveEvents: boolean[] = [];
    const shellImmersiveEvents: boolean[] = [];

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
      setImmersiveFullscreen: (active) => {
        shellImmersiveEvents.push(active);
      },
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    const incompleteStageSurface: SandboxUiSurfaceDef = {
      title: 'WIP Stage HUD',
      mode: 'stage',
      html: '<main id="wip-stage">Canvas without turns bridge</main>',
    };

    try {
      const { container, unmount } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={createStageData(incompleteStageSurface, 'sess-immersive-1')}
              actions={createStubActions()}
              onImmersiveChange={(active) => {
                immersiveEvents.push(active);
              }}
              leadingControls={
                <button type="button" data-toggle-chat-sessions="true">
                  Sessions
                </button>
              }
              modelControls={<div data-test-model-controls="true">Model Bar</div>}
              parts={{
                conversationStream: <div data-test-stream="true">Fallback Stream</div>,
                composer: <div data-test-composer="true">Fallback Composer</div>,
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. leadingControls sits inside the far-left header cluster immediately before <h2>
      const header = container.querySelector('header');
      expect(header).not.toBeNull();
      const leftCluster = header?.firstElementChild;
      const sessionsToggle = leftCluster?.querySelector('[data-toggle-chat-sessions="true"]');
      const titleEl = leftCluster?.querySelector('h2');
      expect(sessionsToggle).not.toBeNull();
      expect(titleEl).not.toBeNull();
      if (sessionsToggle instanceof Element && titleEl instanceof Element) {
        expect(
          Boolean(
            sessionsToggle.compareDocumentPosition(titleEl) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        ).toBe(true);
      }
      expect(header?.querySelector('[data-test-model-controls="true"]')).not.toBeNull();

      // 2. Right-hand fallback dialogue column is visible before immersive mode
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).not.toBeNull();

      // 3. Enter Immersive Fullscreen -> notifies parent & shell, collapses fallback right pane, renders visible corner exit pill
      const enterImmersiveBtn = header?.querySelector('[data-toggle-immersive-stage="true"]');
      expect(enterImmersiveBtn).not.toBeNull();
      if (enterImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(enterImmersiveBtn);
      }

      expect(immersiveEvents.at(-1)).toBe(true);
      expect(shellImmersiveEvents.at(-1)).toBe(true);
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).toBeNull();
      expect(container.querySelector('[data-restore-stage-fallback-chat="true"]')).toBeNull();

      const floatingBar = container.querySelector('[data-immersive-floating-bar="true"]');
      expect(floatingBar).not.toBeNull();
      expect(floatingBar?.className).toContain('top-3');
      expect(floatingBar?.className).toContain('right-3');
      expect(floatingBar?.className).not.toContain('group');
      expect(floatingBar?.className).not.toContain('-translate-y-[calc(100%-6px)]');
      expect(floatingBar?.querySelector('[data-immersive-pull-tab="true"]')).toBeNull();
      expect(floatingBar?.querySelector('[data-immersive-move-corner="true"]')).toBeNull();
      expect(floatingBar?.querySelector('[data-toggle-stage-classic="true"]')).toBeNull();
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(1);

      // Exit button keeps fixed geometry on hover (opacity-only transition, zero width/padding shifts)
      const exitBtn = floatingBar?.querySelector('[data-exit-immersive-stage="true"]');
      expect(exitBtn).not.toBeNull();
      expect(exitBtn?.className).toContain('transition-opacity');
      expect(exitBtn?.className).not.toContain('group-hover:max-w-');
      expect(exitBtn?.className).not.toContain('group-hover:px-');
      expect(exitBtn?.className).not.toContain('transition-all');
      expect(exitBtn?.querySelector('span')?.className ?? '').not.toContain('max-w-0');

      // 4. Escape forwarded from inside focused custom HTML iframe exits immersive mode cleanly
      const stageIframe = container.querySelector('iframe');
      expect(stageIframe).not.toBeNull();
      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (stageIframe !== null) {
        Object.defineProperty(stageIframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
      }
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: fakeIframeWindow,
            data: { type: 'virtualism:escape' },
          }),
        );
      });
      expect(immersiveEvents.at(-1)).toBe(false);
      expect(shellImmersiveEvents.at(-1)).toBe(false);
      expect(container.querySelector('header')).not.toBeNull();
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).not.toBeNull();

      // 5. Re-enter and verify parent window Escape exits cleanly
      const reEnterBtn1 = container.querySelector('[data-toggle-immersive-stage="true"]');
      if (reEnterBtn1 instanceof HTMLElement) {
        fireEvent.click(reEnterBtn1);
      }
      expect(immersiveEvents.at(-1)).toBe(true);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(immersiveEvents.at(-1)).toBe(false);
      expect(shellImmersiveEvents.at(-1)).toBe(false);
      expect(container.querySelector('header')).not.toBeNull();

      // 6. Unmount while immersive resets BOTH parent callback and shell immersiveFullscreen to false cleanly
      const reEnterBtn = container.querySelector('[data-toggle-immersive-stage="true"]');
      if (reEnterBtn instanceof HTMLElement) {
        fireEvent.click(reEnterBtn);
      }
      expect(immersiveEvents.at(-1)).toBe(true);
      expect(shellImmersiveEvents.at(-1)).toBe(true);
      unmount();
      expect(immersiveEvents.at(-1)).toBe(false);
      expect(shellImmersiveEvents.at(-1)).toBe(false);
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('allows entering/exiting immersive fullscreen repeatedly and switching to Classic and back for custom plugin stage renderers without sandboxUi', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();
    const shellImmersiveEvents: boolean[] = [];

    const disposePlugin = storyUI.registerRenderer({
      id: 'plugin:custom-crpg',
      label: 'Custom CRPG',
      match: () => true,
      component: () => <div data-plugin-crpg-stage="true">CRPG Stage</div>,
    });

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
      setImmersiveFullscreen: (active) => {
        shellImmersiveEvents.push(active);
      },
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={createStageData(undefined, 'sess-plugin-immersive-1')}
              actions={createStubActions()}
              parts={{
                conversationStream: <div data-test-stream="true" />,
                composer: <div data-test-composer="true" />,
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const stageSection = container.querySelector('[data-story-stage="true"]');
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-crpg');
      expect(container.querySelector('[data-plugin-crpg-stage="true"]')).not.toBeNull();

      // Repeated enter -> exit -> enter -> exit cycles preserve the plugin surface and NEVER fall back to classic
      for (let cycle = 0; cycle < 2; cycle += 1) {
        const enterBtn = container.querySelector('[data-toggle-immersive-stage="true"]');
        expect(enterBtn).not.toBeNull();
        if (enterBtn instanceof HTMLElement) {
          fireEvent.click(enterBtn);
        }

        expect(shellImmersiveEvents.at(-1)).toBe(true);
        expect(container.querySelector('header')).toBeNull();
        const floatingBar = container.querySelector('[data-immersive-floating-bar="true"]');
        expect(floatingBar).not.toBeNull();
        expect(floatingBar?.querySelectorAll('button')).toHaveLength(1);
        expect(floatingBar?.querySelector('[data-toggle-stage-classic="true"]')).toBeNull();
        expect(floatingBar?.querySelector('[data-immersive-move-corner="true"]')).toBeNull();

        const exitBtn = floatingBar?.querySelector('[data-exit-immersive-stage="true"]');
        expect(exitBtn).not.toBeNull();
        if (exitBtn instanceof HTMLElement) {
          fireEvent.click(exitBtn);
        }
        expect(shellImmersiveEvents.at(-1)).toBe(false);
        expect(container.querySelector('header')).not.toBeNull();
        expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-crpg');
        expect(container.querySelector('[data-plugin-crpg-stage="true"]')).not.toBeNull();
        expect(container.querySelector('[data-test-stream="true"]')).toBeNull();
      }

      // Plugin renderer can switch to Classic Narrative view in workspace header and return to plugin cleanly
      const switchClassicBtn = container.querySelector('[data-toggle-stage-classic="true"]');
      expect(switchClassicBtn).not.toBeNull();
      if (switchClassicBtn instanceof HTMLElement) {
        fireEvent.click(switchClassicBtn);
      }
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);
      expect(container.querySelector('[data-plugin-crpg-stage="true"]')).toBeNull();
      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-toggle-immersive-stage="true"]')).toBeNull();

      const returnPluginBtn = container.querySelector('[data-toggle-plugin-renderer="true"]');
      expect(returnPluginBtn).not.toBeNull();
      if (returnPluginBtn instanceof HTMLElement) {
        fireEvent.click(returnPluginBtn);
      }
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-crpg');
      expect(container.querySelector('[data-plugin-crpg-stage="true"]')).not.toBeNull();

      // Switching back to classic, changing to session B, then returning to session A synchronously resets to plugin
      const switchClassicAgain = container.querySelector('[data-toggle-stage-classic="true"]');
      if (switchClassicAgain instanceof HTMLElement) {
        fireEvent.click(switchClassicAgain);
      }
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe(DEFAULT_STORY_RENDERER_ID);

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={createStageData(undefined, 'sess-plugin-immersive-2')}
              actions={createStubActions()}
              parts={{
                conversationStream: <div data-test-stream="true" />,
                composer: <div data-test-composer="true" />,
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-crpg');

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={createStageData(undefined, 'sess-plugin-immersive-1')}
              actions={createStubActions()}
              parts={{
                conversationStream: <div data-test-stream="true" />,
                composer: <div data-test-composer="true" />,
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-crpg');
    } finally {
      disposePlugin();
      disposeStage();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});

function extractFtlKeysAndAttributes(ftlSource: string): readonly string[] {
  const keys: string[] = [];
  let currentMessageId: string | null = null;
  for (const line of ftlSource.split('\n')) {
    const msgMatch = /^([a-z][a-z0-9-]*)\s*=/.exec(line);
    if (msgMatch?.[1] !== undefined) {
      currentMessageId = msgMatch[1];
      keys.push(currentMessageId);
      continue;
    }
    const attrMatch = /^\s+\.([a-z][a-z0-9-]*)\s*=/.exec(line);
    if (attrMatch?.[1] !== undefined && currentMessageId !== null) {
      keys.push(`${currentMessageId}.${attrMatch[1]}`);
    }
  }
  return keys.sort();
}

describe('widgets/story-stage orthogonal state machine & i18n parity', () => {
  it('maintains 100% Fluent message and attribute key parity between zh-CN.ftl and en-US.ftl', () => {
    expect(extractFtlKeysAndAttributes(storyStageZhCn)).toEqual(
      extractFtlKeysAndAttributes(storyStageEnUs),
    );
    expect(extractFtlKeysAndAttributes(storyStageEnUs)).not.toContain(
      'story-stage-immersive-move-corner',
    );
  });

  it('strictly preserves non-native surfaces across repeated ENTER_IMMERSIVE -> EXIT_IMMERSIVE cycles', () => {
    const projectStageCaps: StageSurfaceCapabilities = {
      scopeKey: buildStageScopeKey({ sessionId: 's-1', sandboxUiMode: 'stage' }),
      sandboxUiMode: 'stage',
      hasPluginRenderer: false,
    };
    let projectState = createInitialStageViewState(projectStageCaps.scopeKey);
    for (let i = 0; i < 3; i += 1) {
      projectState = reduceStageViewState(
        projectState,
        { type: 'ENTER_IMMERSIVE' },
        projectStageCaps,
      );
      const inImmersive = resolveStageView(projectState, projectStageCaps);
      expect(inImmersive.chrome).toBe('immersive');
      expect(inImmersive.activeSurface).toEqual({ kind: 'project-stage' });

      projectState = reduceStageViewState(
        projectState,
        { type: 'EXIT_IMMERSIVE' },
        projectStageCaps,
      );
      const afterExit = resolveStageView(projectState, projectStageCaps);
      expect(afterExit.chrome).toBe('workspace');
      expect(afterExit.activeSurface).toEqual({ kind: 'project-stage' });
    }

    // Explicit `project` preference is also strictly preserved across enter/exit immersive
    projectState = reduceStageViewState(
      projectState,
      { type: 'SELECT_SURFACE', surface: 'classic' },
      projectStageCaps,
    );
    expect(resolveStageView(projectState, projectStageCaps).activeSurface).toEqual({
      kind: 'classic',
    });
    projectState = reduceStageViewState(
      projectState,
      { type: 'SELECT_SURFACE', surface: 'project' },
      projectStageCaps,
    );
    projectState = reduceStageViewState(
      projectState,
      { type: 'ENTER_IMMERSIVE' },
      projectStageCaps,
    );
    projectState = reduceStageViewState(projectState, { type: 'EXIT_IMMERSIVE' }, projectStageCaps);
    expect(projectState.preferredSurface).toBe('project');
    expect(resolveStageView(projectState, projectStageCaps).activeSurface).toEqual({
      kind: 'project-stage',
    });

    // Plugin surface (both plugin-only and dual project+plugin) strictly preserves `plugin` across enter/exit
    const dualCaps: StageSurfaceCapabilities = {
      scopeKey: buildStageScopeKey({
        sessionId: 's-2',
        sandboxUiMode: 'stage',
        pluginRendererId: 'plugin:crpg',
      }),
      sandboxUiMode: 'stage',
      hasPluginRenderer: true,
    };
    let pluginState = createInitialStageViewState(dualCaps.scopeKey);
    pluginState = reduceStageViewState(
      pluginState,
      { type: 'SELECT_SURFACE', surface: 'plugin' },
      dualCaps,
    );
    for (let i = 0; i < 3; i += 1) {
      pluginState = reduceStageViewState(pluginState, { type: 'ENTER_IMMERSIVE' }, dualCaps);
      expect(resolveStageView(pluginState, dualCaps).chrome).toBe('immersive');
      expect(resolveStageView(pluginState, dualCaps).activeSurface).toEqual({ kind: 'plugin' });

      pluginState = reduceStageViewState(pluginState, { type: 'EXIT_IMMERSIVE' }, dualCaps);
      const exited = resolveStageView(pluginState, dualCaps);
      expect(exited.chrome).toBe('workspace');
      expect(exited.activeSurface).toEqual({ kind: 'plugin' });
      expect(pluginState.preferredSurface).toBe('plugin');
    }
  });

  it('rejects ENTER_IMMERSIVE on classic and project-companion surfaces and resolves fallback surfaces cleanly', () => {
    const classicCaps: StageSurfaceCapabilities = {
      scopeKey: buildStageScopeKey({ sessionId: 's-classic' }),
      hasPluginRenderer: false,
    };
    const classicState = createInitialStageViewState(classicCaps.scopeKey);
    expect(
      resolveStageView(
        reduceStageViewState(classicState, { type: 'ENTER_IMMERSIVE' }, classicCaps),
        classicCaps,
      ),
    ).toMatchObject({
      activeSurface: { kind: 'classic' },
      chrome: 'workspace',
      canEnterImmersive: false,
    });

    const sidebarCaps: StageSurfaceCapabilities = {
      scopeKey: buildStageScopeKey({ sessionId: 's-sidebar', sandboxUiMode: 'sidebar' }),
      sandboxUiMode: 'sidebar',
      hasPluginRenderer: false,
    };
    const sidebarState = createInitialStageViewState(sidebarCaps.scopeKey);
    expect(
      resolveStageView(
        reduceStageViewState(sidebarState, { type: 'ENTER_IMMERSIVE' }, sidebarCaps),
        sidebarCaps,
      ),
    ).toMatchObject({
      activeSurface: { kind: 'project-companion', mode: 'sidebar' },
      chrome: 'workspace',
      canEnterImmersive: false,
    });

    // Requesting unavailable `plugin` falls back cleanly to auto resolution (`project-companion`)
    const unavailablePluginState = reduceStageViewState(
      sidebarState,
      { type: 'SELECT_SURFACE', surface: 'plugin' },
      sidebarCaps,
    );
    expect(resolveStageView(unavailablePluginState, sidebarCaps).activeSurface).toEqual({
      kind: 'project-companion',
      mode: 'sidebar',
    });
  });

  it('synchronously resets chrome and surface preference when scopeKey changes', () => {
    const capsA: StageSurfaceCapabilities = {
      scopeKey: buildStageScopeKey({
        sessionId: 'sess-a',
        sandboxUiMode: 'stage',
        pluginRendererId: 'plugin:crpg',
      }),
      sandboxUiMode: 'stage',
      hasPluginRenderer: true,
    };
    const capsB: StageSurfaceCapabilities = {
      scopeKey: buildStageScopeKey({
        sessionId: 'sess-b',
        sandboxUiMode: 'stage',
        pluginRendererId: 'plugin:crpg',
      }),
      sandboxUiMode: 'stage',
      hasPluginRenderer: true,
    };

    let stateA = createInitialStageViewState(capsA.scopeKey);
    stateA = reduceStageViewState(stateA, { type: 'SELECT_SURFACE', surface: 'plugin' }, capsA);
    stateA = reduceStageViewState(stateA, { type: 'ENTER_IMMERSIVE' }, capsA);
    expect(resolveStageView(stateA, capsA)).toMatchObject({
      activeSurface: { kind: 'plugin' },
      chrome: 'immersive',
    });

    // Passing stateA with capsB synchronously normalizes to workspace + auto (project-stage)
    const resolvedB = resolveStageView(stateA, capsB);
    expect(resolvedB.state).toEqual({
      scopeKey: capsB.scopeKey,
      preferredSurface: 'auto',
      chrome: 'workspace',
    });
    expect(resolvedB.activeSurface).toEqual({ kind: 'project-stage' });
    expect(resolvedB.chrome).toBe('workspace');
  });

  it('wires StoryStageWidget onGenerateImage to imageGen/generate RPC when capabilities[image-gen] is enabled', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);
    const liveSession = createTavernLiveSessionBridge();

    const genSha = parseCasSha256('f'.repeat(64));
    const genUri = formatCasAssetUri(genSha);
    const rpcPayloads: ImageGenGenerateInput[] = [];

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc: createTavernRpcClient({
        call: async (_channel, endpoint, payload) => {
          if (endpoint === 'imageGen/generate') {
            const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse(payload);
            rpcPayloads.push(parsed);
            return {
              ok: true,
              value: {
                asset: {
                  sha256: genSha,
                  uri: genUri,
                  mimeType: 'image/png',
                  sizeBytes: 128,
                  label: 'Stage CG',
                  tags: ['sandbox-stage'],
                  createdAtMs: 1_700_000_000_000,
                },
                routeId: 'local-comfyui',
                protocol: 'comfyui',
                model: 'sdxl',
                aspectRatio: '16:9',
                elapsedMs: 320,
              },
            };
          }
          return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
        },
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

    const actions = createStubActions();
    const parts = {
      conversationStream: <div />,
      composer: <div />,
    };
    const stageSurface: SandboxUiSurfaceDef = {
      title: 'CG Stage',
      mode: 'stage',
      html: '<main>Stage</main><script>window.Virtualism.onState(s => s.turns); window.Virtualism.sendPrompt("hi");</script>',
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } }),
    ) as unknown as typeof fetch;

    try {
      const enabledData: StoryRenderData = {
        ...createStageData(stageSurface, 'sess-img-enabled'),
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.imageGen]: {
            stylePrompt: 'watercolor anime',
            defaultAspectRatio: '16:9',
            routeId: 'local-comfyui',
          },
        },
      };

      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget data={enabledData} actions={actions} parts={parts} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      const posted: unknown[] = [];
      const fakeWin = { postMessage: (msg: unknown) => posted.push(msg) };
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeWin });
      }

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:generate-image',
            requestId: 'stage-gen-1',
            prompt: 'Harbor lantern in rain',
          },
        }),
      );

      await waitFor(() => {
        expect(posted).toContainEqual(
          expect.objectContaining({
            type: 'virtualism:image-generated',
            requestId: 'stage-gen-1',
            ok: true,
            uri: genUri,
          }),
        );
      });

      expect(rpcPayloads).toEqual([
        {
          prompt: 'watercolor anime\n\nHarbor lantern in rain',
          aspectRatio: '16:9',
          routeId: 'local-comfyui',
          tags: ['sandbox-stage'],
        },
      ]);

      // Even when scenarioId and layerOrder identify a workspace project, StoryStageWidget
      // omits projectId so runtime stage renders stay in CAS and never write into project assets/,
      // while still forwarding project vt-asset:// referenceAssets for visual consistency.
      const projectId = parseLayerId('changan-lantern-case');
      const portraitRef = formatWorkspaceAssetUri(
        'project',
        projectId,
        parseWorkspaceRelPath('assets/portraits/pei.png'),
      );
      const scopedData: StoryRenderData = {
        ...enabledData,
        scenarioId: parseScenarioId('changan-lantern-case'),
        layerOrder: [projectId],
      };
      const scopedView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget data={scopedData} actions={actions} parts={parts} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      const scopedIframe = scopedView.container.querySelector('iframe');
      const scopedWin = { postMessage: vi.fn() };
      if (scopedIframe !== null) {
        Object.defineProperty(scopedIframe, 'contentWindow', {
          configurable: true,
          value: scopedWin,
        });
      }
      window.dispatchEvent(
        new MessageEvent('message', {
          source: scopedWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:generate-image',
            requestId: 'stage-gen-2',
            prompt: 'ChangAn market at dusk',
            referenceAssets: [portraitRef],
          },
        }),
      );
      await waitFor(() => {
        expect(rpcPayloads).toHaveLength(2);
      });
      expect(rpcPayloads[1]).toEqual({
        prompt: 'watercolor anime\n\nChangAn market at dusk',
        aspectRatio: '16:9',
        routeId: 'local-comfyui',
        referenceAssets: [portraitRef],
        tags: ['sandbox-stage'],
      });
      expect(Object.hasOwn(rpcPayloads[1] ?? {}, 'projectId')).toBe(false);

      // Verify StoryStageWidget forwards data.conversation.generatedImages in virtualism:state
      // and bridges virtualism:regenerate-image -> actions.regenerateStoryImage -> virtualism:image-regenerated
      const regenRootUri = formatCasAssetUri(parseCasSha256('1'.repeat(64)));
      const regenNextUri = formatCasAssetUri(parseCasSha256('2'.repeat(64)));
      const regenCalls: unknown[] = [];
      const regenActions: StoryRenderActions = {
        ...actions,
        regenerateStoryImage: async (input) => {
          regenCalls.push(input);
          return {
            rootUri: regenRootUri,
            uri: regenNextUri,
            turn: input.turn ?? 1,
            prompt: input.prompt,
            ...(input.negativePrompt !== undefined ? { negativePrompt: input.negativePrompt } : {}),
            aspectRatio: input.aspectRatio ?? '16:9',
            ...(input.label !== undefined ? { label: input.label } : {}),
            routeId: 'local-comfyui',
            model: 'flux-dev',
            regenCount: 1,
          };
        },
      };
      const regenData: StoryRenderData = {
        ...enabledData,
        conversation: {
          ...enabledData.conversation,
          generatedImages: {
            [regenRootUri]: {
              rootUri: regenRootUri,
              uri: regenRootUri,
              turn: 1,
              prompt: 'Lantern harbor dusk',
              aspectRatio: '16:9',
              label: 'Harbor',
              regenCount: 0,
            },
          },
        },
      };
      const regenView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget data={regenData} actions={regenActions} parts={parts} />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      const regenIframe = regenView.container.querySelector('iframe');
      const regenPosted: unknown[] = [];
      const regenWin = { postMessage: (msg: unknown) => regenPosted.push(msg) };
      if (regenIframe !== null) {
        Object.defineProperty(regenIframe, 'contentWindow', {
          configurable: true,
          value: regenWin,
        });
        fireEvent.load(regenIframe);
      }
      expect(regenPosted).toContainEqual(
        expect.objectContaining({
          type: 'virtualism:state',
          generatedImages: regenData.conversation.generatedImages,
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          source: regenWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:regenerate-image',
            requestId: 'stage-regen-1',
            targetUri: regenRootUri,
            turn: 1,
            prompt: 'Lantern harbor storm',
            negativePrompt: 'blurry',
            aspectRatio: '4:3',
          },
        }),
      );
      await waitFor(() => {
        expect(regenPosted).toContainEqual(
          expect.objectContaining({
            type: 'virtualism:image-regenerated',
            requestId: 'stage-regen-1',
            ok: true,
            rootUri: regenRootUri,
            previousUri: regenRootUri,
            uri: regenNextUri,
            prompt: 'Lantern harbor storm',
            negativePrompt: 'blurry',
            aspectRatio: '4:3',
          }),
        );
      });
      expect(regenCalls).toEqual([
        {
          targetUri: regenRootUri,
          turn: 1,
          prompt: 'Lantern harbor storm',
          negativePrompt: 'blurry',
          aspectRatio: '4:3',
        },
      ]);
      regenView.unmount();
    } finally {
      globalThis.fetch = originalFetch;
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('preserves immersive fullscreen, sidebar collapse, and fallback dismissal across sessionId branch transitions sharing continuityKey while still resetting dismissed alerts and rotating on new continuityKey', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
    const themeCtrl = createTavernThemeService();
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(DefaultStoryRenderer);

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
      activeSessionId: SessionId('sess-branch-a'),
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    const actions = createStubActions();
    const parts: StoryStageParts = {
      conversationStream: <div data-test-stream="true">Stream</div>,
      composer: <div data-test-composer="true">Composer</div>,
    };

    const incompleteStageSurface: SandboxUiSurfaceDef = {
      title: 'Dashboard Stage',
      mode: 'stage',
      html: '<main id="dash">Dashboard without narrative bridge</main>',
    };

    const makeErrorStageData = (sessionId: string, continuityKey: string): StoryRenderData => {
      const base = createStageData(incompleteStageSurface, sessionId);
      return {
        ...base,
        continuityKey,
        conversation: {
          ...base.conversation,
          streamError: 'Upstream timeout',
        },
      };
    };

    try {
      // 1. StoryStageWidget preserves immersive fullscreen across sessionId change with same continuityKey
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={makeErrorStageData('sess-branch-a', 'stage:0:sess-branch-a')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // Hide fallback narrative chat and dismiss alert on branch-a, then enter immersive
      const hideFallbackBtn = container.querySelector('[data-hide-stage-fallback-chat="true"]');
      expect(hideFallbackBtn).not.toBeNull();
      if (hideFallbackBtn instanceof HTMLElement) {
        fireEvent.click(hideFallbackBtn);
      }
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).toBeNull();

      const dismissAlertBtn = container.querySelector('[data-stage-alert-dismiss="true"]');
      expect(dismissAlertBtn).not.toBeNull();
      if (dismissAlertBtn instanceof HTMLElement) {
        fireEvent.click(dismissAlertBtn);
      }
      expect(container.querySelector('[data-story-stage-alert-banner="true"]')).toBeNull();

      const enterImmersiveBtn = container.querySelector('[data-toggle-immersive-stage="true"]');
      expect(enterImmersiveBtn).not.toBeNull();
      if (enterImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(enterImmersiveBtn);
      }
      expect(
        container.querySelector('[data-story-stage="true"]')?.getAttribute('data-story-immersive'),
      ).toBe('true');

      const iframeBefore = container.querySelector('iframe');
      expect(iframeBefore).not.toBeNull();

      // Switch to sibling branch-b with SAME continuityKey:
      // - immersive stays true, iframe DOM node stays identical
      // - dismissedAlertKey resets on new sessionId so errors on branch-b surface cleanly
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={makeErrorStageData('sess-branch-b', 'stage:0:sess-branch-a')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(container.querySelector('iframe')).toBe(iframeBefore);
      expect(
        container.querySelector('[data-story-stage="true"]')?.getAttribute('data-story-immersive'),
      ).toBe('true');
      expect(container.querySelector('[data-story-stage-alert-banner="true"]')).not.toBeNull();

      // Exit immersive -> fallback dismissal was also preserved across branch-a -> branch-b
      const exitImmersiveBtn = container.querySelector('[data-exit-immersive-stage="true"]');
      if (exitImmersiveBtn instanceof HTMLElement) {
        fireEvent.click(exitImmersiveBtn);
      }
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).toBeNull();
      expect(container.querySelector('[data-restore-stage-fallback-chat="true"]')).not.toBeNull();

      // Re-enter immersive then rotate continuityKey (unrelated session): resets BOTH immersive & fallback dismissal
      const reenterBtn = container.querySelector('[data-toggle-immersive-stage="true"]');
      if (reenterBtn instanceof HTMLElement) {
        fireEvent.click(reenterBtn);
      }
      expect(
        container.querySelector('[data-story-stage="true"]')?.getAttribute('data-story-immersive'),
      ).toBe('true');

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={makeErrorStageData('sess-unrelated', 'stage:1:sess-unrelated')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      expect(
        container.querySelector('[data-story-stage="true"]')?.getAttribute('data-story-immersive'),
      ).toBe('false');
      expect(container.querySelector('[data-stage-fallback-narrative-pane="true"]')).not.toBeNull();

      // 2. Sidebar mode preserves sidebarCollapsed across same continuityKey and resets on new continuityKey
      const sidebarSurface: SandboxUiSurfaceDef = {
        title: 'Status Sidebar',
        mode: 'sidebar',
        html: '<aside>Status</aside>',
      };
      const makeSidebarData = (sessionId: string, continuityKey: string): StoryRenderData => ({
        ...createStageData(sidebarSurface, sessionId),
        continuityKey,
      });

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={makeSidebarData('sess-side-a', 'stage:2:sess-side-a')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const collapseBtn = container.querySelector('[data-toggle-story-sidebar="true"]');
      expect(collapseBtn).not.toBeNull();
      if (collapseBtn instanceof HTMLElement) {
        fireEvent.click(collapseBtn);
      }
      expect(container.querySelector('[data-story-sidebar-collapsed="true"]')).not.toBeNull();

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={makeSidebarData('sess-side-b', 'stage:2:sess-side-a')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      expect(container.querySelector('[data-story-sidebar-collapsed="true"]')).not.toBeNull();

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={makeSidebarData('sess-side-unrelated', 'stage:3:sess-side-unrelated')}
              actions={actions}
              parts={parts}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      expect(container.querySelector('[data-story-sidebar-collapsed="true"]')).toBeNull();
      expect(container.querySelector('[data-story-sidebar-pane="true"]')).not.toBeNull();
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders immersivePromptSyncControls immediately before exit button in immersive floating bar and stays single-button when null', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeStage = i18nCtrl.service.registerResources({
      namespace: 'widgets.story-stage',
      resources: { 'en-US': storyStageEnUs, 'zh-CN': storyStageZhCn },
    });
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

    const stageSurface: SandboxUiSurfaceDef = {
      title: 'Stage Sync Slot',
      mode: 'stage',
      html: '<main>Stage</main>',
    };
    const stageData = createStageData(stageSurface, 'sess-immersive-slot-1');
    const actions = createStubActions();
    const parts = {
      conversationStream: <div data-test-stream="true" />,
      composer: <div data-test-composer="true" />,
    };

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={stageData}
              actions={actions}
              parts={parts}
              immersivePromptSyncControls={
                <button type="button" data-sync-scenario-prompt="true" data-sync-outdated="true">
                  Update Prompt
                </button>
              }
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const enterBtn = container.querySelector('[data-toggle-immersive-stage="true"]');
      expect(enterBtn).not.toBeNull();
      if (enterBtn instanceof HTMLElement) {
        fireEvent.click(enterBtn);
      }

      const floatingBar = container.querySelector('[data-immersive-floating-bar="true"]');
      expect(floatingBar).not.toBeNull();
      expect(floatingBar?.className).toContain('flex');
      expect(floatingBar?.className).toContain('items-center');
      expect(floatingBar?.className).toContain('gap-1.5');
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(2);

      const syncBtn = floatingBar?.querySelector('[data-sync-scenario-prompt="true"]');
      const exitBtn = floatingBar?.querySelector('[data-exit-immersive-stage="true"]');
      expect(syncBtn).not.toBeNull();
      expect(exitBtn).not.toBeNull();
      if (syncBtn instanceof Element && exitBtn instanceof Element) {
        expect(
          Boolean(syncBtn.compareDocumentPosition(exitBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
        ).toBe(true);
      }

      // When slot renders null (up-to-date), floating bar returns to single exit button only
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <StoryStageWidget
              data={stageData}
              actions={actions}
              parts={parts}
              immersivePromptSyncControls={null}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );
      expect(floatingBar?.querySelectorAll('button')).toHaveLength(1);
      expect(floatingBar?.querySelector('[data-sync-scenario-prompt="true"]')).toBeNull();
      expect(floatingBar?.querySelector('[data-exit-immersive-stage="true"]')).not.toBeNull();
    } finally {
      disposeStage();
      disposeHud();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });
});
