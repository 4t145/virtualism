import type { BranchSiblingInfo, SessionId } from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import type { BranchRpcAdapter } from '../api/branch-rpc.ts';

export interface TurnBranchEntry {
  readonly turn: number;
  readonly lineageRootId?: SessionId;
  readonly activeIndex: number;
  readonly siblings: readonly BranchSiblingInfo[];
  readonly busy: boolean;
  readonly errorMessage?: string;
}

export interface BranchNavigationSnapshot {
  readonly byTurn: Readonly<Record<number, TurnBranchEntry>>;
  readonly revision: number;
}

export interface BranchNavigationStore extends ObservableSnapshot<BranchNavigationSnapshot> {
  loadSiblings(sessionId: SessionId, turn: number, signal?: AbortSignal): Promise<void>;
  switchSibling(turn: number, delta: -1 | 1): SessionId | undefined;
  swipeTurn(
    sessionId: SessionId,
    turn: number,
    signal?: AbortSignal,
  ): Promise<SessionId | undefined>;
  editAndForkTurn(
    sessionId: SessionId,
    turn: number,
    editedPrompt: string,
    signal?: AbortSignal,
  ): Promise<SessionId | undefined>;
  reset(): void;
}

export interface CreateBranchNavigationStoreOptions {
  readonly api: BranchRpcAdapter;
  readonly onSwitchSession?: (sessionId: SessionId) => void;
}

/**
 * React-free store managing per-turn `< 1 / N >` sibling branches, Swipe regeneration,
 * and inline Edit & Fork transitions.
 */
export function createBranchNavigationStore(
  options: Readonly<CreateBranchNavigationStoreOptions>,
): BranchNavigationStore {
  const initialSnapshot: BranchNavigationSnapshot = {
    byTurn: {},
    revision: 0,
  };
  const store = createObservableStore<BranchNavigationSnapshot>(initialSnapshot);

  const patchTurn = (turn: number, updater: (prev: TurnBranchEntry) => TurnBranchEntry): void => {
    const snap = store.getSnapshot();
    const existing: TurnBranchEntry = snap.byTurn[turn] ?? {
      turn,
      activeIndex: 0,
      siblings: [],
      busy: false,
    };
    const nextEntry = updater(existing);
    store.set({
      byTurn: {
        ...snap.byTurn,
        [turn]: nextEntry,
      },
      revision: snap.revision + 1,
    });
  };

  const loadSiblings = async (
    sessionId: SessionId,
    turn: number,
    signal?: AbortSignal,
  ): Promise<void> => {
    if (turn <= 0) {
      return;
    }
    const res = await options.api.listSiblings(sessionId, turn, signal);
    if (signal?.aborted === true) {
      return;
    }
    if (!res.ok) {
      patchTurn(turn, (prev) => ({
        ...prev,
        busy: false,
        errorMessage: res.error.message,
      }));
      return;
    }

    patchTurn(turn, () => ({
      turn,
      lineageRootId: res.value.lineageRootId,
      activeIndex: res.value.activeIndex,
      siblings: res.value.siblings,
      busy: false,
    }));
  };

  return {
    getSnapshot(): BranchNavigationSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    loadSiblings,

    switchSibling(turn: number, delta: -1 | 1): SessionId | undefined {
      const entry = store.getSnapshot().byTurn[turn];
      if (entry === undefined || entry.siblings.length <= 1) {
        return undefined;
      }
      const nextIndex = entry.activeIndex + delta;
      if (nextIndex < 0 || nextIndex >= entry.siblings.length) {
        return undefined;
      }
      const target = entry.siblings[nextIndex];
      if (target === undefined) {
        return undefined;
      }
      patchTurn(turn, (prev) => ({
        ...prev,
        activeIndex: nextIndex,
      }));
      options.onSwitchSession?.(target.sessionId);
      return target.sessionId;
    },

    async swipeTurn(
      sessionId: SessionId,
      turn: number,
      signal?: AbortSignal,
    ): Promise<SessionId | undefined> {
      patchTurn(turn, (prev) => ({
        ...prev,
        busy: true,
      }));

      const res = await options.api.swipeTurn(sessionId, turn, signal);
      if (!res.ok) {
        patchTurn(turn, (prev) => ({
          ...prev,
          busy: false,
          errorMessage: res.error.message,
        }));
        return undefined;
      }

      const childSessionId = res.value.sessionId;
      await loadSiblings(childSessionId, turn, signal);
      options.onSwitchSession?.(childSessionId);
      return childSessionId;
    },

    async editAndForkTurn(
      sessionId: SessionId,
      turn: number,
      editedPrompt: string,
      signal?: AbortSignal,
    ): Promise<SessionId | undefined> {
      const trimmed = editedPrompt.trim();
      if (trimmed.length === 0) {
        return undefined;
      }
      patchTurn(turn, (prev) => ({
        ...prev,
        busy: true,
      }));

      const res = await options.api.editAndForkTurn(sessionId, turn, trimmed, signal);
      if (!res.ok) {
        patchTurn(turn, (prev) => ({
          ...prev,
          busy: false,
          errorMessage: res.error.message,
        }));
        return undefined;
      }

      const childSessionId = res.value.sessionId;
      await loadSiblings(childSessionId, turn, signal);
      options.onSwitchSession?.(childSessionId);
      return childSessionId;
    },

    reset(): void {
      store.set(initialSnapshot);
    },
  };
}
