import type { CharacterDef, RawCharacterPresentationDef } from '@virtualism/shared';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';

export const CAS_DATA_URI_CACHE_MAX_ENTRIES = 64;

const CAS_SHA256_EXACT_PATTERN = /^[a-f0-9]{64}$/;
const CAS_URI_EXACT_PATTERN = /^cas:\/\/sha256\/([a-f0-9]{64})$/;
const CAS_URI_GLOBAL_PATTERN = /cas:\/\/sha256\/([a-f0-9]{64})/g;
const MIME_TYPE_PATTERN = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;
const BASE64_CHUNK_SIZE = 0x8000;

export type SandboxActorPresentation = CharacterDef['presentation'] | RawCharacterPresentationDef;

export interface SandboxActorView extends Omit<CharacterDef, 'presentation'> {
  readonly presentation: SandboxActorPresentation;
}

export interface FetchCasAsDataUriOptions {
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
}

const defaultCasDataUriCache = new Map<string, string>();
const customFetchCaches = new WeakMap<typeof fetch, Map<string, string>>();

function getCacheForFetch(fetchImpl?: typeof fetch): Map<string, string> {
  if (fetchImpl === undefined) {
    return defaultCasDataUriCache;
  }
  let cache = customFetchCaches.get(fetchImpl);
  if (cache === undefined) {
    cache = new Map<string, string>();
    customFetchCaches.set(fetchImpl, cache);
  }
  return cache;
}

function readCacheEntry(cache: Map<string, string>, sha256: string): string | undefined {
  const existing = cache.get(sha256);
  if (existing === undefined) {
    return undefined;
  }
  // Refresh LRU recency by moving the entry to the end of Map iteration order.
  cache.delete(sha256);
  cache.set(sha256, existing);
  return existing;
}

function writeCacheEntry(cache: Map<string, string>, sha256: string, dataUri: string): void {
  if (cache.has(sha256)) {
    cache.delete(sha256);
  } else if (cache.size >= CAS_DATA_URI_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(sha256, dataUri);
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    let binary = '';
    for (let i = 0; i < chunk.length; i += 1) {
      binary += String.fromCharCode(chunk[i] ?? 0);
    }
    parts.push(binary);
  }
  return btoa(parts.join(''));
}

function normalizeContentType(rawHeader: string | null): string {
  if (rawHeader === null) {
    return 'application/octet-stream';
  }
  const candidate = rawHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_TYPE_PATTERN.test(candidate) ? candidate : 'application/octet-stream';
}

/**
 * Extracts the 64-character lowercase SHA-256 digest from a canonical `cas://sha256/<hex>` URI.
 */
export function extractCasSha256FromUri(uri: string): string | undefined {
  const match = CAS_URI_EXACT_PATTERN.exec(uri.trim());
  return match?.[1];
}

/**
 * Scans custom sandbox HTML and mounted character definitions (`presentation.avatar` and
 * `presentation.sprites`) for all canonical `cas://sha256/<64-hex>` references.
 */
export function extractCasSha256SetFromSurface(
  html: string,
  actors: Readonly<Record<string, CharacterDef>>,
): ReadonlySet<string> {
  const digests = new Set<string>();

  for (const match of html.matchAll(CAS_URI_GLOBAL_PATTERN)) {
    const sha = match[1];
    if (sha !== undefined) {
      digests.add(sha);
    }
  }

  for (const actor of Object.values(actors)) {
    if (actor.presentation.avatar !== undefined) {
      const avatarSha = extractCasSha256FromUri(actor.presentation.avatar);
      if (avatarSha !== undefined) {
        digests.add(avatarSha);
      }
    }
    if (actor.presentation.sprites !== undefined) {
      for (const spriteUri of Object.values(actor.presentation.sprites)) {
        const spriteSha = extractCasSha256FromUri(spriteUri);
        if (spriteSha !== undefined) {
          digests.add(spriteSha);
        }
      }
    }
  }

  return digests;
}

/**
 * Replaces every `cas://sha256/<64-hex>` occurrence in `html` that exists in `resolvedBySha`
 * with its parent-hydrated `data:` URI. Returns `html` unchanged when no substitution occurs.
 */
export function substituteCasUrisInHtml(
  html: string,
  resolvedBySha: ReadonlyMap<string, string>,
): string {
  if (resolvedBySha.size === 0 || !html.includes('cas://sha256/')) {
    return html;
  }
  return html.replace(
    CAS_URI_GLOBAL_PATTERN,
    (fullMatch, sha: string) => resolvedBySha.get(sha) ?? fullMatch,
  );
}

/**
 * Replaces `cas://sha256/<64-hex>` URIs inside `actors[*].presentation.{avatar, sprites}`
 * with hydrated `data:` URIs. Preserves the exact `actors` reference when nothing changes.
 */
export function substituteCasUrisInActors(
  actors: Readonly<Record<string, CharacterDef>>,
  resolvedBySha: ReadonlyMap<string, string>,
): Readonly<Record<string, SandboxActorView>> {
  if (resolvedBySha.size === 0) {
    return actors;
  }

  let anyActorChanged = false;
  const nextActors: Record<string, SandboxActorView> = {};

  for (const [actorKey, actor] of Object.entries(actors)) {
    const presentation = actor.presentation;
    let nextAvatar: string | undefined = presentation.avatar;
    let presentationChanged = false;

    if (presentation.avatar !== undefined) {
      const avatarSha = extractCasSha256FromUri(presentation.avatar);
      const resolvedAvatar = avatarSha !== undefined ? resolvedBySha.get(avatarSha) : undefined;
      if (resolvedAvatar !== undefined && resolvedAvatar !== presentation.avatar) {
        nextAvatar = resolvedAvatar;
        presentationChanged = true;
      }
    }

    let nextSprites: Readonly<Record<string, string>> | undefined = presentation.sprites;
    if (presentation.sprites !== undefined) {
      let spritesChanged = false;
      const updatedSprites: Record<string, string> = {};
      for (const [emotion, spriteUri] of Object.entries(presentation.sprites)) {
        const spriteSha = extractCasSha256FromUri(spriteUri);
        const resolvedSprite = spriteSha !== undefined ? resolvedBySha.get(spriteSha) : undefined;
        if (resolvedSprite !== undefined && resolvedSprite !== spriteUri) {
          updatedSprites[emotion] = resolvedSprite;
          spritesChanged = true;
        } else {
          updatedSprites[emotion] = spriteUri;
        }
      }
      if (spritesChanged) {
        nextSprites = updatedSprites;
        presentationChanged = true;
      }
    }

    if (presentationChanged) {
      anyActorChanged = true;
      const nextPresentation: RawCharacterPresentationDef = {
        ...(nextAvatar !== undefined ? { avatar: nextAvatar } : {}),
        ...(nextSprites !== undefined ? { sprites: nextSprites } : {}),
        ...(presentation.accentHue !== undefined ? { accentHue: presentation.accentHue } : {}),
        ...(presentation.voice !== undefined ? { voice: presentation.voice } : {}),
      };
      nextActors[actorKey] = {
        ...actor,
        presentation: nextPresentation,
      };
    } else {
      nextActors[actorKey] = actor;
    }
  }

  return anyActorChanged ? nextActors : actors;
}

/**
 * Synchronously reads already-cached `sha256 -> data:` URI entries for the requested digests.
 */
export function readCachedCasDataUris(
  digests: ReadonlySet<string>,
  fetchImpl?: typeof fetch,
): ReadonlyMap<string, string> {
  const cache = getCacheForFetch(fetchImpl);
  const result = new Map<string, string>();
  for (const sha of digests) {
    const cached = readCacheEntry(cache, sha);
    if (cached !== undefined) {
      result.set(sha, cached);
    }
  }
  return result;
}

function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * Fetches an authenticated CAS blob from the host parent frame (`credentials: 'same-origin'`)
 * and encodes it as a self-contained `data:<mime>;base64,...` URI suitable for injection into
 * an opaque-origin `<iframe sandbox="allow-scripts">` document.
 *
 * Results are cached in a bounded 64-entry LRU map because CAS blobs are immutable by SHA-256.
 */
export async function fetchCasAsDataUri(
  sha256: string,
  options?: Readonly<FetchCasAsDataUriOptions>,
): Promise<string | null> {
  const normalizedSha = sha256.trim().toLowerCase();
  if (!CAS_SHA256_EXACT_PATTERN.test(normalizedSha)) {
    return null;
  }

  const cache = getCacheForFetch(options?.fetchImpl);
  const cached = readCacheEntry(cache, normalizedSha);
  if (cached !== undefined) {
    return cached;
  }

  const signal = options?.signal;
  if (isSignalAborted(signal)) {
    return null;
  }

  const fetchFn: typeof fetch | undefined =
    options?.fetchImpl ??
    (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
  if (fetchFn === undefined) {
    return null;
  }

  const url = resolveCasAssetUrl(`cas://sha256/${normalizedSha}`);
  let response: Response;
  try {
    response = await fetchFn(url, {
      credentials: 'same-origin',
      ...(signal !== undefined ? { signal } : {}),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await response.arrayBuffer();
  } catch {
    return null;
  }

  if (isSignalAborted(signal)) {
    return null;
  }

  const mimeType = normalizeContentType(response.headers.get('content-type'));
  const dataUri = `data:${mimeType};base64,${bytesToBase64(new Uint8Array(buffer))}`;
  writeCacheEntry(cache, normalizedSha, dataUri);
  return dataUri;
}

/**
 * Clears the default module-level CAS data-URI cache (primarily for tests).
 */
export function clearCasDataUriCache(): void {
  defaultCasDataUriCache.clear();
}
