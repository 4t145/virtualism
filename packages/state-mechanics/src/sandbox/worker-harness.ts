import { isIPv4, isIPv6 } from 'node:net';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import {
  DomainError,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  jsonValueSchema,
  projectPublicStateView,
  type SandboxPermissionsDef,
  type StateContractDef,
} from '@virtualism/shared';
import { SANDBOX_DICE_WORKER_RUNTIME_JS } from './dice.ts';
import {
  computeEffectiveSandboxCapabilities,
  normalizeSandboxHostname,
  type SandboxKvStoreFace,
} from './permissions-store.ts';

export const DEFAULT_SANDBOX_TIMEOUT_MS = 1500;
export const SANDBOX_MAX_OLD_GENERATION_MB = 64;
export const SANDBOX_MAX_YOUNG_GENERATION_MB = 16;
export const MAX_SANDBOX_NET_RESPONSE_BYTES = 1_048_576;
export const MAX_SANDBOX_NET_REDIRECTS = 5;

const REDIRECT_STATUS_CODES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

export interface SandboxTurnContext {
  readonly turn: number;
  readonly step: number;
  readonly callId: string;
}

export interface SandboxActorSnapshot {
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly string[];
}

export interface SandboxMemoryEntry {
  readonly turn: number;
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface SandboxExecutionInput {
  readonly code: string;
  readonly args?: Readonly<JsonObject>;
  readonly worldState?: Readonly<JsonObject>;
  readonly stateContract?: Readonly<StateContractDef>;
  readonly tables?: Readonly<Record<string, JsonObject>>;
  readonly seed: string;
  readonly turn?: Readonly<SandboxTurnContext>;
  readonly actors?: Readonly<Record<string, SandboxActorSnapshot>>;
  readonly memoryEntries?: readonly SandboxMemoryEntry[];
  readonly declaredPermissions?: Readonly<SandboxPermissionsDef>;
  readonly grantedPermissions?: Readonly<SandboxPermissionsDef>;
  readonly storageNamespace?: string;
  readonly timeoutMs?: number;
  readonly signal: AbortSignal;
}

export type SandboxExecutionResult =
  | {
      readonly ok: true;
      readonly data: JsonObject;
      readonly durationMs: number;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly durationMs: number;
    };

export interface SandboxHarnessHostDeps {
  readonly kvStore?: SandboxKvStoreFace;
  readonly fetchImpl?: typeof fetch;
  readonly allowPrivateNetworkForTesting?: boolean;
  readonly defaultTimeoutMs?: number;
}

interface WorkerPayloadData {
  readonly code: string;
  readonly args: Readonly<JsonObject>;
  readonly worldState: Readonly<JsonObject>;
  readonly publicState: Readonly<JsonObject>;
  readonly tables: Readonly<Record<string, JsonObject>>;
  readonly seed: string;
  readonly turn: Readonly<SandboxTurnContext>;
  readonly actors: Readonly<Record<string, SandboxActorSnapshot>>;
  readonly memoryEntries: readonly SandboxMemoryEntry[];
  readonly capabilities: {
    readonly storage: boolean;
    readonly net: boolean;
  };
}

function isBlockedIpv4Octets(a: number, b: number, c: number): boolean {
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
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
  if (firstFiveZero && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }
  if (firstFiveZero && (g5 === 0xffff || g5 === 0)) {
    const a = (g6 >> 8) & 0xff;
    const b = g6 & 0xff;
    const c = (g7 >> 8) & 0xff;
    if (isBlockedIpv4Octets(a, b, c)) {
      return true;
    }
  }
  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  return false;
}

/**
 * Validates that a sandbox `ctx.net.fetchJson(url)` target matches the effective
 * allowed hostname intersection, uses `https:` (or `http:` only in test mode), and
 * blocks loopback / RFC 1918 / metadata / link-local SSRF addresses.
 *
 * @throws {DomainError} `SANDBOX_NET_DENIED`
 */
function validateSandboxNetUrl(
  rawUrl: string,
  allowedHosts: ReadonlySet<string>,
  allowPrivateNetworkForTesting: boolean,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DomainError('SANDBOX_NET_DENIED', `Invalid sandbox fetch URL "${rawUrl}"`);
  }

  if (
    parsed.protocol !== 'https:' &&
    !(allowPrivateNetworkForTesting && parsed.protocol === 'http:')
  ) {
    throw new DomainError(
      'SANDBOX_NET_DENIED',
      `Sandbox net protocol "${parsed.protocol}" is denied (https: required)`,
    );
  }

  const normalizedHost = normalizeSandboxHostname(parsed.hostname);
  if (normalizedHost === undefined || !allowedHosts.has(normalizedHost)) {
    throw new DomainError(
      'SANDBOX_NET_DENIED',
      `Sandbox net access to host "${normalizedHost ?? ''}" is not permitted`,
    );
  }

  if (allowPrivateNetworkForTesting) {
    return parsed;
  }

  if (normalizedHost === 'localhost' || normalizedHost.endsWith('.localhost')) {
    throw new DomainError(
      'SANDBOX_NET_DENIED',
      `Sandbox net access to loopback host "${normalizedHost}" is blocked`,
    );
  }

  const ipv4 = parseIpv4Address(normalizedHost);
  if (ipv4 !== undefined) {
    if (isBlockedIpv4Octets(ipv4[0], ipv4[1], ipv4[2])) {
      throw new DomainError(
        'SANDBOX_NET_DENIED',
        `Sandbox net access to private/reserved IPv4 "${normalizedHost}" is blocked`,
      );
    }
    return parsed;
  }

  if (normalizedHost.includes(':') || isIPv6(normalizedHost)) {
    if (isBlockedIpv6Address(normalizedHost)) {
      throw new DomainError(
        'SANDBOX_NET_DENIED',
        `Sandbox net access to private/reserved IPv6 "${normalizedHost}" is blocked`,
      );
    }
    return parsed;
  }

  return parsed;
}

async function readResponseUtf8WithCap(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();

  const declaredLen = response.headers.get('content-length');
  if (declaredLen !== null) {
    const parsedLen = Number.parseInt(declaredLen, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await response.body?.cancel('Sandbox net response exceeds size cap');
      throw new DomainError(
        'SANDBOX_NET_RESPONSE_TOO_LARGE',
        `Response content-length ${parsedLen} exceeds limit of ${maxBytes} bytes`,
      );
    }
  }

  if (response.body === null) {
    const buf = new Uint8Array(await response.arrayBuffer());
    signal.throwIfAborted();
    if (buf.byteLength > maxBytes) {
      throw new DomainError(
        'SANDBOX_NET_RESPONSE_TOO_LARGE',
        `Response size ${buf.byteLength} exceeds limit of ${maxBytes} bytes`,
      );
    }
    return new TextDecoder('utf-8').decode(buf);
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
        await reader.cancel('Sandbox net response exceeds size cap');
        throw new DomainError(
          'SANDBOX_NET_RESPONSE_TOO_LARGE',
          `Streamed response exceeded limit of ${maxBytes} bytes`,
        );
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

async function fetchSandboxJsonSafe(
  rawUrl: string,
  allowedHosts: ReadonlySet<string>,
  options: {
    readonly fetchImpl: typeof fetch;
    readonly allowPrivateNetworkForTesting: boolean;
    readonly signal: AbortSignal;
  },
): Promise<JsonValue> {
  const { fetchImpl, allowPrivateNetworkForTesting, signal } = options;
  let currentUrl = validateSandboxNetUrl(rawUrl, allowedHosts, allowPrivateNetworkForTesting).href;

  for (let redirects = 0; redirects <= MAX_SANDBOX_NET_REDIRECTS; redirects += 1) {
    signal.throwIfAborted();

    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'application/json' },
        signal,
      });
    } catch (err: unknown) {
      if (signal.aborted) {
        throw err;
      }
      throw new DomainError(
        'SANDBOX_NET_FETCH_FAILED',
        `Sandbox net request failed: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    if (REDIRECT_STATUS_CODES.has(response.status)) {
      await response.body?.cancel();
      if (redirects >= MAX_SANDBOX_NET_REDIRECTS) {
        throw new DomainError(
          'SANDBOX_NET_DENIED',
          `Sandbox net exceeded maximum of ${MAX_SANDBOX_NET_REDIRECTS} redirects`,
        );
      }
      const location = response.headers.get('location');
      if (location === null || location.trim().length === 0) {
        throw new DomainError(
          'SANDBOX_NET_FETCH_FAILED',
          `Redirect ${response.status} missing Location header`,
        );
      }
      let nextHref: string;
      try {
        nextHref = new URL(location, currentUrl).href;
      } catch {
        throw new DomainError('SANDBOX_NET_DENIED', `Invalid redirect target "${location}"`);
      }
      currentUrl = validateSandboxNetUrl(
        nextHref,
        allowedHosts,
        allowPrivateNetworkForTesting,
      ).href;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new DomainError(
        'SANDBOX_NET_HTTP_ERROR',
        `Sandbox net server returned HTTP ${response.status}`,
      );
    }

    const bodyText = await readResponseUtf8WithCap(
      response,
      MAX_SANDBOX_NET_RESPONSE_BYTES,
      signal,
    );
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(bodyText);
    } catch (err: unknown) {
      throw new DomainError('SANDBOX_NET_INVALID_JSON', 'Sandbox net response is not valid JSON', {
        cause: err,
      });
    }
    const validated = jsonValueSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new DomainError(
        'SANDBOX_NET_INVALID_JSON',
        'Sandbox net response contains non-finite JSON values',
      );
    }
    return validated.data;
  }

  throw new DomainError(
    'SANDBOX_NET_DENIED',
    `Sandbox net exceeded maximum of ${MAX_SANDBOX_NET_REDIRECTS} redirects`,
  );
}

function stripForbiddenKeys(value: JsonValue): JsonValue {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item));
  }
  const out: Record<string, JsonValue> = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || !Object.hasOwn(value, key)) {
      continue;
    }
    out[key] = stripForbiddenKeys(val);
  }
  return out;
}

/**
 * Normalizes a sandbox script JSON return value into a safe `JsonObject`:
 * - `undefined` -> `{}`
 * - plain object -> sanitized `JsonObject`
 * - primitive or array -> `{ result: value }`
 */
export function normalizeSandboxOutputData(
  rawValue: unknown,
):
  | { readonly ok: true; readonly data: JsonObject }
  | { readonly ok: false; readonly message: string } {
  if (rawValue === undefined) {
    return { ok: true, data: {} };
  }
  const parsedValue = jsonValueSchema.safeParse(rawValue);
  if (!parsedValue.success) {
    return {
      ok: false,
      message: 'Sandbox script return value must be finite JSON',
    };
  }
  const cleaned = stripForbiddenKeys(parsedValue.data);
  if (isPlainObject(cleaned)) {
    const objRes = jsonObjectSchema.safeParse(cleaned);
    if (objRes.success) {
      return { ok: true, data: objRes.data };
    }
  }
  return {
    ok: true,
    data: { result: cleaned },
  };
}

/**
 * Pure JavaScript VM-realm runtime embedded inside `WORKER_BOOTSTRAP_SOURCE`.
 * Builds deeply frozen `ctx` objects, deterministic PRNG/dice, public transcript
 * memory search, and string-only host capability bridges so no outer-realm objects
 * or prototypes leak into user script scope.
 */
const VM_SANDBOX_RUNTIME_JS = `
(function () {
  'use strict';

  try { delete globalThis.SharedArrayBuffer; } catch {}
  try { delete globalThis.Atomics; } catch {}
  try { delete globalThis.WebAssembly; } catch {}

  function deepFreeze(value) {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (!Object.isFrozen(value)) {
      Object.freeze(value);
    }
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]]);
    }
    return value;
  }

  ${SANDBOX_DICE_WORKER_RUNTIME_JS}

  function buildExcerpt(text, query, tokens) {
    const MAX_EXCERPT = 240;
    if (text.length <= MAX_EXCERPT) {
      return text;
    }
    const lower = text.toLowerCase();
    let idx = lower.indexOf(query);
    if (idx < 0) {
      for (let i = 0; i < tokens.length; i += 1) {
        const tIdx = lower.indexOf(tokens[i]);
        if (tIdx >= 0) {
          idx = tIdx;
          break;
        }
      }
    }
    if (idx < 0) {
      return text.slice(0, MAX_EXCERPT);
    }
    const start = Math.max(0, idx - 80);
    const end = Math.min(text.length, start + MAX_EXCERPT);
    let snippet = text.slice(start, end);
    if (start > 0) snippet = '...' + snippet;
    if (end < text.length) snippet = snippet + '...';
    return snippet;
  }

  function createSandboxMemory(entries) {
    const frozenEntries = Array.isArray(entries) ? entries : [];

    function search(query, limit) {
      if (typeof query !== 'string') {
        return Object.freeze([]);
      }
      const q = query.trim().toLowerCase();
      if (q.length === 0) {
        return Object.freeze([]);
      }
      const safeLimit =
        typeof limit === 'number' && Number.isFinite(limit)
          ? Math.max(1, Math.min(50, Math.floor(limit)))
          : 5;

      const rawTokens = q.split(/[\\s,.;:!?()[\\]{}"'\`]+/);
      const tokenSet = new Set();
      const tokens = [];
      for (let i = 0; i < rawTokens.length; i += 1) {
        const tok = rawTokens[i];
        if (tok && tok.length > 0 && !tokenSet.has(tok)) {
          tokenSet.add(tok);
          tokens.push(tok);
        }
      }

      const scored = [];
      for (let idx = 0; idx < frozenEntries.length; idx += 1) {
        const entry = frozenEntries[idx];
        if (!entry || typeof entry.text !== 'string') continue;
        const lower = entry.text.toLowerCase();
        let score = 0;
        if (lower.includes(q)) {
          score += 10;
        }
        for (let t = 0; t < tokens.length; t += 1) {
          const tok = tokens[t];
          let pos = lower.indexOf(tok);
          if (pos >= 0) {
            score += 2;
            let extra = 0;
            while (extra < 3) {
              pos = lower.indexOf(tok, pos + tok.length);
              if (pos < 0) break;
              score += 1;
              extra += 1;
            }
          }
        }
        if (score > 0) {
          scored.push({
            score,
            turn: entry.turn,
            idx,
            item: Object.freeze({
              turn: entry.turn,
              role: entry.role,
              excerpt: buildExcerpt(entry.text, q, tokens),
            }),
          });
        }
      }

      scored.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        if (b.turn !== a.turn) return b.turn - a.turn;
        return b.idx - a.idx;
      });

      const out = [];
      const count = Math.min(safeLimit, scored.length);
      for (let i = 0; i < count; i += 1) {
        out.push(scored[i].item);
      }
      return Object.freeze(out);
    }

    return Object.freeze({ search });
  }

  function validateSerializableJson(value, seen) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      return true;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value);
    }
    if (typeof value !== 'object') {
      return false;
    }
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        if (!validateSerializableJson(value[i], seen)) {
          return false;
        }
      }
      seen.delete(value);
      return true;
    }
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      const prop = value[keys[i]];
      if (prop === undefined) continue;
      if (!validateSerializableJson(prop, seen)) {
        return false;
      }
    }
    seen.delete(value);
    return true;
  }

  const sandboxGlobal = Object.freeze({
    Math,
    JSON,
    Date,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    Error,
    TypeError,
    RangeError,
    Symbol,
    Promise,
    BigInt,
    Intl,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    NaN,
    Infinity,
    undefined,
  });

  return function initSandbox(payloadJson, hostBridge) {
    const data = JSON.parse(payloadJson);
    const rng = createSandboxRng(data.seed);
    const dice = createSandboxDice(rng);
    const memory = createSandboxMemory(data.memoryEntries);

    function callBridge(reqObj) {
      let reqJson;
      try {
        reqJson = JSON.stringify(reqObj);
      } catch (e) {
        const err = new Error('Capability request payload is not serializable JSON');
        err.code = 'SANDBOX_INVALID_ARGUMENT';
        return Promise.reject(err);
      }
      return new Promise(function (resolve, reject) {
        hostBridge(
          reqJson,
          function onOk(resJson) {
            if (resJson === undefined) {
              resolve(undefined);
              return;
            }
            try {
              resolve(JSON.parse(resJson));
            } catch (e) {
              reject(new Error(String(e)));
            }
          },
          function onErr(code, msg) {
            const err = new Error(String(msg));
            err.code = String(code);
            reject(err);
          },
        );
      });
    }

    const ctxObj = {
      state: deepFreeze(data.worldState),
      publicState: deepFreeze(data.publicState),
      tables: deepFreeze(data.tables),
      rng,
      dice,
      turn: deepFreeze(data.turn),
      actors: deepFreeze(data.actors),
      memory,
    };

    if (data.capabilities && data.capabilities.storage === true) {
      ctxObj.storage = Object.freeze({
        async get(key) {
          if (typeof key !== 'string') {
            const err = new Error('ctx.storage.get(key) requires a string key');
            err.code = 'SANDBOX_STORAGE_INVALID_KEY';
            throw err;
          }
          return callBridge({ cap: 'storage', op: 'get', key });
        },
        async set(key, value) {
          if (typeof key !== 'string') {
            const err = new Error('ctx.storage.set(key, value) requires a string key');
            err.code = 'SANDBOX_STORAGE_INVALID_KEY';
            throw err;
          }
          if (value === undefined || !validateSerializableJson(value, new Set())) {
            const err = new Error('ctx.storage.set(key, value) requires finite JSON value');
            err.code = 'SANDBOX_STORAGE_INVALID_VALUE';
            throw err;
          }
          await callBridge({ cap: 'storage', op: 'set', key, value });
        },
        async delete(key) {
          if (typeof key !== 'string') {
            const err = new Error('ctx.storage.delete(key) requires a string key');
            err.code = 'SANDBOX_STORAGE_INVALID_KEY';
            throw err;
          }
          return callBridge({ cap: 'storage', op: 'delete', key });
        },
        async keys() {
          return callBridge({ cap: 'storage', op: 'keys' });
        },
      });
    }

    if (data.capabilities && data.capabilities.net === true) {
      ctxObj.net = Object.freeze({
        async fetchJson(url) {
          if (typeof url !== 'string') {
            const err = new Error('ctx.net.fetchJson(url) requires a string URL');
            err.code = 'SANDBOX_NET_DENIED';
            throw err;
          }
          return callBridge({ cap: 'net', op: 'fetchJson', url });
        },
      });
    }

    const frozenCtx = Object.freeze(ctxObj);
    const argsObj = data.args;

    return {
      ctx: frozenCtx,
      args: argsObj,
      sandboxGlobal,
      serializeOutput(value) {
        if (value === undefined) {
          return { ok: true, json: undefined };
        }
        if (!validateSerializableJson(value, new Set())) {
          return {
            ok: false,
            code: 'SANDBOX_INVALID_RESULT',
            message: 'Sandbox script return value must be acyclic finite JSON',
          };
        }
        return { ok: true, json: JSON.stringify(value) };
      },
    };
  };
})();
`;

/**
 * Self-contained module-agnostic Worker bootstrap evaluated via `new Worker(source, { eval: true })`.
 * Uses dynamic `import('node:worker_threads')` and `import('node:vm')` so it executes identically
 * under both Vitest TypeScript runs and compiled ESM `lib/` Node runs (`"type": "module"`).
 */
export const WORKER_BOOTSTRAP_SOURCE = `
(async function () {
  'use strict';
  const [wtMod, vmMod] = await Promise.all([
    import('node:worker_threads'),
    import('node:vm'),
  ]);
  const parentPort = wtMod.parentPort;
  const workerData = wtMod.workerData;
  const vm = vmMod.default || vmMod;

  if (!parentPort) {
    throw new Error('Sandbox worker started without parentPort');
  }

  let nextRpcId = 1;
  const pendingRpc = new Map();

  parentPort.on('message', function (msg) {
    if (!msg || typeof msg !== 'object' || msg.kind !== 'rpc_response') {
      return;
    }
    const entry = pendingRpc.get(msg.id);
    if (!entry) return;
    pendingRpc.delete(msg.id);
    if (msg.ok) {
      entry.onOk(msg.valueJson);
    } else {
      entry.onErr(msg.code || 'SANDBOX_RPC_ERROR', msg.message || 'Sandbox capability call failed');
    }
  });

  function hostBridge(reqJson, onOk, onErr) {
    let parsed;
    try {
      parsed = JSON.parse(reqJson);
    } catch {
      onErr('SANDBOX_INVALID_ARGUMENT', 'Malformed capability request');
      return;
    }
    const id = nextRpcId++;
    pendingRpc.set(id, { onOk, onErr });
    parentPort.postMessage({
      kind: 'rpc_request',
      id,
      payload: parsed,
    });
  }

  const SHADOW_PARAM_LIST = [
    'ctx',
    'args',
    'process',
    'require',
    'module',
    'exports',
    '__filename',
    '__dirname',
    'Buffer',
    'fetch',
    'WebSocket',
    'Worker',
    'SharedArrayBuffer',
    'Atomics',
    'WebAssembly',
    'globalThis',
    'global',
    'self',
    'Function',
  ].join(', ');

  function compileUserScript(vmContext, rawCode) {
    const trimmed = String(rawCode).trim();
    const exprCandidates = [];
    if (trimmed.length > 0) {
      exprCandidates.push(trimmed);
      if (trimmed.endsWith(';')) {
        const noSemi = trimmed.slice(0, -1).trim();
        if (noSemi.length > 0) {
          exprCandidates.push(noSemi);
        }
      }
    }

    for (let i = 0; i < exprCandidates.length; i += 1) {
      const candidate = exprCandidates[i];
      const exprSource = '(async function __sandboxExpr(' + SHADOW_PARAM_LIST + ') {\\n"use strict";\\nreturn (\\n' + candidate + '\\n);\\n})';
      try {
        const fn = new vm.Script(exprSource, { filename: 'sandbox-mechanic.js' }).runInContext(vmContext);
        return { kind: 'expr', fn };
      } catch (err) {
        if (!(err instanceof SyntaxError) && err?.name !== 'SyntaxError') {
          throw err;
        }
      }
    }

    const bodySource = '(async function __sandboxBody(' + SHADOW_PARAM_LIST + ') {\\n"use strict";\\n' + String(rawCode) + '\\n})';
    const fn = new vm.Script(bodySource, { filename: 'sandbox-mechanic.js' }).runInContext(vmContext);
    return { kind: 'body', fn };
  }

  try {
    const vmContext = vm.createContext(Object.create(null), {
      name: 'virtualism-ocap-sandbox',
      codeGeneration: { strings: false, wasm: false },
    });

    const initSandbox = new vm.Script(${JSON.stringify(VM_SANDBOX_RUNTIME_JS)}, {
      filename: 'sandbox-runtime.js',
    }).runInContext(vmContext);

    const env = initSandbox(JSON.stringify(workerData), hostBridge);

    let compiled;
    try {
      compiled = compileUserScript(vmContext, workerData.code);
    } catch (err) {
      parentPort.postMessage({
        kind: 'error',
        code: 'SANDBOX_SYNTAX_ERROR',
        message: err && err.message ? String(err.message) : String(err),
      });
      return;
    }

    const invokeArgs = [
      env.ctx,
      env.args,
      undefined, // process
      undefined, // require
      undefined, // module
      undefined, // exports
      undefined, // __filename
      undefined, // __dirname
      undefined, // Buffer
      undefined, // fetch
      undefined, // WebSocket
      undefined, // Worker
      undefined, // SharedArrayBuffer
      undefined, // Atomics
      undefined, // WebAssembly
      env.sandboxGlobal, // globalThis
      env.sandboxGlobal, // global
      env.sandboxGlobal, // self
      undefined, // Function
    ];

    let rawResult = await compiled.fn.apply(undefined, invokeArgs);
    if (compiled.kind === 'expr' && typeof rawResult === 'function') {
      rawResult = await rawResult(env.ctx, env.args);
    }

    const serialized = env.serializeOutput(rawResult);
    if (!serialized.ok) {
      parentPort.postMessage({
        kind: 'error',
        code: serialized.code,
        message: serialized.message,
      });
      return;
    }

    parentPort.postMessage({
      kind: 'result',
      valueJson: serialized.json,
    });
  } catch (err) {
    const code =
      err && typeof err === 'object' && typeof err.code === 'string' && err.code.length > 0
        ? err.code
        : 'SANDBOX_RUNTIME_ERROR';
    const message = err && err.message ? String(err.message) : String(err);
    parentPort.postMessage({ kind: 'error', code, message });
  }
})();
`;

function elapsedMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

/**
 * Executes a single Tier-1 sandbox mechanic script inside an isolated Node `Worker`
 * thread with memory limits, strict OCap capability projection, zero ambient authority,
 * and a hard timeout / `AbortSignal` termination barrier.
 */
export async function executeWorkerSandboxScript(
  input: Readonly<SandboxExecutionInput>,
  deps: Readonly<SandboxHarnessHostDeps> = {},
): Promise<SandboxExecutionResult> {
  const startMs = performance.now();

  if (input.signal.aborted) {
    return {
      ok: false,
      code: 'SANDBOX_TIMEOUT',
      message: 'Sandbox script execution aborted before start',
      durationMs: 0,
    };
  }

  const effectiveCaps = computeEffectiveSandboxCapabilities(
    input.declaredPermissions,
    input.grantedPermissions,
  );
  const storageAvailable =
    effectiveCaps.storage &&
    deps.kvStore !== undefined &&
    input.storageNamespace !== undefined &&
    input.storageNamespace.trim().length > 0;
  const netAvailable = effectiveCaps.net;

  const worldState = input.worldState ?? {};
  const publicState = projectPublicStateView(worldState, input.stateContract);
  const timeoutMs = Math.max(
    10,
    Math.floor(input.timeoutMs ?? deps.defaultTimeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS),
  );

  const workerData: WorkerPayloadData = {
    code: input.code,
    args: input.args ?? {},
    worldState,
    publicState,
    tables: input.tables ?? {},
    seed: input.seed,
    turn: input.turn ?? { turn: 1, step: 1, callId: 'sandbox-call' },
    actors: input.actors ?? {},
    memoryEntries: input.memoryEntries ?? [],
    capabilities: {
      storage: storageAvailable,
      net: netAvailable,
    },
  };

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const allowPrivateNetworkForTesting = deps.allowPrivateNetworkForTesting === true;

  const worker = new Worker(WORKER_BOOTSTRAP_SOURCE, {
    eval: true,
    workerData,
    resourceLimits: {
      maxOldGenerationSizeMb: SANDBOX_MAX_OLD_GENERATION_MB,
      maxYoungGenerationSizeMb: SANDBOX_MAX_YOUNG_GENERATION_MB,
    },
  });

  return new Promise<SandboxExecutionResult>((resolve) => {
    let settled = false;
    const runAbort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      input.signal.removeEventListener('abort', onExternalAbort);
    };

    const finish = (outcome: SandboxExecutionResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      runAbort.abort();
      void worker
        .terminate()
        .catch(() => undefined)
        .finally(() => {
          resolve(outcome);
        });
    };

    const onExternalAbort = (): void => {
      finish({
        ok: false,
        code: 'SANDBOX_TIMEOUT',
        message: 'Sandbox script aborted by caller signal',
        durationMs: elapsedMs(startMs),
      });
    };

    input.signal.addEventListener('abort', onExternalAbort, { once: true });

    timer = setTimeout(() => {
      finish({
        ok: false,
        code: 'SANDBOX_TIMEOUT',
        message: `Sandbox script exceeded timeout of ${timeoutMs}ms`,
        durationMs: elapsedMs(startMs),
      });
    }, timeoutMs);

    const handleRpcRequest = async (id: number, payload: unknown): Promise<void> => {
      const replyOk = (value: JsonValue | undefined): void => {
        if (settled) return;
        worker.postMessage({
          kind: 'rpc_response',
          id,
          ok: true,
          valueJson: value === undefined ? undefined : JSON.stringify(value),
        });
      };
      const replyErr = (code: string, message: string): void => {
        if (settled) return;
        worker.postMessage({
          kind: 'rpc_response',
          id,
          ok: false,
          code,
          message,
        });
      };

      if (!isPlainObject(payload)) {
        replyErr('SANDBOX_INVALID_ARGUMENT', 'Capability request must be an object');
        return;
      }

      const cap = payload['cap'];
      const op = payload['op'];

      try {
        if (cap === 'storage') {
          if (
            !storageAvailable ||
            deps.kvStore === undefined ||
            input.storageNamespace === undefined
          ) {
            replyErr('SANDBOX_STORAGE_DENIED', 'Sandbox storage capability is not granted');
            return;
          }
          const ns = input.storageNamespace;
          if (op === 'get') {
            const key = payload['key'];
            if (typeof key !== 'string') {
              replyErr('SANDBOX_STORAGE_INVALID_KEY', 'Storage key must be a string');
              return;
            }
            replyOk(deps.kvStore.getKv(ns, key));
            return;
          }
          if (op === 'set') {
            const key = payload['key'];
            if (typeof key !== 'string') {
              replyErr('SANDBOX_STORAGE_INVALID_KEY', 'Storage key must be a string');
              return;
            }
            const parsedVal = jsonValueSchema.safeParse(payload['value']);
            if (!parsedVal.success) {
              replyErr('SANDBOX_STORAGE_INVALID_VALUE', 'Storage value must be valid finite JSON');
              return;
            }
            deps.kvStore.setKv(ns, key, parsedVal.data);
            replyOk(undefined);
            return;
          }
          if (op === 'delete') {
            const key = payload['key'];
            if (typeof key !== 'string') {
              replyErr('SANDBOX_STORAGE_INVALID_KEY', 'Storage key must be a string');
              return;
            }
            replyOk(deps.kvStore.deleteKv(ns, key));
            return;
          }
          if (op === 'keys') {
            replyOk([...deps.kvStore.listKvKeys(ns)]);
            return;
          }
          replyErr('SANDBOX_STORAGE_DENIED', `Unsupported storage operation "${String(op)}"`);
          return;
        }

        if (cap === 'net') {
          if (!netAvailable) {
            replyErr('SANDBOX_NET_DENIED', 'Sandbox net capability is not granted');
            return;
          }
          if (op !== 'fetchJson' || typeof payload['url'] !== 'string') {
            replyErr('SANDBOX_NET_DENIED', 'Unsupported or malformed sandbox net operation');
            return;
          }
          const jsonVal = await fetchSandboxJsonSafe(
            payload['url'],
            effectiveCaps.allowedNetHosts,
            {
              fetchImpl,
              allowPrivateNetworkForTesting,
              signal: runAbort.signal,
            },
          );
          replyOk(jsonVal);
          return;
        }

        replyErr('SANDBOX_CAPABILITY_DENIED', `Unknown sandbox capability "${String(cap)}"`);
      } catch (err: unknown) {
        const code = err instanceof DomainError ? err.code : 'SANDBOX_CAPABILITY_ERROR';
        const message = err instanceof Error ? err.message : String(err);
        replyErr(code, message);
      }
    };

    worker.on('message', (rawMsg: unknown) => {
      if (settled || !isPlainObject(rawMsg)) {
        return;
      }
      const kind = rawMsg['kind'];
      if (kind === 'rpc_request') {
        const id = rawMsg['id'];
        if (typeof id === 'number') {
          void handleRpcRequest(id, rawMsg['payload']);
        }
        return;
      }
      if (kind === 'result') {
        const valueJson = rawMsg['valueJson'];
        let parsedVal: unknown;
        if (typeof valueJson === 'string') {
          try {
            parsedVal = JSON.parse(valueJson);
          } catch {
            finish({
              ok: false,
              code: 'SANDBOX_INVALID_RESULT',
              message: 'Failed to decode sandbox script JSON output',
              durationMs: elapsedMs(startMs),
            });
            return;
          }
        }
        const normalized = normalizeSandboxOutputData(parsedVal);
        if (!normalized.ok) {
          finish({
            ok: false,
            code: 'SANDBOX_INVALID_RESULT',
            message: normalized.message,
            durationMs: elapsedMs(startMs),
          });
          return;
        }
        finish({
          ok: true,
          data: normalized.data,
          durationMs: elapsedMs(startMs),
        });
        return;
      }
      if (kind === 'error') {
        const code =
          typeof rawMsg['code'] === 'string' && rawMsg['code'].length > 0
            ? rawMsg['code']
            : 'SANDBOX_RUNTIME_ERROR';
        const message =
          typeof rawMsg['message'] === 'string'
            ? rawMsg['message']
            : 'Sandbox script threw an error';
        finish({
          ok: false,
          code,
          message,
          durationMs: elapsedMs(startMs),
        });
      }
    });

    worker.on('error', (err: Error & { readonly code?: string }) => {
      const code =
        err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'SANDBOX_MEMORY_LIMIT' : 'SANDBOX_WORKER_ERROR';
      finish({
        ok: false,
        code,
        message: err.message,
        durationMs: elapsedMs(startMs),
      });
    });

    worker.on('exit', (exitCode: number) => {
      if (!settled) {
        finish({
          ok: false,
          code: 'SANDBOX_WORKER_EXITED',
          message: `Sandbox worker exited unexpectedly with code ${exitCode}`,
          durationMs: elapsedMs(startMs),
        });
      }
    });
  });
}
