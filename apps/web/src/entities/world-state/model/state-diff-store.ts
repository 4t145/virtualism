import {
  canonicalJsonStringify,
  type JsonObject,
  type JsonValue,
  type LocalActionPayload,
  projectPublicStateView,
  reconcileWorldStateForScenarioUpdate,
  type StateContractDef,
  type TurnEffectsPayload,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import type {
  StateChangeEntry,
  StateChangeKind,
  WorldStateSnapshot,
} from '../../../shared/story-ui.ts';

export type { StateChangeEntry, StateChangeKind, WorldStateSnapshot };

export interface WorldStateDiffStore extends ObservableSnapshot<WorldStateSnapshot> {
  initialize(initialState: Readonly<JsonObject>, contract?: Readonly<StateContractDef>): void;
  reconcileScenarioUpdate(
    initialState: Readonly<JsonObject>,
    contract?: Readonly<StateContractDef>,
  ): void;
  applyTurnEffects(payload: Readonly<TurnEffectsPayload>): void;
  applyLocalAction(payload: Readonly<LocalActionPayload>, turn?: number): void;
  applyPublicState(nextState: Readonly<JsonObject>, turn: number): void;
  clearHighlights(): void;
  reset(): void;
}

function isJsonObjectValue(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== undefined && typeof value === 'object' && value !== null && !Array.isArray(value)
  );
}

function diffJsonValues(
  prev: JsonValue | undefined,
  next: JsonValue | undefined,
  pathPrefix: string,
  turn: number,
  out: Record<string, StateChangeEntry>,
): void {
  if (prev === undefined && next === undefined) {
    return;
  }
  if (prev === undefined && next !== undefined) {
    if (isJsonObjectValue(next)) {
      const keys = Object.keys(next);
      if (keys.length === 0 && pathPrefix.length > 0) {
        out[pathPrefix] = { path: pathPrefix, kind: 'added', nextValue: next, changedAtTurn: turn };
        return;
      }
      for (const key of keys) {
        const nextPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
        diffJsonValues(undefined, next[key], nextPath, turn, out);
      }
      return;
    }
    if (pathPrefix.length > 0) {
      out[pathPrefix] = { path: pathPrefix, kind: 'added', nextValue: next, changedAtTurn: turn };
    }
    return;
  }

  if (prev !== undefined && next === undefined) {
    if (pathPrefix.length > 0) {
      out[pathPrefix] = {
        path: pathPrefix,
        kind: 'removed',
        previousValue: prev,
        changedAtTurn: turn,
      };
    }
    return;
  }

  if (prev === undefined || next === undefined) {
    return;
  }

  if (isJsonObjectValue(prev) && isJsonObjectValue(next)) {
    const allKeys = new Set<string>([...Object.keys(prev), ...Object.keys(next)]);
    for (const key of allKeys) {
      const childPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
      diffJsonValues(
        Object.hasOwn(prev, key) ? prev[key] : undefined,
        Object.hasOwn(next, key) ? next[key] : undefined,
        childPath,
        turn,
        out,
      );
    }
    return;
  }

  if (canonicalJsonStringify(prev) === canonicalJsonStringify(next)) {
    return;
  }

  const numericDelta =
    typeof prev === 'number' && typeof next === 'number' && Number.isFinite(next - prev)
      ? next - prev
      : undefined;

  if (pathPrefix.length > 0) {
    out[pathPrefix] = {
      path: pathPrefix,
      kind: 'changed',
      previousValue: prev,
      nextValue: next,
      ...(numericDelta !== undefined ? { numericDelta } : {}),
      changedAtTurn: turn,
    };
  }
}

/**
 * React-free public WorldState & `$delta` change-highlight tracker.
 * Always filters incoming state through `projectPublicStateView` so `secret`
 * fields never leak into UI snapshots, and preserves `Object.is` identity on
 * no-op or secret-only updates.
 */
export function createWorldStateDiffStore(): WorldStateDiffStore {
  const initialSnapshot: WorldStateSnapshot = {
    publicState: {},
    recentChanges: {},
    latestTurn: 0,
    pendingSummaries: [],
    revision: 0,
  };

  const store = createObservableStore<WorldStateSnapshot>(initialSnapshot);
  let lastCanonical = '{}';

  const commitState = (
    rawState: Readonly<JsonObject>,
    turn: number,
    pendingSummaries: readonly string[],
    overrideContract?: Readonly<StateContractDef>,
    isInitialization = false,
  ): void => {
    const prev = store.getSnapshot();
    const contract = overrideContract ?? prev.contract;
    const nextPublic = projectPublicStateView(rawState, contract);
    const nextCanonical = canonicalJsonStringify(nextPublic);

    const summariesUnchanged =
      prev.pendingSummaries.length === pendingSummaries.length &&
      prev.pendingSummaries.every((s, idx) => s === pendingSummaries[idx]);

    if (!isInitialization && nextCanonical === lastCanonical && summariesUnchanged) {
      return;
    }

    const changes: Record<string, StateChangeEntry> = {};
    if (!isInitialization) {
      diffJsonValues(prev.publicState, nextPublic, '', turn, changes);
    }

    lastCanonical = nextCanonical;
    store.set({
      publicState: nextPublic,
      ...(contract !== undefined ? { contract } : {}),
      recentChanges: changes,
      latestTurn: Math.max(prev.latestTurn, turn),
      pendingSummaries: [...pendingSummaries],
      revision: prev.revision + 1,
    });
  };

  return {
    getSnapshot(): WorldStateSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    initialize(initialState: Readonly<JsonObject>, contract?: Readonly<StateContractDef>): void {
      commitState(initialState, 0, [], contract, true);
    },

    reconcileScenarioUpdate(
      initialState: Readonly<JsonObject>,
      contract?: Readonly<StateContractDef>,
    ): void {
      const prev = store.getSnapshot();
      const initialPublic = projectPublicStateView(initialState, contract);
      const reconciled = reconcileWorldStateForScenarioUpdate(
        prev.publicState,
        initialPublic,
        contract,
      );
      const nextPublic = projectPublicStateView(reconciled, contract);
      const nextCanonical = canonicalJsonStringify(nextPublic);
      const contractUnchanged =
        prev.contract === contract ||
        (prev.contract !== undefined &&
          contract !== undefined &&
          JSON.stringify(prev.contract) === JSON.stringify(contract));

      if (nextCanonical === lastCanonical && contractUnchanged) {
        return;
      }

      lastCanonical = nextCanonical;
      store.set({
        publicState: nextPublic,
        ...(contract !== undefined ? { contract } : {}),
        recentChanges: {},
        latestTurn: prev.latestTurn,
        pendingSummaries: prev.pendingSummaries,
        revision: prev.revision + 1,
      });
    },

    applyTurnEffects(payload: Readonly<TurnEffectsPayload>): void {
      commitState(payload.worldState, payload.turn, payload.pendingSummaries);
    },

    applyLocalAction(payload: Readonly<LocalActionPayload>, turn?: number): void {
      const currentTurn = turn ?? store.getSnapshot().latestTurn;
      commitState(payload.worldState, currentTurn, payload.pendingSummaries);
    },

    applyPublicState(nextState: Readonly<JsonObject>, turn: number): void {
      commitState(nextState, turn, store.getSnapshot().pendingSummaries);
    },

    clearHighlights(): void {
      const prev = store.getSnapshot();
      if (Object.keys(prev.recentChanges).length === 0) {
        return;
      }
      store.set({
        ...prev,
        recentChanges: {},
        revision: prev.revision + 1,
      });
    },

    reset(): void {
      lastCanonical = '{}';
      store.set(initialSnapshot);
    },
  };
}
