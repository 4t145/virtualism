// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { parseCharacterId, type SandboxUiSurfaceDef, SessionId } from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import sandboxHudEnUs from '../../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../../entities/sandbox-hud/i18n/zh-CN.ftl';
import { createTavernI18nService } from '../../shared/i18n.ts';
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
      html: '<main id="vn-root">Stage Canvas</main>',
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

      // 1-click escape hatch switches to Classic View with stream, composer, and return bar
      const switchClassicBtn = container.querySelector('[data-toggle-stage-classic="true"]');
      expect(switchClassicBtn).not.toBeNull();
      expect(switchClassicBtn?.textContent).toContain('Switch to Classic View');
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
      expect(returnStageBtn?.textContent).toContain('Return to Custom Stage');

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

      expect(
        container
          .querySelector('[data-default-story-renderer="true"]')
          ?.getAttribute('data-story-stage-mode'),
      ).toBe('sidebar');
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
      html: '<main id="custom">Custom Full-Bleed UI</main>',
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

      // 2. Top 48px header hosts 1-click Switch to Classic View button
      const header = container.querySelector('header');
      const classicBtn = header?.querySelector('[data-toggle-stage-classic="true"]');
      expect(classicBtn).not.toBeNull();
      if (classicBtn instanceof HTMLElement) {
        fireEvent.click(classicBtn);
      }

      expect(container.querySelector('[data-test-stream="true"]')).not.toBeNull();
      expect(container.querySelector('[data-test-composer="true"]')).not.toBeNull();
      expect(container.querySelector('iframe')).toBeNull();
      // Controlled by StoryStageWidget header -> no duplicate return bar inside DefaultStoryRenderer
      expect(container.querySelector('[data-story-stage-return-bar="true"]')).toBeNull();
      expect(header?.querySelector('[data-return-custom-stage="true"]')).not.toBeNull();

      // 3. Top 48px header allows switching to the matching plugin renderer on demand
      const pluginBtn = header?.querySelector('[data-toggle-plugin-renderer="true"]');
      expect(pluginBtn).not.toBeNull();
      if (pluginBtn instanceof HTMLElement) {
        fireEvent.click(pluginBtn);
      }
      expect(stageSection?.getAttribute('data-story-renderer-id')).toBe('plugin:custom-tabletop');
      expect(container.querySelector('[data-plugin-tabletop-stage="true"]')).not.toBeNull();

      // 4. Clicking Return to Custom Stage restores full-bleed custom stage immediately
      const returnBtn = header?.querySelector('[data-return-custom-stage="true"]');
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
});
