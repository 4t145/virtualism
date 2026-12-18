import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client';
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client';
import type { SessionProviderComponent } from '@deepseek-ai/dsh-client-ui-slots/client';
import { LocalizationProvider } from '@fluent/react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { TavernA2UIService } from '../shared/a2ui.ts';
import type { TavernI18nService } from '../shared/i18n.ts';
import type { TavernLiveSessionBridge } from '../shared/live-session.ts';
import type { TavernRpcClient } from '../shared/rpc-client.ts';
import type { TavernMainPanelId } from '../shared/slots.ts';
import type { TavernStoryUIService } from '../shared/story-ui.ts';
import type { TavernStudioService } from '../shared/studio-extensions.ts';
import type { TavernThemeService } from '../shared/theme.ts';
import {
  type TavernRenderSlotFn,
  type TavernShellContextValue,
  TavernShellProvider,
} from '../shared/ui.ts';
import { NavRail } from '../widgets/nav-rail.tsx';
import { createShellNavigationStore, type ShellNavigationStore } from './navigation-store.ts';

export interface TavernRootProvidersProps {
  readonly theme: TavernThemeService;
  readonly i18n: TavernI18nService;
  readonly a2ui: TavernA2UIService;
  readonly storyUI?: TavernStoryUIService;
  readonly tavernStudio?: TavernStudioService;
  readonly liveSession: TavernLiveSessionBridge;
  readonly rpc: TavernRpcClient;
  readonly remote: ClientRemote;
  readonly localeRuntime?: LocaleRuntime;
  readonly navigationStore?: ShellNavigationStore;
  readonly renderSlot: TavernRenderSlotFn;
  readonly SessionProvider: SessionProviderComponent;
  readonly initialPanel?: TavernMainPanelId;
}

export function TavernRootProviders({
  theme,
  i18n,
  a2ui,
  storyUI,
  tavernStudio,
  liveSession,
  rpc,
  remote,
  localeRuntime,
  navigationStore,
  renderSlot,
  SessionProvider,
  initialPanel = 'chat',
}: TavernRootProvidersProps) {
  const fallbackNavStore = useMemo(
    () =>
      navigationStore ??
      createShellNavigationStore({
        initialPanel,
      }),
    [navigationStore, initialPanel],
  );
  useEffect(() => {
    if (navigationStore !== undefined) {
      return undefined;
    }
    return () => {
      fallbackNavStore.dispose();
    };
  }, [navigationStore, fallbackNavStore]);

  const i18nSnap = useSyncExternalStore(i18n.subscribe, i18n.getSnapshot, i18n.getSnapshot);
  const themeSnap = useSyncExternalStore(theme.subscribe, theme.getSnapshot, theme.getSnapshot);
  const navSnap = useSyncExternalStore(
    fallbackNavStore.subscribe,
    fallbackNavStore.getSnapshot,
    fallbackNavStore.getSnapshot,
  );

  const shellValue = useMemo<TavernShellContextValue>(
    () => ({
      theme,
      i18n,
      a2ui,
      ...(storyUI !== undefined ? { storyUI } : {}),
      ...(tavernStudio !== undefined ? { tavernStudio } : {}),
      liveSession,
      rpc,
      remote,
      ...(localeRuntime !== undefined ? { localeRuntime } : {}),
      activePanel: navSnap.activePanel,
      previousWorkspacePanel: navSnap.previousWorkspacePanel,
      activeSettingsSection: navSnap.activeSettingsSection,
      setActivePanel: fallbackNavStore.setActivePanel,
      openSettings: fallbackNavStore.openSettings,
      setSettingsSection: fallbackNavStore.setSettingsSection,
      exitSettings: fallbackNavStore.exitSettings,
      activeSessionId: navSnap.activeSessionId,
      ...(navSnap.activeSessionScopeTarget !== undefined
        ? { activeSessionScopeTarget: navSnap.activeSessionScopeTarget }
        : {}),
      setActiveSessionId: fallbackNavStore.setActiveSessionId,
      immersiveFullscreen: navSnap.immersiveFullscreen,
      setImmersiveFullscreen: fallbackNavStore.setImmersiveFullscreen,
      ...(navSnap.canvasIntent !== undefined ? { canvasIntent: navSnap.canvasIntent } : {}),
      ...(navSnap.canvasLayerStack !== undefined
        ? { canvasLayerStack: navSnap.canvasLayerStack }
        : {}),
      ...(navSnap.canvasRecipeId !== undefined ? { canvasRecipeId: navSnap.canvasRecipeId } : {}),
      openCanvasNewLayer: fallbackNavStore.openCanvasNewLayer,
      openCanvasNewBlankCard: fallbackNavStore.openCanvasNewBlankCard,
      openCanvasTemplatePicker: fallbackNavStore.openCanvasTemplatePicker,
      openCanvasEditLayer: fallbackNavStore.openCanvasEditLayer,
      openCanvasPushLayer: fallbackNavStore.openCanvasPushLayer,
      openCanvasWithStack: fallbackNavStore.openCanvasWithStack,
      openCanvasWithRecipe: fallbackNavStore.openCanvasWithRecipe,
      renderSlot,
      SessionProvider,
    }),
    [
      theme,
      i18n,
      a2ui,
      storyUI,
      tavernStudio,
      liveSession,
      rpc,
      remote,
      localeRuntime,
      navSnap,
      fallbackNavStore,
      renderSlot,
      SessionProvider,
    ],
  );

  const isFullViewportSettings = navSnap.activePanel === 'settings';

  return (
    <LocalizationProvider l10n={i18nSnap.l10n}>
      <TavernShellProvider value={shellValue}>
        <div
          data-vt-theme={themeSnap.activeThemeId}
          data-vt-scheme={themeSnap.resolvedScheme}
          className="relative flex h-screen w-screen overflow-hidden bg-surface-canvas text-fg-primary antialiased"
        >
          {!isFullViewportSettings && !navSnap.immersiveFullscreen && <NavRail />}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [&>*]:min-h-0 [&>*]:flex-1 [&>[data-slot]>*]:min-h-0 [&>[data-slot]>*]:flex-1">
            {renderSlot('tavern.main.panel', {}, { entryKey: navSnap.activePanel })}
          </main>
          <div className="pointer-events-none fixed inset-0 z-40 [&>*]:pointer-events-auto">
            {renderSlot('tavern.overlay.modal', {})}
          </div>
        </div>
      </TavernShellProvider>
    </LocalizationProvider>
  );
}
