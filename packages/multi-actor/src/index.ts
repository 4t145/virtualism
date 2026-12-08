import { type Context, Service } from '@deepseek-ai/cordis';
import '@deepseek-ai/dsh-agent';
import '@deepseek-ai/dsh-agent-default-model';
import type { Session } from '@deepseek-ai/dsh-session';
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection';
import '@deepseek-ai/dsh-session-query-sqlite';
import '@deepseek-ai/dsh-subagent';
import '@virtualism/prompt-composer';
import '@virtualism/state-mechanics';
import {
  DomainError,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import {
  type ForkMultiActorRoomChildrenInput,
  type ForkMultiActorRoomChildrenResult,
  forkMultiActorRoomChildren,
} from './branch-sync.ts';
import { VirtualismRoomCoordinator } from './coordinator.ts';
import { createVirtualismRoomProjection, type RoomProjectionState } from './room-projection.ts';

export {
  type ForkMultiActorRoomChildrenInput,
  type ForkMultiActorRoomChildrenResult,
  forkMultiActorRoomChildren,
  type RoomBranchCheckpoint,
  type RoomBranchSyncDeps,
  readRoomCheckpointBeforeTurn,
} from './branch-sync.ts';
export {
  type BuildSingleActorLockInput,
  buildSingleActorScenarioLock,
  clampMaxActorsPerTurn,
  filterTranscriptForActor,
  formatRoomTranscriptXml,
  isVisibleToActor,
  MAX_ACTORS_PER_TURN,
  MIN_ACTORS_PER_TURN,
  type RoomCoordinatorDeps,
  type RoomTurnRequest,
  type SelectedSpeakersResult,
  type SelectRoomSpeakersInput,
  sanitizeSubagentActorName,
  selectRoomSpeakers,
  VirtualismRoomCoordinator,
} from './coordinator.ts';
export {
  applyRoomProjectionEvent,
  createVirtualismRoomProjection,
  foldRoomProjectionEvents,
  INITIAL_ROOM_PROJECTION_STATE,
  parseRoomTurnPayload,
  type RoomProjectionState,
  type RoomProjectionWireView,
  roomTranscriptEntrySchema,
  roomTurnPayloadSchema,
  roomVisibilitySchema,
} from './room-projection.ts';

export const PACKAGE_NAME = '@virtualism/multi-actor' as const;

declare module '@deepseek-ai/cordis' {
  interface Context {
    virtualismMultiActor: VirtualismMultiActorService;
  }
}

/**
 * Cordis host service (`ctx.virtualismMultiActor`) registering the `virtualismRoom`
 * projection, serialized multi-actor room coordinator, `/virtualism` `rooms/sendTurn`
 * RPC endpoint, and atomic multi-actor child branch fork helper.
 */
export class VirtualismMultiActorService extends Service {
  static inject = [
    'sessionProjections',
    'sessions',
    'agents',
    'subagents',
    'sessionQuery',
    'virtualismPrompts',
    'virtualismRpc',
  ];

  private roomHandle: ProjectionHandle<RoomProjectionState> | undefined;
  private coordinator: VirtualismRoomCoordinator | undefined;

  constructor(ctx: Context) {
    super(ctx, 'virtualismMultiActor');
  }

  protected async [Service.init](): Promise<void> {
    const roomHandle = await this.ctx.sessionProjections.register(createVirtualismRoomProjection());
    this.roomHandle = roomHandle;

    const coordinator = new VirtualismRoomCoordinator({
      sessions: this.ctx.sessions,
      agents: this.ctx.agents,
      subagents: this.ctx.subagents,
      sessionQuery: this.ctx.sessionQuery,
      prompts: this.ctx.virtualismPrompts,
      roomHandle,
      getAssets: () => this.ctx.get('virtualismAssets'),
      getAgentDefaultModel: () => this.ctx.get('agentDefaultModel'),
    });
    this.coordinator = coordinator;

    this.ctx.effect(() =>
      this.ctx.virtualismRpc.register(
        'rooms/sendTurn',
        VIRTUALISM_RPC_SCHEMAS['rooms/sendTurn'].request,
        VIRTUALISM_RPC_SCHEMAS['rooms/sendTurn'].response,
        (request, signal) => coordinator.sendRoomTurn(request, signal),
      ),
    );

    // Reversibly wire multi-agent room child fork synchronization into VirtualismBranchOrchestrator.
    this.ctx.inject(['virtualismState'], (stateCtx) => {
      stateCtx.effect(() =>
        stateCtx.virtualismState.branches.registerMultiActorRoomForkHook(async (forkCtx) => {
          await this.forkRoomChildren({
            sourceRoomSessionId: forkCtx.sourceRoomSessionId,
            forkedRoomSession: forkCtx.forkedRoomSession,
            forkRoomTurn: forkCtx.forkTurn,
            signal: forkCtx.signal,
          });
          if (forkCtx.isRoomTurnDispatch) {
            await coordinator.sendRoomTurn(
              {
                sessionId: forkCtx.forkedRoomSession.id,
                prompt: forkCtx.prompt,
                ...(forkCtx.visibility !== undefined ? { visibility: forkCtx.visibility } : {}),
              },
              forkCtx.signal,
            );
          }
        }),
      );
    });
  }

  private requireRoomHandle(): ProjectionHandle<RoomProjectionState> {
    if (this.roomHandle === undefined) {
      throw new DomainError(
        'MULTI_ACTOR_NOT_INITIALIZED',
        'VirtualismMultiActorService room projection is not initialized',
      );
    }
    return this.roomHandle;
  }

  private requireCoordinator(): VirtualismRoomCoordinator {
    if (this.coordinator === undefined) {
      throw new DomainError(
        'MULTI_ACTOR_NOT_INITIALIZED',
        'VirtualismMultiActorService coordinator is not initialized',
      );
    }
    return this.coordinator;
  }

  roomStateOf(session: Session): RoomProjectionState {
    return this.requireRoomHandle().stateOf(session);
  }

  sendRoomTurn(
    request: VirtualismRpcRequest<'rooms/sendTurn'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'rooms/sendTurn'>> {
    return this.requireCoordinator().sendRoomTurn(request, signal);
  }

  forkRoomChildren(
    input: Readonly<ForkMultiActorRoomChildrenInput>,
  ): Promise<ForkMultiActorRoomChildrenResult> {
    const agentDefaultModel = this.ctx.get('agentDefaultModel');
    return forkMultiActorRoomChildren(
      {
        sessionQuery: this.ctx.sessionQuery,
        sessions: this.ctx.sessions,
        agents: this.ctx.agents,
        ...(agentDefaultModel !== undefined ? { agentDefaultModel } : {}),
      },
      input,
    );
  }
}

export default VirtualismMultiActorService;
