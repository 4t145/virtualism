import {
  type A2UIUserAction,
  canonicalJsonStringify,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  readSafeJsonPointer,
} from '@virtualism/shared';
import type { z } from 'zod';
import type {
  A2UICatalogComponent,
  A2UICatalogEntry,
  TavernA2UIService,
  TavernA2UISnapshot,
} from '../../../shared/a2ui.ts';
import { createObservableStore } from '../../../shared/store.ts';

const FORBIDDEN_POINTER_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

export const A2UI_BUILTIN_COMPONENT_NAMES = [
  'Card',
  'Row',
  'Column',
  'Grid',
  'Tabs',
  'Collapsible',
  'Separator',
  'Text',
  'Badge',
  'StatBar',
  'KeyValueList',
  'Button',
  'TextField',
  'Slider',
  'Select',
  'Switch',
] as const;

export type BuiltInA2UIComponentName = (typeof A2UI_BUILTIN_COMPONENT_NAMES)[number];

function unescapePointerSegment(raw: string): string | undefined {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    if (ch !== '~') {
      out += ch;
      continue;
    }
    const next = raw.charAt(i + 1);
    if (next === '0') {
      out += '~';
      i += 1;
    } else if (next === '1') {
      out += '/';
      i += 1;
    } else {
      return undefined;
    }
  }
  return out;
}

function parseSafePointerSegments(pointer: string): readonly string[] | undefined {
  if (!pointer.startsWith('/')) {
    return undefined;
  }
  const rawSegments = pointer.slice(1).split('/');
  const parsed: string[] = [];
  for (const rawSeg of rawSegments) {
    const seg = unescapePointerSegment(rawSeg);
    if (seg === undefined || seg.length === 0 || FORBIDDEN_POINTER_SEGMENTS.has(seg)) {
      return undefined;
    }
    parsed.push(seg);
  }
  return parsed.length > 0 ? parsed : undefined;
}

function writeSegmentsRecursive(
  current: Readonly<JsonObject>,
  segments: readonly string[],
  depth: number,
  nextValue: JsonValue,
): JsonObject {
  const key = segments[depth];
  if (key === undefined) {
    return current;
  }
  if (depth === segments.length - 1) {
    return {
      ...current,
      [key]: nextValue,
    };
  }
  const existing = Object.hasOwn(current, key) ? current[key] : undefined;
  const childObj: JsonObject = isPlainObject(existing) ? existing : {};
  return {
    ...current,
    [key]: writeSegmentsRecursive(childObj, segments, depth + 1, nextValue),
  };
}

/**
 * Immutably writes a value into a Surface `dataModel` at an RFC 6901 JSON Pointer.
 * Rejects prototype-pollution segments and malformed `~` escapes safely.
 */
export function writeSafeJsonPointer(
  root: Readonly<JsonObject>,
  pointer: string,
  nextValue: JsonValue,
): JsonObject {
  const segments = parseSafePointerSegments(pointer);
  if (segments === undefined) {
    return root;
  }
  return writeSegmentsRecursive(root, segments, 0, nextValue);
}

export interface ResolvedNodeProps {
  readonly props: Readonly<Record<string, unknown>>;
  readonly bindPointers: Readonly<Record<string, string>>;
}

function resolveBindingDeep(
  value: unknown,
  dataModel: Readonly<JsonObject>,
  publicWorldState: Readonly<JsonObject>,
  depth: number,
): unknown {
  if (depth > 16) {
    return value;
  }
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
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (FORBIDDEN_POINTER_SEGMENTS.has(key) || !Object.hasOwn(value, key)) {
        continue;
      }
      out[key] = resolveBindingDeep(value[key], dataModel, publicWorldState, depth + 1);
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveBindingDeep(item, dataModel, publicWorldState, depth + 1));
  }
  return value;
}

/**
 * Resolves `{ $bind: pointer }` (surface `dataModel`) and `{ $state: pointer }`
 * (strictly public `worldState`) across a node's props while recording top-level
 * `$bind` pointers for two-way controlled inputs.
 */
export function resolveA2UINodeProps(
  rawProps: Readonly<Record<string, JsonValue>> | undefined,
  dataModel: Readonly<JsonObject>,
  publicWorldState: Readonly<JsonObject>,
): ResolvedNodeProps {
  if (rawProps === undefined) {
    return { props: {}, bindPointers: {} };
  }

  const resolved: Record<string, unknown> = {};
  const bindPointers: Record<string, string> = {};

  for (const key of Object.keys(rawProps)) {
    if (FORBIDDEN_POINTER_SEGMENTS.has(key) || !Object.hasOwn(rawProps, key)) {
      continue;
    }
    const rawVal = rawProps[key];
    if (isPlainObject(rawVal)) {
      const valKeys = Object.keys(rawVal);
      if (valKeys.length === 1 && valKeys[0] === '$bind' && typeof rawVal['$bind'] === 'string') {
        bindPointers[key] = rawVal['$bind'];
      }
    }
    resolved[key] = resolveBindingDeep(rawVal, dataModel, publicWorldState, 0);
  }

  return { props: resolved, bindPointers };
}

/**
 * Deterministically formats a `mode: 'turn'` `A2UIUserAction` prompt with canonical
 * `<ui_action surface="..." action="...">...</ui_action>` payload when present.
 */
export function formatA2UITurnActionPrompt(
  action: Extract<A2UIUserAction, { readonly mode: 'turn' }>,
): string {
  if (action.payload === undefined) {
    return action.playerPrompt;
  }
  const canonicalPayload = canonicalJsonStringify(action.payload);
  return `${action.playerPrompt}\n<ui_action surface="${action.surfaceId}" action="${action.actionId}">${canonicalPayload}</ui_action>`;
}

interface StoredCatalogEntry {
  readonly id: number;
  readonly entry: A2UICatalogEntry<unknown>;
}

/**
 * Creates a live, reversible A2UI component catalog service (`ctx.tavernA2UI`).
 * Later registrations for the same name shadow earlier ones; disposing restores the previous entry.
 */
export function createTavernA2UIService(): TavernA2UIService {
  const stacks = new Map<string, StoredCatalogEntry[]>();
  let nextEntryId = 1;
  let revision = 0;

  const listNames = (): readonly string[] => [...stacks.keys()].sort();

  const store = createObservableStore<TavernA2UISnapshot>({
    revision: 0,
    componentNames: [],
  });

  const publish = (): void => {
    revision += 1;
    store.set({
      revision,
      componentNames: listNames(),
    });
  };

  return {
    getSnapshot(): TavernA2UISnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    registerCatalogComponent<Props>(
      name: string,
      propsSchema: z.ZodType<Props>,
      component: A2UICatalogComponent<Props>,
    ): () => void {
      const normalizedName = name.trim();
      const entryId = nextEntryId++;
      const stored: StoredCatalogEntry = {
        id: entryId,
        entry: {
          name: normalizedName,
          propsSchema,
          component: (props, ctx) => component(props as Readonly<Props>, ctx),
        },
      };

      const stack = stacks.get(normalizedName) ?? [];
      stack.push(stored);
      stacks.set(normalizedName, stack);
      publish();

      let disposed = false;
      return () => {
        if (disposed) {
          return;
        }
        disposed = true;
        const currentStack = stacks.get(normalizedName);
        if (currentStack === undefined) {
          return;
        }
        const idx = currentStack.findIndex((item) => item.id === entryId);
        if (idx !== -1) {
          currentStack.splice(idx, 1);
        }
        if (currentStack.length === 0) {
          stacks.delete(normalizedName);
        }
        publish();
      };
    },

    getComponent(name: string): A2UICatalogEntry<unknown> | undefined {
      const stack = stacks.get(name);
      if (stack === undefined || stack.length === 0) {
        return undefined;
      }
      return stack[stack.length - 1]?.entry;
    },

    listComponentNames(): readonly string[] {
      return listNames();
    },
  };
}
