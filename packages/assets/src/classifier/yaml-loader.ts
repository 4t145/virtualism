import { posix } from 'node:path';
import {
  BUILTIN_CAPABILITY_IDS,
  CAS_ASSET_URI_PREFIX,
  type CasAssetUri,
  DomainError,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  type PromptLayerDef,
  parseCasAssetUri,
  parsePromptLayerDef,
} from '@virtualism/shared';
import { isAlias, isMap, isNode, parseDocument, visit } from 'yaml';

const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

const ALLOWED_JSON_SCHEMA_TAGS: ReadonlySet<string> = new Set([
  'tag:yaml.org,2002:str',
  'tag:yaml.org,2002:int',
  'tag:yaml.org,2002:float',
  'tag:yaml.org,2002:bool',
  'tag:yaml.org,2002:null',
  'tag:yaml.org,2002:map',
  'tag:yaml.org,2002:seq',
]);

const MAX_STRUCTURED_DEPTH = 32;

function assertSafeJsonGraph(
  value: unknown,
  depth: number,
  pathLabel: string,
): asserts value is JsonValue {
  if (depth > MAX_STRUCTURED_DEPTH) {
    throw new DomainError(
      'STRUCTURED_DEPTH_EXCEEDED',
      `Data nesting in "${pathLabel}" exceeds depth ${MAX_STRUCTURED_DEPTH}`,
    );
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new DomainError(
        'YAML_NON_FINITE_NUMBER',
        `Non-finite number in "${pathLabel}" is not JSON-compatible`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertSafeJsonGraph(item, depth + 1, pathLabel);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        throw new DomainError(
          'FORBIDDEN_OBJECT_KEY',
          `Forbidden key "${key}" found in "${pathLabel}"`,
        );
      }
      assertSafeJsonGraph(value[key], depth + 1, pathLabel);
    }
    return;
  }
  throw new DomainError(
    'YAML_UNSUPPORTED_VALUE',
    `Unsupported non-JSON value type in "${pathLabel}"`,
  );
}

/**
 * Parses YAML strictly with JSON-compatible scalar/map/sequence semantics (`schema: 'core'`,
 * YAML 1.2, `resolveKnownTags: false`, `merge: false`, `maxAliasCount: 0`), rejecting custom
 * tags (`!!js/...`, `!custom`, `!!binary`), YAML aliases (Billion Laughs), non-finite floats,
 * and prototype-pollution keys.
 * @throws {DomainError} `YAML_PARSE_ERROR` | `YAML_CUSTOM_TAG_FORBIDDEN` | `YAML_ALIAS_FORBIDDEN` | `FORBIDDEN_OBJECT_KEY`
 */
export function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSafeYaml(rawYaml: string, sourceLabel = '<yaml>'): JsonValue {
  const doc = parseDocument(rawYaml, {
    version: '1.2',
    schema: 'core',
    merge: false,
    strict: true,
    uniqueKeys: true,
    resolveKnownTags: false,
    stringKeys: true,
    logLevel: 'silent',
  });

  if (doc.errors.length > 0) {
    const first = doc.errors[0];
    const message = first?.message ?? 'Invalid YAML syntax';
    const isTagError = /tag/i.test(message);
    throw new DomainError(
      isTagError ? 'YAML_CUSTOM_TAG_FORBIDDEN' : 'YAML_PARSE_ERROR',
      `Failed to parse YAML "${sourceLabel}": ${message}`,
      { cause: first },
    );
  }

  visit(doc, (_key, node) => {
    if (isAlias(node)) {
      throw new DomainError(
        'YAML_ALIAS_FORBIDDEN',
        `YAML alias nodes are forbidden in "${sourceLabel}" (Billion Laughs protection)`,
      );
    }
    if (isNode(node) && node.tag !== undefined && !ALLOWED_JSON_SCHEMA_TAGS.has(node.tag)) {
      throw new DomainError(
        'YAML_CUSTOM_TAG_FORBIDDEN',
        `Custom YAML tag "${node.tag}" is forbidden in "${sourceLabel}"`,
      );
    }
    if (isMap(node)) {
      for (const pair of node.items) {
        const keyNode = pair.key;
        const keyStr =
          isNode(keyNode) && 'value' in keyNode ? String(keyNode.value) : String(keyNode);
        if (FORBIDDEN_OBJECT_KEYS.has(keyStr)) {
          throw new DomainError(
            'FORBIDDEN_OBJECT_KEY',
            `Forbidden mapping key "${keyStr}" in "${sourceLabel}"`,
          );
        }
      }
    }
    return undefined;
  });

  let value: unknown;
  try {
    value = doc.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new DomainError(
      'YAML_PARSE_ERROR',
      `Failed to convert YAML "${sourceLabel}" to JSON value`,
      { cause: error },
    );
  }

  if (value === undefined) {
    throw new DomainError('YAML_EMPTY_DOCUMENT', `YAML document "${sourceLabel}" is empty`);
  }

  assertSafeJsonGraph(value, 0, sourceLabel);
  return value;
}

/**
 * Parses a `.json`, `.yaml`, or `.yml` file safely with JSON-only value semantics.
 */
export function parseSafeStructuredText(archivePath: string, rawText: string): JsonValue {
  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (error) {
      throw new DomainError('JSON_PARSE_ERROR', `Invalid JSON in "${archivePath}"`, {
        cause: error,
      });
    }
    assertSafeJsonGraph(parsed, 0, archivePath);
    return parsed;
  }
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
    return parseSafeYaml(rawText, archivePath);
  }
  throw new DomainError(
    'UNSUPPORTED_MANIFEST_FORMAT',
    `Unsupported structured manifest format "${archivePath}"`,
  );
}

/**
 * Resolves a package-relative asset reference (e.g. `./media/elena.svg`) against a manifest's
 * archive path while rejecting traversal outside the archive root, backslashes, and external URLs.
 * @throws {DomainError} `INVALID_MEDIA_REF`
 */
export function resolveArchiveRelativePath(manifestArchivePath: string, rawRef: string): string {
  const trimmed = rawRef.trim();
  if (trimmed.length === 0) {
    throw new DomainError('INVALID_MEDIA_REF', 'Media reference cannot be empty');
  }
  if (trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new DomainError(
      'INVALID_MEDIA_REF',
      `Media reference "${rawRef}" contains forbidden characters`,
    );
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new DomainError(
      'INVALID_MEDIA_REF',
      `Media reference "${rawRef}" must be a package-relative path or cas://sha256 URI`,
    );
  }

  const baseDir = posix.dirname(manifestArchivePath);
  const joined =
    baseDir === '.' ? posix.normalize(trimmed) : posix.normalize(posix.join(baseDir, trimmed));
  if (joined === '.' || joined === '..' || joined.startsWith('../') || joined.startsWith('/')) {
    throw new DomainError(
      'INVALID_MEDIA_REF',
      `Media reference "${rawRef}" escapes archive root from "${manifestArchivePath}"`,
    );
  }
  return joined;
}

export type MediaIngestResolver = (
  archivePath: string,
  signal?: AbortSignal,
) => Promise<CasAssetUri>;

async function resolveSingleMediaRef(
  manifestArchivePath: string,
  rawRef: string,
  ingestMedia: MediaIngestResolver,
  signal?: AbortSignal,
): Promise<CasAssetUri> {
  signal?.throwIfAborted();
  const trimmed = rawRef.trim();
  if (trimmed.startsWith(CAS_ASSET_URI_PREFIX)) {
    return parseCasAssetUri(trimmed);
  }
  const archivePath = resolveArchiveRelativePath(manifestArchivePath, trimmed);
  return ingestMedia(archivePath, signal);
}

async function rewriteCastPresentationObject(
  ownerLabel: string,
  rawPresentation: Readonly<JsonObject>,
  manifestArchivePath: string,
  ingestMedia: MediaIngestResolver,
  signal?: AbortSignal,
): Promise<JsonObject> {
  signal?.throwIfAborted();
  const nextPresentation: Record<string, JsonValue> = { ...rawPresentation };

  if (typeof rawPresentation['avatar'] === 'string') {
    nextPresentation['avatar'] = await resolveSingleMediaRef(
      manifestArchivePath,
      rawPresentation['avatar'],
      ingestMedia,
      signal,
    );
  }

  const rawSprites = rawPresentation['sprites'];
  if (isPlainObject(rawSprites)) {
    const nextSprites: Record<string, JsonValue> = {};
    for (const [emotion, rawRef] of Object.entries(rawSprites)) {
      if (FORBIDDEN_OBJECT_KEYS.has(emotion)) {
        throw new DomainError(
          'FORBIDDEN_OBJECT_KEY',
          `Forbidden sprite key "${emotion}" in ${ownerLabel}`,
        );
      }
      if (!Object.hasOwn(rawSprites, emotion)) {
        continue;
      }
      if (typeof rawRef === 'string') {
        nextSprites[emotion] = await resolveSingleMediaRef(
          manifestArchivePath,
          rawRef,
          ingestMedia,
          signal,
        );
      } else if (rawRef === null) {
        nextSprites[emotion] = null;
      }
    }
    nextPresentation['sprites'] = nextSprites;
  }

  return nextPresentation;
}

/**
 * Rewrites relative archive media paths inside
 * `layer.capabilities['cast'].actors[*].presentation.{avatar, sprites[*]}` into canonical
 * `cas://sha256/<hash>` URIs via `ingestMedia`, then re-validates the final `PromptLayerDef`.
 */
export async function rewriteLayerCastMedia(
  layer: Readonly<PromptLayerDef>,
  manifestArchivePath: string,
  ingestMedia: MediaIngestResolver,
  signal?: AbortSignal,
): Promise<PromptLayerDef> {
  signal?.throwIfAborted();

  const rawCast = layer.capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
  if (!isPlainObject(rawCast)) {
    return parsePromptLayerDef(layer);
  }

  const rawActors = rawCast['actors'];
  if (!isPlainObject(rawActors)) {
    return parsePromptLayerDef(layer);
  }

  const rewrittenActors: Record<string, JsonValue> = {};
  for (const [rawActorKey, rawActor] of Object.entries(rawActors)) {
    if (FORBIDDEN_OBJECT_KEYS.has(rawActorKey)) {
      throw new DomainError(
        'FORBIDDEN_OBJECT_KEY',
        `Forbidden actor key "${rawActorKey}" in layer "${layer.id}"`,
      );
    }
    if (!Object.hasOwn(rawActors, rawActorKey)) {
      continue;
    }
    if (rawActor === null) {
      rewrittenActors[rawActorKey] = null;
      continue;
    }
    if (!isPlainObject(rawActor)) {
      rewrittenActors[rawActorKey] = rawActor as JsonValue;
      continue;
    }

    const rawPresentation = rawActor['presentation'];
    if (!isPlainObject(rawPresentation)) {
      rewrittenActors[rawActorKey] = rawActor as JsonObject;
      continue;
    }

    const rewrittenPresentation = await rewriteCastPresentationObject(
      `layer "${layer.id}" actor "${rawActorKey}"`,
      rawPresentation as JsonObject,
      manifestArchivePath,
      ingestMedia,
      signal,
    );
    rewrittenActors[rawActorKey] = {
      ...(rawActor as JsonObject),
      presentation: rewrittenPresentation,
    };
  }

  const nextCast: JsonObject = {
    ...(rawCast as JsonObject),
    actors: rewrittenActors,
  };

  const rewritten: PromptLayerDef = {
    ...layer,
    capabilities: {
      ...layer.capabilities,
      [BUILTIN_CAPABILITY_IDS.cast]: nextCast,
    },
  };

  return parsePromptLayerDef(rewritten);
}
