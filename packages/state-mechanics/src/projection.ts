import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
import '@deepseek-ai/dsh-session-projection/types';
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import {
  type A2UISurfaceSnapshot,
  a2uiSurfaceSnapshotSchema,
  canonicalJsonStringify,
  compareUtf16,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  PLUGIN_RECORD_TYPES,
  projectPublicStateView,
  reconcileWorldStateForScenarioUpdate,
  type StateContractDef,
  stateContractDefSchema,
} from '@virtualism/shared';
import { z } from 'zod';

export interface PublicWorldStateView {
  readonly worldState: JsonObject;
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    virtualismWorldState: PublicWorldStateView;
  }
}

export interface WorldStateProjectionState {
  readonly worldState: JsonObject;
  readonly contract?: StateContractDef;
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  readonly pendingSummaries: readonly string[];
}

const MAX_VIEW_CACHE_ENTRIES = 128;

const INITIAL_WORLD_STATE_PROJECTION: WorldStateProjectionState = {
  worldState: {},
  a2uiSurfaces: {},
  pendingSummaries: [],
};

const a2uiSurfacesRecordSchema: z.ZodType<Readonly<Record<string, A2UISurfaceSnapshot>>> = z.record(
  z.string(),
  a2uiSurfaceSnapshotSchema,
);

const worldStateProjectionStateSchema: z.ZodType<WorldStateProjectionState> = z
  .object({
    worldState: jsonObjectSchema,
    contract: stateContractDefSchema.optional(),
    a2uiSurfaces: a2uiSurfacesRecordSchema,
    pendingSummaries: z.array(z.string()),
  })
  .transform((raw) => ({
    worldState: raw.worldState,
    ...(raw.contract !== undefined ? { contract: raw.contract } : {}),
    a2uiSurfaces: raw.a2uiSurfaces,
    pendingSummaries: raw.pendingSummaries,
  }));

const publicWorldStateViewSchema: z.ZodType<PublicWorldStateView> = z.object({
  worldState: jsonObjectSchema,
  a2uiSurfaces: a2uiSurfacesRecordSchema,
});

function a2uiSurfacesToJsonValue(
  surfaces: Readonly<Record<string, A2UISurfaceSnapshot>>,
): JsonObject {
  const out: Record<string, JsonValue> = {};
  const keys = Object.keys(surfaces).sort(compareUtf16);
  for (const key of keys) {
    const surface = surfaces[key];
    if (surface === undefined) {
      continue;
    }
    const componentsOut: Record<string, JsonValue> = {};
    for (const compKey of Object.keys(surface.components).sort(compareUtf16)) {
      const node = surface.components[compKey];
      if (node === undefined) {
        continue;
      }
      const nodeObj: Record<string, JsonValue> = {
        id: node.id,
        component: node.component,
      };
      if (node.props !== undefined) {
        nodeObj['props'] = node.props;
      }
      if (node.children !== undefined) {
        nodeObj['children'] = node.children;
      }
      componentsOut[compKey] = nodeObj;
    }
    const surfaceObj: Record<string, JsonValue> = {
      surfaceId: surface.surfaceId,
      slot: surface.slot,
      components: componentsOut,
      dataModel: surface.dataModel,
    };
    if (surface.anchorTurn !== undefined) {
      surfaceObj['anchorTurn'] = surface.anchorTurn;
    }
    if (surface.rootId !== undefined) {
      surfaceObj['rootId'] = surface.rootId;
    }
    out[key] = surfaceObj;
  }
  return out;
}

function parseSnapshotUpdate(raw: unknown):
  | {
      readonly worldState: JsonObject;
      readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
      readonly pendingSummaries: readonly string[];
    }
  | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const worldStateRes = jsonObjectSchema.safeParse(raw['worldState']);
  const surfacesRes = a2uiSurfacesRecordSchema.safeParse(raw['a2uiSurfaces']);
  const pendingRes = z.array(z.string()).safeParse(raw['pendingSummaries']);
  if (!worldStateRes.success || !surfacesRes.success || !pendingRes.success) {
    return undefined;
  }
  return {
    worldState: worldStateRes.data,
    a2uiSurfaces: surfacesRes.data,
    pendingSummaries: pendingRes.data,
  };
}

/**
 * Creates the `virtualismWorldState` session projection with a bounded canonical view
 * cache so `wire.view(state)` strips `visibility: 'secret'` fields and preserves the
 * exact previous `PublicWorldStateView` object reference (`Object.is`) whenever public
 * state and A2UI surfaces have not changed (such as secret-only writes or `turn/end`
 * clearing `pendingSummaries`).
 */
export function createVirtualismWorldStateProjection(): ProjectionDefinition<
  'virtualismWorldState',
  WorldStateProjectionState
> & {
  wire: NonNullable<
    ProjectionDefinition<'virtualismWorldState', WorldStateProjectionState>['wire']
  >;
} {
  const viewCache = new Map<string, PublicWorldStateView>();

  return {
    key: 'virtualismWorldState',
    stateVersion: 1,
    stateSchema: worldStateProjectionStateSchema,
    init: () => INITIAL_WORLD_STATE_PROJECTION,
    apply(state: WorldStateProjectionState, event: SessionEvent): WorldStateProjectionState {
      if (event.type === 'turn/end') {
        if (event.data.reason.kind === 'completed') {
          if (state.pendingSummaries.length === 0) {
            return state;
          }
          return {
            worldState: state.worldState,
            ...(state.contract !== undefined ? { contract: state.contract } : {}),
            a2uiSurfaces: state.a2uiSurfaces,
            pendingSummaries: [],
          };
        }
        // Preserve pendingSummaries on aborted / error / blocked turns for next-turn retry.
        return state;
      }

      const record = pluginRecordOf(event);
      if (record === undefined) {
        return state;
      }

      if (record.type === PLUGIN_RECORD_TYPES.scenarioLock) {
        if (!isPlainObject(record.data)) {
          return state;
        }
        const initialRes = jsonObjectSchema.safeParse(record.data['initialWorldState']);
        if (!initialRes.success) {
          return state;
        }
        let contract: StateContractDef | undefined;
        if (record.data['mergedStateContract'] !== undefined) {
          const contractRes = stateContractDefSchema.safeParse(record.data['mergedStateContract']);
          if (contractRes.success) {
            contract = contractRes.data;
          }
        }
        if (record.data['preserveWorldState'] === true) {
          const nextWorldState = reconcileWorldStateForScenarioUpdate(
            state.worldState,
            initialRes.data,
            contract,
          );
          return {
            worldState: nextWorldState,
            ...(contract !== undefined ? { contract } : {}),
            a2uiSurfaces: state.a2uiSurfaces,
            pendingSummaries: state.pendingSummaries,
          };
        }
        return {
          worldState: initialRes.data,
          ...(contract !== undefined ? { contract } : {}),
          a2uiSurfaces: {},
          pendingSummaries: [],
        };
      }

      if (
        record.type === PLUGIN_RECORD_TYPES.localAction ||
        record.type === PLUGIN_RECORD_TYPES.turnEffects
      ) {
        const parsed = parseSnapshotUpdate(record.data);
        if (parsed === undefined) {
          return state;
        }
        return {
          worldState: parsed.worldState,
          ...(state.contract !== undefined ? { contract: state.contract } : {}),
          a2uiSurfaces: parsed.a2uiSurfaces,
          pendingSummaries: parsed.pendingSummaries,
        };
      }

      return state;
    },
    wire: {
      viewSchema: publicWorldStateViewSchema,
      view(state: WorldStateProjectionState): PublicWorldStateView {
        const publicWorldState = projectPublicStateView(state.worldState, state.contract);
        const fingerprint = canonicalJsonStringify({
          worldState: publicWorldState,
          a2uiSurfaces: a2uiSurfacesToJsonValue(state.a2uiSurfaces),
        });

        const cached = viewCache.get(fingerprint);
        if (cached !== undefined) {
          // Refresh LRU order
          viewCache.delete(fingerprint);
          viewCache.set(fingerprint, cached);
          return cached;
        }

        const view: PublicWorldStateView = {
          worldState: publicWorldState,
          a2uiSurfaces: state.a2uiSurfaces,
        };
        if (viewCache.size >= MAX_VIEW_CACHE_ENTRIES) {
          const oldestKey = viewCache.keys().next().value;
          if (oldestKey !== undefined) {
            viewCache.delete(oldestKey);
          }
        }
        viewCache.set(fingerprint, view);
        return view;
      },
    },
  };
}
