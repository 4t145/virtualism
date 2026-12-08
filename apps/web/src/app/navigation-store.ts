import type { SessionId } from '@virtualism/shared';
import type { TavernMainPanelId } from '../shared/slots.ts';
import { createObservableStore, type ObservableSnapshot } from '../shared/store.ts';
import type { TavernSessionScopeTarget } from '../shared/ui.ts';

export interface RetainedSessionScopeHandle {
  readonly target: TavernSessionScopeTarget;
  release(): void;
}

export interface ShellNavigationSnapshot {
  readonly activePanel: TavernMainPanelId;
  readonly activeSessionId: SessionId | undefined;
  readonly activeSessionScopeTarget?: TavernSessionScopeTarget;
}

export interface ShellNavigationStore extends ObservableSnapshot<ShellNavigationSnapshot> {
  setActivePanel(panel: TavernMainPanelId): void;
  setActiveSessionId(sessionId: SessionId | undefined): void;
  dispose(): void;
}

export interface CreateShellNavigationStoreOptions {
  readonly initialPanel?: TavernMainPanelId;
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
  const retainSessionScope = options?.retainSessionScope;
  let heldScope: RetainedSessionScopeHandle | undefined;
  let disposed = false;

  const store = createObservableStore<ShellNavigationSnapshot>({
    activePanel: initialPanel,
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
      store.set({
        ...prev,
        activePanel: panel,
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
        activeSessionId: sessionId,
        ...(target !== undefined ? { activeSessionScopeTarget: target } : {}),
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
        activeSessionId: undefined,
      });
    },
  };
}
