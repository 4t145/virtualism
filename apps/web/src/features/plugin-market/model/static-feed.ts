import { z } from 'zod';

const STORAGE_KEY = 'virtualism:static-market-feeds:v1';

export interface DownloadedBundlePayload {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

export interface StaticMarketBundleItem {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly author?: string;
  readonly kind?: 'data-pack' | 'code-plugin' | 'poster';
  readonly downloadUrl: string;
  readonly fileName?: string;
}

export interface StaticMarketFeed {
  readonly feedUrl: string;
  readonly title: string;
  readonly description?: string;
  readonly bundles: readonly StaticMarketBundleItem[];
}

export type StaticFeedResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

const staticMarketBundleItemSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    version: z.string().min(1),
    description: z.string().optional(),
    author: z.string().optional(),
    kind: z.enum(['data-pack', 'code-plugin', 'poster']).optional(),
    downloadUrl: z.string().url(),
    fileName: z.string().min(1).optional(),
  })
  .transform(
    (raw): StaticMarketBundleItem => ({
      id: raw.id ?? `${raw.name}@${raw.version}`,
      name: raw.name,
      version: raw.version,
      ...(raw.description !== undefined ? { description: raw.description } : {}),
      ...(raw.author !== undefined ? { author: raw.author } : {}),
      ...(raw.kind !== undefined ? { kind: raw.kind } : {}),
      downloadUrl: raw.downloadUrl,
      ...(raw.fileName !== undefined ? { fileName: raw.fileName } : {}),
    }),
  );

const staticMarketFeedPayloadSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  bundles: z.array(staticMarketBundleItemSchema),
});

export function parseHttpFeedUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function loadStoredStaticFeedUrls(): readonly string[] {
  try {
    const storage = globalThis.localStorage;
    if (storage === undefined) {
      return [];
    }
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    const checked = z.array(z.string()).safeParse(parsed);
    if (!checked.success) {
      return [];
    }
    return checked.data
      .map((entry) => parseHttpFeedUrl(entry))
      .filter((entry): entry is string => entry !== undefined);
  } catch {
    return [];
  }
}

export function saveStoredStaticFeedUrls(urls: readonly string[]): void {
  try {
    const storage = globalThis.localStorage;
    if (storage === undefined) {
      return;
    }
    storage.setItem(STORAGE_KEY, JSON.stringify([...new Set(urls)]));
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export async function fetchStaticMarketFeed(
  feedUrl: string,
  fetchFn: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<StaticFeedResult<StaticMarketFeed>> {
  const safeUrl = parseHttpFeedUrl(feedUrl);
  if (safeUrl === undefined) {
    return {
      ok: false,
      error: { code: 'INVALID_FEED_URL', message: 'Feed URL must use http:// or https://' },
    };
  }

  try {
    const res = await fetchFn(safeUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: { code: 'FEED_HTTP_ERROR', message: `HTTP ${res.status}` },
      };
    }
    const json: unknown = await res.json();
    const parsed = staticMarketFeedPayloadSchema.safeParse(json);
    if (!parsed.success) {
      return {
        ok: false,
        error: { code: 'INVALID_FEED_SCHEMA', message: parsed.error.message },
      };
    }

    return {
      ok: true,
      value: {
        feedUrl: safeUrl,
        title: parsed.data.title,
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        bundles: parsed.data.bundles,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'FEED_FETCH_FAILED',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

function inferFileNameFromUrl(urlString: string, fallbackName: string): string {
  try {
    const parsed = new URL(urlString);
    const tail = parsed.pathname.split('/').pop();
    if (tail !== undefined && tail.trim().length > 0) {
      return tail;
    }
  } catch {
    // Fallback below.
  }
  return `${fallbackName}.vtavern`;
}

export async function fetchRemoteBundleAsImportInput(
  item: Readonly<StaticMarketBundleItem>,
  fetchFn: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<StaticFeedResult<DownloadedBundlePayload>> {
  const safeUrl = parseHttpFeedUrl(item.downloadUrl);
  if (safeUrl === undefined) {
    return {
      ok: false,
      error: { code: 'INVALID_BUNDLE_URL', message: 'Bundle downloadUrl must use http(s)' },
    };
  }

  try {
    const res = await fetchFn(safeUrl, {
      method: 'GET',
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: { code: 'BUNDLE_DOWNLOAD_FAILED', message: `HTTP ${res.status}` },
      };
    }
    const buffer = await res.arrayBuffer();
    const fileName = item.fileName ?? inferFileNameFromUrl(safeUrl, item.name);
    const mimeType =
      res.headers.get('content-type') ??
      (fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'application/zip');

    return {
      ok: true,
      value: {
        name: fileName,
        type: mimeType,
        bytes: new Uint8Array(buffer),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'BUNDLE_DOWNLOAD_FAILED',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
