import {
  type AssetUri,
  type CharacterDef,
  isAssetUri,
  isWorkspaceAssetUri,
  type RawCharacterPresentationDef,
  WORKSPACE_ASSET_URI_PREFIX,
} from '@virtualism/shared';
import { resolveAssetUrl } from '../../../shared/rpc-client.ts';

export const CAS_DATA_URI_CACHE_MAX_ENTRIES = 64;

const CAS_SHA256_EXACT_PATTERN = /^[a-f0-9]{64}$/;
const CAS_URI_EXACT_PATTERN = /^cas:\/\/sha256\/([a-f0-9]{64})$/;
const CAS_URI_GLOBAL_PATTERN = /cas:\/\/sha256\/([a-f0-9]{64})/g;
const VT_ASSET_URI_GLOBAL_PATTERN =
  /vt-asset:\/\/(?:project|module)\/[a-z0-9][a-z0-9._-]{0,63}\/[A-Za-z0-9._/-]+/g;
const MIME_TYPE_PATTERN = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;
const BASE64_CHUNK_SIZE = 0x8000;

export type SandboxActorPresentation = CharacterDef['presentation'] | RawCharacterPresentationDef;

export interface SandboxActorView extends Omit<CharacterDef, 'presentation'> {
  readonly presentation: SandboxActorPresentation;
}

export interface FetchCasAsDataUriOptions {
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  /** Bypasses in-memory cache for mutable `vt-asset://` workspace files when hot-reloading. */
  readonly bypassWorkspaceCache?: boolean;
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

function readCacheEntry(cache: Map<string, string>, key: string): string | undefined {
  const existing = cache.get(key);
  if (existing === undefined) {
    return undefined;
  }
  cache.delete(key);
  cache.set(key, existing);
  return existing;
}

function writeCacheEntry(cache: Map<string, string>, key: string, dataUri: string): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= CAS_DATA_URI_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, dataUri);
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

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        resolve(result);
      } else {
        reject(new TypeError('FileReader.readAsDataURL produced a non-string result'));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('FileReader.readAsDataURL failed'));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Encodes a fetched asset body as a `data:<mimeType>;base64,...` URI.
 *
 * `FileReader.readAsDataURL` performs base64 encoding natively off the JS thread, so hydrating
 * several multi-megabyte sprites never stalls the main UI thread the way a per-byte
 * `String.fromCharCode` + `btoa` loop does. The reader's own MIME prefix is discarded and rebuilt
 * from the normalized `Content-Type` because browsers emit a bare `data:` prefix for empty blobs
 * and may preserve unnormalized header parameters.
 */
async function encodeResponseAsDataUri(response: Response, mimeType: string): Promise<string> {
  if (typeof FileReader !== 'undefined' && typeof response.blob === 'function') {
    const dataUrl = await readBlobAsDataUrl(await response.blob());
    const commaIndex = dataUrl.indexOf(',');
    const base64Payload = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : '';
    return `data:${mimeType};base64,${base64Payload}`;
  }
  const buffer = await response.arrayBuffer();
  return `data:${mimeType};base64,${bytesToBase64(new Uint8Array(buffer))}`;
}

function normalizeContentType(rawHeader: string | null): string {
  if (rawHeader === null) {
    return 'application/octet-stream';
  }
  const candidate = rawHeader.split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_TYPE_PATTERN.test(candidate) ? candidate : 'application/octet-stream';
}

function normalizeAssetCacheKey(uriOrSha: string): string | undefined {
  const trimmed = uriOrSha.trim();
  if (CAS_SHA256_EXACT_PATTERN.test(trimmed.toLowerCase())) {
    return trimmed.toLowerCase();
  }
  const casSha = extractCasSha256FromUri(trimmed.toLowerCase());
  if (casSha !== undefined) {
    return casSha;
  }
  if (isWorkspaceAssetUri(trimmed)) {
    return trimmed;
  }
  return undefined;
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
 * Scans custom sandbox HTML, character presentations, and compiled relative-path `assetAliases`
 * for all `vt-asset://...` and `cas://sha256/<64-hex>` asset references (normalized to cache keys).
 */
export function extractAssetKeysFromSurface(
  html: string,
  actors: Readonly<Record<string, CharacterDef>>,
  assetAliases?: Readonly<Record<string, AssetUri>>,
): ReadonlySet<string> {
  const keys = new Set<string>();

  for (const sha of extractCasSha256SetFromSurface(html, actors)) {
    keys.add(sha);
  }

  for (const match of html.matchAll(VT_ASSET_URI_GLOBAL_PATTERN)) {
    const candidate = match[0];
    if (isWorkspaceAssetUri(candidate)) {
      keys.add(candidate);
    }
  }

  for (const actor of Object.values(actors)) {
    if (actor.presentation.avatar !== undefined && isWorkspaceAssetUri(actor.presentation.avatar)) {
      keys.add(actor.presentation.avatar);
    }
    if (actor.presentation.sprites !== undefined) {
      for (const spriteUri of Object.values(actor.presentation.sprites)) {
        if (isWorkspaceAssetUri(spriteUri)) {
          keys.add(spriteUri);
        }
      }
    }
  }

  if (assetAliases !== undefined) {
    for (const uri of Object.values(assetAliases)) {
      const key = normalizeAssetCacheKey(uri);
      if (key !== undefined) {
        keys.add(key);
      }
    }
  }

  return keys;
}

/**
 * Replaces every `cas://sha256/<64-hex>` (and `vt-asset://...`) occurrence in `html` that exists
 * in `resolvedByKey` with its parent-hydrated `data:` URI.
 */
export function substituteCasUrisInHtml(
  html: string,
  resolvedByKey: ReadonlyMap<string, string>,
): string {
  if (resolvedByKey.size === 0) {
    return html;
  }
  let next = html;
  if (next.includes('cas://sha256/')) {
    next = next.replace(
      CAS_URI_GLOBAL_PATTERN,
      (fullMatch, sha: string) =>
        resolvedByKey.get(sha) ?? resolvedByKey.get(fullMatch) ?? fullMatch,
    );
  }
  if (next.includes(WORKSPACE_ASSET_URI_PREFIX)) {
    next = next.replace(
      VT_ASSET_URI_GLOBAL_PATTERN,
      (fullMatch) => resolvedByKey.get(fullMatch) ?? fullMatch,
    );
  }
  return next;
}

function lookupHydratedUri(
  uri: string,
  resolvedByKey: ReadonlyMap<string, string>,
): string | undefined {
  const direct = resolvedByKey.get(uri);
  if (direct !== undefined) {
    return direct;
  }
  const sha = extractCasSha256FromUri(uri);
  return sha !== undefined ? resolvedByKey.get(sha) : undefined;
}

/**
 * Replaces `cas://sha256/<64-hex>` and `vt-asset://...` URIs inside `actors[*].presentation`
 * with hydrated `data:` URIs. Preserves the exact `actors` reference when nothing changes.
 */
export function substituteCasUrisInActors(
  actors: Readonly<Record<string, CharacterDef>>,
  resolvedByKey: ReadonlyMap<string, string>,
): Readonly<Record<string, SandboxActorView>> {
  if (resolvedByKey.size === 0) {
    return actors;
  }

  let anyActorChanged = false;
  const nextActors: Record<string, SandboxActorView> = {};

  for (const [actorKey, actor] of Object.entries(actors)) {
    const presentation = actor.presentation;
    let nextAvatar: string | undefined = presentation.avatar;
    let presentationChanged = false;

    if (presentation.avatar !== undefined) {
      const resolvedAvatar = lookupHydratedUri(presentation.avatar, resolvedByKey);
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
        const resolvedSprite = lookupHydratedUri(spriteUri, resolvedByKey);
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
 * Builds a pre-hydrated relative-path & URI lookup map (`../assets/...`, `./assets/...`, `vt-asset://...`)
 * for `window.Virtualism.assetUrl(...)` and `window.Virtualism.resolveAsset(...)` inside isolated iframes.
 */
export function buildHydratedAssetAliasMap(
  assetAliases: Readonly<Record<string, AssetUri>> | undefined,
  resolvedByKey: ReadonlyMap<string, string>,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [key, dataUri] of resolvedByKey) {
    if (key.startsWith(WORKSPACE_ASSET_URI_PREFIX)) {
      out[key] = dataUri;
    } else if (CAS_SHA256_EXACT_PATTERN.test(key)) {
      out[`cas://sha256/${key}`] = dataUri;
    }
  }
  if (assetAliases !== undefined) {
    for (const [relAlias, targetUri] of Object.entries(assetAliases)) {
      const hydrated = lookupHydratedUri(targetUri, resolvedByKey);
      if (hydrated !== undefined) {
        out[relAlias] = hydrated;
        out[targetUri] = hydrated;
      }
    }
  }
  return out;
}

/**
 * Synchronously reads already-cached `key -> data:` URI entries for the requested digests/URIs.
 */
export function readCachedCasDataUris(
  keys: ReadonlySet<string>,
  fetchImpl?: typeof fetch,
): ReadonlyMap<string, string> {
  const cache = getCacheForFetch(fetchImpl);
  const result = new Map<string, string>();
  for (const rawKey of keys) {
    const key = normalizeAssetCacheKey(rawKey) ?? rawKey;
    const cached = readCacheEntry(cache, key);
    if (cached !== undefined) {
      result.set(rawKey, cached);
      if (key !== rawKey) {
        result.set(key, cached);
      }
    }
  }
  return result;
}

function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/**
 * Fetches an authenticated workspace asset (`vt-asset://...`) or CAS blob (`cas://sha256/<hex>` / `<64-hex>`)
 * from the host parent frame (`credentials: 'same-origin'`) and encodes it as a `data:` URI
 * suitable for opaque-origin `<iframe sandbox="allow-scripts">` rendering.
 */
export async function fetchAssetAsDataUri(
  uriOrSha: string,
  options?: Readonly<FetchCasAsDataUriOptions>,
): Promise<string | null> {
  const trimmed = uriOrSha.trim();
  const cacheKey = normalizeAssetCacheKey(trimmed);
  if (cacheKey === undefined) {
    return null;
  }

  const isWsUri = cacheKey.startsWith(WORKSPACE_ASSET_URI_PREFIX);
  const cache = getCacheForFetch(options?.fetchImpl);
  if (!(isWsUri && options?.bypassWorkspaceCache === true)) {
    const cached = readCacheEntry(cache, cacheKey);
    if (cached !== undefined) {
      return cached;
    }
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

  const targetUri = isWsUri ? cacheKey : `cas://sha256/${cacheKey}`;
  if (!isAssetUri(targetUri)) {
    return null;
  }

  const url = resolveAssetUrl(targetUri);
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

  const mimeType = normalizeContentType(response.headers.get('content-type'));
  let dataUri: string;
  try {
    dataUri = await encodeResponseAsDataUri(response, mimeType);
  } catch {
    return null;
  }

  if (isSignalAborted(signal)) {
    return null;
  }

  writeCacheEntry(cache, cacheKey, dataUri);
  return dataUri;
}

/**
 * Fetches an authenticated CAS blob by 64-char SHA-256 digest as a `data:` URI.
 */
export async function fetchCasAsDataUri(
  sha256: string,
  options?: Readonly<FetchCasAsDataUriOptions>,
): Promise<string | null> {
  const normalizedSha = sha256.trim().toLowerCase();
  if (!CAS_SHA256_EXACT_PATTERN.test(normalizedSha)) {
    return null;
  }
  return fetchAssetAsDataUri(normalizedSha, options);
}

/**
 * Invalidates mutable `vt-asset://...` entries from the default data-URI cache when workspace files hot-reload.
 */
export function invalidateWorkspaceAssetDataUriCache(fetchImpl?: typeof fetch): void {
  const cache = getCacheForFetch(fetchImpl);
  for (const key of [...cache.keys()]) {
    if (key.startsWith(WORKSPACE_ASSET_URI_PREFIX)) {
      cache.delete(key);
    }
  }
}

/**
 * Clears the default module-level CAS & workspace data-URI cache (primarily for tests).
 */
export function clearCasDataUriCache(): void {
  defaultCasDataUriCache.clear();
}
