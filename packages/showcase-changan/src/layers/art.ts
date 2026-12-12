import { readFile } from 'node:fs/promises';
import type { CasAssetUri } from '@virtualism/shared';

export interface ShowcaseArtSource {
  readonly label: string;
  readonly file: string;
  readonly mimeType: 'image/webp';
  readonly tag: string;
}

/** Keyed by cast actor id; `label` becomes the media library filename. */
export const SHOWCASE_PORTRAITS = {
  peizhao: {
    label: 'changan-peizhao.webp',
    file: 'peizhao.webp',
    mimeType: 'image/webp',
    tag: '肖像',
  },
  alou: {
    label: 'changan-alou.webp',
    file: 'alou.webp',
    mimeType: 'image/webp',
    tag: '肖像',
  },
  xieyun: {
    label: 'changan-xieyun.webp',
    file: 'xieyun.webp',
    mimeType: 'image/webp',
    tag: '肖像',
  },
} as const satisfies Readonly<Record<string, ShowcaseArtSource>>;

export type PortraitKey = keyof typeof SHOWCASE_PORTRAITS;

/** Stage artwork assets ingested into CAS and resolved inside the stage via `window.Virtualism.resolveAsset`. */
export const SHOWCASE_STAGE_ART = {
  changanMap: {
    label: 'changan-five-wards-map.webp',
    file: 'changan-map.webp',
    mimeType: 'image/webp',
    tag: '舆图',
  },
  lanternScroll: {
    label: 'changan-lantern-scroll.webp',
    file: 'lantern-scroll.webp',
    mimeType: 'image/webp',
    tag: '画心',
  },
} as const satisfies Readonly<Record<string, ShowcaseArtSource>>;

export type StageArtKey = keyof typeof SHOWCASE_STAGE_ART;

export type StageArtUris = Readonly<Record<StageArtKey, CasAssetUri>>;

const assetBytesCache = new Map<string, Uint8Array>();

/**
 * Loads one bundled Tang-dynasty gongbi WebP artwork file from
 * `packages/showcase-changan/assets/`.
 *
 * Resolves via `new URL('../../assets/<file>', import.meta.url)` so both
 * Vitest (`src/layers/art.ts`) and compiled Node / Docker / tarball builds
 * (`lib/layers/art.js`) locate the exact same asset directory.
 */
export async function loadShowcaseArtBytes(
  source: Readonly<ShowcaseArtSource>,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const cached = assetBytesCache.get(source.file);
  if (cached !== undefined) {
    return cached;
  }
  const assetUrl = new URL(`../../assets/${source.file}`, import.meta.url);
  const buffer = await readFile(assetUrl, signal !== undefined ? { signal } : undefined);
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  assetBytesCache.set(source.file, bytes);
  return bytes;
}
