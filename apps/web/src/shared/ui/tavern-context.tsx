import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client';
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client';
import type {
  PropsRenderSlots,
  SessionAreaProps,
  SessionProviderComponent,
} from '@deepseek-ai/dsh-client-ui-slots/client';
import type { LayerId, SessionId } from '@virtualism/shared';
import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from 'react';
import type { TavernA2UIService } from '../a2ui.ts';
import type { TavernI18nService, TavernI18nSnapshot } from '../i18n.ts';
import type { TavernLiveSessionBridge, TavernLiveSessionSnapshot } from '../live-session.ts';
import type { TavernRpcClient } from '../rpc-client.ts';
import type { TavernChildSlotKey, TavernMainPanelId, TavernSettingsSectionId } from '../slots.ts';
import {
  createTavernStoryUIService,
  type StoryRendererComponent,
  type TavernStoryUIService,
  type TavernStoryUISnapshot,
} from '../story-ui.ts';
import {
  createTavernStudioService,
  type TavernStudioService,
  type TavernStudioSnapshot,
} from '../studio-extensions.ts';
import type { TavernThemeService, TavernThemeSnapshot } from '../theme.ts';

export type TavernRenderSlotFn = PropsRenderSlots<TavernChildSlotKey>['renderSlot'];
export type TavernSessionScopeTarget = SessionAreaProps['session'];

export type CanvasNavigationIntent =
  | { readonly kind: 'create-layer'; readonly seq: number }
  | { readonly kind: 'create-blank-card'; readonly seq: number }
  | { readonly kind: 'open-template-picker'; readonly seq: number }
  | { readonly kind: 'edit-layer'; readonly layerId: LayerId; readonly seq: number }
  | { readonly kind: 'push-to-stack'; readonly layerId: LayerId; readonly seq: number }
  | { readonly kind: 'set-stack'; readonly layerIds: readonly LayerId[]; readonly seq: number }
  | { readonly kind: 'edit-recipe'; readonly recipeId: LayerId; readonly seq: number };

export interface SetActiveSessionOptions {
  /** Preserve shell-level immersive fullscreen across in-tree branch transitions. */
  readonly preserveImmersive?: boolean;
}

export interface TavernShellContextValue {
  readonly theme: TavernThemeService;
  readonly i18n: TavernI18nService;
  readonly a2ui: TavernA2UIService;
  readonly storyUI?: TavernStoryUIService;
  readonly tavernStudio?: TavernStudioService;
  readonly liveSession: TavernLiveSessionBridge;
  readonly rpc: TavernRpcClient;
  readonly remote: ClientRemote;
  readonly localeRuntime?: LocaleRuntime;
  readonly activePanel: TavernMainPanelId;
  readonly previousWorkspacePanel: TavernMainPanelId;
  readonly activeSettingsSection: TavernSettingsSectionId;
  readonly setActivePanel: (panel: TavernMainPanelId) => void;
  readonly openSettings: (section?: TavernSettingsSectionId) => void;
  readonly setSettingsSection: (section: TavernSettingsSectionId) => void;
  readonly exitSettings: () => void;
  readonly activeSessionId: SessionId | undefined;
  readonly activeSessionScopeTarget?: TavernSessionScopeTarget;
  readonly setActiveSessionId: (
    sessionId: SessionId | undefined,
    options?: Readonly<SetActiveSessionOptions>,
  ) => void;
  readonly immersiveFullscreen?: boolean;
  readonly setImmersiveFullscreen?: (active: boolean) => void;
  readonly canvasIntent?: CanvasNavigationIntent;
  readonly canvasLayerStack?: readonly LayerId[];
  readonly canvasRecipeId?: LayerId;
  readonly openCanvasNewLayer?: () => void;
  readonly openCanvasNewBlankCard?: () => void;
  readonly openCanvasTemplatePicker?: () => void;
  readonly openCanvasEditLayer?: (layerId: LayerId) => void;
  readonly openCanvasPushLayer?: (layerId: LayerId) => void;
  readonly openCanvasWithStack?: (layerIds: readonly LayerId[]) => void;
  readonly openCanvasWithRecipe?: (recipeId: LayerId) => void;
  readonly renderSlot: TavernRenderSlotFn;
  readonly SessionProvider: SessionProviderComponent;
}

const TavernShellContext = createContext<TavernShellContextValue | null>(null);

export interface TavernShellProviderProps {
  readonly value: TavernShellContextValue;
  readonly children: ReactNode;
}

export function TavernShellProvider({ value, children }: TavernShellProviderProps) {
  return <TavernShellContext.Provider value={value}>{children}</TavernShellContext.Provider>;
}

export function useTavernShell(): TavernShellContextValue {
  const ctx = useContext(TavernShellContext);
  if (ctx === null) {
    throw new Error('useTavernShell must be used inside TavernShellProvider');
  }
  return ctx;
}

export function useOptionalTavernShell(): TavernShellContextValue | null {
  return useContext(TavernShellContext);
}

export function useTavernThemeState(): {
  readonly snapshot: TavernThemeSnapshot;
  readonly service: TavernThemeService;
} {
  const { theme } = useTavernShell();
  const snapshot = useSyncExternalStore(theme.subscribe, theme.getSnapshot, theme.getSnapshot);
  return { snapshot, service: theme };
}

export function useTavernI18nState(): {
  readonly snapshot: TavernI18nSnapshot;
  readonly service: TavernI18nService;
} {
  const { i18n } = useTavernShell();
  const snapshot = useSyncExternalStore(i18n.subscribe, i18n.getSnapshot, i18n.getSnapshot);
  return { snapshot, service: i18n };
}

export function useTavernLiveSessionState(): {
  readonly snapshot: TavernLiveSessionSnapshot;
  readonly bridge: TavernLiveSessionBridge;
} {
  const { liveSession } = useTavernShell();
  const snapshot = useSyncExternalStore(
    liveSession.subscribe,
    liveSession.getSnapshot,
    liveSession.getSnapshot,
  );
  return { snapshot, bridge: liveSession };
}

const NOOP_SUBSCRIBE = () => () => undefined;
const NOOP_STORY_UI_SNAPSHOT = (): TavernStoryUISnapshot | undefined => undefined;
const NOOP_STUDIO_SNAPSHOT = (): TavernStudioSnapshot | undefined => undefined;
const EMPTY_DEFAULT_STORY_RENDERER: StoryRendererComponent = () => null;

export function useOptionalTavernStoryUI(): {
  readonly snapshot: TavernStoryUISnapshot | undefined;
  readonly service: TavernStoryUIService | undefined;
} {
  const shell = useContext(TavernShellContext);
  const service = shell?.storyUI;
  const snapshot = useSyncExternalStore(
    service !== undefined ? service.subscribe : NOOP_SUBSCRIBE,
    service !== undefined ? service.getSnapshot : NOOP_STORY_UI_SNAPSHOT,
    service !== undefined ? service.getSnapshot : NOOP_STORY_UI_SNAPSHOT,
  );
  return { snapshot, service };
}

export function useTavernStoryUIState(
  fallbackDefaultComponent: StoryRendererComponent = EMPTY_DEFAULT_STORY_RENDERER,
): {
  readonly snapshot: TavernStoryUISnapshot;
  readonly service: TavernStoryUIService;
} {
  const { storyUI } = useTavernShell();
  const fallbackService = useMemo(
    () => createTavernStoryUIService(fallbackDefaultComponent),
    [fallbackDefaultComponent],
  );
  const activeService = storyUI ?? fallbackService;
  const snapshot = useSyncExternalStore(
    activeService.subscribe,
    activeService.getSnapshot,
    activeService.getSnapshot,
  );
  return { snapshot, service: activeService };
}

export function useOptionalTavernStudio(): {
  readonly snapshot: TavernStudioSnapshot | undefined;
  readonly service: TavernStudioService | undefined;
} {
  const shell = useContext(TavernShellContext);
  const service = shell?.tavernStudio;
  const snapshot = useSyncExternalStore(
    service !== undefined ? service.subscribe : NOOP_SUBSCRIBE,
    service !== undefined ? service.getSnapshot : NOOP_STUDIO_SNAPSHOT,
    service !== undefined ? service.getSnapshot : NOOP_STUDIO_SNAPSHOT,
  );
  return { snapshot, service };
}

export function useTavernStudioState(): {
  readonly snapshot: TavernStudioSnapshot;
  readonly service: TavernStudioService;
} {
  const shell = useContext(TavernShellContext);
  const fallbackService = useMemo(() => createTavernStudioService(), []);
  const activeService = shell?.tavernStudio ?? fallbackService;
  const snapshot = useSyncExternalStore(
    activeService.subscribe,
    activeService.getSnapshot,
    activeService.getSnapshot,
  );
  return { snapshot, service: activeService };
}
