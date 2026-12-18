import { compareUtf16, isPlainObject, type JsonObject, type JsonValue } from './ids.ts';
import type { StateContractDef, StateFieldSchema } from './manifest.ts';
import { clampMergedState } from './state-merge/clamp.ts';

export const MAX_STATE_MERGE_DEPTH = 16;

const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

export interface MergeWorldStateOptions {
  /**
   * Whether writes to `visibility === 'secret'` fields or subtrees are permitted.
   * Defaults to `false` so LLM `commit_turn_effects` calls cannot tamper with secret state.
   */
  readonly allowSecretWrites?: boolean;
}

export interface StateMergeOutcome {
  readonly nextState: JsonObject;
  readonly reconciledNotes: readonly string[];
}

interface DeltaOperator {
  readonly $delta: number;
}

function isDeltaOperator(value: unknown): value is DeltaOperator {
  if (!isPlainObject(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== '$delta') {
    return false;
  }
  const deltaVal = value['$delta'];
  return typeof deltaVal === 'number' && Number.isFinite(deltaVal);
}

function hasSecretSchemaDescendant(schema: StateFieldSchema | undefined): boolean {
  if (schema === undefined) {
    return false;
  }
  if (schema.visibility === 'secret') {
    return true;
  }
  if (schema.kind === 'object') {
    for (const key of Object.keys(schema.properties)) {
      if (hasSecretSchemaDescendant(schema.properties[key])) {
        return true;
      }
    }
    return false;
  }
  if (schema.kind === 'collection') {
    for (const key of Object.keys(schema.itemFields)) {
      if (hasSecretSchemaDescendant(schema.itemFields[key])) {
        return true;
      }
    }
    return false;
  }
  return false;
}

function cloneJsonSafe(value: JsonValue, depth: number): JsonValue {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'number' && value === 0 ? 0 : value;
  }
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return Array.isArray(value) ? [] : {};
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonSafe(item, depth + 1));
  }
  const source = value as Readonly<Record<string, JsonValue>>;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || !Object.hasOwn(source, key)) {
      continue;
    }
    const item = source[key];
    if (item !== undefined) {
      out[key] = cloneJsonSafe(item, depth + 1);
    }
  }
  return out;
}

function cloneJsonObjectSafe(obj: Readonly<JsonObject>, depth: number): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return out;
  }
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || !Object.hasOwn(obj, key)) {
      continue;
    }
    const val = obj[key];
    if (val !== undefined) {
      out[key] = cloneJsonSafe(val, depth + 1);
    }
  }
  return out;
}

type SchemaContainer =
  | { readonly kind: 'fields'; readonly fields: Readonly<Record<string, StateFieldSchema>> }
  | { readonly kind: 'collection'; readonly itemFields: Readonly<Record<string, StateFieldSchema>> }
  | undefined;

function lookupFieldSchema(container: SchemaContainer, key: string): StateFieldSchema | undefined {
  if (container === undefined) {
    return undefined;
  }
  if (container.kind === 'fields') {
    return Object.hasOwn(container.fields, key) ? container.fields[key] : undefined;
  }
  return {
    kind: 'object',
    properties: container.itemFields,
  };
}

function childSchemaContainer(schema: StateFieldSchema | undefined): SchemaContainer {
  if (schema === undefined) {
    return undefined;
  }
  if (schema.kind === 'object') {
    return { kind: 'fields', fields: schema.properties };
  }
  if (schema.kind === 'collection') {
    return { kind: 'collection', itemFields: schema.itemFields };
  }
  return undefined;
}

function mergeObjectPhaseA(
  baseObj: Readonly<JsonObject>,
  deltaObj: Readonly<JsonObject>,
  schemaContainer: SchemaContainer,
  parentSecret: boolean,
  allowSecretWrites: boolean,
  pathPrefix: string,
  depth: number,
  notes: string[],
): Record<string, JsonValue> {
  const result = cloneJsonObjectSafe(baseObj, depth);

  for (const key of Object.keys(deltaObj)) {
    const fieldPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      notes.push(`forbidden_key:${fieldPath}`);
      continue;
    }
    if (!Object.hasOwn(deltaObj, key)) {
      continue;
    }

    const fieldSchema = lookupFieldSchema(schemaContainer, key);
    const isSecret = parentSecret || fieldSchema?.visibility === 'secret';
    if (isSecret && !allowSecretWrites) {
      notes.push(`secret_field_protected:${fieldPath}`);
      continue;
    }

    const patchVal = deltaObj[key];
    if (patchVal === undefined) {
      continue;
    }
    const hasBase = Object.hasOwn(result, key);
    const baseVal = hasBase ? result[key] : undefined;

    if (patchVal === null) {
      if (
        !allowSecretWrites &&
        fieldSchema?.kind === 'object' &&
        hasSecretSchemaDescendant(fieldSchema)
      ) {
        notes.push(`secret_field_protected:${fieldPath}`);
        continue;
      }
      delete result[key];
      continue;
    }

    if (isDeltaOperator(patchVal)) {
      if (baseVal === undefined) {
        const sum = 0 + patchVal.$delta;
        result[key] = sum === 0 ? 0 : sum;
      } else if (typeof baseVal === 'number' && Number.isFinite(baseVal)) {
        const sum = baseVal + patchVal.$delta;
        if (Number.isFinite(sum)) {
          result[key] = sum === 0 ? 0 : sum;
        } else {
          notes.push(`non_finite_number:${fieldPath}`);
        }
      } else {
        notes.push(`type_mismatch:${fieldPath}`);
      }
      continue;
    }

    if (Array.isArray(patchVal)) {
      if (
        !allowSecretWrites &&
        fieldSchema?.kind === 'object' &&
        hasSecretSchemaDescendant(fieldSchema)
      ) {
        notes.push(`secret_field_protected:${fieldPath}`);
        continue;
      }
      result[key] = cloneJsonSafe(patchVal, depth + 1);
      continue;
    }

    if (isPlainObject(patchVal)) {
      if (depth + 1 > MAX_STATE_MERGE_DEPTH) {
        notes.push(`max_depth_exceeded:${fieldPath}`);
        continue;
      }
      const nextBase: Readonly<JsonObject> = isPlainObject(baseVal)
        ? (baseVal as Readonly<JsonObject>)
        : {};
      result[key] = mergeObjectPhaseA(
        nextBase,
        patchVal as Readonly<JsonObject>,
        childSchemaContainer(fieldSchema),
        isSecret,
        allowSecretWrites,
        fieldPath,
        depth + 1,
        notes,
      );
      continue;
    }

    if (typeof patchVal === 'number' && !Number.isFinite(patchVal)) {
      notes.push(`non_finite_number:${fieldPath}`);
      continue;
    }

    if (
      !allowSecretWrites &&
      fieldSchema?.kind === 'object' &&
      hasSecretSchemaDescendant(fieldSchema)
    ) {
      notes.push(`secret_field_protected:${fieldPath}`);
      continue;
    }

    result[key] = typeof patchVal === 'number' && patchVal === 0 ? 0 : patchVal;
  }

  return result;
}

/**
 * Homomorphic recursive merge matching `<current_state>` tree shape (RFC 7396 + `$delta`)
 * followed by two-phase global integer coercion and `[min, max/maxRef]` clamping.
 */
export function mergeWorldState(
  baseState: Readonly<JsonObject>,
  deltaTree: Readonly<JsonObject>,
  contract?: Readonly<StateContractDef>,
  options?: Readonly<MergeWorldStateOptions>,
): StateMergeOutcome {
  const allowSecretWrites = options?.allowSecretWrites === true;
  const notes: string[] = [];

  const rootSchema: SchemaContainer =
    contract !== undefined ? { kind: 'fields', fields: contract.fields } : undefined;

  const merged = mergeObjectPhaseA(
    baseState,
    deltaTree,
    rootSchema,
    false,
    allowSecretWrites,
    '',
    0,
    notes,
  );

  const nextState = contract !== undefined ? clampMergedState(merged, contract, notes) : merged;

  return {
    nextState,
    reconciledNotes: notes,
  };
}

function backfillMissingDefaultsObject(
  existingObj: Readonly<JsonObject>,
  defaultsObj: Readonly<JsonObject>,
  schemaContainer: SchemaContainer,
  depth: number,
): Record<string, JsonValue> {
  const result = cloneJsonObjectSafe(existingObj, depth);
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return result;
  }

  for (const key of Object.keys(defaultsObj)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || !Object.hasOwn(defaultsObj, key)) {
      continue;
    }
    const defaultVal = defaultsObj[key];
    if (defaultVal === undefined) {
      continue;
    }

    const fieldSchema = lookupFieldSchema(schemaContainer, key);

    if (!Object.hasOwn(result, key)) {
      result[key] = cloneJsonSafe(defaultVal, depth + 1);
      continue;
    }

    const existingVal = result[key];
    if (
      isPlainObject(existingVal) &&
      isPlainObject(defaultVal) &&
      depth + 1 <= MAX_STATE_MERGE_DEPTH
    ) {
      const existingRecord = existingVal as Readonly<JsonObject>;
      const defaultRecord = defaultVal as Readonly<JsonObject>;
      if (fieldSchema?.kind === 'collection') {
        // Never resurrect collection entries that the player removed during play; only backfill
        // newly introduced properties on entries that still exist in `existingRecord`.
        const nextCollection = cloneJsonObjectSafe(existingRecord, depth + 1);
        const itemContainer: SchemaContainer = { kind: 'fields', fields: fieldSchema.itemFields };
        for (const itemId of Object.keys(nextCollection)) {
          if (
            FORBIDDEN_OBJECT_KEYS.has(itemId) ||
            !Object.hasOwn(nextCollection, itemId) ||
            !Object.hasOwn(defaultRecord, itemId)
          ) {
            continue;
          }
          const existingItem = nextCollection[itemId];
          const defaultItem = defaultRecord[itemId];
          if (
            isPlainObject(existingItem) &&
            isPlainObject(defaultItem) &&
            depth + 2 <= MAX_STATE_MERGE_DEPTH
          ) {
            nextCollection[itemId] = backfillMissingDefaultsObject(
              existingItem as Readonly<JsonObject>,
              defaultItem as Readonly<JsonObject>,
              itemContainer,
              depth + 2,
            );
          }
        }
        result[key] = nextCollection;
      } else {
        result[key] = backfillMissingDefaultsObject(
          existingRecord,
          defaultRecord,
          childSchemaContainer(fieldSchema),
          depth + 1,
        );
      }
    }
  }

  return result;
}

/**
 * Reconciles an existing playthrough's `worldState` against an updated scenario's
 * `initialWorldState` and optional `StateContractDef` during an in-place prompt sync:
 * - Preserves 100% of existing player-mutated values (including explicit `null`, arrays,
 *   secrets, and collection entries — never resurrecting deleted items from a `collection`);
 * - Backfills newly introduced top-level keys and nested object properties from `initialWorldState`;
 * - Applies Phase B `clampMergedState` against the updated contract when provided.
 */
export function reconcileWorldStateForScenarioUpdate(
  existingState: Readonly<JsonObject>,
  initialWorldState: Readonly<JsonObject>,
  contract?: Readonly<StateContractDef>,
): JsonObject {
  const rootSchema: SchemaContainer =
    contract !== undefined ? { kind: 'fields', fields: contract.fields } : undefined;
  const reconciled = backfillMissingDefaultsObject(existingState, initialWorldState, rootSchema, 0);
  if (contract === undefined) {
    return reconciled;
  }
  const notes: string[] = [];
  return clampMergedState(reconciled, contract, notes);
}

function composeDeltasRecursive(
  firstDelta: Readonly<JsonObject>,
  secondDelta: Readonly<JsonObject>,
  depth: number,
): JsonObject {
  const result = cloneJsonObjectSafe(firstDelta, depth);
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return result;
  }

  for (const key of Object.keys(secondDelta)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || !Object.hasOwn(secondDelta, key)) {
      continue;
    }
    const bVal = secondDelta[key];
    if (bVal === undefined) {
      continue;
    }
    const hasA = Object.hasOwn(result, key);
    const aVal = hasA ? result[key] : undefined;

    if (!hasA || aVal === undefined) {
      result[key] = cloneJsonSafe(bVal, depth + 1);
      continue;
    }

    if (bVal === null) {
      result[key] = null;
      continue;
    }

    if (isDeltaOperator(bVal)) {
      if (aVal === null) {
        // Rule 1: deleting a key then applying {$delta: d} yields scalar d (0 + d).
        result[key] = bVal.$delta === 0 ? 0 : bVal.$delta;
      } else if (typeof aVal === 'number' && Number.isFinite(aVal)) {
        // Rule 2: absolute numeric assignment followed by {$delta: d} yields scalar a + d.
        const sum = aVal + bVal.$delta;
        result[key] = sum === 0 ? 0 : sum;
      } else if (isDeltaOperator(aVal)) {
        // Rule 3: consecutive {$delta: d1} then {$delta: d2} yields {$delta: d1 + d2}.
        const sum = aVal.$delta + bVal.$delta;
        result[key] = { $delta: sum === 0 ? 0 : sum };
      } else {
        result[key] = cloneJsonSafe(bVal, depth + 1);
      }
      continue;
    }

    if (
      isPlainObject(aVal) &&
      isPlainObject(bVal) &&
      !isDeltaOperator(aVal) &&
      depth + 1 <= MAX_STATE_MERGE_DEPTH
    ) {
      result[key] = composeDeltasRecursive(
        aVal as Readonly<JsonObject>,
        bVal as Readonly<JsonObject>,
        depth + 1,
      );
      continue;
    }

    result[key] = cloneJsonSafe(bVal, depth + 1);
  }

  return result;
}

/**
 * Composes two partial delta trees without intermediate clamping so that, outside
 * saturation bounds, `merge(merge(S, A), B) === merge(S, composeStateDeltas(A, B))`.
 */
export function composeStateDeltas(
  firstDelta: Readonly<JsonObject>,
  secondDelta: Readonly<JsonObject>,
): JsonObject {
  return composeDeltasRecursive(firstDelta, secondDelta, 0);
}

function projectPublicValue(
  value: JsonValue,
  schema: StateFieldSchema | undefined,
  depth: number,
): JsonValue | undefined {
  if (schema?.visibility === 'secret') {
    return undefined;
  }
  if (value === null || typeof value !== 'object') {
    return typeof value === 'number' && value === 0 ? 0 : value;
  }
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return Array.isArray(value) ? [] : {};
  }
  if (Array.isArray(value)) {
    const out: JsonValue[] = [];
    for (const item of value) {
      const projected = projectPublicValue(item, undefined, depth + 1);
      if (projected !== undefined) {
        out.push(projected);
      }
    }
    return out;
  }

  const source = value as Readonly<Record<string, JsonValue>>;
  const childContainer = childSchemaContainer(schema);
  return projectPublicObject(source, childContainer, depth + 1);
}

function projectPublicObject(
  source: Readonly<JsonObject>,
  schemaContainer: SchemaContainer,
  depth: number,
): JsonObject {
  const keys = Object.keys(source)
    .filter((k) => !FORBIDDEN_OBJECT_KEYS.has(k) && Object.hasOwn(source, k))
    .sort(compareUtf16);

  const out: Record<string, JsonValue> = {};
  for (const key of keys) {
    const fieldSchema = lookupFieldSchema(schemaContainer, key);
    if (fieldSchema?.visibility === 'secret') {
      continue;
    }
    const rawVal = source[key];
    if (rawVal === undefined) {
      continue;
    }
    const projected = projectPublicValue(rawVal, fieldSchema, depth);
    if (projected !== undefined) {
      out[key] = projected;
    }
  }
  return out;
}

/**
 * Strips all `visibility: 'secret'` leaves and subtrees while retaining declared public
 * empty `{}` containers and sorting object keys by UTF-16 code units.
 */
export function projectPublicStateView(
  state: Readonly<JsonObject>,
  contract?: Readonly<StateContractDef>,
): JsonObject {
  const rootSchema: SchemaContainer =
    contract !== undefined ? { kind: 'fields', fields: contract.fields } : undefined;
  return projectPublicObject(state, rootSchema, 0);
}

/**
 * Deterministic single-line minified JSON serializer with recursive UTF-16 key ordering.
 */
export function canonicalJsonStringify(value: JsonValue): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return 'null';
    }
    return JSON.stringify(value === 0 ? 0 : value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((item) => canonicalJsonStringify(item));
    return `[${parts.join(',')}]`;
  }
  const obj = value as Readonly<Record<string, JsonValue>>;
  const keys = Object.keys(obj)
    .filter((k) => !FORBIDDEN_OBJECT_KEYS.has(k) && Object.hasOwn(obj, k))
    .sort(compareUtf16);
  const entries: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined) {
      entries.push(`${JSON.stringify(key)}:${canonicalJsonStringify(val)}`);
    }
  }
  return `{${entries.join(',')}}`;
}

/**
 * Strips all `visibility: 'secret'` subtrees and emits single-line canonical JSON
 * with UTF-16 sorted keys for stable Tier 2 `<current_state>` injection.
 */
export function projectPublicStateCanonical(
  state: Readonly<JsonObject>,
  contract?: Readonly<StateContractDef>,
): string {
  return canonicalJsonStringify(projectPublicStateView(state, contract));
}
