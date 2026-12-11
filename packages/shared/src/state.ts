import { assertNever, compareUtf16, type JsonObject, type JsonValue } from './ids.ts';
import type { StateContractDef, StateFieldSchema } from './manifest.ts';
import { MAX_STATE_MERGE_DEPTH } from './state-merge.ts';

export const DEFAULT_COMPACT_STATE_SCHEMA_MAX_CHARS = 2400;

const MAX_FALLBACK_INFERENCE_DEPTH = 4;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

export interface PublicStateContractTextEntry {
  readonly path: string;
  readonly text: string;
}

function sanitizeInlineText(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : undefined;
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

function hasAnyDeclaredKey(fields: Readonly<Record<string, StateFieldSchema>>): boolean {
  for (const key of Object.keys(fields)) {
    if (!FORBIDDEN_KEYS.has(key) && Object.hasOwn(fields, key) && fields[key] !== undefined) {
      return true;
    }
  }
  return false;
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

function formatNumericBounds(
  schema: Extract<StateFieldSchema, { readonly kind: 'number' | 'integer' }>,
): string {
  const hasMin = schema.min !== undefined && Number.isFinite(schema.min);
  const hasMax = schema.max !== undefined && Number.isFinite(schema.max);
  const trimmedMaxRef = schema.maxRef?.trim();
  const maxRefLabel =
    trimmedMaxRef !== undefined && trimmedMaxRef.length > 0 ? `maxRef:${trimmedMaxRef}` : undefined;

  let upper: string | undefined;
  if (hasMax && maxRefLabel !== undefined) {
    upper = `${schema.max}, ${maxRefLabel}`;
  } else if (maxRefLabel !== undefined) {
    upper = maxRefLabel;
  } else if (hasMax) {
    upper = String(schema.max);
  }

  if (hasMin && upper !== undefined) {
    return ` [${schema.min}..${upper}]`;
  }
  if (hasMin) {
    return ` [min:${schema.min}]`;
  }
  if (hasMax && maxRefLabel !== undefined) {
    return ` [max:${schema.max}, ${maxRefLabel}]`;
  }
  if (maxRefLabel !== undefined) {
    return ` [${maxRefLabel}]`;
  }
  if (hasMax) {
    return ` [max:${schema.max}]`;
  }
  return '';
}

function formatEnumClause(enumValues: readonly string[] | undefined): string {
  if (enumValues === undefined || enumValues.length === 0) {
    return '';
  }
  return ` (${enumValues.map((value) => JSON.stringify(value)).join(' | ')})`;
}

function formatSchemaTypeInline(
  schema: StateFieldSchema,
  options: Readonly<{ readonly includeDescriptions: boolean; readonly depth: number }>,
): string {
  const desc = options.includeDescriptions ? sanitizeInlineText(schema.description) : undefined;
  const descSuffix = desc !== undefined ? ` (${desc})` : '';

  switch (schema.kind) {
    case 'number':
    case 'integer':
      return `${schema.kind}${formatNumericBounds(schema)}${descSuffix}`;
    case 'string':
    case 'boolean':
      return `${schema.kind}${formatEnumClause(schema.enumValues)}${descSuffix}`;
    case 'object': {
      if (options.depth >= MAX_STATE_MERGE_DEPTH) {
        return `{ ... }${descSuffix}`;
      }
      const children = sortedPublicFieldEntries(schema.properties).filter(([, child]) =>
        hasVisibleSchemaContent(child, options.depth + 1),
      );
      if (children.length === 0) {
        return `{}${descSuffix}`;
      }
      const rendered = children.map(
        ([childKey, childSchema]) =>
          `${childKey}: ${formatSchemaTypeInline(childSchema, {
            includeDescriptions: options.includeDescriptions,
            depth: options.depth + 1,
          })}`,
      );
      return `{ ${rendered.join(', ')} }${descSuffix}`;
    }
    case 'collection': {
      if (options.depth >= MAX_STATE_MERGE_DEPTH) {
        return `collection<entryId, { ... }>${descSuffix}`;
      }
      const children = sortedPublicFieldEntries(schema.itemFields).filter(([, child]) =>
        hasVisibleSchemaContent(child, options.depth + 1),
      );
      if (children.length === 0) {
        return `collection<entryId, {}>${descSuffix}`;
      }
      const rendered = children.map(
        ([childKey, childSchema]) =>
          `${childKey}: ${formatSchemaTypeInline(childSchema, {
            includeDescriptions: options.includeDescriptions,
            depth: options.depth + 1,
          })}`,
      );
      return `collection<entryId, { ${rendered.join(', ')} }>${descSuffix}`;
    }
    default:
      return assertNever(schema);
  }
}

function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inferJsonValueTypeLabel(value: JsonValue, depth: number): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (typeof value === 'string') {
    return 'string';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number';
  }
  if (!isJsonObject(value)) {
    return 'array';
  }
  if (depth >= MAX_FALLBACK_INFERENCE_DEPTH) {
    return 'object';
  }
  const keys = Object.keys(value)
    .filter((key) => !FORBIDDEN_KEYS.has(key) && Object.hasOwn(value, key))
    .sort(compareUtf16);
  if (keys.length === 0) {
    return 'object';
  }
  const parts: string[] = [];
  for (const key of keys) {
    const childVal = value[key];
    if (childVal !== undefined) {
      parts.push(`${key}: ${inferJsonValueTypeLabel(childVal, depth + 1)}`);
    }
  }
  return parts.length > 0 ? `{ ${parts.join(', ')} }` : 'object';
}

type RootFieldDescriptor =
  | { readonly kind: 'schema'; readonly key: string; readonly schema: StateFieldSchema }
  | { readonly kind: 'fallback'; readonly key: string; readonly value: JsonValue };

function collectPublicRootDescriptors(
  contract: Readonly<StateContractDef> | undefined,
  initialWorldState: Readonly<JsonObject> | undefined,
): readonly RootFieldDescriptor[] {
  const declaredFields = contract?.fields;
  const descriptors: RootFieldDescriptor[] = [];

  if (declaredFields !== undefined) {
    for (const [key, schema] of sortedPublicFieldEntries(declaredFields)) {
      if (hasVisibleSchemaContent(schema, 0)) {
        descriptors.push({ kind: 'schema', key, schema });
      }
    }
  }

  const effectiveInitial = initialWorldState ?? contract?.initialState;
  if (effectiveInitial !== undefined) {
    const initialKeys = Object.keys(effectiveInitial)
      .filter((key) => !FORBIDDEN_KEYS.has(key) && Object.hasOwn(effectiveInitial, key))
      .sort(compareUtf16);
    for (const key of initialKeys) {
      // Never leak keys declared in `contract.fields` (especially `visibility === 'secret'`).
      if (declaredFields !== undefined && Object.hasOwn(declaredFields, key)) {
        continue;
      }
      const value = effectiveInitial[key];
      if (value !== undefined) {
        descriptors.push({ kind: 'fallback', key, value });
      }
    }
  }

  descriptors.sort((a, b) => compareUtf16(a.key, b.key));
  return descriptors;
}

function hasDetailedChildren(
  children: ReadonlyArray<readonly [string, StateFieldSchema]>,
  depth: number,
): boolean {
  if (depth >= MAX_STATE_MERGE_DEPTH) {
    return false;
  }
  return children.some(([, child]) => {
    if (sanitizeInlineText(child.description) !== undefined) {
      return true;
    }
    if (child.kind === 'object') {
      const grandChildren = sortedPublicFieldEntries(child.properties).filter(([, grandChild]) =>
        hasVisibleSchemaContent(grandChild, depth + 1),
      );
      return hasDetailedChildren(grandChildren, depth + 1);
    }
    if (child.kind === 'collection') {
      const grandChildren = sortedPublicFieldEntries(child.itemFields).filter(([, grandChild]) =>
        hasVisibleSchemaContent(grandChild, depth + 1),
      );
      return hasDetailedChildren(grandChildren, depth + 1);
    }
    return false;
  });
}

function appendContractLinesForField(
  key: string,
  schema: StateFieldSchema,
  indentLevel: number,
  out: string[],
): void {
  const indent = '  '.repeat(indentLevel);
  const signature = formatSchemaTypeInline(schema, {
    includeDescriptions: false,
    depth: indentLevel,
  });
  const desc = sanitizeInlineText(schema.description);
  const descSuffix = desc !== undefined ? ` — ${desc}` : '';
  out.push(`${indent}- ${key}: ${signature}${descSuffix}`);

  if (indentLevel >= MAX_STATE_MERGE_DEPTH) {
    return;
  }

  if (schema.kind === 'object' || schema.kind === 'collection') {
    const childMap = schema.kind === 'object' ? schema.properties : schema.itemFields;
    const visibleChildren = sortedPublicFieldEntries(childMap).filter(([, child]) =>
      hasVisibleSchemaContent(child, indentLevel + 1),
    );
    if (!hasDetailedChildren(visibleChildren, indentLevel + 1)) {
      return;
    }
    for (const [childKey, childSchema] of visibleChildren) {
      const childDesc = sanitizeInlineText(childSchema.description);
      const childHasNestedDetail =
        (childSchema.kind === 'object' || childSchema.kind === 'collection') &&
        hasDetailedChildren(
          sortedPublicFieldEntries(
            childSchema.kind === 'object' ? childSchema.properties : childSchema.itemFields,
          ).filter(([, grandChild]) => hasVisibleSchemaContent(grandChild, indentLevel + 2)),
          indentLevel + 2,
        );
      if (childDesc !== undefined || childHasNestedDetail) {
        const displayKey = schema.kind === 'collection' ? `<entryId>.${childKey}` : childKey;
        appendContractLinesForField(displayKey, childSchema, indentLevel + 1, out);
      }
    }
  }
}

/**
 * Formats deterministic, UTF-16-sorted public schema bullet lines for Tier 0
 * `<world_state_contract>` compilation. Strips `visibility === 'secret'` fields at every
 * nesting depth and falls back to inferring undeclared top-level keys from `initialWorldState`.
 */
export function formatPublicStateContractLines(
  contract: Readonly<StateContractDef> | undefined,
  initialWorldState?: Readonly<JsonObject>,
): readonly string[] {
  const descriptors = collectPublicRootDescriptors(contract, initialWorldState);
  if (descriptors.length === 0) {
    return [];
  }

  const lines: string[] = [];
  for (const descriptor of descriptors) {
    if (descriptor.kind === 'schema') {
      appendContractLinesForField(descriptor.key, descriptor.schema, 0, lines);
    } else {
      lines.push(`- ${descriptor.key}: ${inferJsonValueTypeLabel(descriptor.value, 0)}`);
    }
  }
  return lines;
}

function truncateUtf16Safe(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return '';
  }
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars <= 3) {
    let cut = maxChars;
    if (cut > 0) {
      const code = text.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        cut -= 1;
      }
    }
    return text.slice(0, cut);
  }
  let cut = maxChars - 3;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    cut -= 1;
  }
  return `${text.slice(0, cut).trimEnd()}...`;
}

/**
 * Formats a concise, deterministic inline public schema summary suitable for dynamic injection
 * into `commit_turn_effects.parameters.stateMerge.description`, cleanly capped to `maxChars`.
 */
export function formatCompactPublicStateSchemaSummary(
  contract: Readonly<StateContractDef> | undefined,
  initialWorldState?: Readonly<JsonObject>,
  maxChars: number = DEFAULT_COMPACT_STATE_SCHEMA_MAX_CHARS,
): string {
  if (maxChars <= 0) {
    return '';
  }
  const descriptors = collectPublicRootDescriptors(contract, initialWorldState);
  if (descriptors.length === 0) {
    return '';
  }

  const parts: string[] = [];
  for (const descriptor of descriptors) {
    if (descriptor.kind === 'schema') {
      const sig = formatSchemaTypeInline(descriptor.schema, {
        includeDescriptions: true,
        depth: 0,
      });
      parts.push(`${descriptor.key}: ${sig}`);
    } else {
      parts.push(`${descriptor.key}: ${inferJsonValueTypeLabel(descriptor.value, 0)}`);
    }
  }

  return truncateUtf16Safe(parts.join('; '), maxChars);
}

function collectPublicTextsRecursive(
  fields: Readonly<Record<string, StateFieldSchema>>,
  pathPrefix: string,
  depth: number,
  out: PublicStateContractTextEntry[],
): void {
  if (depth > MAX_STATE_MERGE_DEPTH) {
    return;
  }
  for (const [key, schema] of sortedPublicFieldEntries(fields)) {
    if (!hasVisibleSchemaContent(schema, depth)) {
      continue;
    }
    const fieldPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
    if (schema.description !== undefined && schema.description.length > 0) {
      out.push({ path: `${fieldPath}:description`, text: schema.description });
    }
    if (
      (schema.kind === 'string' || schema.kind === 'boolean') &&
      schema.enumValues !== undefined
    ) {
      for (let i = 0; i < schema.enumValues.length; i += 1) {
        const enumVal = schema.enumValues[i];
        if (enumVal !== undefined && enumVal.length > 0) {
          out.push({ path: `${fieldPath}:enum[${i}]`, text: enumVal });
        }
      }
    }
    if (schema.kind === 'object') {
      collectPublicTextsRecursive(schema.properties, fieldPath, depth + 1, out);
    } else if (schema.kind === 'collection') {
      collectPublicTextsRecursive(schema.itemFields, `${fieldPath}.*`, depth + 1, out);
    }
  }
}

/**
 * Collects all public human-authored text strings (descriptions and enum literals) from a
 * `StateContractDef` in deterministic UTF-16 path order for Tier 0 static macro scanning.
 */
export function collectPublicStateContractTexts(
  contract: Readonly<StateContractDef> | undefined,
): readonly PublicStateContractTextEntry[] {
  if (contract === undefined) {
    return [];
  }
  const out: PublicStateContractTextEntry[] = [];
  collectPublicTextsRecursive(contract.fields, '', 0, out);
  return out;
}
