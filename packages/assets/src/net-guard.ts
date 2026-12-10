import { isIPv4, isIPv6 } from 'node:net';
import { MAX_ARCHIVE_COMPRESSED_BYTES } from './classifier/zip-guard.ts';
import type { SecurityViolation } from './classifier.ts';

export const MAX_REMOTE_FETCH_REDIRECTS = 5;
export const MAX_REMOTE_INPUT_DEPTH = 8;

const REDIRECT_STATUS_CODES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export interface RemoteFetchUrlGuardOptions {
  readonly allowPrivateNetworkForTesting?: boolean;
}

export type RemoteUrlValidationResult =
  | { readonly ok: true; readonly url: URL }
  | { readonly ok: false; readonly reason: SecurityViolation };

export interface FetchRemoteBytesOptions {
  readonly fetchImpl: typeof fetch;
  readonly signal: AbortSignal;
  readonly maxBytes?: number;
  readonly allowPrivateNetworkForTesting?: boolean;
}

export type FetchRemoteBytesResult =
  | { readonly ok: true; readonly finalUrl: string; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: SecurityViolation };

function isBlockedIpv4Octets(a: number, b: number, c: number): boolean {
  // 0.0.0.0/8 (unspecified / "this" network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT / shared address space)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
  if (a >= 224) return true;
  return false;
}

function parseIpv4Address(host: string): readonly [number, number, number, number] | undefined {
  if (!isIPv4(host)) {
    return undefined;
  }
  const parts = host.split('.');
  if (parts.length !== 4) {
    return undefined;
  }
  const nums = parts.map((p) => Number.parseInt(p, 10));
  const [a, b, c, d] = nums;
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return undefined;
  }
  return [a, b, c, d];
}

function expandIpv6Groups(rawAddr: string): readonly number[] | undefined {
  const withoutZone = rawAddr.split('%')[0] ?? rawAddr;
  if (!isIPv6(withoutZone)) {
    return undefined;
  }

  let normalized = withoutZone.toLowerCase();
  // Convert embedded IPv4 tail (e.g. ::ffff:127.0.0.1) to two hex groups
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon >= 0) {
    const tail = normalized.slice(lastColon + 1);
    const v4 = parseIpv4Address(tail);
    if (v4 !== undefined) {
      const high = ((v4[0] << 8) | v4[1]).toString(16);
      const low = ((v4[2] << 8) | v4[3]).toString(16);
      normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
    }
  }

  const halves = normalized.split('::');
  if (halves.length > 2) {
    return undefined;
  }

  const parsePart = (part: string): number[] | undefined => {
    if (part.length === 0) {
      return [];
    }
    const groups: number[] = [];
    for (const seg of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(seg)) {
        return undefined;
      }
      groups.push(Number.parseInt(seg, 16));
    }
    return groups;
  };

  if (halves.length === 1) {
    const groups = parsePart(halves[0] ?? '');
    return groups !== undefined && groups.length === 8 ? groups : undefined;
  }

  const left = parsePart(halves[0] ?? '');
  const right = parsePart(halves[1] ?? '');
  if (left === undefined || right === undefined || left.length + right.length >= 8) {
    return undefined;
  }
  const zeros = new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...zeros, ...right];
}

function isBlockedIpv6Address(host: string): boolean {
  const groups = expandIpv6Groups(host);
  if (groups === undefined || groups.length !== 8) {
    return true;
  }
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;
  const g2 = groups[2] ?? 0;
  const g3 = groups[3] ?? 0;
  const g4 = groups[4] ?? 0;
  const g5 = groups[5] ?? 0;
  const g6 = groups[6] ?? 0;
  const g7 = groups[7] ?? 0;

  const firstFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  // Unspecified `::` and loopback `::1`
  if (firstFiveZero && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }
  // IPv4-mapped `::ffff:0:0/96` or IPv4-compatible `::/96`
  if (firstFiveZero && (g5 === 0xffff || g5 === 0)) {
    const a = (g6 >> 8) & 0xff;
    const b = g6 & 0xff;
    const c = (g7 >> 8) & 0xff;
    if (isBlockedIpv4Octets(a, b, c)) {
      return true;
    }
  }
  // Unique-local `fc00::/7`
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }
  // Link-local `fe80::/10`
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }
  // Multicast `ff00::/8`
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }
  return false;
}

/**
 * Validates that a remote bundle/layer URL passes SSRF protections:
 * requires `https:` (or `http:` only in explicit test mode) and rejects loopback,
 * RFC 1918 private, link-local, CGNAT, metadata, and IPv6 local targets.
 */
export function validateRemoteFetchUrl(
  rawUrl: string,
  options?: Readonly<RemoteFetchUrlGuardOptions>,
): RemoteUrlValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      reason: {
        code: 'SSRF_BLOCKED_URL',
        message: `Invalid remote URL "${rawUrl}"`,
      },
    };
  }

  const allowPrivate = options?.allowPrivateNetworkForTesting === true;

  if (parsed.protocol !== 'https:' && !(allowPrivate && parsed.protocol === 'http:')) {
    return {
      ok: false,
      reason: {
        code: 'SSRF_BLOCKED_URL',
        message: `Remote URL protocol "${parsed.protocol}" is blocked (https: required)`,
      },
    };
  }

  if (allowPrivate) {
    return { ok: true, url: parsed };
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (rawHost.length === 0) {
    return {
      ok: false,
      reason: {
        code: 'SSRF_BLOCKED_URL',
        message: 'Remote URL must include a non-empty hostname',
      },
    };
  }

  if (rawHost === 'localhost' || rawHost.endsWith('.localhost')) {
    return {
      ok: false,
      reason: {
        code: 'SSRF_BLOCKED_URL',
        message: `Remote hostname "${rawHost}" is blocked by SSRF guard`,
      },
    };
  }

  const unwrappedHost =
    rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;

  const ipv4 = parseIpv4Address(unwrappedHost);
  if (ipv4 !== undefined) {
    if (isBlockedIpv4Octets(ipv4[0], ipv4[1], ipv4[2])) {
      return {
        ok: false,
        reason: {
          code: 'SSRF_BLOCKED_URL',
          message: `Remote IPv4 address "${unwrappedHost}" is in a private or reserved range`,
        },
      };
    }
    return { ok: true, url: parsed };
  }

  if (unwrappedHost.includes(':') || isIPv6(unwrappedHost)) {
    if (isBlockedIpv6Address(unwrappedHost)) {
      return {
        ok: false,
        reason: {
          code: 'SSRF_BLOCKED_URL',
          message: `Remote IPv6 address "${unwrappedHost}" is in a private or reserved range`,
        },
      };
    }
    return { ok: true, url: parsed };
  }

  return { ok: true, url: parsed };
}

async function readResponseBytesWithCap(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: SecurityViolation }
> {
  signal.throwIfAborted();

  const declaredLen = response.headers.get('content-length');
  if (declaredLen !== null) {
    const parsedLen = Number.parseInt(declaredLen, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await response.body?.cancel('Remote archive exceeds size cap');
      return {
        ok: false,
        reason: {
          code: 'ARCHIVE_TOO_LARGE',
          message: `Remote payload content-length ${parsedLen} exceeds limit of ${maxBytes} bytes`,
        },
      };
    }
  }

  if (response.body === null) {
    const buf = new Uint8Array(await response.arrayBuffer());
    signal.throwIfAborted();
    if (buf.byteLength > maxBytes) {
      return {
        ok: false,
        reason: {
          code: 'ARCHIVE_TOO_LARGE',
          message: `Remote payload size ${buf.byteLength} exceeds limit of ${maxBytes} bytes`,
        },
      };
    }
    if (buf.byteLength === 0) {
      return {
        ok: false,
        reason: {
          code: 'EMPTY_REMOTE_PAYLOAD',
          message: 'Remote URL returned an empty response body',
        },
      };
    }
    return { ok: true, bytes: buf };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      signal.throwIfAborted();
      const step = await reader.read();
      if (step.done) {
        break;
      }
      const chunk = step.value;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Remote archive exceeds size cap');
        return {
          ok: false,
          reason: {
            code: 'ARCHIVE_TOO_LARGE',
            message: `Streamed remote payload exceeded maximum limit of ${maxBytes} bytes`,
          },
        };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return {
      ok: false,
      reason: {
        code: 'EMPTY_REMOTE_PAYLOAD',
        message: 'Remote URL returned an empty response body',
      },
    };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

/**
 * Fetches bytes from a remote URL with SSRF validation on both the initial target
 * and every HTTP redirect hop, cooperative `AbortSignal` checks, and a strict streaming
 * byte cap (`MAX_ARCHIVE_COMPRESSED_BYTES` by default).
 */
export async function fetchRemoteBytesSafe(
  rawUrl: string,
  options: Readonly<FetchRemoteBytesOptions>,
): Promise<FetchRemoteBytesResult> {
  const { fetchImpl, signal } = options;
  const maxBytes = options.maxBytes ?? MAX_ARCHIVE_COMPRESSED_BYTES;
  const guardOpts: RemoteFetchUrlGuardOptions = {
    ...(options.allowPrivateNetworkForTesting !== undefined
      ? { allowPrivateNetworkForTesting: options.allowPrivateNetworkForTesting }
      : {}),
  };

  let currentValidation = validateRemoteFetchUrl(rawUrl, guardOpts);
  if (!currentValidation.ok) {
    return currentValidation;
  }

  let currentUrl = currentValidation.url.href;

  for (let redirects = 0; redirects <= MAX_REMOTE_FETCH_REDIRECTS; redirects += 1) {
    signal.throwIfAborted();

    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      return {
        ok: false,
        reason: {
          code: 'REMOTE_FETCH_FAILED',
          message: `Failed to fetch "${currentUrl}": ${error instanceof Error ? error.message : String(error)}`,
        },
      };
    }

    if (REDIRECT_STATUS_CODES.has(response.status)) {
      await response.body?.cancel();
      if (redirects >= MAX_REMOTE_FETCH_REDIRECTS) {
        return {
          ok: false,
          reason: {
            code: 'REMOTE_REDIRECT_LIMIT',
            message: `Exceeded maximum of ${MAX_REMOTE_FETCH_REDIRECTS} HTTP redirects`,
          },
        };
      }
      const location = response.headers.get('location');
      if (location === null || location.trim().length === 0) {
        return {
          ok: false,
          reason: {
            code: 'REMOTE_FETCH_FAILED',
            message: `Remote server returned redirect ${response.status} without a Location header`,
          },
        };
      }
      let nextHref: string;
      try {
        nextHref = new URL(location, currentUrl).href;
      } catch {
        return {
          ok: false,
          reason: {
            code: 'SSRF_BLOCKED_URL',
            message: `Invalid redirect target "${location}"`,
          },
        };
      }
      currentValidation = validateRemoteFetchUrl(nextHref, guardOpts);
      if (!currentValidation.ok) {
        return currentValidation;
      }
      currentUrl = currentValidation.url.href;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      return {
        ok: false,
        reason: {
          code: 'REMOTE_FETCH_FAILED',
          message: `Remote server returned HTTP ${response.status} for "${currentUrl}"`,
        },
      };
    }

    const bodyResult = await readResponseBytesWithCap(response, maxBytes, signal);
    if (!bodyResult.ok) {
      return bodyResult;
    }
    return {
      ok: true,
      finalUrl: currentUrl,
      bytes: bodyResult.bytes,
    };
  }

  return {
    ok: false,
    reason: {
      code: 'REMOTE_REDIRECT_LIMIT',
      message: `Exceeded maximum of ${MAX_REMOTE_FETCH_REDIRECTS} HTTP redirects`,
    },
  };
}
