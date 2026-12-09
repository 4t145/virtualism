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
import { VirtualismMechanicsRegistry } from './mechanics.ts';
import {
  createVirtualismWorldStateProjection,
  type WorldStateProjectionState,
} from './projection.ts';
import { registerStateMechanicsRpcHandlers } from './rpc-handlers.ts';
import { createVirtualismTools } from './tools.ts';

export {
  BRANCH_MIGRATION_MODULE_ID,
  BRANCH_MIGRATION_VERSION,
  BRANCH_NODES_MIGRATION_SQL,
  type BranchOrchestratorDeps,
  computeTurnCacheDiagnostics,
  type MultiActorRoomForkContext,
  type MultiActorRoomForkHook,
  VirtualismBranchOrchestrator,
} from './branches.ts';
export {
  computeDndAbilityModifier,
  createSeededDiceRoller,
  DEFAULT_DND_ABILITY_SCORE,
  DEFAULT_DND_ATTACK_BONUS,
  DEFAULT_DND_PROFICIENCY_BONUS,
  DICE_CHECK_MECHANIC_ID,
  type DiceCheckOutcome,
  type DiceRollMode,
  DND_ABILITIES,
  DND_ABILITY_CHECK_MECHANIC_ID,
  DND_ATTACK_ABILITIES,
  DND_ATTACK_ROLL_MECHANIC_ID,
  type DndAbility,
  type DndAttackAbility,
  type DndAttackHitOutcome,
  type DndProficiencyLevel,
  MAX_DAMAGE_DICE_COUNT,
  MAX_DAMAGE_DICE_SIDES,
  MAX_DICE_COUNT,
  MAX_DICE_SIDES,
  type MechanicExecutionContext,
  type MechanicHandler,
  type MechanicHandlerResult,
  type MechanicInvokeResult,
  MIN_DAMAGE_DICE_COUNT,
  MIN_DAMAGE_DICE_SIDES,
  MIN_DICE_COUNT,
  MIN_DICE_SIDES,
  REVEAL_SECRET_MECHANIC_ID,
  rollSeededD20,
  runDiceCheckMechanic,
  runDndAbilityCheckMechanic,
  runDndAttackRollMechanic,
  runRevealSecretMechanic,
  VirtualismMechanicsRegistry,
} from './mechanics.ts';
export {
  createVirtualismWorldStateProjection,
  type PublicWorldStateView,
  type WorldStateProjectionState,
} from './projection.ts';
export { registerStateMechanicsRpcHandlers } from './rpc-handlers.ts';
export {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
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

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'virtualismState');
    this.pluginConfig = config;
  }

  protected async [Service.init](): Promise<void> {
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

    const tools = createVirtualismTools({
      sessions: this.ctx.sessions,
      prompts: this.ctx.virtualismPrompts,
      mechanics,
      worldStateHandle,
    });

    this.ctx.effect(() => this.ctx.tools.include(tools.toolRegistry));

    const orchestrator = new VirtualismBranchOrchestrator({
      db: this.ctx.virtualismDb,
      assets: this.ctx.virtualismAssets,
      agents: this.ctx.agents,
      sessions: this.ctx.sessions,
      sessionQuery: this.ctx.sessionQuery,
      getAgentDefaultModel: () => this.ctx.get('agentDefaultModel'),
      validateModelSelection: async (selection) => {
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
      },
      prompts: this.ctx.virtualismPrompts,
      worldStateHandle,
      ...(this.pluginConfig.sessionsRoot !== undefined
        ? { sessionsRoot: this.pluginConfig.sessionsRoot }
        : {}),
    });
    this.branchOrchestrator = orchestrator;

    this.ctx.effect(() => registerStateMechanicsRpcHandlers(this.ctx.virtualismRpc, orchestrator));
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
}

export default VirtualismStateService;
