import {
  type AssetUri,
  assertNever,
  CAS_SHA256_PATTERN,
  type CasSha256,
  type LayerId,
  parseCasSha256,
  parseLayerId,
  SLUG_ID_PATTERN,
  tryParseWorkspaceRelPath,
  type WorkspaceRelPath,
  type WorkspaceScope,
} from './ids.ts';
import type { PromptLayerDef } from './layer.ts';
import { isMediaAssetPath } from './workspace.ts';

export const STUDIO_FILE_MENTION_PREFIX = '@file:' as const;
export const STUDIO_PROJECT_MENTION_PREFIX = '@project:' as const;
export const STUDIO_LAYER_MENTION_PREFIX = '@layer:' as const;
export const STUDIO_SECTION_MENTION_PREFIX = '@section:' as const;
export const STUDIO_TRIGGER_MENTION_PREFIX = '@trigger:' as const;
export const STUDIO_STATE_MENTION_PREFIX = '@state:' as const;
export const STUDIO_TABLE_MENTION_PREFIX = '@table:' as const;
export const STUDIO_SCRIPT_MENTION_PREFIX = '@script:' as const;
export const STUDIO_UI_MENTION_PREFIX = '@ui:' as const;
export const STUDIO_ACTOR_MENTION_PREFIX = '@actor:' as const;
export const STUDIO_OPENING_MENTION_PREFIX = '@opening:' as const;
export const STUDIO_CAS_MENTION_PREFIX = '@cas:' as const;
export const STUDIO_IMAGE_MODEL_MENTION_PREFIX = '@image-model:' as const;

export type StudioMentionCategory =
  | 'files'
  | 'sections'
  | 'triggers'
  | 'state'
  | 'scripts'
  | 'capabilities'
  | 'layers'
  | 'media'
  | 'image-models';

export type StudioElementMentionKind =
  | 'file'
  | 'project'
  | 'layer'
  | 'section'
  | 'trigger'
  | 'state'
  | 'table'
  | 'script'
  | 'ui'
  | 'actor'
  | 'opening'
  | 'cas'
  | 'image-model';

export type ParsedStudioFileMention = {
  readonly kind: 'file';
  readonly category: 'files' | 'media';
  readonly relPath: WorkspaceRelPath;
  readonly moduleId?: LayerId;
  readonly canonical: string;
};

export type ParsedStudioElementMention =
  | ParsedStudioFileMention
  | {
      readonly kind: 'project';
      readonly category: 'layers';
      readonly layerId: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'layer';
      readonly category: 'layers';
      readonly layerId: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'section';
      readonly category: 'sections';
      readonly targetId: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'trigger';
      readonly category: 'triggers';
      readonly targetId: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'state';
      readonly category: 'state';
      readonly fieldPath: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'table';
      readonly category: 'state';
      readonly tableKey: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'script';
      readonly category: 'scripts';
      readonly scriptId: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'ui';
      readonly category: 'scripts';
      readonly layerId: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'actor';
      readonly category: 'capabilities';
      readonly characterId: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'opening';
      readonly category: 'capabilities';
      readonly openingId: string;
      readonly layerId?: LayerId;
      readonly canonical: string;
    }
  | {
      readonly kind: 'cas';
      readonly category: 'media';
      readonly sha256: CasSha256;
      readonly canonical: string;
    }
  | {
      readonly kind: 'image-model';
      readonly category: 'image-models';
      readonly routeId: string;
      readonly canonical: string;
    };

export type StudioPromptSegment =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'mention';
      readonly mention: ParsedStudioElementMention;
      readonly raw: string;
    };

export interface MediaAssetSummary {
  readonly sha256: CasSha256;
  readonly uri: AssetUri;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly label: string;
  readonly tags: readonly string[];
  readonly createdAtMs: number;
  readonly projectIds?: readonly LayerId[];
  readonly relPath?: WorkspaceRelPath;
  readonly ownerScope?: WorkspaceScope;
  readonly ownerId?: LayerId;
}

export interface UploadMediaAssetInput {
  readonly label: string;
  readonly bytes: Uint8Array;
  readonly expectedMimeType?: string;
  readonly tags?: readonly string[];
  readonly projectId?: LayerId;
  readonly projectIds?: readonly LayerId[];
  readonly relPath?: WorkspaceRelPath;
  readonly ownerScope?: WorkspaceScope;
}

export interface ProjectMediaFilterScope {
  readonly activeRootId?: LayerId;
  readonly activeStackLayerIds?: ReadonlySet<LayerId>;
  readonly activeStackLayers?: readonly PromptLayerDef[];
}

export interface StudioAssetMentions {
  readonly layerIds: readonly LayerId[];
  readonly casSha256s: readonly CasSha256[];
  readonly fileMentions: readonly ParsedStudioFileMention[];
  readonly elements: readonly ParsedStudioElementMention[];
}

export interface ActiveStudioAtQuery {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly query: string;
}

const ELEMENT_ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/;
const STATE_FIELD_PATH_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const STATE_FIELD_SEGMENT_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;
const FORBIDDEN_ELEMENT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

// Unified scanner captures the full non-delimiter ASCII run after every supported `@<kind>:` or
// `cas://sha256/` prefix (including internal `:` for namespaced section/trigger IDs like
// `world:seed` or `lore:amber-shard`) so malformed suffixes fail validation cleanly instead of
// matching a truncated prefix, while stopping before CJK chars, whitespace, and enclosing
// punctuation such as `,`, `;`, `)`, `]`, `"`, `'`, or `` ` ``.
const STUDIO_MENTION_TOKEN_PATTERN =
  /(?<![A-Za-z0-9_])(?:@(file|project|layer|section|trigger|state|table|script|ui|actor|opening|cas|image-model):|cas:\/\/sha256\/)([#$%&+\-./0-9:=@A-Z\\^_a-z|~]+)/g;

const TRAILING_PUNCTUATION_PATTERN = /[.:]+$/;
const WHITESPACE_CHAR_PATTERN = /\s/;
const CAS_URI_SHA256_SCAN_PATTERN = /cas:\/\/sha256\/([0-9a-f]{64})/g;

/**
 * Filters CAS media assets to those scoped to the active project or layer stack.
 *
 * When `scope.activeRootId` is `undefined`, returns `mediaAssets` unchanged. Otherwise retains an
 * asset iff:
 * 1. `asset.projectIds === undefined` (backward-compatible fallback for synthetic fixtures),
 * 2. its SHA-256 is directly referenced via `cas://sha256/<64-hex>` inside `scope.activeStackLayers`, or
 * 3. any of its linked `projectIds` matches `scope.activeRootId` or `scope.activeStackLayerIds`
 *    (including layer IDs present in `scope.activeStackLayers`).
 */
export function filterMediaAssetsForProject(
  mediaAssets: readonly MediaAssetSummary[],
  scope: Readonly<ProjectMediaFilterScope>,
): readonly MediaAssetSummary[] {
  const activeRootId = scope.activeRootId;
  if (activeRootId === undefined) {
    return mediaAssets;
  }

  const referencedShas = new Set<CasSha256>();
  const stackLayerIds = new Set<LayerId>();
  if (scope.activeStackLayerIds !== undefined) {
    for (const layerId of scope.activeStackLayerIds) {
      stackLayerIds.add(layerId);
    }
  }
  if (scope.activeStackLayers !== undefined) {
    for (const layer of scope.activeStackLayers) {
      stackLayerIds.add(layer.id);
      const serialized = JSON.stringify(layer);
      for (const match of serialized.matchAll(CAS_URI_SHA256_SCAN_PATTERN)) {
        const rawSha = match[1];
        if (rawSha !== undefined) {
          referencedShas.add(parseCasSha256(rawSha));
        }
      }
    }
  }

  return mediaAssets.filter((asset) => {
    if (asset.ownerId !== undefined) {
      return asset.ownerId === activeRootId || stackLayerIds.has(asset.ownerId);
    }
    if (asset.projectIds === undefined) {
      return true;
    }
    if (referencedShas.has(asset.sha256)) {
      return true;
    }
    return asset.projectIds.some((pid) => pid === activeRootId || stackLayerIds.has(pid));
  });
}

export function formatFileMention(
  relPath: WorkspaceRelPath | string,
  options?: Readonly<{ readonly moduleId?: LayerId }>,
): string {
  const normalized = tryParseWorkspaceRelPath(relPath) ?? relPath.trim().replace(/^\.\//, '');
  if (options?.moduleId !== undefined) {
    return `${STUDIO_FILE_MENTION_PREFIX}@modules/${options.moduleId}/${normalized}`;
  }
  return `${STUDIO_FILE_MENTION_PREFIX}${normalized}`;
}

function formatQualifiedBody(target: string, layerId?: LayerId): string {
  return layerId !== undefined ? `${layerId}/${target}` : target;
}

export function formatProjectMention(layerId: LayerId): string {
  return `${STUDIO_PROJECT_MENTION_PREFIX}${layerId}`;
}

export function formatLayerMention(layerId: LayerId): string {
  return `${STUDIO_LAYER_MENTION_PREFIX}${layerId}`;
}

export function formatSectionMention(sectionId: string, layerId?: LayerId): string {
  return `${STUDIO_SECTION_MENTION_PREFIX}${formatQualifiedBody(sectionId, layerId)}`;
}

export function formatTriggerMention(triggerId: string, layerId?: LayerId): string {
  return `${STUDIO_TRIGGER_MENTION_PREFIX}${formatQualifiedBody(triggerId, layerId)}`;
}

export function formatStateFieldMention(fieldPath: string, layerId?: LayerId): string {
  return `${STUDIO_STATE_MENTION_PREFIX}${formatQualifiedBody(fieldPath, layerId)}`;
}

export function formatTableMention(tableKey: string, layerId?: LayerId): string {
  return `${STUDIO_TABLE_MENTION_PREFIX}${formatQualifiedBody(tableKey, layerId)}`;
}

export function formatScriptMention(scriptId: string, layerId?: LayerId): string {
  return `${STUDIO_SCRIPT_MENTION_PREFIX}${formatQualifiedBody(scriptId, layerId)}`;
}

export function formatUiMention(layerId: LayerId): string {
  return `${STUDIO_UI_MENTION_PREFIX}${layerId}`;
}

export function formatActorMention(characterId: string, layerId?: LayerId): string {
  return `${STUDIO_ACTOR_MENTION_PREFIX}${formatQualifiedBody(characterId, layerId)}`;
}

export function formatOpeningMention(openingId: string, layerId?: LayerId): string {
  return `${STUDIO_OPENING_MENTION_PREFIX}${formatQualifiedBody(openingId, layerId)}`;
}

export function formatCasMention(sha256: CasSha256): string {
  return `${STUDIO_CAS_MENTION_PREFIX}${sha256}`;
}

export function formatImageModelMention(routeId: string): string {
  return `${STUDIO_IMAGE_MODEL_MENTION_PREFIX}${routeId.trim()}`;
}

function isValidElementId(value: string): boolean {
  return (
    ELEMENT_ID_PATTERN.test(value) &&
    !FORBIDDEN_ELEMENT_KEYS.has(value) &&
    !value.includes('..') &&
    !value.includes('::') &&
    !value.endsWith(':')
  );
}

function isValidStateFieldPath(value: string): boolean {
  if (!STATE_FIELD_PATH_PATTERN.test(value)) {
    return false;
  }
  const segments = value.split('.');
  for (const segment of segments) {
    if (!STATE_FIELD_SEGMENT_PATTERN.test(segment) || FORBIDDEN_ELEMENT_KEYS.has(segment)) {
      return false;
    }
  }
  return true;
}

function splitOptionalLayerQualifier(
  body: string,
): { readonly layerId?: LayerId; readonly target: string } | undefined {
  const slashIndex = body.indexOf('/');
  if (slashIndex === -1) {
    return body.length > 0 ? { target: body } : undefined;
  }
  if (body.indexOf('/', slashIndex + 1) !== -1) {
    return undefined;
  }
  const rawLayerId = body.slice(0, slashIndex);
  const target = body.slice(slashIndex + 1);
  if (target.length === 0 || !SLUG_ID_PATTERN.test(rawLayerId)) {
    return undefined;
  }
  return {
    layerId: parseLayerId(rawLayerId),
    target,
  };
}

function parseMentionKind(raw: string | undefined): StudioElementMentionKind | undefined {
  if (raw === undefined) {
    return 'cas';
  }
  switch (raw) {
    case 'file':
    case 'project':
    case 'layer':
    case 'section':
    case 'trigger':
    case 'state':
    case 'table':
    case 'script':
    case 'ui':
    case 'actor':
    case 'opening':
    case 'cas':
    case 'image-model':
      return raw;
    default:
      return undefined;
  }
}

function parseMentionBody(
  kind: StudioElementMentionKind,
  body: string,
): ParsedStudioElementMention | undefined {
  if (body.length === 0) {
    return undefined;
  }

  switch (kind) {
    case 'file': {
      if (body.startsWith('@modules/')) {
        const rest = body.slice('@modules/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx === -1) {
          return undefined;
        }
        const rawModId = rest.slice(0, slashIdx);
        const rawRel = rest.slice(slashIdx + 1);
        if (!SLUG_ID_PATTERN.test(rawModId)) {
          return undefined;
        }
        const relPath = tryParseWorkspaceRelPath(rawRel);
        if (relPath === undefined) {
          return undefined;
        }
        const moduleId = parseLayerId(rawModId);
        return {
          kind: 'file',
          category: isMediaAssetPath(relPath) ? 'media' : 'files',
          relPath,
          moduleId,
          canonical: formatFileMention(relPath, { moduleId }),
        };
      }
      const relPath = tryParseWorkspaceRelPath(body);
      if (relPath === undefined) {
        return undefined;
      }
      return {
        kind: 'file',
        category: isMediaAssetPath(relPath) ? 'media' : 'files',
        relPath,
        canonical: formatFileMention(relPath),
      };
    }

    case 'project': {
      if (!SLUG_ID_PATTERN.test(body)) {
        return undefined;
      }
      const layerId = parseLayerId(body);
      return {
        kind: 'project',
        category: 'layers',
        layerId,
        canonical: formatProjectMention(layerId),
      };
    }

    case 'layer': {
      if (!SLUG_ID_PATTERN.test(body)) {
        return undefined;
      }
      const layerId = parseLayerId(body);
      return {
        kind: 'layer',
        category: 'layers',
        layerId,
        canonical: formatLayerMention(layerId),
      };
    }

    case 'ui': {
      if (!SLUG_ID_PATTERN.test(body)) {
        return undefined;
      }
      const layerId = parseLayerId(body);
      return {
        kind: 'ui',
        category: 'scripts',
        layerId,
        canonical: formatUiMention(layerId),
      };
    }

    case 'cas': {
      if (!CAS_SHA256_PATTERN.test(body)) {
        return undefined;
      }
      const sha256 = parseCasSha256(body);
      return {
        kind: 'cas',
        category: 'media',
        sha256,
        canonical: formatCasMention(sha256),
      };
    }

    case 'image-model': {
      if (!SLUG_ID_PATTERN.test(body)) {
        return undefined;
      }
      return {
        kind: 'image-model',
        category: 'image-models',
        routeId: body,
        canonical: formatImageModelMention(body),
      };
    }

    case 'section': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !isValidElementId(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'section',
        category: 'sections',
        targetId: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatSectionMention(qualified.target, qualified.layerId),
      };
    }

    case 'trigger': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !isValidElementId(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'trigger',
        category: 'triggers',
        targetId: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatTriggerMention(qualified.target, qualified.layerId),
      };
    }

    case 'state': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !isValidStateFieldPath(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'state',
        category: 'state',
        fieldPath: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatStateFieldMention(qualified.target, qualified.layerId),
      };
    }

    case 'table': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !isValidElementId(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'table',
        category: 'state',
        tableKey: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatTableMention(qualified.target, qualified.layerId),
      };
    }

    case 'script': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !isValidElementId(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'script',
        category: 'scripts',
        scriptId: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatScriptMention(qualified.target, qualified.layerId),
      };
    }

    case 'actor': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !SLUG_ID_PATTERN.test(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'actor',
        category: 'capabilities',
        characterId: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatActorMention(qualified.target, qualified.layerId),
      };
    }

    case 'opening': {
      const qualified = splitOptionalLayerQualifier(body);
      if (qualified === undefined || !isValidElementId(qualified.target)) {
        return undefined;
      }
      return {
        kind: 'opening',
        category: 'capabilities',
        openingId: qualified.target,
        ...(qualified.layerId !== undefined ? { layerId: qualified.layerId } : {}),
        canonical: formatOpeningMention(qualified.target, qualified.layerId),
      };
    }

    default:
      return assertNever(kind);
  }
}

/**
 * Losslessly splits a Studio prompt into plain-text segments and validated element mention tokens,
 * stripping sentence-ending periods back into adjacent text while rejecting malformed identifiers.
 */
export function tokenizeStudioMentions(text: string): readonly StudioPromptSegment[] {
  if (text.length === 0) {
    return [];
  }

  const segments: StudioPromptSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(STUDIO_MENTION_TOKEN_PATTERN)) {
    const matchIndex = match.index;
    const rawBody = match[2];
    if (matchIndex === undefined || rawBody === undefined) {
      continue;
    }

    // Strip sentence-ending periods and colons (e.g. "Update @state:pc.hp." or "Check @section:world:seed: ...")
    // back into surrounding text while preserving internal dots/colons (`v1.2`, `pc.abilities.str`, `world:seed`).
    const trailingPunct = TRAILING_PUNCTUATION_PATTERN.exec(rawBody);
    const trailingPunctCount = trailingPunct !== null ? trailingPunct[0].length : 0;
    const body = trailingPunctCount > 0 ? rawBody.slice(0, -trailingPunctCount) : rawBody;

    const kind = parseMentionKind(match[1]);
    if (kind === undefined) {
      continue;
    }
    const mention = parseMentionBody(kind, body);
    if (mention === undefined) {
      continue;
    }

    const tokenEnd = matchIndex + match[0].length - trailingPunctCount;
    if (matchIndex > cursor) {
      segments.push({ kind: 'text', text: text.slice(cursor, matchIndex) });
    }
    segments.push({
      kind: 'mention',
      mention,
      raw: text.slice(matchIndex, tokenEnd),
    });
    cursor = tokenEnd;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursor) });
  }

  return segments;
}

/**
 * Extracts canonical Studio editable-element references (`@project:`, `@layer:`, `@section:`,
 * `@trigger:`, `@state:`, `@table:`, `@script:`, `@ui:`, `@actor:`, `@opening:`, `@cas:`,
 * `@image-model:`, and `cas://sha256/...`) deduplicated in appearance order while ignoring invalid tokens.
 */
export function extractStudioAssetMentions(text: string): StudioAssetMentions {
  const elements: ParsedStudioElementMention[] = [];
  const seenCanonical = new Set<string>();
  const layerIds: LayerId[] = [];
  const seenLayers = new Set<LayerId>();
  const casSha256s: CasSha256[] = [];
  const seenCas = new Set<CasSha256>();
  const fileMentions: ParsedStudioFileMention[] = [];
  const seenFileCanonical = new Set<string>();

  for (const segment of tokenizeStudioMentions(text)) {
    if (segment.kind !== 'mention') {
      continue;
    }
    const { mention } = segment;
    if (!seenCanonical.has(mention.canonical)) {
      seenCanonical.add(mention.canonical);
      elements.push(mention);
    }
    if (
      (mention.kind === 'layer' || mention.kind === 'project') &&
      !seenLayers.has(mention.layerId)
    ) {
      seenLayers.add(mention.layerId);
      layerIds.push(mention.layerId);
    } else if (mention.kind === 'cas' && !seenCas.has(mention.sha256)) {
      seenCas.add(mention.sha256);
      casSha256s.push(mention.sha256);
    } else if (mention.kind === 'file' && !seenFileCanonical.has(mention.canonical)) {
      seenFileCanonical.add(mention.canonical);
      fileMentions.push(mention);
    }
  }

  return { layerIds, casSha256s, fileMentions, elements };
}

/**
 * Detects whether the caret at `cursorOffset` is actively typing an `@` mention token
 * preceded by start-of-string or whitespace with no whitespace between `@` and `cursorOffset`.
 */
export function detectActiveStudioAtQuery(
  text: string,
  cursorOffset: number,
): ActiveStudioAtQuery | undefined {
  if (!Number.isInteger(cursorOffset) || cursorOffset <= 0 || cursorOffset > text.length) {
    return undefined;
  }

  for (let i = cursorOffset - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (ch === undefined || WHITESPACE_CHAR_PATTERN.test(ch)) {
      return undefined;
    }
    if (ch === '@') {
      if (i > 0) {
        const prev = text[i - 1];
        if (prev === undefined || !WHITESPACE_CHAR_PATTERN.test(prev)) {
          return undefined;
        }
      }
      return {
        startOffset: i,
        endOffset: cursorOffset,
        query: text.slice(i + 1, cursorOffset),
      };
    }
  }

  return undefined;
}
