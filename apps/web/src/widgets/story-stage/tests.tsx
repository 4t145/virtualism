// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { parseCharacterId, type SandboxUiSurfaceDef, SessionId } from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sandboxHudEnUs from '../../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../../entities/sandbox-hud/i18n/zh-CN.ftl';
import { createTavernI18nService } from '../../shared/i18n.ts';
import type {
  StoryRenderActions,
  StoryRenderData,
  StoryStageParts,
} from '../../shared/story-ui.ts';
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
});
