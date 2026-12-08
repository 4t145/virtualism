import type { A2UISurfaceSnapshot, JsonObject, SessionId } from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from './store.ts';

export interface TavernLiveSessionSnapshot {
  readonly sessionId?: SessionId;
  readonly publicWorldState: JsonObject;
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  readonly revision: number;
}

export interface TavernLiveSessionBridge extends ObservableSnapshot<TavernLiveSessionSnapshot> {
  syncSession(
    sessionId: SessionId | undefined,
    publicWorldState: Readonly<JsonObject>,
    a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>,
  ): void;
  updateSurfaceDataModel(surfaceId: string, nextDataModel: Readonly<JsonObject>): void;
  setPromptSubmitter(handler: ((prompt: string) => Promise<void>) | undefined): void;
  submitTurnPrompt(prompt: string): Promise<void>;
  reset(): void;
}

/**
 * Shared React-free bridge publishing the active session's public `WorldState`
 * and `A2UISurfaceSnapshot` registry to slot-hosted widgets (`tavern.message.inline`,
 * `tavern.sidebar.right`, `tavern.overlay.modal`) without upward FSD imports.
 */
export function createTavernLiveSessionBridge(): TavernLiveSessionBridge {
  const initial: TavernLiveSessionSnapshot = {
    publicWorldState: {},
    a2uiSurfaces: {},
    revision: 0,
  };
  const store = createObservableStore<TavernLiveSessionSnapshot>(initial);
  let promptSubmitter: ((prompt: string) => Promise<void>) | undefined;

  return {
    getSnapshot(): TavernLiveSessionSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    syncSession(
      sessionId: SessionId | undefined,
      publicWorldState: Readonly<JsonObject>,
      a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>,
    ): void {
      const prev = store.getSnapshot();
      store.set({
        ...(sessionId !== undefined ? { sessionId } : {}),
        publicWorldState,
        a2uiSurfaces,
        revision: prev.revision + 1,
      });
    },

    updateSurfaceDataModel(surfaceId: string, nextDataModel: Readonly<JsonObject>): void {
      const prev = store.getSnapshot();
      const target = prev.a2uiSurfaces[surfaceId];
      if (target === undefined) {
        return;
      }
      store.set({
        ...prev,
        a2uiSurfaces: {
          ...prev.a2uiSurfaces,
          [surfaceId]: {
            ...target,
            dataModel: nextDataModel,
          },
        },
        revision: prev.revision + 1,
      });
    },

    setPromptSubmitter(handler: ((prompt: string) => Promise<void>) | undefined): void {
      promptSubmitter = handler;
    },

    async submitTurnPrompt(prompt: string): Promise<void> {
      if (promptSubmitter !== undefined) {
        await promptSubmitter(prompt);
      }
    },

    reset(): void {
      store.set(initial);
    },
  };
}
