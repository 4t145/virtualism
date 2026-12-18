import {
  type AssetUri,
  type CharacterDef,
  type CharacterId,
  isAssetUri,
  isPlainObject,
  MAX_IMAGE_GEN_ACTORS,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  parseAssetUri,
} from '@virtualism/shared';

export interface ResolveImageReferenceAssetsInput {
  readonly actors?: readonly string[];
  readonly referenceAssets?: readonly string[];
  readonly characterSnapshots?: Readonly<Record<CharacterId, CharacterDef>> | null;
}

export type ResolveImageReferenceAssetsResult =
  | {
      readonly ok: true;
      readonly referenceAssets?: readonly AssetUri[];
    }
  | {
      readonly ok: false;
      readonly code: 'TOO_MANY_REFERENCE_ASSETS' | 'INVALID_REFERENCE_ASSET';
      readonly message: string;
    };

export interface ExtractedImageToolCallRefs {
  readonly actors?: readonly string[];
  readonly referenceAssets?: readonly AssetUri[];
}

/**
 * Normalizes a caller-supplied actor query list: trims each query, drops empties,
 * deduplicates while preserving order, and caps at `MAX_IMAGE_GEN_ACTORS`.
 */
export function normalizeImageActorQueries(actors: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of actors) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= MAX_IMAGE_GEN_ACTORS) {
      break;
    }
  }
  return normalized;
}

/**
 * Deduplicates an already-validated explicit `AssetUri` list while preserving order
 * and capping at `MAX_IMAGE_GEN_REFERENCE_ASSETS`.
 */
export function normalizeImageReferenceAssets(uris: readonly AssetUri[]): readonly AssetUri[] {
  const seen = new Set<AssetUri>();
  const normalized: AssetUri[] = [];
  for (const uri of uris) {
    if (seen.has(uri)) {
      continue;
    }
    seen.add(uri);
    normalized.push(uri);
    if (normalized.length >= MAX_IMAGE_GEN_REFERENCE_ASSETS) {
      break;
    }
  }
  return normalized;
}

/**
 * Extracts normalized `actors` and explicit `referenceAssets` from raw JSON arguments
 * stored on a committed `generate_image` tool call. Malformed JSON or invalid entries are
 * skipped gracefully so replay never crashes on historical logs.
 */
export function extractImageToolCallRefs(rawArguments: string): ExtractedImageToolCallRefs {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return {};
  }
  if (!isPlainObject(parsed)) {
    return {};
  }

  let actors: readonly string[] | undefined;
  const rawActors = parsed['actors'];
  if (Array.isArray(rawActors)) {
    const stringActors: string[] = [];
    for (const item of rawActors) {
      if (typeof item === 'string') {
        stringActors.push(item);
      }
    }
    const normalized = normalizeImageActorQueries(stringActors);
    if (normalized.length > 0) {
      actors = normalized;
    }
  }

  let referenceAssets: readonly AssetUri[] | undefined;
  const rawRefs = parsed['referenceAssets'];
  if (Array.isArray(rawRefs)) {
    const validUris: AssetUri[] = [];
    for (const item of rawRefs) {
      if (typeof item === 'string' && isAssetUri(item)) {
        validUris.push(parseAssetUri(item));
      }
    }
    const normalized = normalizeImageReferenceAssets(validUris);
    if (normalized.length > 0) {
      referenceAssets = normalized;
    }
  }

  return {
    ...(actors !== undefined ? { actors } : {}),
    ...(referenceAssets !== undefined ? { referenceAssets } : {}),
  };
}

/**
 * Single source of truth for resolving character `actors` (`id`, `id:spriteKey`, `name`, or
 * `aliases`) against `characterSnapshots`, validating explicit `referenceAssets`, deduplicating
 * in `[...actorRefs, ...explicitRefs]` priority order, and capping at
 * `MAX_IMAGE_GEN_REFERENCE_ASSETS`.
 *
 * Shared by live `generate_image` tool execution and in-place `sessions/regenerateStoryImage`.
 */
export function resolveImageReferenceAssets(
  input: Readonly<ResolveImageReferenceAssetsInput>,
): ResolveImageReferenceAssetsResult {
  const explicitRefs: AssetUri[] = [];
  if (input.referenceAssets !== undefined && input.referenceAssets.length > 0) {
    if (input.referenceAssets.length > MAX_IMAGE_GEN_REFERENCE_ASSETS) {
      return {
        ok: false,
        code: 'TOO_MANY_REFERENCE_ASSETS',
        message: `At most ${MAX_IMAGE_GEN_REFERENCE_ASSETS} reference assets may be supplied.`,
      };
    }
    for (const rawRef of input.referenceAssets) {
      try {
        explicitRefs.push(parseAssetUri(rawRef));
      } catch (err: unknown) {
        return {
          ok: false,
          code: 'INVALID_REFERENCE_ASSET',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  const actorRefs: AssetUri[] = [];
  const snapshots = input.characterSnapshots;
  if (
    input.actors !== undefined &&
    input.actors.length > 0 &&
    snapshots !== undefined &&
    snapshots !== null
  ) {
    const rosterEntries = Object.values(snapshots);
    for (const rawActorQuery of input.actors) {
      const trimmed = rawActorQuery.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const colonIdx = trimmed.indexOf(':');
      const actorNeedle = (colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed).trim();
      const spriteKey = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : '';
      const lowerNeedle = actorNeedle.toLowerCase();

      const matched =
        rosterEntries.find((entry) => entry.id === actorNeedle) ??
        rosterEntries.find(
          (entry) =>
            entry.name.trim().toLowerCase() === lowerNeedle ||
            entry.aliases?.some((alias) => alias.trim().toLowerCase() === lowerNeedle) === true,
        );
      if (matched === undefined) {
        continue;
      }

      let candidateUri: AssetUri | undefined =
        spriteKey.length > 0 ? matched.presentation.sprites?.[spriteKey] : undefined;
      if (candidateUri === undefined) {
        candidateUri = matched.presentation.avatar;
      }
      if (candidateUri === undefined && matched.presentation.sprites !== undefined) {
        const firstSpriteKey = Object.keys(matched.presentation.sprites).sort()[0];
        if (firstSpriteKey !== undefined) {
          candidateUri = matched.presentation.sprites[firstSpriteKey];
        }
      }
      if (candidateUri !== undefined) {
        actorRefs.push(candidateUri);
      }
    }
  }

  const mergedRefSet = new Set<AssetUri>([...actorRefs, ...explicitRefs]);
  const combinedRefs = [...mergedRefSet].slice(0, MAX_IMAGE_GEN_REFERENCE_ASSETS);

  return {
    ok: true,
    ...(combinedRefs.length > 0 ? { referenceAssets: combinedRefs } : {}),
  };
}
