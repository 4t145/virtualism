import type { LayerId, SessionId } from '@virtualism/shared';
import type { TavernMainPanelId, TavernSettingsSectionId } from '../shared/slots.ts';
import { createObservableStore, type ObservableSnapshot } from '../shared/store.ts';
import type { TavernSessionScopeTarget } from '../shared/ui.ts';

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
  readonly canvasLayerStack?: readonly LayerId[];
  readonly canvasRecipeId?: LayerId;
}

export interface ShellNavigationStore extends ObservableSnapshot<ShellNavigationSnapshot> {
  setActivePanel(panel: TavernMainPanelId): void;
  openCanvasWithStack(layerIds: readonly LayerId[]): void;
  openCanvasWithRecipe(recipeId: LayerId): void;
  openSettings(section?: TavernSettingsSectionId): void;
  setSettingsSection(section: TavernSettingsSectionId): void;
  exitSettings(): void;
  setActiveSessionId(sessionId: SessionId | undefined): void;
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
export function createShellNavigationStore(
  options?: Readonly<CreateShellNavigationStoreOptions>,
): ShellNavigationStore {
  const initialPanel: TavernMainPanelId = options?.initialPanel ?? 'chat';
  const initialPreviousWorkspacePanel: TavernMainPanelId =
    initialPanel === 'settings' ? 'chat' : initialPanel;
  const initialSettingsSection: TavernSettingsSectionId =
    options?.initialSettingsSection ?? 'appearance';
  const retainSessionScope = options?.retainSessionScope;
  let heldScope: RetainedSessionScopeHandle | undefined;
  let disposed = false;

  const store = createObservableStore<ShellNavigationSnapshot>({
    activePanel: initialPanel,
    previousWorkspacePanel: initialPreviousWorkspacePanel,
    activeSettingsSection: initialSettingsSection,
    activeSessionId: undefined,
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
      const prev = store.getSnapshot();
      if (prev.activePanel === panel) {
        return;
      }
      const nextPreviousWorkspacePanel =
        panel !== 'settings'
          ? panel
          : prev.activePanel !== 'settings'
            ? prev.activePanel
            : prev.previousWorkspacePanel;
      store.set({
        ...prev,
        activePanel: panel,
        previousWorkspacePanel: nextPreviousWorkspacePanel,
      });
    },

    openCanvasWithStack(layerIds: readonly LayerId[]): void {
      if (disposed) {
        return;
      }
      const { canvasRecipeId: _clearedRecipe, ...rest } = store.getSnapshot();
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        canvasLayerStack: [...layerIds],
      });
    },

    openCanvasWithRecipe(recipeId: LayerId): void {
      if (disposed) {
        return;
      }
      const { canvasLayerStack: _clearedStack, ...rest } = store.getSnapshot();
      store.set({
        ...rest,
        activePanel: 'canvas',
        previousWorkspacePanel: 'canvas',
        canvasRecipeId: recipeId,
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
      if (prev.activePanel === 'settings' && prev.activeSettingsSection === nextSection) {
        return;
      }
      store.set({
        ...prev,
        activePanel: 'settings',
        previousWorkspacePanel: nextPreviousWorkspacePanel,
        activeSettingsSection: nextSection,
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
      });
    },

    setActiveSessionId(sessionId: SessionId | undefined): void {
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
        ...(target !== undefined ? { activeSessionScopeTarget: target } : {}),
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
      });
    },
  };
}
