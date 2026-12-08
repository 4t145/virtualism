import { isPlainObject, type JsonObject, type JsonValue } from '../ids.ts';
import type { StateContractDef, StateFieldSchema } from '../manifest.ts';

const FORBIDDEN_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

function resolveMaxRef(
  root: Readonly<Record<string, JsonValue>>,
  parent: Readonly<Record<string, JsonValue>>,
  maxRef: string,
): number | undefined {
  if (!maxRef.includes('.')) {
    if (FORBIDDEN_PATH_SEGMENTS.has(maxRef) || !Object.hasOwn(parent, maxRef)) {
      return undefined;
    }
    const siblingVal = parent[maxRef];
    return typeof siblingVal === 'number' && Number.isFinite(siblingVal) ? siblingVal : undefined;
  }

  const segments = maxRef.split('.');
  let current: JsonValue | undefined = root;
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      FORBIDDEN_PATH_SEGMENTS.has(segment) ||
      !isPlainObject(current) ||
      !Object.hasOwn(current, segment)
    ) {
      return undefined;
    }
    current = (current as Readonly<Record<string, JsonValue>>)[segment];
  }
  return typeof current === 'number' && Number.isFinite(current) ? current : undefined;
}

function clampObjectByFields(
  root: Record<string, JsonValue>,
  target: Record<string, JsonValue>,
  fields: Readonly<Record<string, StateFieldSchema>>,
  pathPrefix: string,
  notes: string[],
): void {
  for (const key of Object.keys(fields)) {
    if (FORBIDDEN_PATH_SEGMENTS.has(key) || !Object.hasOwn(target, key)) {
      continue;
    }
    const schema = fields[key];
    if (schema === undefined) {
      continue;
    }
    const val = target[key];
    if (val === undefined) {
      continue;
    }
    const fieldPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;

    if (schema.kind === 'number' || schema.kind === 'integer') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        continue;
      }
      let nextVal = val;
      if (schema.kind === 'integer' && !Number.isInteger(nextVal)) {
        nextVal = normalizeZero(Math.trunc(nextVal));
        notes.push(`coerced_integer:${fieldPath}`);
      }

      const effectiveMin =
        schema.min !== undefined && Number.isFinite(schema.min) ? schema.min : -Infinity;
      let effectiveMax =
        schema.max !== undefined && Number.isFinite(schema.max) ? schema.max : Infinity;
      if (schema.maxRef !== undefined) {
        const referencedMax = resolveMaxRef(root, target, schema.maxRef);
        if (referencedMax !== undefined) {
          effectiveMax = Math.min(effectiveMax, referencedMax);
        }
      }

      if (effectiveMin <= effectiveMax) {
        nextVal = Math.min(effectiveMax, Math.max(effectiveMin, nextVal));
        if (schema.kind === 'integer' && !Number.isInteger(nextVal)) {
          nextVal = Math.trunc(nextVal);
        }
      }
      target[key] = normalizeZero(nextVal);
      continue;
    }

    if (schema.kind === 'object') {
      if (isPlainObject(val)) {
        clampObjectByFields(
          root,
          val as Record<string, JsonValue>,
          schema.properties,
          fieldPath,
          notes,
        );
      }
      continue;
    }

    if (schema.kind === 'collection') {
      if (isPlainObject(val)) {
        const collectionObj = val as Record<string, JsonValue>;
        for (const itemId of Object.keys(collectionObj)) {
          if (FORBIDDEN_PATH_SEGMENTS.has(itemId) || !Object.hasOwn(collectionObj, itemId)) {
            continue;
          }
          const itemVal = collectionObj[itemId];
          if (isPlainObject(itemVal)) {
            clampObjectByFields(
              root,
              itemVal as Record<string, JsonValue>,
              schema.itemFields,
              `${fieldPath}.${itemId}`,
              notes,
            );
          }
        }
      }
    }
  }
}

/**
 * Phase B of Merge-then-Clamp: coerces `integer` fields and clamps numeric leaves against
 * static `min`/`max` and dynamic sibling or root-dotted `maxRef` bounds.
 */
export function clampMergedState(
  mergedState: Record<string, JsonValue>,
  contract: Readonly<StateContractDef>,
  notes: string[],
): JsonObject {
  clampObjectByFields(mergedState, mergedState, contract.fields, '', notes);
  return mergedState;
}
