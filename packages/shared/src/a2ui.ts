import { assertNever, isPlainObject, type JsonObject, type JsonValue } from './ids.ts';
import { mergeWorldState } from './state-merge.ts';

export {
  a2uiComponentNodeSchema,
  a2uiProtocolMessageSchema,
  a2uiSlotSchema,
  a2uiSurfaceSnapshotSchema,
  a2uiUserActionSchema,
} from './a2ui/schemas.ts';

export const MAX_ACTIVE_A2UI_SURFACES = 16;
export const MAX_A2UI_COMPONENTS_PER_SURFACE = 128;
export const MAX_A2UI_TREE_DEPTH = 12;

const FORBIDDEN_POINTER_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

const ARRAY_INDEX_PATTERN = /^(?:0|[1-9][0-9]*)$/;

export type A2UISlot = 'inline' | 'hud' | 'modal';

export interface A2UIComponentNode {
  readonly id: string;
  readonly component: string;
  readonly props?: Readonly<Record<string, JsonValue>>;
  readonly children?: readonly string[];
}

export interface A2UISurfaceSnapshot {
  readonly surfaceId: string;
  readonly slot: A2UISlot;
  readonly anchorTurn?: number;
  readonly rootId?: string;
  readonly components: Readonly<Record<string, A2UIComponentNode>>;
  readonly dataModel: JsonObject;
}

export type A2UIBindingValue<T> = T | { readonly $bind: string } | { readonly $state: string };

export type A2UIProtocolMessage =
  | {
      readonly type: 'createSurface';
      readonly surfaceId: string;
      readonly slot: A2UISlot;
      readonly anchorTurn?: number;
    }
  | {
      readonly type: 'updateComponents';
      readonly surfaceId: string;
      readonly rootId: string;
      readonly components: ReadonlyArray<A2UIComponentNode>;
    }
  | {
      readonly type: 'updateDataModel';
      readonly surfaceId: string;
      readonly mergeData: JsonObject;
    }
  | {
      readonly type: 'deleteSurface';
      readonly surfaceId: string;
    };

export type A2UIUserAction =
  | {
      readonly mode: 'local';
      readonly surfaceId: string;
      readonly actionId: string;
      readonly stateMerge?: JsonObject;
      readonly summaryForNextTurn: string;
    }
  | {
      readonly mode: 'turn';
      readonly surfaceId: string;
      readonly actionId: string;
      readonly playerPrompt: string;
      readonly payload?: JsonObject;
    };

export interface A2UIMergeOutcome {
  readonly surfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  readonly reconciledNotes: readonly string[];
}

function unescapeJsonPointerSegment(rawSegment: string): string | undefined {
  let out = '';
  for (let i = 0; i < rawSegment.length; i += 1) {
    const ch = rawSegment.charAt(i);
    if (ch !== '~') {
      out += ch;
      continue;
    }
    const next = rawSegment.charAt(i + 1);
    if (next === '0') {
      out += '~';
      i += 1;
    } else if (next === '1') {
      out += '/';
      i += 1;
    } else {
      // RFC 6901 rejects malformed escape sequences such as `~` at end or `~2`.
      return undefined;
    }
  }
  return out;
}

/**
 * Safely evaluates an RFC 6901 JSON Pointer against a `JsonObject`, blocking prototype
 * pollution segments (`__proto__`, `prototype`, `constructor`) and malformed `~` escapes.
 */
export function readSafeJsonPointer(
  root: Readonly<JsonObject>,
  pointer: string,
): JsonValue | undefined {
  if (pointer === '') {
    return root;
  }
  if (!pointer.startsWith('/')) {
    return undefined;
  }

  const rawSegments = pointer.slice(1).split('/');
  let current: JsonValue | undefined = root;

  for (const rawSeg of rawSegments) {
    const seg = unescapeJsonPointerSegment(rawSeg);
    if (seg === undefined || FORBIDDEN_POINTER_SEGMENTS.has(seg)) {
      return undefined;
    }
    if (current === undefined || current === null || typeof current !== 'object') {
      return undefined;
    }
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_PATTERN.test(seg)) {
        return undefined;
      }
      const idx = Number(seg);
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
      continue;
    }
    const record = current as Readonly<Record<string, JsonValue>>;
    if (!Object.hasOwn(record, seg)) {
      return undefined;
    }
    current = record[seg];
  }

  return current;
}

/**
 * Resolves a literal value, `{ $bind: pointer }` (surface private dataModel), or
 * `{ $state: pointer }` (public world state only).
 */
export function resolveA2UIBinding(
  value: unknown,
  dataModel: Readonly<JsonObject>,
  publicWorldState: Readonly<JsonObject>,
): unknown {
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1) {
      const onlyKey = keys[0];
      if (onlyKey === '$bind' && typeof value['$bind'] === 'string') {
        return readSafeJsonPointer(dataModel, value['$bind']);
      }
      if (onlyKey === '$state' && typeof value['$state'] === 'string') {
        return readSafeJsonPointer(publicWorldState, value['$state']);
      }
    }
  }
  return value;
}

type DagValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'missing_root' | 'cycle' | 'max_depth' };

function validateComponentDag(
  components: Readonly<Record<string, A2UIComponentNode>>,
  rootId: string,
): DagValidationResult {
  if (!Object.hasOwn(components, rootId)) {
    return { ok: false, reason: 'missing_root' };
  }

  // 0 = unvisited, 1 = visiting (on active DFS stack), 2 = visited
  const color = new Map<string, 0 | 1 | 2>();
  const maxSubtreeDepth = new Map<string, number>();

  function dfs(nodeId: string, currentDepth: number): DagValidationResult {
    if (currentDepth > MAX_A2UI_TREE_DEPTH) {
      return { ok: false, reason: 'max_depth' };
    }
    const state = color.get(nodeId) ?? 0;
    if (state === 1) {
      return { ok: false, reason: 'cycle' };
    }
    if (state === 2) {
      const subDepth = maxSubtreeDepth.get(nodeId) ?? 1;
      if (currentDepth - 1 + subDepth > MAX_A2UI_TREE_DEPTH) {
        return { ok: false, reason: 'max_depth' };
      }
      return { ok: true };
    }

    color.set(nodeId, 1);
    const node = components[nodeId];
    let tallestChild = 0;

    if (node?.children !== undefined) {
      for (const childId of node.children) {
        if (FORBIDDEN_POINTER_SEGMENTS.has(childId) || !Object.hasOwn(components, childId)) {
          continue;
        }
        const childRes = dfs(childId, currentDepth + 1);
        if (!childRes.ok) {
          return childRes;
        }
        const childHeight = maxSubtreeDepth.get(childId) ?? 1;
        if (childHeight > tallestChild) {
          tallestChild = childHeight;
        }
      }
    }

    color.set(nodeId, 2);
    maxSubtreeDepth.set(nodeId, 1 + tallestChild);
    return { ok: true };
  }

  // First check reachable tree from rootId for cycles and depth.
  const rootResult = dfs(rootId, 1);
  if (!rootResult.ok) {
    return rootResult;
  }

  // Also check any unreachable component subgraphs for cycles.
  for (const id of Object.keys(components)) {
    if ((color.get(id) ?? 0) === 0) {
      const subResult = dfs(id, 1);
      if (!subResult.ok) {
        return subResult;
      }
    }
  }

  return { ok: true };
}

/**
 * Pure state fold over active A2UI surfaces enforcing surface count, component count,
 * DAG acyclicity, and max tree depth limits. Invalid messages preserve the previous
 * surface snapshot and append diagnostic entries to `reconciledNotes`.
 */
export function applyA2UIMessages(
  currentSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>,
  messages: readonly A2UIProtocolMessage[],
): A2UIMergeOutcome {
  const next: Record<string, A2UISurfaceSnapshot> = {};
  for (const key of Object.keys(currentSurfaces)) {
    if (!FORBIDDEN_POINTER_SEGMENTS.has(key) && Object.hasOwn(currentSurfaces, key)) {
      const existing = currentSurfaces[key];
      if (existing !== undefined) {
        next[key] = existing;
      }
    }
  }

  const notes: string[] = [];

  for (const message of messages) {
    if (message.surfaceId.length === 0 || FORBIDDEN_POINTER_SEGMENTS.has(message.surfaceId)) {
      notes.push(`a2ui_invalid_surface_id:${message.surfaceId}`);
      continue;
    }

    switch (message.type) {
      case 'createSurface': {
        const exists = Object.hasOwn(next, message.surfaceId);
        if (!exists && Object.keys(next).length >= MAX_ACTIVE_A2UI_SURFACES) {
          notes.push(`a2ui_max_surfaces_exceeded:${message.surfaceId}`);
          break;
        }
        next[message.surfaceId] = {
          surfaceId: message.surfaceId,
          slot: message.slot,
          ...(message.anchorTurn !== undefined ? { anchorTurn: message.anchorTurn } : {}),
          components: {},
          dataModel: {},
        };
        break;
      }

      case 'updateComponents': {
        const existing = next[message.surfaceId];
        if (existing === undefined) {
          notes.push(`a2ui_unknown_surface:${message.surfaceId}`);
          break;
        }
        if (FORBIDDEN_POINTER_SEGMENTS.has(message.rootId)) {
          notes.push(`a2ui_invalid_root_id:${message.surfaceId}`);
          break;
        }

        const candidateComponents: Record<string, A2UIComponentNode> = {};
        for (const key of Object.keys(existing.components)) {
          if (!FORBIDDEN_POINTER_SEGMENTS.has(key) && Object.hasOwn(existing.components, key)) {
            const node = existing.components[key];
            if (node !== undefined) {
              candidateComponents[key] = node;
            }
          }
        }

        let invalidNode = false;
        for (const node of message.components) {
          if (node.id.length === 0 || FORBIDDEN_POINTER_SEGMENTS.has(node.id)) {
            notes.push(`a2ui_invalid_component_id:${message.surfaceId}`);
            invalidNode = true;
            break;
          }
          candidateComponents[node.id] = node;
        }
        if (invalidNode) {
          break;
        }

        if (Object.keys(candidateComponents).length > MAX_A2UI_COMPONENTS_PER_SURFACE) {
          notes.push(`a2ui_max_components_exceeded:${message.surfaceId}`);
          break;
        }

        const dagCheck = validateComponentDag(candidateComponents, message.rootId);
        if (!dagCheck.ok) {
          if (dagCheck.reason === 'cycle') {
            notes.push(`a2ui_cycle_detected:${message.surfaceId}`);
          } else if (dagCheck.reason === 'max_depth') {
            notes.push(`a2ui_max_depth_exceeded:${message.surfaceId}`);
          } else {
            notes.push(`a2ui_missing_root:${message.surfaceId}`);
          }
          break;
        }

        next[message.surfaceId] = {
          surfaceId: existing.surfaceId,
          slot: existing.slot,
          ...(existing.anchorTurn !== undefined ? { anchorTurn: existing.anchorTurn } : {}),
          rootId: message.rootId,
          components: candidateComponents,
          dataModel: existing.dataModel,
        };
        break;
      }

      case 'updateDataModel': {
        const existing = next[message.surfaceId];
        if (existing === undefined) {
          notes.push(`a2ui_unknown_surface:${message.surfaceId}`);
          break;
        }
        const merged = mergeWorldState(existing.dataModel, message.mergeData);
        for (const note of merged.reconciledNotes) {
          notes.push(`a2ui_data:${message.surfaceId}:${note}`);
        }
        next[message.surfaceId] = {
          surfaceId: existing.surfaceId,
          slot: existing.slot,
          ...(existing.anchorTurn !== undefined ? { anchorTurn: existing.anchorTurn } : {}),
          ...(existing.rootId !== undefined ? { rootId: existing.rootId } : {}),
          components: existing.components,
          dataModel: merged.nextState,
        };
        break;
      }

      case 'deleteSurface': {
        delete next[message.surfaceId];
        break;
      }

      default:
        assertNever(message);
    }
  }

  return {
    surfaces: next,
    reconciledNotes: notes,
  };
}
