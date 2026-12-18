import { type Context, Service } from '@deepseek-ai/cordis';
import '@deepseek-ai/dsh-agent';
import '@deepseek-ai/dsh-agent-default-model';
import type { Session } from '@deepseek-ai/dsh-session';
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection';
import '@deepseek-ai/dsh-session-query-sqlite';
import '@deepseek-ai/dsh-tools';
import z from '@deepseek-ai/schemastery';
import '@virtualism/prompt-composer';
import { DomainError } from '@virtualism/shared';
import { VirtualismBranchOrchestrator } from './branches.ts';
import { createCastVisualHydrator } from './cast-visual-hydrator.ts';
import { mountRuntimeHostIsolation } from './host-isolation.ts';
import { VirtualismMechanicsRegistry } from './mechanics.ts';
import {
  createVirtualismWorldStateProjection,
  type WorldStateProjectionState,
} from './projection.ts';
import { installGenerationParamsMiddleware } from './request-params.ts';
import { registerStateMechanicsRpcHandlers } from './rpc-handlers.ts';
import { SandboxRuntime } from './sandbox.ts';
import { VirtualismStudioAgent } from './studio-agent.ts';
import { createVirtualismTools } from './tools.ts';

export {
  BRANCH_MIGRATION_MODULE_ID,
  BRANCH_MIGRATION_VERSION,
  BRANCH_NODES_MIGRATION_SQL,
  type BranchOrchestratorDeps,
  computeTurnCacheDiagnostics,
  type MultiActorRoomForkContext,
  type MultiActorRoomForkHook,
  SESSION_CATALOG_META_MIGRATION_SQL,
  SESSION_CATALOG_META_MIGRATION_VERSION,
  type TurnDiagnosticsExtra,
  VirtualismBranchOrchestrator,
} from './branches.ts';
export {
  type CastVisualHydratorDeps,
  createCastVisualHydrator,
  MAX_HYDRATED_STORY_CAST_PORTRAITS,
} from './cast-visual-hydrator.ts';
export {
  ALLOWED_HOST_TOOL_INFRA_PACKAGES,
  type IsolateEntryOptions,
  isIsolatedHostToolPluginName,
  isolateLoaderEntryInMemory,
  type LoaderEntryLike,
  type LoaderEntryOptionsLike,
  type LoaderFiberLike,
  type LoaderLike,
  mountRuntimeHostIsolation,
  shouldIsolateHostLoaderEntry,
  VIRTUALISM_ISOLATED_HOST_ENTRY_IDS,
} from './host-isolation.ts';
export {
  createSeededDiceRoller,
  DICE_CHECK_MECHANIC_ID,
  type DiceCheckOutcome,
  type DiceRollMode,
  MAX_DICE_COUNT,
  MAX_DICE_SIDES,
  type MechanicExecutionContext,
  type MechanicHandler,
  type MechanicHandlerResult,
  type MechanicInvokeResult,
  MIN_DICE_COUNT,
  MIN_DICE_SIDES,
  REVEAL_SECRET_MECHANIC_ID,
  readNumericPath,
  readOptionalFiniteNumberPath,
  rollSeededD20,
  runDiceCheckMechanic,
  runRevealSecretMechanic,
  sumNumbers,
  VirtualismMechanicsRegistry,
} from './mechanics.ts';
export {
  createVirtualismWorldStateProjection,
  type PublicWorldStateView,
  type WorldStateProjectionState,
} from './projection.ts';
export {
  applyGenerationParamsToCallConfig,
  GENERATION_PARAMS_MIGRATION_MODULE_ID,
  GENERATION_PARAMS_MIGRATION_SQL,
  GENERATION_PARAMS_MIGRATION_VERSION,
  type GenerationParamsMiddlewareDeps,
  installGenerationParamsMiddleware,
  LlmGenerationParamsStore,
  NATIVE_STOP_SEQUENCE_PROVIDERS,
  supportsNativeStopSequences,
} from './request-params.ts';
export {
  registerSandboxRpcHandlers,
  registerStateMechanicsRpcHandlers,
  registerStudioRpcHandlers,
} from './rpc-handlers.ts';
export {
  computeEffectiveSandboxCapabilities,
  createSandboxDice,
  createSandboxRng,
  DEFAULT_SANDBOX_TIMEOUT_MS,
  type DiceRollResult,
  type EffectiveSandboxCapabilities,
  executeWorkerSandboxScript,
  extractSandboxActors,
  extractSandboxMemoryEntries,
  extractSandboxStatePatch,
  MAX_DICE_EXPRESSION_LENGTH,
  MAX_DICE_TERMS,
  MAX_SANDBOX_DICE_COUNT,
  MAX_SANDBOX_DICE_SIDES,
  MAX_SANDBOX_KV_KEY_LENGTH,
  MAX_SANDBOX_KV_KEYS_PER_NAMESPACE,
  MAX_SANDBOX_KV_VALUE_BYTES,
  MAX_SANDBOX_MEMORY_ENTRIES,
  MAX_SANDBOX_MEMORY_TEXT_LENGTH,
  MAX_SANDBOX_NAMESPACE_LENGTH,
  MAX_SANDBOX_NET_REDIRECTS,
  MAX_SANDBOX_NET_RESPONSE_BYTES,
  MIN_SANDBOX_DICE_COUNT,
  MIN_SANDBOX_DICE_SIDES,
  normalizeSandboxHostname,
  normalizeSandboxOutputData,
  normalizeSandboxPermissions,
  parseDiceExpression,
  SANDBOX_DICE_WORKER_RUNTIME_JS,
  SANDBOX_MAX_OLD_GENERATION_MB,
  SANDBOX_MAX_YOUNG_GENERATION_MB,
  SANDBOX_MIGRATION_MODULE_ID,
  SANDBOX_MIGRATION_VERSION,
  SANDBOX_SCHEMA_V1_SQL,
  type SandboxActorSnapshot,
  type SandboxDice,
  type SandboxExecutionInput,
  type SandboxExecutionResult,
  type SandboxHarnessHostDeps,
  type SandboxKvStoreFace,
  type SandboxMemoryEntry,
  type SandboxPermissionsReader,
  SandboxPermissionsStore,
  type SandboxRng,
  SandboxRuntime,
  type SandboxRuntimeOptions,
  SandboxScriptRunner,
  type SandboxTurnContext,
  STUDIO_TEST_PREVIEW_NAMESPACE,
  STUDIO_TEST_PREVIEW_SEED,
  WORKER_BOOTSTRAP_SOURCE,
} from './sandbox.ts';
export {
  buildStudioArchitectSystemPrompt,
  createStudioTools,
  type FoldedCompositionSummary,
  MAX_HYDRATED_CAS_ASSETS_PER_TURN,
  MAX_HYDRATED_LAYERS_PER_TURN,
  MAX_HYDRATED_PROMPT_GUIDE_CHARS,
  MAX_INLINE_SVG_BYTES,
  STUDIO_CREATE_PROJECT_TOOL_NAME,
  STUDIO_DELETE_FILE_TOOL_NAME,
  STUDIO_EDIT_FILE_TOOL_NAME,
  STUDIO_GENERATE_IMAGE_TOOL_NAME,
  STUDIO_GREP_FILES_TOOL_NAME,
  STUDIO_LIST_FILES_TOOL_NAME,
  STUDIO_MOVE_FILE_TOOL_NAME,
  STUDIO_READ_FILE_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_TOOL_NAMES,
  STUDIO_VALIDATE_PROJECT_TOOL_NAME,
  STUDIO_WRITE_FILE_TOOL_NAME,
  type StudioAgentDeps,
  type StudioAttachmentsFace,
  type StudioBeforeWorkspaceMutationInput,
  type StudioFileDiffHunk,
  type StudioToolName,
  type StudioToolsBundle,
  type StudioToolsDeps,
  summarizeFoldedComposition,
  VirtualismStudioAgent,
} from './studio-agent.ts';
export {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
  GENERATE_IMAGE_TOOL_NAME,
  MAX_EMPTY_PROSE_CONTINUATIONS,
  RENDER_A2UI_TOOL_NAME,
  RESOLVE_MECHANIC_TOOL_NAME,
  type VirtualismToolsBundle,
  type VirtualismToolsDeps,
} from './tools.ts';

export const PACKAGE_NAME = '@virtualism/state-mechanics' as const;

export interface Config {
  /** Optional override for `<sessionsRoot>` holding `.segments/sessions.sqlite`. */
  readonly sessionsRoot?: string;
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    virtualismState: VirtualismStateService;
  }
}

/**
 * Cordis host service (`ctx.virtualismState`) wiring the `virtualismWorldState`
 * projection, `ctx.virtualismMechanics`, dual-mode tools (`commit_turn_effects` and
 * `resolve_mechanic`), branch DAG orchestrator, and `/virtualism` RPC endpoints.
 */
export class VirtualismStateService extends Service {
  static inject = [
    'sessionProjections',
    'sessions',
    'agents',
    'tools',
    'sessionQuery',
    'virtualismPrompts',
    'virtualismDb',
    'virtualismRpc',
    'virtualismAssets',
  ];

  static Config: z<Config> = z.object({
    sessionsRoot: z
      .string()
      .description('Override root directory containing .segments/sessions.sqlite'),
  });

  private readonly pluginConfig: Config;
  private worldStateHandle: ProjectionHandle<WorldStateProjectionState> | undefined;
  private mechanicsRegistry: VirtualismMechanicsRegistry | undefined;
  private branchOrchestrator: VirtualismBranchOrchestrator | undefined;
  private sandboxRuntime: SandboxRuntime | undefined;
  private studioAgentService: VirtualismStudioAgent | undefined;

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'virtualismState');
    this.pluginConfig = config;
  }

  protected async [Service.init](): Promise<void> {
    this.ctx.effect(() => mountRuntimeHostIsolation(this.ctx));

    const worldStateHandle = await this.ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    this.worldStateHandle = worldStateHandle;

    // Provide O(1) projected worldState + pendingSummaries to @virtualism/prompt-composer
    this.ctx.effect(() =>
      this.ctx.virtualismPrompts.registerWorldStateReader((session) => {
        const snapshot = worldStateHandle.stateOf(session);
        return {
          worldState: snapshot.worldState,
          pendingSummaries: snapshot.pendingSummaries,
        };
      }),
    );

    const mechanics = new VirtualismMechanicsRegistry(this.ctx);
    this.mechanicsRegistry = mechanics;

    const sandbox = new SandboxRuntime({
      db: this.ctx.virtualismDb,
    });
    this.sandboxRuntime = sandbox;

    const tools = createVirtualismTools({
      sessions: this.ctx.sessions,
      prompts: this.ctx.virtualismPrompts,
      mechanics,
      worldStateHandle,
      sandboxRunner: sandbox.runner,
      sandboxPermissions: sandbox.permissionsStore,
      getImageGen: () => this.ctx.get('virtualismImageGen'),
    });

    this.ctx.effect(() => this.ctx.tools.include(tools.toolRegistry));

    const validateModelSelection = async (selection: {
      readonly provider: string;
      readonly model: string;
    }): Promise<void> => {
      const llm: unknown = this.ctx.get('llm');
      if (
        typeof llm === 'object' &&
        llm !== null &&
        typeof Reflect.get(llm, 'resolveCallConfig') === 'function'
      ) {
        const resolveFn = Reflect.get(llm, 'resolveCallConfig') as (
          sel: Readonly<{ provider: string; model: string }>,
        ) => Promise<unknown>;
        await resolveFn.call(llm, selection);
      }
    };

    const orchestrator = new VirtualismBranchOrchestrator({
      db: this.ctx.virtualismDb,
      assets: this.ctx.virtualismAssets,
      agents: this.ctx.agents,
      sessions: this.ctx.sessions,
      sessionQuery: this.ctx.sessionQuery,
      getAgentDefaultModel: () => this.ctx.get('agentDefaultModel'),
      validateModelSelection,
      prompts: this.ctx.virtualismPrompts,
      worldStateHandle,
      getImageGen: () => this.ctx.get('virtualismImageGen'),
      ...(this.pluginConfig.sessionsRoot !== undefined
        ? { sessionsRoot: this.pluginConfig.sessionsRoot }
        : {}),
    });
    this.branchOrchestrator = orchestrator;

    const studioAgent = new VirtualismStudioAgent({
      assets: this.ctx.virtualismAssets,
      prompts: this.ctx.virtualismPrompts,
      sessions: this.ctx.sessions,
      agents: this.ctx.agents,
      sandboxRunner: sandbox.runner,
      getImageGen: () => this.ctx.get('virtualismImageGen'),
      getAgentDefaultModel: () => this.ctx.get('agentDefaultModel'),
      getAttachments: () => this.ctx.get('attachments'),
      getSessionTitle: () => this.ctx.get('sessionTitle'),
      validateModelSelection,
    });
    this.studioAgentService = studioAgent;

    this.ctx.effect(() => this.ctx.tools.include(studioAgent.toolRegistry));
    this.ctx.effect(() =>
      this.ctx.virtualismPrompts.registerStudioAgentHooks(studioAgent.lifecycleHooks),
    );
    this.ctx.effect(() =>
      this.ctx.virtualismPrompts.registerStoryVisualHydrator(
        createCastVisualHydrator({
          assets: this.ctx.virtualismAssets,
          getAttachments: () => this.ctx.get('attachments'),
          getLlm: () => this.ctx.get('llm'),
          getAgentDefaultModel: () => this.ctx.get('agentDefaultModel'),
        }),
      ),
    );

    this.ctx.effect(() =>
      installGenerationParamsMiddleware({
        ctx: this.ctx,
        prompts: this.ctx.virtualismPrompts,
        sessions: this.ctx.sessions,
        store: orchestrator.generationParams,
      }),
    );

    this.ctx.effect(() =>
      registerStateMechanicsRpcHandlers(this.ctx.virtualismRpc, orchestrator, sandbox, studioAgent),
    );
  }

  worldStateOf(session: Session): WorldStateProjectionState {
    if (this.worldStateHandle === undefined) {
      throw new DomainError(
        'STATE_NOT_INITIALIZED',
        'VirtualismStateService worldState projection is not initialized',
      );
    }
    return this.worldStateHandle.stateOf(session);
  }

  get mechanics(): VirtualismMechanicsRegistry {
    if (this.mechanicsRegistry === undefined) {
      throw new DomainError(
        'STATE_NOT_INITIALIZED',
        'VirtualismStateService mechanics registry is not initialized',
      );
    }
    return this.mechanicsRegistry;
  }

  get branches(): VirtualismBranchOrchestrator {
    if (this.branchOrchestrator === undefined) {
      throw new DomainError(
        'STATE_NOT_INITIALIZED',
        'VirtualismStateService branch orchestrator is not initialized',
      );
    }
    return this.branchOrchestrator;
  }

  get sandbox(): SandboxRuntime {
    if (this.sandboxRuntime === undefined) {
      throw new DomainError(
        'STATE_NOT_INITIALIZED',
        'VirtualismStateService sandbox runtime is not initialized',
      );
    }
    return this.sandboxRuntime;
  }

  get studioAgent(): VirtualismStudioAgent {
    if (this.studioAgentService === undefined) {
      throw new DomainError(
        'STATE_NOT_INITIALIZED',
        'VirtualismStateService studio agent is not initialized',
      );
    }
    return this.studioAgentService;
  }
}

export default VirtualismStateService;
