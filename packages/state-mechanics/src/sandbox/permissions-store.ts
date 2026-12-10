import {
  DomainError,
  type JsonValue,
  jsonValueSchema,
  type LayerId,
  type SandboxPermissionsDef,
  sandboxPermissionsDefSchema,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import { z } from 'zod';

export const SANDBOX_MIGRATION_MODULE_ID = '@virtualism/state-mechanics-sandbox' as const;
export const SANDBOX_MIGRATION_VERSION = 1 as const;

export const MAX_SANDBOX_KV_KEY_LENGTH = 128;
export const MAX_SANDBOX_KV_VALUE_BYTES = 16384;
export const MAX_SANDBOX_KV_KEYS_PER_NAMESPACE = 128;
export const MAX_SANDBOX_NAMESPACE_LENGTH = 128;

export const SANDBOX_SCHEMA_V1_SQL = `
CREATE TABLE IF NOT EXISTS sandbox_permissions (
  target_id TEXT PRIMARY KEY,
  granted_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS sandbox_kv_store (
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (namespace, key)
) STRICT;
`;

const permissionRowSchema = z.object({
  granted_json: z.string(),
});

const kvValueRowSchema = z.object({
  value_json: z.string(),
});

const kvKeyRowSchema = z.object({
  key: z.string(),
});

const kvCountRowSchema = z.object({
  count: z.number().int().nonnegative(),
});

export interface SandboxKvStoreFace {
  getKv(namespace: string, key: string): JsonValue | undefined;
  setKv(namespace: string, key: string, value: JsonValue): void;
  deleteKv(namespace: string, key: string): boolean;
  listKvKeys(namespace: string): readonly string[];
}

export interface SandboxPermissionsReader {
  getPermissions(targetId: LayerId): SandboxPermissionsDef;
}

export interface EffectiveSandboxCapabilities {
  readonly storage: boolean;
  readonly net: boolean;
  readonly allowedNetHosts: ReadonlySet<string>;
}

/**
 * Normalizes a sandbox network permission hostname (trims whitespace, lowercases,
 * strips trailing DNS root dot, unwraps IPv6 brackets). Returns `undefined` if empty.
 */
export function normalizeSandboxHostname(raw: string): string | undefined {
  let cleaned = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Normalizes a `SandboxPermissionsDef` via canonical Zod parsing and hostname normalization.
 */
export function normalizeSandboxPermissions(
  raw: Readonly<SandboxPermissionsDef>,
): SandboxPermissionsDef {
  const parsed = sandboxPermissionsDefSchema.parse(raw);
  let normalizedNet: readonly string[] | undefined;
  if (parsed.net !== undefined) {
    const seen = new Set<string>();
    const hosts: string[] = [];
    for (const item of parsed.net) {
      const host = normalizeSandboxHostname(item);
      if (host === undefined || seen.has(host)) {
        continue;
      }
      seen.add(host);
      hosts.push(host);
    }
    normalizedNet = hosts;
  }
  return {
    ...(parsed.storage !== undefined ? { storage: parsed.storage } : {}),
    ...(normalizedNet !== undefined ? { net: normalizedNet } : {}),
    ...(parsed.llm !== undefined ? { llm: parsed.llm } : {}),
  };
}

/**
 * Computes the strict OCap intersection between what a layer declares it needs
 * (`declaredPermissions`) and what the user/host actually granted (`grantedPermissions`).
 */
export function computeEffectiveSandboxCapabilities(
  declared?: Readonly<SandboxPermissionsDef>,
  granted?: Readonly<SandboxPermissionsDef>,
): EffectiveSandboxCapabilities {
  const storage = declared?.storage === true && granted?.storage === true;

  const allowedNetHosts = new Set<string>();
  const declaredNet = declared?.net;
  const grantedNet = granted?.net;
  if (
    declaredNet !== undefined &&
    declaredNet.length > 0 &&
    grantedNet !== undefined &&
    grantedNet.length > 0
  ) {
    const grantedSet = new Set<string>();
    for (const rawHost of grantedNet) {
      const host = normalizeSandboxHostname(rawHost);
      if (host !== undefined) {
        grantedSet.add(host);
      }
    }
    for (const rawHost of declaredNet) {
      const host = normalizeSandboxHostname(rawHost);
      if (host !== undefined && grantedSet.has(host)) {
        allowedNetHosts.add(host);
      }
    }
  }

  return {
    storage,
    net: allowedNetHosts.size > 0,
    allowedNetHosts,
  };
}

function assertValidNamespace(namespace: string): string {
  const trimmed = namespace.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SANDBOX_NAMESPACE_LENGTH) {
    throw new DomainError(
      'SANDBOX_STORAGE_INVALID_NAMESPACE',
      `Sandbox storage namespace must be between 1 and ${MAX_SANDBOX_NAMESPACE_LENGTH} characters`,
    );
  }
  return trimmed;
}

function assertValidKey(key: string): string {
  if (key.length === 0 || key.length > MAX_SANDBOX_KV_KEY_LENGTH) {
    throw new DomainError(
      'SANDBOX_STORAGE_INVALID_KEY',
      `Sandbox storage key must be between 1 and ${MAX_SANDBOX_KV_KEY_LENGTH} characters`,
    );
  }
  return key;
}

/**
 * SQLite-backed persistence for per-layer sandbox permission grants (`sandbox_permissions`)
 * and namespaced Tier-1 script KV storage (`sandbox_kv_store`).
 */
export class SandboxPermissionsStore implements SandboxKvStoreFace, SandboxPermissionsReader {
  private readonly dbService: VirtualismDbServiceFace;

  constructor(dbService: VirtualismDbServiceFace) {
    this.dbService = dbService;
    this.dbService.migrate(
      SANDBOX_MIGRATION_MODULE_ID,
      SANDBOX_MIGRATION_VERSION,
      SANDBOX_SCHEMA_V1_SQL,
    );
  }

  getPermissions(targetId: LayerId): SandboxPermissionsDef {
    const rawRow = this.dbService.db
      .prepare('SELECT granted_json FROM sandbox_permissions WHERE target_id = ?')
      .get(targetId);
    if (rawRow === undefined) {
      return {};
    }
    const row = permissionRowSchema.parse(rawRow);
    try {
      const parsedJson: unknown = JSON.parse(row.granted_json);
      const parsed = sandboxPermissionsDefSchema.safeParse(parsedJson);
      return parsed.success ? normalizeSandboxPermissions(parsed.data) : {};
    } catch {
      return {};
    }
  }

  setPermissions(
    targetId: LayerId,
    granted: Readonly<SandboxPermissionsDef>,
  ): SandboxPermissionsDef {
    const normalized = normalizeSandboxPermissions(granted);
    const nowMs = Date.now();
    this.dbService.withTransaction((txDb) => {
      txDb
        .prepare(
          `INSERT INTO sandbox_permissions (target_id, granted_json, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(target_id) DO UPDATE SET
             granted_json = excluded.granted_json,
             updated_at_ms = excluded.updated_at_ms`,
        )
        .run(targetId, JSON.stringify(normalized), nowMs);
    });
    return normalized;
  }

  getKv(namespace: string, key: string): JsonValue | undefined {
    const validNs = assertValidNamespace(namespace);
    const validKey = assertValidKey(key);
    const rawRow = this.dbService.db
      .prepare('SELECT value_json FROM sandbox_kv_store WHERE namespace = ? AND key = ?')
      .get(validNs, validKey);
    if (rawRow === undefined) {
      return undefined;
    }
    const row = kvValueRowSchema.parse(rawRow);
    const parsedJson: unknown = JSON.parse(row.value_json);
    const parsed = jsonValueSchema.safeParse(parsedJson);
    return parsed.success ? parsed.data : undefined;
  }

  /**
   * Persists a JSON value inside `namespace`, enforcing key length `<= 128`,
   * serialized UTF-8 byte size `<= 16384`, and at most `128` distinct keys per namespace.
   *
   * @throws {DomainError} `SANDBOX_STORAGE_INVALID_NAMESPACE` | `SANDBOX_STORAGE_INVALID_KEY` |
   *   `SANDBOX_STORAGE_INVALID_VALUE` | `SANDBOX_STORAGE_VALUE_TOO_LARGE` | `SANDBOX_STORAGE_QUOTA_EXCEEDED`
   */
  setKv(namespace: string, key: string, value: JsonValue): void {
    const validNs = assertValidNamespace(namespace);
    const validKey = assertValidKey(key);
    const parsedValue = jsonValueSchema.safeParse(value);
    if (!parsedValue.success) {
      throw new DomainError(
        'SANDBOX_STORAGE_INVALID_VALUE',
        `Sandbox storage value for key "${validKey}" must be valid finite JSON`,
      );
    }

    const valueJson = JSON.stringify(parsedValue.data);
    const byteLen = Buffer.byteLength(valueJson, 'utf8');
    if (byteLen > MAX_SANDBOX_KV_VALUE_BYTES) {
      throw new DomainError(
        'SANDBOX_STORAGE_VALUE_TOO_LARGE',
        `Sandbox storage value size (${byteLen} bytes) exceeds limit of ${MAX_SANDBOX_KV_VALUE_BYTES} bytes`,
      );
    }

    const nowMs = Date.now();
    this.dbService.withTransaction((txDb) => {
      const existing = txDb
        .prepare('SELECT 1 AS present FROM sandbox_kv_store WHERE namespace = ? AND key = ?')
        .get(validNs, validKey);
      if (existing === undefined) {
        const countRaw = txDb
          .prepare('SELECT COUNT(*) AS count FROM sandbox_kv_store WHERE namespace = ?')
          .get(validNs);
        const countRow = kvCountRowSchema.parse(countRaw);
        if (countRow.count >= MAX_SANDBOX_KV_KEYS_PER_NAMESPACE) {
          throw new DomainError(
            'SANDBOX_STORAGE_QUOTA_EXCEEDED',
            `Sandbox storage namespace "${validNs}" reached maximum of ${MAX_SANDBOX_KV_KEYS_PER_NAMESPACE} keys`,
          );
        }
      }

      txDb
        .prepare(
          `INSERT INTO sandbox_kv_store (namespace, key, value_json, updated_at_ms)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(namespace, key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at_ms = excluded.updated_at_ms`,
        )
        .run(validNs, validKey, valueJson, nowMs);
    });
  }

  deleteKv(namespace: string, key: string): boolean {
    const validNs = assertValidNamespace(namespace);
    const validKey = assertValidKey(key);
    const res = this.dbService.withTransaction((txDb) =>
      txDb
        .prepare('DELETE FROM sandbox_kv_store WHERE namespace = ? AND key = ?')
        .run(validNs, validKey),
    );
    return Number(res.changes) > 0;
  }

  listKvKeys(namespace: string): readonly string[] {
    const validNs = assertValidNamespace(namespace);
    const rawRows = this.dbService.db
      .prepare('SELECT key FROM sandbox_kv_store WHERE namespace = ? ORDER BY key ASC')
      .all(validNs);
    return rawRows.map((raw) => kvKeyRowSchema.parse(raw).key);
  }
}
