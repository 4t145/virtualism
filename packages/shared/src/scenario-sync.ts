import { isPlainObject, type JsonValue } from './ids.ts';
import type { ScenarioLockPayload } from './rpc.ts';
import { canonicalJsonStringify } from './state-merge.ts';

export type ScenarioSyncFingerprintInput = Pick<
  ScenarioLockPayload,
  | 'compiledTier0'
  | 'characterSnapshots'
  | 'mergedStateContract'
  | 'initialWorldState'
  | 'layerOrder'
  | 'capabilities'
  | 'hasStateTracking'
  | 'triggersSnapshot'
  | 'tablesSnapshot'
  | 'scriptsSnapshot'
  | 'sandboxUiSnapshot'
  | 'permissionsSnapshot'
  | 'activeToolNames'
  | 'mode'
>;

// FIPS 180-4 SHA-256 round constants (first 32 bits of fractional parts of cube roots of first 64 primes).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const UTF8_ENCODER = new TextEncoder();

function rightRotate32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256HexUtf8(text: string): string {
  const input = UTF8_ENCODER.encode(text);
  const byteLen = input.length;
  const paddedLen = Math.ceil((byteLen + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[byteLen] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor((byteLen * 8) / 0x1_0000_0000);
  const bitLenLo = (byteLen * 8) >>> 0;
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const w16 = w[i - 16] ?? 0;
      const w7 = w[i - 7] ?? 0;
      const s0 = rightRotate32(w15, 7) ^ rightRotate32(w15, 18) ^ (w15 >>> 3);
      const s1 = rightRotate32(w2, 17) ^ rightRotate32(w2, 19) ^ (w2 >>> 10);
      w[i] = (w16 + s0 + w7 + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rightRotate32(e, 6) ^ rightRotate32(e, 11) ^ rightRotate32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rightRotate32(a, 2) ^ rightRotate32(a, 13) ^ rightRotate32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => (word >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function toCanonicalJsonValue(value: unknown): JsonValue | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
  }
  if (Array.isArray(value)) {
    const out: JsonValue[] = [];
    for (const item of value) {
      const normalized = toCanonicalJsonValue(item);
      if (normalized !== undefined) {
        out.push(normalized);
      }
    }
    return out;
  }
  if (isPlainObject(value)) {
    const out: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(value)) {
      const normalized = toCanonicalJsonValue(v);
      if (normalized !== undefined) {
        out[k] = normalized;
      }
    }
    return out;
  }
  return undefined;
}

/**
 * Pure, cross-runtime (Node + Browser) deterministic SHA-256 content fingerprint of a
 * session's compiled scenario lock snapshot. Intentionally excludes ephemeral/transport
 * metadata (`preserveWorldState`, `roomParentSessionId`, `selectedOpening`) so comparing a
 * live session's lock against a freshly recompiled workspace stack accurately detects any
 * prompt, trigger, state contract, cast, capability, script, permission, tool, or UI drift.
 */
export function computeScenarioSyncFingerprint(
  lock: Readonly<ScenarioSyncFingerprintInput>,
): string {
  const hasTables =
    lock.tablesSnapshot !== undefined && Object.keys(lock.tablesSnapshot).length > 0;
  const hasScripts =
    lock.scriptsSnapshot !== undefined && Object.keys(lock.scriptsSnapshot).length > 0;

  const canonicalObj: Record<string, JsonValue> = {
    compiledTier0: lock.compiledTier0,
    characterSnapshots: toCanonicalJsonValue(lock.characterSnapshots) ?? {},
    initialWorldState: toCanonicalJsonValue(lock.initialWorldState) ?? {},
    layerOrder: toCanonicalJsonValue(lock.layerOrder ?? []) ?? [],
    capabilities: toCanonicalJsonValue(lock.capabilities ?? {}) ?? {},
    hasStateTracking: lock.hasStateTracking ?? false,
    triggersSnapshot: toCanonicalJsonValue(lock.triggersSnapshot ?? []) ?? [],
    activeToolNames: toCanonicalJsonValue(lock.activeToolNames ?? []) ?? [],
    mode: lock.mode,
  };

  if (lock.mergedStateContract !== undefined) {
    const normalized = toCanonicalJsonValue(lock.mergedStateContract);
    if (normalized !== undefined) {
      canonicalObj['mergedStateContract'] = normalized;
    }
  }
  if (hasTables) {
    const normalized = toCanonicalJsonValue(lock.tablesSnapshot);
    if (normalized !== undefined) {
      canonicalObj['tablesSnapshot'] = normalized;
    }
  }
  if (hasScripts) {
    const normalized = toCanonicalJsonValue(lock.scriptsSnapshot);
    if (normalized !== undefined) {
      canonicalObj['scriptsSnapshot'] = normalized;
    }
  }
  if (lock.sandboxUiSnapshot !== undefined) {
    const normalized = toCanonicalJsonValue(lock.sandboxUiSnapshot);
    if (normalized !== undefined) {
      canonicalObj['sandboxUiSnapshot'] = normalized;
    }
  }
  if (lock.permissionsSnapshot !== undefined) {
    const normalized = toCanonicalJsonValue(lock.permissionsSnapshot);
    if (normalized !== undefined) {
      canonicalObj['permissionsSnapshot'] = normalized;
    }
  }

  const serialized = canonicalJsonStringify(canonicalObj);
  return `sha256:${sha256HexUtf8(serialized)}`;
}
