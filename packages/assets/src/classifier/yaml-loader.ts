import { posix } from 'node:path';
import {
  CAS_ASSET_URI_PREFIX,
  type CasAssetUri,
  type CharacterDef,
  type CharacterId,
  type CharacterPresentationDef,
  DomainError,
  isPlainObject,
  type LayerActorProfile,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterDef,
  parseCharacterId,
  parsePromptLayerDef,
  type RawCharacterDef,
  type RawCharacterPresentationDef,
  type RawPromptLayerDef,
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

function assertSafeJsonGraph(value: unknown, depth: number, pathLabel: string): void {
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
export function parseSafeYaml(rawYaml: string, sourceLabel = '<yaml>'): unknown {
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
export function parseSafeStructuredText(archivePath: string, rawText: string): unknown {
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
 * Resolves a package-relative asset reference (e.g. `./sprites/smile.webp`) against a manifest's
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

async function rewritePresentationMedia(
  ownerLabel: string,
  presentation: Readonly<RawCharacterPresentationDef>,
  manifestArchivePath: string,
  ingestMedia: MediaIngestResolver,
  signal?: AbortSignal,
): Promise<CharacterPresentationDef> {
  signal?.throwIfAborted();

  const avatar = await resolveSingleMediaRef(
    manifestArchivePath,
    presentation.avatar,
    ingestMedia,
    signal,
  );

  let sprites: Record<string, CasAssetUri> | undefined;
  if (presentation.sprites !== undefined) {
    sprites = {};
    for (const [emotion, rawRef] of Object.entries(presentation.sprites)) {
      if (FORBIDDEN_OBJECT_KEYS.has(emotion)) {
        throw new DomainError(
          'FORBIDDEN_OBJECT_KEY',
          `Forbidden sprite key "${emotion}" in ${ownerLabel}`,
        );
      }
      sprites[emotion] = await resolveSingleMediaRef(
        manifestArchivePath,
        rawRef,
        ingestMedia,
        signal,
      );
    }
  }

  return {
    avatar,
    ...(sprites !== undefined ? { sprites } : {}),
    ...(presentation.accentHue !== undefined ? { accentHue: presentation.accentHue } : {}),
    ...(presentation.voice !== undefined ? { voice: presentation.voice } : {}),
  };
}

/**
 * Rewrites `RawCharacterDef.presentation` relative archive media paths (`avatar` and `sprites`)
 * into canonical `cas://sha256/<hash>` URIs via `ingestMedia`, then validates the final `CharacterDef`.
 */
export async function rewriteCharacterPresentationMedia(
  rawCharacter: Readonly<RawCharacterDef>,
  manifestArchivePath: string,
  ingestMedia: MediaIngestResolver,
  signal?: AbortSignal,
): Promise<CharacterDef> {
  signal?.throwIfAborted();

  const presentation = await rewritePresentationMedia(
    `character "${rawCharacter.id}"`,
    rawCharacter.presentation,
    manifestArchivePath,
    ingestMedia,
    signal,
  );

  const rewritten: CharacterDef = {
    id: rawCharacter.id,
    version: rawCharacter.version,
    name: rawCharacter.name,
    ...(rawCharacter.aliases !== undefined ? { aliases: rawCharacter.aliases } : {}),
    persona: rawCharacter.persona,
    ...(rawCharacter.dynamicTraits !== undefined
      ? { dynamicTraits: rawCharacter.dynamicTraits }
      : {}),
    ...(rawCharacter.stateExtension !== undefined
      ? { stateExtension: rawCharacter.stateExtension }
      : {}),
    presentation,
  };

  return parseCharacterDef(rewritten);
}

/**
 * Rewrites relative archive media paths inside `RawPromptLayerDef.actors[*].presentation`
 * into canonical `cas://sha256/<hash>` URIs via `ingestMedia`, then validates the final `PromptLayerDef`.
 */
export async function rewriteLayerActorsMedia(
  rawLayer: Readonly<RawPromptLayerDef>,
  manifestArchivePath: string,
  ingestMedia: MediaIngestResolver,
  signal?: AbortSignal,
): Promise<PromptLayerDef> {
  signal?.throwIfAborted();

  let rewrittenActors: Record<CharacterId, LayerActorProfile | null> | undefined;
  if (rawLayer.actors !== undefined) {
    rewrittenActors = {};
    for (const [rawActorKey, rawActor] of Object.entries(rawLayer.actors)) {
      if (FORBIDDEN_OBJECT_KEYS.has(rawActorKey) || !Object.hasOwn(rawLayer.actors, rawActorKey)) {
        continue;
      }
      const actorKey = parseCharacterId(rawActorKey);
      if (rawActor === null) {
        rewrittenActors[actorKey] = null;
        continue;
      }
      if (rawActor === undefined) {
        continue;
      }
      const presentation = await rewritePresentationMedia(
        `layer "${rawLayer.id}" actor "${rawActor.id}"`,
        rawActor.presentation,
        manifestArchivePath,
        ingestMedia,
        signal,
      );
      rewrittenActors[actorKey] = {
        id: rawActor.id,
        name: rawActor.name,
        ...(rawActor.aliases !== undefined ? { aliases: rawActor.aliases } : {}),
        presentation,
      };
    }
  }

  const { actors: _rawActors, ...rest } = rawLayer;
  const rewritten: PromptLayerDef = {
    ...rest,
    ...(rewrittenActors !== undefined ? { actors: rewrittenActors } : {}),
  };

  return parsePromptLayerDef(rewritten);
}
