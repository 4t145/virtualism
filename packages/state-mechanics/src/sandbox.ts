import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import {
  isPlainObject,
  isVirtualismInternalUserSourceKind,
  type JsonObject,
  jsonObjectSchema,
  mergeWorldState,
  type ScenarioLockPayload,
  type VirtualismDbServiceFace,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import {
  type SandboxPermissionsReader,
  SandboxPermissionsStore,
} from './sandbox/permissions-store.ts';
import {
  executeWorkerSandboxScript,
  type SandboxActorSnapshot,
  type SandboxExecutionInput,
  type SandboxExecutionResult,
  type SandboxHarnessHostDeps,
  type SandboxMemoryEntry,
} from './sandbox/worker-harness.ts';

export {
  createSandboxDice,
  createSandboxRng,
  type DiceRollResult,
  MAX_DICE_EXPRESSION_LENGTH,
  MAX_DICE_TERMS,
  MAX_SANDBOX_DICE_COUNT,
  MAX_SANDBOX_DICE_SIDES,
  MIN_SANDBOX_DICE_COUNT,
  MIN_SANDBOX_DICE_SIDES,
  parseDiceExpression,
  SANDBOX_DICE_WORKER_RUNTIME_JS,
  type SandboxDice,
  type SandboxRng,
} from './sandbox/dice.ts';
export {
  computeEffectiveSandboxCapabilities,
  type EffectiveSandboxCapabilities,
  MAX_SANDBOX_KV_KEY_LENGTH,
  MAX_SANDBOX_KV_KEYS_PER_NAMESPACE,
  MAX_SANDBOX_KV_VALUE_BYTES,
  MAX_SANDBOX_NAMESPACE_LENGTH,
  normalizeSandboxHostname,
  normalizeSandboxPermissions,
  SANDBOX_MIGRATION_MODULE_ID,
  SANDBOX_MIGRATION_VERSION,
  SANDBOX_SCHEMA_V1_SQL,
  type SandboxKvStoreFace,
  type SandboxPermissionsReader,
  SandboxPermissionsStore,
} from './sandbox/permissions-store.ts';
export {
  DEFAULT_SANDBOX_TIMEOUT_MS,
  executeWorkerSandboxScript,
  MAX_SANDBOX_NET_REDIRECTS,
  MAX_SANDBOX_NET_RESPONSE_BYTES,
  normalizeSandboxOutputData,
  SANDBOX_MAX_OLD_GENERATION_MB,
  SANDBOX_MAX_YOUNG_GENERATION_MB,
  type SandboxActorSnapshot,
  type SandboxExecutionInput,
  type SandboxExecutionResult,
  type SandboxHarnessHostDeps,
  type SandboxMemoryEntry,
  type SandboxTurnContext,
  WORKER_BOOTSTRAP_SOURCE,
} from './sandbox/worker-harness.ts';

export const STUDIO_TEST_PREVIEW_SEED = 'studio-preview-seed' as const;
export const STUDIO_TEST_PREVIEW_NAMESPACE = 'studio-test-preview' as const;
export const MAX_SANDBOX_MEMORY_ENTRIES = 200;
export const MAX_SANDBOX_MEMORY_TEXT_LENGTH = 2000;

/**
 * Extracts bounded recent public user & assistant messages from a session log
 * for `ctx.memory.search(...)`, skipping ephemeral context tails.
 */
export function extractSandboxMemoryEntries(
  events: readonly SessionEvent[],
  maxEntries: number = MAX_SANDBOX_MEMORY_ENTRIES,
): readonly SandboxMemoryEntry[] {
  const entries: SandboxMemoryEntry[] = [];
  let currentTurn = 1;

  for (const event of events) {
    if (event.type === 'turn/start') {
      currentTurn = event.data.turn;
      continue;
    }
    if (event.type === 'user/message') {
      if (isVirtualismInternalUserSourceKind(event.data.source.kind)) {
        continue;
      }
      const rawText = extractTextContent(event.data.content, { separator: '\n', trim: true });
      if (rawText.length === 0) {
        continue;
      }
      entries.push({
        turn: currentTurn,
        role: 'user',
        text:
          rawText.length > MAX_SANDBOX_MEMORY_TEXT_LENGTH
            ? rawText.slice(0, MAX_SANDBOX_MEMORY_TEXT_LENGTH)
            : rawText,
      });
      continue;
    }
    if (event.type === 'assistant/message') {
      const rawText = extractTextContent(event.data.message.content, {
        separator: '\n',
        trim: true,
      });
      if (rawText.length === 0) {
        continue;
      }
      entries.push({
        turn: event.data.turn,
        role: 'assistant',
        text:
          rawText.length > MAX_SANDBOX_MEMORY_TEXT_LENGTH
            ? rawText.slice(0, MAX_SANDBOX_MEMORY_TEXT_LENGTH)
            : rawText,
      });
    }
  }

  if (entries.length <= maxEntries) {
    return entries;
  }
  return entries.slice(entries.length - maxEntries);
}

/**
 * Projects `ScenarioLockPayload.characterSnapshots` into the compact read-only
 * `{ id, name, aliases }` map exposed on `ctx.actors`.
 */
export function extractSandboxActors(
  characterSnapshots: ScenarioLockPayload['characterSnapshots'] | undefined,
): Readonly<Record<string, SandboxActorSnapshot>> {
  if (characterSnapshots === undefined) {
    return {};
  }
  const actors: Record<string, SandboxActorSnapshot> = {};
  for (const [id, charDef] of Object.entries(characterSnapshots)) {
    if (charDef === undefined) {
      continue;
    }
    actors[id] = {
      id: charDef.id,
      name: charDef.name,
      aliases: charDef.aliases !== undefined ? [...charDef.aliases] : [],
    };
  }
  return actors;
}

/**
 * Extracts a validated `statePatch` plain object from a sandbox script's return payload,
 * if present.
 */
export function extractSandboxStatePatch(data: Readonly<JsonObject>): JsonObject | undefined {
  if (!Object.hasOwn(data, 'statePatch')) {
    return undefined;
  }
  const candidate = data['statePatch'];
  if (!isPlainObject(candidate)) {
    return undefined;
  }
  const parsed = jsonObjectSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Host-side Tier-1 sandbox script runner backed by isolated Node worker threads.
 */
export class SandboxScriptRunner {
  private readonly hostDeps: Readonly<SandboxHarnessHostDeps>;

  constructor(hostDeps: Readonly<SandboxHarnessHostDeps> = {}) {
    this.hostDeps = hostDeps;
  }

  run(input: Readonly<SandboxExecutionInput>): Promise<SandboxExecutionResult> {
    return executeWorkerSandboxScript(input, this.hostDeps);
  }
}

export interface SandboxRuntimeOptions {
  readonly db: VirtualismDbServiceFace;
  readonly fetchImpl?: typeof fetch;
  readonly allowPrivateNetworkForTesting?: boolean;
  readonly defaultTimeoutMs?: number;
}

/**
 * Cohesive host runtime combining SQLite sandbox permissions/KV persistence,
 * Worker-Thread script execution, and `sandbox/*` RPC handlers.
 */
export class SandboxRuntime implements SandboxPermissionsReader {
  readonly permissionsStore: SandboxPermissionsStore;
  readonly runner: SandboxScriptRunner;

  constructor(options: Readonly<SandboxRuntimeOptions>) {
    this.permissionsStore = new SandboxPermissionsStore(options.db);
    this.runner = new SandboxScriptRunner({
      kvStore: this.permissionsStore,
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.allowPrivateNetworkForTesting !== undefined
        ? { allowPrivateNetworkForTesting: options.allowPrivateNetworkForTesting }
        : {}),
      ...(options.defaultTimeoutMs !== undefined
        ? { defaultTimeoutMs: options.defaultTimeoutMs }
        : {}),
    });
  }

  getPermissions(
    targetId: Parameters<SandboxPermissionsStore['getPermissions']>[0],
  ): ReturnType<SandboxPermissionsStore['getPermissions']> {
    return this.permissionsStore.getPermissions(targetId);
  }

  handleGetPermissions(
    request: VirtualismRpcRequest<'sandbox/getPermissions'>,
    signal: AbortSignal,
  ): VirtualismRpcResponse<'sandbox/getPermissions'> {
    signal.throwIfAborted();
    return {
      targetId: request.targetId,
      granted: this.permissionsStore.getPermissions(request.targetId),
    };
  }

  handleSetPermissions(
    request: VirtualismRpcRequest<'sandbox/setPermissions'>,
    signal: AbortSignal,
  ): VirtualismRpcResponse<'sandbox/setPermissions'> {
    signal.throwIfAborted();
    const granted = this.permissionsStore.setPermissions(request.targetId, request.granted);
    return {
      targetId: request.targetId,
      granted,
    };
  }

  async handleTestScript(
    request: VirtualismRpcRequest<'sandbox/testScript'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sandbox/testScript'>> {
    signal.throwIfAborted();
    const baseWorldState = request.worldState ?? {};

    const outcome = await this.runner.run({
      code: request.code,
      args: request.args ?? {},
      worldState: baseWorldState,
      ...(request.stateContract !== undefined ? { stateContract: request.stateContract } : {}),
      tables: request.tables ?? {},
      seed: request.seed ?? STUDIO_TEST_PREVIEW_SEED,
      ...(request.permissions !== undefined ? { declaredPermissions: request.permissions } : {}),
      grantedPermissions: request.grantedPermissions ?? { storage: true },
      storageNamespace: STUDIO_TEST_PREVIEW_NAMESPACE,
      turn: { turn: 1, step: 1, callId: 'studio-test' },
      actors: {},
      memoryEntries: [],
      signal,
    });

    if (!outcome.ok) {
      return {
        ok: false,
        code: outcome.code,
        message: outcome.message,
        durationMs: outcome.durationMs,
      };
    }

    let nextWorldState: JsonObject = baseWorldState;
    const statePatch = extractSandboxStatePatch(outcome.data);
    if (statePatch !== undefined) {
      const merged = mergeWorldState(baseWorldState, statePatch, request.stateContract, {
        allowSecretWrites: true,
      });
      nextWorldState = merged.nextState;
    }

    return {
      ok: true,
      data: outcome.data,
      nextWorldState,
      durationMs: outcome.durationMs,
    };
  }
}
