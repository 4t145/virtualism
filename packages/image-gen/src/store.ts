import {
  AUTO_IMAGE_ROUTE_ID,
  compareUtf16,
  DomainError,
  type ImageGenRouteConfig,
  imageGenRouteConfigSchema,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';

export const IMAGE_GEN_SCHEMA_MODULE_ID = 'virtualism-image-gen' as const;
export const IMAGE_GEN_SCHEMA_VERSION = 1 as const;

export const IMAGE_GEN_SCHEMA_V1_SQL = `
CREATE TABLE IF NOT EXISTS image_gen_routes (
  id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS image_gen_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
) STRICT;
`;

const DEFAULT_ROUTE_SETTING_KEY = 'default_route_id' as const;

export const BUILTIN_IMAGE_ROUTES: readonly ImageGenRouteConfig[] = Object.freeze([
  {
    id: 'google-gemini',
    label: 'Google Gemini Image (Nano Banana)',
    protocol: 'google-gemini',
    enabled: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash-image',
    apiKeyEnv: 'GEMINI_API_KEY',
  },
  {
    id: 'openai-images',
    label: 'OpenAI Images',
    protocol: 'openai-images',
    enabled: true,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-1',
    apiKeyEnv: 'OPENAI_API_KEY',
  },
  {
    id: 'siliconflow-images',
    label: 'SiliconFlow (Flux / Kolors)',
    protocol: 'openai-images',
    enabled: true,
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Kwai-Kolors/Kolors',
    apiKeyEnv: 'SILICONFLOW_API_KEY',
  },
  {
    id: 'dashscope-wanx',
    label: 'Alibaba DashScope (Tongyi Wanxiang)',
    protocol: 'dashscope-async',
    enabled: true,
    baseUrl: 'https://dashscope.aliyuncs.com',
    model: 'wanx2.1-t2i-turbo',
    apiKeyEnv: 'DASHSCOPE_API_KEY',
  },
  {
    id: 'local-sd-webui',
    label: 'Local SD WebUI / Forge',
    protocol: 'sd-webui',
    enabled: false,
    baseUrl: 'http://127.0.0.1:7860',
    model: '',
  },
  {
    id: 'local-comfyui',
    label: 'Local ComfyUI',
    protocol: 'comfyui',
    enabled: false,
    baseUrl: 'http://127.0.0.1:8188',
    model: 'v1-5-pruned-emaonly.safetensors',
  },
]);

const BUILTIN_ROUTE_BY_ID: ReadonlyMap<string, ImageGenRouteConfig> = new Map(
  BUILTIN_IMAGE_ROUTES.map((route) => [route.id, route]),
);

export interface StoredImageRouteRecord {
  readonly route: ImageGenRouteConfig;
  readonly builtin: boolean;
}

function requireRowString(row: Record<string, unknown>, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new DomainError(
      'IMAGE_GEN_ROW_CORRUPT',
      `Expected string column "${column}" in SQLite row`,
    );
  }
  return value;
}

function parseStoredRouteRow(row: Record<string, unknown>): ImageGenRouteConfig {
  const rawJson = requireRowString(row, 'config_json');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (error) {
    throw new DomainError('IMAGE_GEN_ROW_CORRUPT', 'Stored image route config_json is invalid', {
      cause: error,
    });
  }
  const result = imageGenRouteConfigSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new DomainError('IMAGE_GEN_ROW_CORRUPT', result.error.message, { cause: result.error });
  }
  return result.data;
}

/**
 * SQLite-backed persistence store for built-in route overrides, user-defined custom routes,
 * and the selected default route ID (`'auto'` or concrete route ID).
 */
export class ImageGenRouteStore {
  private readonly database: VirtualismDbServiceFace;

  constructor(database: VirtualismDbServiceFace) {
    this.database = database;
    this.database.migrate(
      IMAGE_GEN_SCHEMA_MODULE_ID,
      IMAGE_GEN_SCHEMA_VERSION,
      IMAGE_GEN_SCHEMA_V1_SQL,
    );
  }

  listRoutes(): readonly StoredImageRouteRecord[] {
    const rows = this.database.db
      .prepare('SELECT id, config_json FROM image_gen_routes ORDER BY id ASC')
      .all();

    const overrides = new Map<string, ImageGenRouteConfig>();
    for (const row of rows) {
      const parsed = parseStoredRouteRow(row);
      overrides.set(parsed.id, parsed);
    }

    const result: StoredImageRouteRecord[] = [];
    for (const builtinRoute of BUILTIN_IMAGE_ROUTES) {
      result.push({
        route: overrides.get(builtinRoute.id) ?? builtinRoute,
        builtin: true,
      });
    }

    const customRoutes: ImageGenRouteConfig[] = [];
    for (const [id, route] of overrides.entries()) {
      if (!BUILTIN_ROUTE_BY_ID.has(id)) {
        customRoutes.push(route);
      }
    }
    customRoutes.sort((a, b) => compareUtf16(a.id, b.id));
    for (const customRoute of customRoutes) {
      result.push({
        route: customRoute,
        builtin: false,
      });
    }

    return result;
  }

  getRoute(routeId: string): StoredImageRouteRecord | undefined {
    return this.listRoutes().find((entry) => entry.route.id === routeId);
  }

  getDefaultRouteId(): string {
    const row = this.database.db
      .prepare('SELECT value FROM image_gen_settings WHERE key = ?')
      .get(DEFAULT_ROUTE_SETTING_KEY);
    if (row === undefined) {
      return AUTO_IMAGE_ROUTE_ID;
    }
    const raw = requireRowString(row, 'value').trim();
    return raw.length > 0 ? raw : AUTO_IMAGE_ROUTE_ID;
  }

  /**
   * Persists a built-in route override or custom route, optionally promoting it as default.
   * @throws {DomainError} `INVALID_IMAGE_ROUTE`
   */
  saveRoute(route: Readonly<ImageGenRouteConfig>, setAsDefault = false): ImageGenRouteConfig {
    const parsed = imageGenRouteConfigSchema.safeParse(route);
    if (!parsed.success) {
      throw new DomainError('INVALID_IMAGE_ROUTE', parsed.error.message, { cause: parsed.error });
    }
    const normalized = parsed.data;
    const nowMs = Date.now();

    this.database.withTransaction((txDb) => {
      txDb
        .prepare(
          `INSERT INTO image_gen_routes (id, config_json, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             config_json = excluded.config_json,
             updated_at_ms = excluded.updated_at_ms`,
        )
        .run(normalized.id, JSON.stringify(normalized), nowMs);

      if (setAsDefault) {
        txDb
          .prepare(
            `INSERT INTO image_gen_settings (key, value, updated_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
               value = excluded.value,
               updated_at_ms = excluded.updated_at_ms`,
          )
          .run(DEFAULT_ROUTE_SETTING_KEY, normalized.id, nowMs);
      }
    });

    return normalized;
  }

  /**
   * Deletes a custom route completely, or resets an overridden built-in preset back to its
   * canonical defaults. If the deleted custom route was the default route, resets default to `'auto'`.
   */
  deleteRoute(routeId: string): boolean {
    const trimmed = routeId.trim();
    const isBuiltin = BUILTIN_ROUTE_BY_ID.has(trimmed);

    return this.database.withTransaction((txDb) => {
      const delRes = txDb.prepare('DELETE FROM image_gen_routes WHERE id = ?').run(trimmed);
      if (!isBuiltin) {
        const currentDefault = txDb
          .prepare('SELECT value FROM image_gen_settings WHERE key = ?')
          .get(DEFAULT_ROUTE_SETTING_KEY);
        if (currentDefault !== undefined && currentDefault['value'] === trimmed) {
          txDb
            .prepare(
              `INSERT INTO image_gen_settings (key, value, updated_at_ms)
               VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET
                 value = excluded.value,
                 updated_at_ms = excluded.updated_at_ms`,
            )
            .run(DEFAULT_ROUTE_SETTING_KEY, AUTO_IMAGE_ROUTE_ID, Date.now());
        }
      }
      return Number(delRes.changes) > 0;
    });
  }

  /**
   * Persists the default route selection (`'auto'` or an existing route ID).
   * @throws {DomainError} `IMAGE_GEN_ROUTE_NOT_FOUND`
   */
  setDefaultRouteId(defaultRouteId: string): string {
    const trimmed = defaultRouteId.trim();
    if (trimmed !== AUTO_IMAGE_ROUTE_ID && this.getRoute(trimmed) === undefined) {
      throw new DomainError(
        'IMAGE_GEN_ROUTE_NOT_FOUND',
        `Image generation route "${trimmed}" does not exist`,
      );
    }

    this.database.withTransaction((txDb) => {
      txDb
        .prepare(
          `INSERT INTO image_gen_settings (key, value, updated_at_ms)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value = excluded.value,
             updated_at_ms = excluded.updated_at_ms`,
        )
        .run(DEFAULT_ROUTE_SETTING_KEY, trimmed, Date.now());
    });

    return trimmed;
  }
}
