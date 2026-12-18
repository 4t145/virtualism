import type { LayerId, SessionId } from '@virtualism/shared';
import type { TavernMainPanelId, TavernSettingsSectionId } from '../shared/slots.ts';
import { createObservableStore, type ObservableSnapshot } from '../shared/store.ts';
import type {
  CanvasNavigationIntent,
  SetActiveSessionOptions,
  TavernSessionScopeTarget,
} from '../shared/ui.ts';

export interface RetainedSessionScopeHandle {
  readonly target: TavernSessionScopeTarget;
  release(): void;
}

export interface ShellNavigationSnapshot {
  readonly activePanel: TavernMainPanelId;
  readonly previousWorkspacePanel: TavernMainPanelId;
  readonly activeSettingsSection: TavernSettingsSectionId;
  readonly activeSessionId: SessionId | undefined;
  readonly activeSessionScopeTarget?: TavernSessionScopeTarget;
  readonly immersiveFullscreen: boolean;
  readonly canvasIntent?: CanvasNavigationIntent;
  readonly canvasLayerStack?: readonly LayerId[];
  readonly canvasRecipeId?: LayerId;
}

export interface ShellNavigationStore extends ObservableSnapshot<ShellNavigationSnapshot> {
  setActivePanel(panel: TavernMainPanelId): void;
  setImmersiveFullscreen(active: boolean): void;
  openCanvasNewLayer(): void;
  openCanvasNewBlankCard(): void;
  openCanvasTemplatePicker(): void;
  openCanvasEditLayer(layerId: LayerId): void;
  openCanvasPushLayer(layerId: LayerId): void;
  openCanvasWithStack(layerIds: readonly LayerId[]): void;
  openCanvasWithRecipe(recipeId: LayerId): void;
  openSettings(section?: TavernSettingsSectionId): void;
  setSettingsSection(section: TavernSettingsSectionId): void;
  exitSettings(): void;
  setActiveSessionId(
    sessionId: SessionId | undefined,
    options?: Readonly<SetActiveSessionOptions>,
  ): void;
  dispose(): void;
}

export interface CreateShellNavigationStoreOptions {
  readonly initialPanel?: TavernMainPanelId;
  readonly initialSettingsSection?: TavernSettingsSectionId;
  readonly retainSessionScope?: (sessionId: SessionId) => RetainedSessionScopeHandle;
}

/**
 * React-free shell navigation & active session scope controller.
 * Synchronously retains/releases DSH `ctx.sessions` scope handles outside React render cycles
 * so `<SessionProvider session={activeSessionScopeTarget}>` always receives a live binding on
 * first render without `<StrictMode>` double-invocation leaks.
 */
function normalizePanelId(panel: TavernMainPanelId): TavernMainPanelId {
  return panel === 'library' ? 'canvas' : panel;
}

export function createShellNavigationStore(
  options?: Readonly<CreateShellNavigationStoreOptions>,
): ShellNavigationStore {
  const initialPanel: TavernMainPanelId = normalizePanelId(options?.initialPanel ?? 'chat');
  const initialPreviousWorkspacePanel: TavernMainPanelId =
    initialPanel === 'settings' ? 'chat' : initialPanel;
  const initialSettingsSection: TavernSettingsSectionId =
    options?.initialSettingsSection ?? 'appearance';
  const retainSessionScope = options?.retainSessionScope;
  let heldScope: RetainedSessionScopeHandle | undefined;
  let disposed = false;
  let intentSeq = 0;

  const store = createObservableStore<ShellNavigationSnapshot>({
    activePanel: initialPanel,
    previousWorkspacePanel: initialPreviousWorkspacePanel,
    activeSettingsSection: initialSettingsSection,
    activeSessionId: undefined,
    immersiveFullscreen: false,
  });

  const releaseHeldScope = (): void => {
    const prev = heldScope;
    heldScope = undefined;
    prev?.release();
  };

  return {
    getSnapshot(): ShellNavigationSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    setActivePanel(panel: TavernMainPanelId): void {
      if (disposed) {
        return;
      }
      const normalizedPanel = normalizePanelId(panel);
      const prev = store.getSnapshot();
      if (prev.activePanel === normalizedPanel && !prev.immersiveFullscreen) {
        return;
      }
      const nextPreviousWorkspacePanel =
        normalizedPanel !== 'settings'
          ? normalizedPanel
          : prev.activePanel !== 'settings'
            ? prev.activePanel
            : prev.previousWorkspacePanel;
      store.set({
        ...prev,
        activePanel: normalizedPanel,
        previousWorkspacePanel: nextPreviousWorkspacePanel,
        immersiveFullscreen: false,
      });
    },

    setImmersiveFullscreen(active: boolean): void {
      if (disposed) {
        return;
      }
      const prev = store.getSnapshot();
      if (prev.immersiveFullscreen === active) {
        return;
      }
      store.set({
        ...prev,
        immersiveFullscreen: active,
      });
    },

    openCanvasNewLayer(): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _r, canvasLayerStack: _s, ...rest } = store.getSnapshot();
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasIntent: { kind: 'create-layer', seq: intentSeq },
      });
    },

    openCanvasNewBlankCard(): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _r, canvasLayerStack: _s, ...rest } = store.getSnapshot();
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasIntent: { kind: 'create-blank-card', seq: intentSeq },
      });
    },

    openCanvasTemplatePicker(): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _r, canvasLayerStack: _s, ...rest } = store.getSnapshot();
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasIntent: { kind: 'open-template-picker', seq: intentSeq },
      });
    },

    openCanvasEditLayer(layerId: LayerId): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _r, canvasLayerStack: _s, ...rest } = store.getSnapshot();
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasIntent: { kind: 'edit-layer', layerId, seq: intentSeq },
      });
    },

    openCanvasPushLayer(layerId: LayerId): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _r, ...rest } = store.getSnapshot();
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasIntent: { kind: 'push-to-stack', layerId, seq: intentSeq },
      });
    },

    openCanvasWithStack(layerIds: readonly LayerId[]): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _clearedRecipe, ...rest } = store.getSnapshot();
      const copied = [...layerIds];
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasLayerStack: copied,
        canvasIntent: { kind: 'set-stack', layerIds: copied, seq: intentSeq },
      });
    },

    openCanvasWithRecipe(recipeId: LayerId): void {
      if (disposed) {
        return;
      }
      const { canvasLayerStack: _clearedStack, ...rest } = store.getSnapshot();
      intentSeq += 1;
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        immersiveFullscreen: false,
        canvasRecipeId: recipeId,
        canvasIntent: { kind: 'edit-recipe', recipeId, seq: intentSeq },
      });
    },

    openSettings(section?: TavernSettingsSectionId): void {
      if (disposed) {
        return;
      }
      const prev = store.getSnapshot();
      const nextSection = section ?? prev.activeSettingsSection;
      const nextPreviousWorkspacePanel =
        prev.activePanel !== 'settings' ? prev.activePanel : prev.previousWorkspacePanel;
      if (
        prev.activePanel === 'settings' &&
        prev.activeSettingsSection === nextSection &&
        !prev.immersiveFullscreen
      ) {
        return;
      }
      store.set({
        ...prev,
        activePanel: 'settings',
        previousWorkspacePanel: nextPreviousWorkspacePanel,
        activeSettingsSection: nextSection,
        immersiveFullscreen: false,
      });
    },

    setSettingsSection(section: TavernSettingsSectionId): void {
      if (disposed) {
        return;
      }
      const prev = store.getSnapshot();
      if (prev.activeSettingsSection === section) {
        return;
      }
      store.set({
        ...prev,
        activeSettingsSection: section,
      });
    },

    exitSettings(): void {
      if (disposed) {
        return;
      }
      const prev = store.getSnapshot();
      if (prev.activePanel !== 'settings') {
        return;
      }
      store.set({
        ...prev,
        activePanel: prev.previousWorkspacePanel,
        immersiveFullscreen: false,
      });
    },

    setActiveSessionId(
      sessionId: SessionId | undefined,
      options?: Readonly<SetActiveSessionOptions>,
    ): void {
      if (disposed) {
        return;
      }
      const prev = store.getSnapshot();
      if (prev.activeSessionId === sessionId) {
        return;
      }
      releaseHeldScope();
      if (sessionId !== undefined && retainSessionScope !== undefined) {
        heldScope = retainSessionScope(sessionId);
      }
      const target = heldScope?.target;
      store.set({
        activePanel: prev.activePanel,
        previousWorkspacePanel: prev.previousWorkspacePanel,
        activeSettingsSection: prev.activeSettingsSection,
        activeSessionId: sessionId,
        immersiveFullscreen:
          sessionId !== undefined && options?.preserveImmersive === true
            ? prev.immersiveFullscreen
            : false,
        ...(target !== undefined ? { activeSessionScopeTarget: target } : {}),
        ...(prev.canvasIntent !== undefined ? { canvasIntent: prev.canvasIntent } : {}),
        ...(prev.canvasLayerStack !== undefined ? { canvasLayerStack: prev.canvasLayerStack } : {}),
        ...(prev.canvasRecipeId !== undefined ? { canvasRecipeId: prev.canvasRecipeId } : {}),
      });
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      releaseHeldScope();
      store.set({
        activePanel: initialPanel,
        previousWorkspacePanel: initialPreviousWorkspacePanel,
        activeSettingsSection: initialSettingsSection,
        activeSessionId: undefined,
        immersiveFullscreen: false,
      });
    },
  };
}
