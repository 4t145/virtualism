import type { Context } from '@deepseek-ai/cordis';
import '@deepseek-ai/dsh-agent';
import type { LlmCallConfig } from '@deepseek-ai/dsh-llm';
import type { Session, SessionId, SessionStore } from '@deepseek-ai/dsh-session';
import type { VirtualismPromptsService } from '@virtualism/prompt-composer';
import {
  isLlmGenerationParamsEmpty,
  type LlmGenerationParams,
  type LlmGenerationParamsSnapshot,
  llmGenerationParamsSchema,
  normalizeLlmGenerationParams,
  resolveEffectiveLlmGenerationParams,
  type SqliteDatabaseFace,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import { z } from 'zod';

export const GENERATION_PARAMS_MIGRATION_MODULE_ID = 'virtualism-state-mechanics' as const;
export const GENERATION_PARAMS_MIGRATION_VERSION = 3 as const;

export const GENERATION_PARAMS_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS request_generation_params (
  scope_key TEXT PRIMARY KEY,
  temperature REAL,
  max_tokens INTEGER,
  stop_sequences_json TEXT,
  updated_at_ms INTEGER NOT NULL
);
`;

const GLOBAL_SCOPE_KEY = '__global__' as const;
const SESSION_SCOPE_PREFIX = 'session:' as const;

/**
 * Native DeepSeek routes (`dsh-llm-deepseek`) support `stop` (`stop_sequences`).
 * `dsh-llm-pi-ai` routes reject `options.stop !== undefined` with `UNSUPPORTED_OPTION`,
 * so `stop` is attached strictly for these native providers.
 */
export const NATIVE_STOP_SEQUENCE_PROVIDERS: ReadonlySet<string> = new Set([
  'deepseek',
  'deepseek-official',
  'deepseek-account',
]);

export function supportsNativeStopSequences(provider: string): boolean {
  return NATIVE_STOP_SEQUENCE_PROVIDERS.has(provider);
}

function sessionScopeKey(sessionId: SessionId): string {
  return `${SESSION_SCOPE_PREFIX}${sessionId}`;
}

const generationParamsRowSchema = z.object({
  scope_key: z.string().min(1),
  temperature: z.number().nullable(),
  max_tokens: z.number().int().nullable(),
  stop_sequences_json: z.string().nullable(),
  updated_at_ms: z.number().int().nonnegative(),
});

function parseStoredRow(raw: Record<string, unknown> | undefined): LlmGenerationParams | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const row = generationParamsRowSchema.parse(raw);
  let stopSequences: readonly string[] | undefined;
  if (row.stop_sequences_json !== null) {
    try {
      const parsedJson: unknown = JSON.parse(row.stop_sequences_json);
      if (Array.isArray(parsedJson)) {
        const filtered = parsedJson.filter((item): item is string => typeof item === 'string');
        if (filtered.length > 0) {
          stopSequences = filtered;
        }
      }
    } catch {
      stopSequences = undefined;
    }
  }
  const candidate = {
    ...(row.temperature !== null ? { temperature: row.temperature } : {}),
    ...(row.max_tokens !== null ? { maxTokens: row.max_tokens } : {}),
    ...(stopSequences !== undefined ? { stopSequences } : {}),
  };
  const parsed = llmGenerationParamsSchema.safeParse(candidate);
  if (!parsed.success || isLlmGenerationParamsEmpty(parsed.data)) {
    return undefined;
  }
  return parsed.data;
}

/**
 * Builds a clean `LlmCallConfig` for DSH's `agent/request` waterfall:
 * - Strictly preserves `provider`, `model`, and `reasoningEffort` from `seed` (DSH throws if mutated).
 * - Constructs a fresh object without spreading prior `seed.temperature` / `seed.maxTokens` / `seed.stop`
 *   so resetting any control back to model default (`undefined`) clears previously logged `request/header`
 *   values on the very next turn.
 * - Omits `stop` on non-native DeepSeek (`pi-ai`) providers to prevent `UNSUPPORTED_OPTION`.
 */
export function applyGenerationParamsToCallConfig(
  seed: Readonly<LlmCallConfig>,
  effective: Readonly<LlmGenerationParams>,
): LlmCallConfig {
  const allowStop = supportsNativeStopSequences(seed.provider);
  return {
    provider: seed.provider,
    model: seed.model,
    ...(seed.reasoningEffort !== undefined ? { reasoningEffort: seed.reasoningEffort } : {}),
    ...(effective.temperature !== undefined ? { temperature: effective.temperature } : {}),
    ...(effective.maxTokens !== undefined ? { maxTokens: effective.maxTokens } : {}),
    ...(allowStop && effective.stopSequences !== undefined && effective.stopSequences.length > 0
      ? { stop: [...effective.stopSequences] }
      : {}),
  };
}

/**
 * SQLite-backed persistence for global default LLM generation parameters and
 * per-session live overrides.
 */
export class LlmGenerationParamsStore {
  private readonly dbService: VirtualismDbServiceFace;

  constructor(dbService: VirtualismDbServiceFace) {
    this.dbService = dbService;
    this.dbService.migrate(
      GENERATION_PARAMS_MIGRATION_MODULE_ID,
      GENERATION_PARAMS_MIGRATION_VERSION,
      GENERATION_PARAMS_MIGRATION_SQL,
    );
  }

  private readScope(db: SqliteDatabaseFace, scopeKey: string): LlmGenerationParams | undefined {
    const raw = db
      .prepare(
        `SELECT scope_key, temperature, max_tokens, stop_sequences_json, updated_at_ms
         FROM request_generation_params
         WHERE scope_key = ?`,
      )
      .get(scopeKey);
    return parseStoredRow(raw);
  }

  private writeScope(
    db: SqliteDatabaseFace,
    scopeKey: string,
    params: Readonly<LlmGenerationParams> | null,
  ): LlmGenerationParams | undefined {
    const normalized = params === null ? {} : normalizeLlmGenerationParams(params);
    if (isLlmGenerationParamsEmpty(normalized)) {
      db.prepare('DELETE FROM request_generation_params WHERE scope_key = ?').run(scopeKey);
      return undefined;
    }

    const stopJson =
      normalized.stopSequences !== undefined && normalized.stopSequences.length > 0
        ? JSON.stringify(normalized.stopSequences)
        : null;
    const nowMs = Date.now();
    db.prepare(
      `INSERT INTO request_generation_params (
         scope_key,
         temperature,
         max_tokens,
         stop_sequences_json,
         updated_at_ms
       )
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         temperature = excluded.temperature,
         max_tokens = excluded.max_tokens,
         stop_sequences_json = excluded.stop_sequences_json,
         updated_at_ms = excluded.updated_at_ms`,
    ).run(scopeKey, normalized.temperature ?? null, normalized.maxTokens ?? null, stopJson, nowMs);
    return normalized;
  }

  getGlobalDefaults(): LlmGenerationParams {
    return this.readScope(this.dbService.db, GLOBAL_SCOPE_KEY) ?? {};
  }

  getSessionOverrides(sessionId: SessionId): LlmGenerationParams | undefined {
    return this.readScope(this.dbService.db, sessionScopeKey(sessionId));
  }

  resolveForSession(sessionId?: SessionId): LlmGenerationParamsSnapshot {
    const globalDefaults = this.getGlobalDefaults();
    const sessionOverrides =
      sessionId !== undefined ? this.getSessionOverrides(sessionId) : undefined;
    const effective = resolveEffectiveLlmGenerationParams(globalDefaults, sessionOverrides);
    return {
      globalDefaults,
      ...(sessionOverrides !== undefined ? { sessionOverrides } : {}),
      effective,
    };
  }

  setGlobalDefaults(
    params: Readonly<LlmGenerationParams> | null,
    activeSessionId?: SessionId,
  ): LlmGenerationParamsSnapshot {
    return this.dbService.withTransaction((db) => {
      const globalDefaults = this.writeScope(db, GLOBAL_SCOPE_KEY, params) ?? {};
      const sessionOverrides =
        activeSessionId !== undefined
          ? this.readScope(db, sessionScopeKey(activeSessionId))
          : undefined;
      const effective = resolveEffectiveLlmGenerationParams(globalDefaults, sessionOverrides);
      return {
        globalDefaults,
        ...(sessionOverrides !== undefined ? { sessionOverrides } : {}),
        effective,
      };
    });
  }

  setSessionOverrides(
    sessionId: SessionId,
    params: Readonly<LlmGenerationParams> | null,
  ): LlmGenerationParamsSnapshot {
    return this.dbService.withTransaction((db) => {
      const sessionOverrides = this.writeScope(db, sessionScopeKey(sessionId), params);
      const globalDefaults = this.readScope(db, GLOBAL_SCOPE_KEY) ?? {};
      const effective = resolveEffectiveLlmGenerationParams(globalDefaults, sessionOverrides);
      return {
        globalDefaults,
        ...(sessionOverrides !== undefined ? { sessionOverrides } : {}),
        effective,
      };
    });
  }

  copySessionOverridesInTx(
    db: SqliteDatabaseFace,
    sourceSessionId: SessionId,
    targetSessionId: SessionId,
  ): boolean {
    const sourceOverrides = this.readScope(db, sessionScopeKey(sourceSessionId));
    if (sourceOverrides === undefined) {
      return false;
    }
    this.writeScope(db, sessionScopeKey(targetSessionId), sourceOverrides);
    return true;
  }

  deleteSessionOverridesInTx(db: SqliteDatabaseFace, sessionIds: readonly SessionId[]): void {
    const stmt = db.prepare('DELETE FROM request_generation_params WHERE scope_key = ?');
    for (const sessionId of sessionIds) {
      stmt.run(sessionScopeKey(sessionId));
    }
  }
}

export interface GenerationParamsMiddlewareDeps {
  readonly ctx: Context;
  readonly prompts: VirtualismPromptsService;
  readonly sessions: SessionStore;
  readonly store: LlmGenerationParamsStore;
}

function resolveAuthoritativeSessionIdForParams(
  session: Session,
  prompts: VirtualismPromptsService,
  sessions: SessionStore,
): SessionId {
  const lock = prompts.scenarioStateOf(session);
  const parentId = lock?.roomParentSessionId;
  if (parentId === undefined) {
    return session.id;
  }
  return sessions.get(parentId)?.id ?? parentId;
}

/**
 * Installs a reversible `agent/created` -> `agent/request` waterfall listener that applies
 * user-configured global & per-session LLM generation parameters to every non-Studio
 * story/chat agent (including newly created, forked, multi-actor child, and cold-resumed agents).
 */
export function installGenerationParamsMiddleware(
  deps: Readonly<GenerationParamsMiddlewareDeps>,
): () => void {
  return deps.ctx.on('agent/created', ({ agent }) => {
    if (deps.prompts.isStudioSession(agent.session)) {
      return undefined;
    }

    agent.ctx.on('agent/request', async ({ agent: reqAgent, signal }, next) => {
      if (reqAgent !== agent) {
        return next();
      }
      signal.throwIfAborted();
      const seed = await next();
      signal.throwIfAborted();

      if (deps.prompts.isStudioSession(agent.session)) {
        return seed;
      }

      const authoritativeSessionId = resolveAuthoritativeSessionIdForParams(
        agent.session,
        deps.prompts,
        deps.sessions,
      );
      const { effective } = deps.store.resolveForSession(authoritativeSessionId);
      return applyGenerationParamsToCallConfig(seed, effective);
    });
    return undefined;
  });
}
