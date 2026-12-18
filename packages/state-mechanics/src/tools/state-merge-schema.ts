import {
  assertNever,
  compareUtf16,
  type JsonObject,
  type JsonValue,
  MAX_STATE_MERGE_DEPTH,
  type StateContractDef,
  type StateFieldSchema,
} from '@virtualism/shared';

const MAX_FALLBACK_INFERENCE_DEPTH = 4;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function sanitizeFieldDescription(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : undefined;
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasAnyDeclaredKey(fields: Readonly<Record<string, StateFieldSchema>>): boolean {
  for (const key of Object.keys(fields)) {
    if (!FORBIDDEN_KEYS.has(key) && Object.hasOwn(fields, key) && fields[key] !== undefined) {
      return true;
    }
  }
  return false;
}

function sortedPublicFieldEntries(
  fields: Readonly<Record<string, StateFieldSchema>>,
): ReadonlyArray<readonly [string, StateFieldSchema]> {
  const keys = Object.keys(fields)
    .filter((key) => !FORBIDDEN_KEYS.has(key) && Object.hasOwn(fields, key))
    .sort(compareUtf16);
  const out: Array<readonly [string, StateFieldSchema]> = [];
  for (const key of keys) {
    const schema = fields[key];
    if (schema !== undefined && schema.visibility !== 'secret') {
      out.push([key, schema]);
    }
  }
  return out;
}

function hasVisibleSchemaContent(schema: StateFieldSchema, depth: number): boolean {
  if (schema.visibility === 'secret') {
    return false;
  }
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return true;
  }
  if (schema.kind === 'object') {
    if (!hasAnyDeclaredKey(schema.properties)) {
      return true;
    }
    return sortedPublicFieldEntries(schema.properties).some(([, child]) =>
      hasVisibleSchemaContent(child, depth + 1),
    );
  }
  if (schema.kind === 'collection') {
    if (!hasAnyDeclaredKey(schema.itemFields)) {
      return true;
    }
    return sortedPublicFieldEntries(schema.itemFields).some(([, child]) =>
      hasVisibleSchemaContent(child, depth + 1),
    );
  }
  return true;
}

function dedupeEnumValues(values: readonly string[] | undefined): readonly string[] | undefined {
  if (values === undefined || values.length === 0) {
    return undefined;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out.length > 0 ? out : undefined;
}

function buildNumericSchema(
  options: Readonly<{
    readonly kind: 'number' | 'integer';
    readonly min?: number;
    readonly max?: number;
    readonly description?: string;
    readonly allowDelta: boolean;
  }>,
): Record<string, unknown> {
  const min =
    options.min !== undefined && Number.isFinite(options.min)
      ? normalizeZero(options.min)
      : undefined;
  const max =
    options.max !== undefined && Number.isFinite(options.max)
      ? normalizeZero(options.max)
      : undefined;
  const validBounds = min === undefined || max === undefined || min <= max;

  const directBranch: Record<string, unknown> = {
    type: options.kind,
    ...(validBounds && min !== undefined ? { minimum: min } : {}),
    ...(validBounds && max !== undefined ? { maximum: max } : {}),
  };

  if (!options.allowDelta) {
    return {
      ...directBranch,
      ...(options.description !== undefined ? { description: options.description } : {}),
    };
  }

  return {
    anyOf: [
      directBranch,
      {
        type: 'object',
        properties: {
          $delta: { type: 'number' },
        },
        required: ['$delta'],
        additionalProperties: false,
      },
    ],
    ...(options.description !== undefined ? { description: options.description } : {}),
  };
}

type JsonSampleKind = 'string' | 'boolean' | 'number' | 'array' | 'object';

function classifyJsonSample(value: JsonValue): JsonSampleKind | undefined {
  if (value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    return 'string';
  }
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? 'number' : undefined;
  }
  return Array.isArray(value) ? 'array' : 'object';
}

function inferMergedObjectProperties(
  samples: readonly JsonObject[],
  depth: number,
  allowDelta: boolean,
): Record<string, Record<string, unknown>> {
  if (samples.length === 0 || depth >= MAX_FALLBACK_INFERENCE_DEPTH) {
    return {};
  }

  const valuesByKey = new Map<string, JsonValue[]>();
  for (const sample of samples) {
    for (const key of Object.keys(sample)) {
      if (FORBIDDEN_KEYS.has(key) || !Object.hasOwn(sample, key)) {
        continue;
      }
      const val = sample[key];
      if (val === undefined || val === null) {
        continue;
      }
      let list = valuesByKey.get(key);
      if (list === undefined) {
        list = [];
        valuesByKey.set(key, list);
      }
      list.push(val);
    }
  }

  const keys = [...valuesByKey.keys()].sort(compareUtf16);
  const properties: Record<string, Record<string, unknown>> = {};
  for (const key of keys) {
    const values = valuesByKey.get(key);
    if (values === undefined || values.length === 0) {
      continue;
    }
    const inferred = inferConsensusJsonSchema(values, depth, allowDelta);
    if (inferred !== undefined) {
      properties[key] = inferred;
    }
  }
  return properties;
}

function inferConsensusJsonSchema(
  values: readonly JsonValue[],
  depth: number,
  allowDelta: boolean,
): Record<string, unknown> | undefined {
  if (values.length === 0) {
    return undefined;
  }

  let sharedKind: JsonSampleKind | undefined;
  for (const val of values) {
    const kind = classifyJsonSample(val);
    if (kind === undefined) {
      return undefined;
    }
    if (sharedKind === undefined) {
      sharedKind = kind;
    } else if (sharedKind !== kind) {
      return undefined;
    }
  }

  if (sharedKind === undefined) {
    return undefined;
  }

  switch (sharedKind) {
    case 'string':
      return { type: 'string' };
    case 'boolean':
      return { type: 'boolean' };
    case 'number':
      return buildNumericSchema({ kind: 'number', allowDelta });
    case 'array': {
      // Arrays are replaced atomically by mergeWorldState, so items never accept `$delta` objects.
      const flattenedItems: JsonValue[] = [];
      for (const val of values) {
        if (Array.isArray(val)) {
          flattenedItems.push(...val);
        }
      }
      const itemSchema =
        depth < MAX_FALLBACK_INFERENCE_DEPTH
          ? inferConsensusJsonSchema(flattenedItems, depth + 1, false)
          : undefined;
      return {
        type: 'array',
        ...(itemSchema !== undefined ? { items: itemSchema } : {}),
      };
    }
    case 'object': {
      if (depth >= MAX_FALLBACK_INFERENCE_DEPTH) {
        return { type: 'object', additionalProperties: true };
      }
      const objectSamples: JsonObject[] = [];
      for (const val of values) {
        if (isJsonObject(val)) {
          objectSamples.push(val);
        }
      }
      const subProps = inferMergedObjectProperties(objectSamples, depth + 1, allowDelta);
      return {
        type: 'object',
        ...(Object.keys(subProps).length > 0 ? { properties: subProps } : {}),
        additionalProperties: true,
      };
    }
    default:
      return assertNever(sharedKind);
  }
}

function inferJsonValueSchema(
  value: JsonValue | undefined,
  depth: number,
  allowDelta: boolean,
): Record<string, unknown> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return inferConsensusJsonSchema([value], depth, allowDelta);
}

function compileObjectProperties(
  fields: Readonly<Record<string, StateFieldSchema>>,
  initialObj: Readonly<JsonObject> | undefined,
  depth: number,
): Record<string, Record<string, unknown>> {
  const entries: Array<readonly [string, Record<string, unknown>]> = [];

  for (const [key, childSchema] of sortedPublicFieldEntries(fields)) {
    if (!hasVisibleSchemaContent(childSchema, depth)) {
      continue;
    }
    const childInitial =
      initialObj !== undefined && Object.hasOwn(initialObj, key) ? initialObj[key] : undefined;
    entries.push([key, compileFieldSchema(childSchema, childInitial, depth)]);
  }

  if (initialObj !== undefined) {
    const initialKeys = Object.keys(initialObj)
      .filter((key) => !FORBIDDEN_KEYS.has(key) && Object.hasOwn(initialObj, key))
      .sort(compareUtf16);
    for (const key of initialKeys) {
      // Never infer keys declared in `fields` (especially `visibility === 'secret'` entries).
      if (Object.hasOwn(fields, key)) {
        continue;
      }
      const inferred = inferJsonValueSchema(initialObj[key], 0, true);
      if (inferred !== undefined) {
        entries.push([key, inferred]);
      }
    }
  }

  entries.sort((a, b) => compareUtf16(a[0], b[0]));

  const properties: Record<string, Record<string, unknown>> = {};
  for (const [key, propSchema] of entries) {
    properties[key] = propSchema;
  }
  return properties;
}

function compileFieldSchema(
  schema: StateFieldSchema,
  initialValue: JsonValue | undefined,
  depth: number,
): Record<string, unknown> {
  const desc = sanitizeFieldDescription(schema.description);

  switch (schema.kind) {
    case 'number':
    case 'integer':
      return buildNumericSchema({
        kind: schema.kind,
        ...(schema.min !== undefined ? { min: schema.min } : {}),
        ...(schema.max !== undefined ? { max: schema.max } : {}),
        ...(desc !== undefined ? { description: desc } : {}),
        allowDelta: true,
      });

    case 'string': {
      const enumValues = dedupeEnumValues(schema.enumValues);
      return {
        type: 'string',
        ...(enumValues !== undefined ? { enum: [...enumValues] } : {}),
        ...(desc !== undefined ? { description: desc } : {}),
      };
    }

    case 'boolean':
      return {
        type: 'boolean',
        ...(desc !== undefined ? { description: desc } : {}),
      };

    case 'object': {
      if (depth >= MAX_STATE_MERGE_DEPTH) {
        return {
          type: 'object',
          additionalProperties: true,
          ...(desc !== undefined ? { description: desc } : {}),
        };
      }
      const initialObj = isJsonObject(initialValue) ? initialValue : undefined;
      const subProps = compileObjectProperties(schema.properties, initialObj, depth + 1);
      return {
        type: 'object',
        ...(Object.keys(subProps).length > 0 ? { properties: subProps } : {}),
        additionalProperties: true,
        ...(desc !== undefined ? { description: desc } : {}),
      };
    }

    case 'collection': {
      if (depth >= MAX_STATE_MERGE_DEPTH) {
        return {
          type: 'object',
          ...(desc !== undefined ? { description: desc } : {}),
          additionalProperties: {
            anyOf: [{ type: 'object', additionalProperties: true }, { type: 'null' }],
          },
        };
      }

      let itemProps: Record<string, Record<string, unknown>>;
      if (hasAnyDeclaredKey(schema.itemFields)) {
        itemProps = compileObjectProperties(schema.itemFields, undefined, depth + 1);
      } else if (isJsonObject(initialValue)) {
        const sampleEntries: JsonObject[] = [];
        for (const key of Object.keys(initialValue).sort(compareUtf16)) {
          if (FORBIDDEN_KEYS.has(key) || !Object.hasOwn(initialValue, key)) {
            continue;
          }
          const entryVal = initialValue[key];
          if (isJsonObject(entryVal)) {
            sampleEntries.push(entryVal);
          }
        }
        itemProps = inferMergedObjectProperties(sampleEntries, 0, true);
      } else {
        itemProps = {};
      }

      const itemObjectSchema: Record<string, unknown> = {
        type: 'object',
        ...(Object.keys(itemProps).length > 0 ? { properties: itemProps } : {}),
        additionalProperties: true,
      };

      return {
        type: 'object',
        ...(desc !== undefined ? { description: desc } : {}),
        additionalProperties: {
          anyOf: [itemObjectSchema, { type: 'null' }],
        },
      };
    }

    default:
      return assertNever(schema);
  }
}

/**
 * Compiles a session's public `StateContractDef` (plus fallback shapes inferred from
 * `initialWorldState`) into a structured JSON Schema for `commit_turn_effects.parameters.stateMerge`.
 *
 * Key invariants:
 * - Recursively strips `visibility === 'secret'` fields and secret-only containers so constrained
 *   tool-call decoders never see hidden state keys.
 * - Keeps all properties optional (no inner `required` forcing full-state rewrites) and preserves
 *   `additionalProperties: true` for partial RFC 7396 homomorphic merges.
 * - Emits `anyOf` unions for numeric `$delta` patches and `collection` entry objects (`Item | null`)
 *   using standard JSON Schema keywords compatible with Gemini `parametersJsonSchema`, OpenAI,
 *   Anthropic, and DeepSeek.
 */
export function buildStateMergeParameterSpec(
  contract: Readonly<StateContractDef> | undefined,
  initialWorldState?: Readonly<JsonObject>,
  description?: string,
): Record<string, unknown> {
  const effectiveInitial = initialWorldState ?? contract?.initialState;
  const properties = compileObjectProperties(contract?.fields ?? {}, effectiveInitial, 0);
  const hasProperties = Object.keys(properties).length > 0;
  const hasDescription = description !== undefined && description.length > 0;

  return {
    type: 'object',
    ...(hasProperties ? { properties } : {}),
    additionalProperties: true,
    ...(hasDescription ? { description } : {}),
  };
}
