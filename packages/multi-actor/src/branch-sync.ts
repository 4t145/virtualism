import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { AgentRegistry } from '@deepseek-ai/dsh-agent';
import type AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model';
import {
  type Session,
  type SessionEvent,
  SessionId,
  SessionSeq,
  type SessionStore,
} from '@deepseek-ai/dsh-session';
import {
  appendPluginRecord,
  pluginRecordOf,
  Session as SessionImpl,
} from '@deepseek-ai/dsh-session-store';
import { parseScenarioLockPayload } from '@virtualism/prompt-composer';
import {
  type CharacterId,
  compareUtf16,
  DomainError,
  PLUGIN_RECORD_TYPES,
  parseCharacterId,
  type ScenarioLockPayload,
} from '@virtualism/shared';
import { foldRoomProjectionEvents } from './room-projection.ts';

export interface RoomBranchCheckpoint {
  readonly checkpointRoomTurn: number;
  readonly actorChildSessions: Readonly<Record<CharacterId, SessionId>>;
  readonly lastDeliveredRoomSeq: Readonly<Record<CharacterId, number>>;
  readonly actorCheckpointSeqs: Readonly<Record<CharacterId, SessionSeq>>;
}

export interface RoomBranchSyncDeps {
  readonly sessionQuery: Context['sessionQuery'];
  readonly sessions?: SessionStore;
  readonly agents?: AgentRegistry;
  readonly agentDefaultModel?: AgentDefaultModelConfig;
}

export interface ForkMultiActorRoomChildrenInput {
  /** Source parent room session being forked or swiped. */
  readonly sourceRoomSessionId: SessionId;
  /** Target forked room session that receives the aligned `actorChildSessions` record. */
  readonly forkedRoomSession: Session;
  /** 1-based room turn `T` being forked; child checkpoints are taken from room turn `T - 1`. */
  readonly forkRoomTurn: number;
  readonly signal: AbortSignal;
  /** Keep newly forked actor child handles resident instead of flushing and disposing them. */
  readonly keepChildrenResident?: boolean;
}

export interface ForkMultiActorRoomChildrenResult {
  readonly checkpointRoomTurn: number;
  readonly actorChildSessions: Readonly<Record<CharacterId, SessionId>>;
  readonly lastDeliveredRoomSeq: Readonly<Record<CharacterId, number>>;
  readonly actorCheckpointSeqs: Readonly<Record<CharacterId, SessionSeq>>;
  /** Maps each character ID to the parent actor session ID it was forked from. */
  readonly forkedFromParentActors: Readonly<Record<CharacterId, SessionId>>;
}

/**
 * Extracts the authoritative room actor session map and per-actor checkpoint seqs at the end
 * of room turn `T - 1` (or empty maps when `T === 1`).
 *
 * @throws {DomainError} `INVALID_FORK_ROOM_TURN` when `forkRoomTurn` is not a positive integer.
 */
export function readRoomCheckpointBeforeTurn(
  events: readonly SessionEvent[],
  forkRoomTurn: number,
): RoomBranchCheckpoint {
  if (!Number.isSafeInteger(forkRoomTurn) || forkRoomTurn < 1) {
    throw new DomainError(
      'INVALID_FORK_ROOM_TURN',
      `forkRoomTurn must be a positive integer, got ${String(forkRoomTurn)}`,
    );
  }

  const checkpointRoomTurn = forkRoomTurn - 1;
  if (checkpointRoomTurn === 0) {
    return {
      checkpointRoomTurn: 0,
      actorChildSessions: {},
      lastDeliveredRoomSeq: {},
      actorCheckpointSeqs: {},
    };
  }

  const folded = foldRoomProjectionEvents(events, { maxRoomTurn: checkpointRoomTurn });
  return {
    checkpointRoomTurn: folded.roomTurn,
    actorChildSessions: folded.actorChildSessions,
    lastDeliveredRoomSeq: folded.lastDeliveredRoomSeq,
    actorCheckpointSeqs: folded.actorCheckpointSeqs,
  };
}

function findLatestScenarioLock(events: readonly SessionEvent[]): ScenarioLockPayload | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt === undefined) {
      continue;
    }
    const record = pluginRecordOf(evt);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.scenarioLock) {
      continue;
    }
    const parsed = parseScenarioLockPayload(record.data);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
}

/**
 * Atomically forks every existing multi-actor child session at its turn `T - 1` checkpoint seq
 * when a multi-agent room session forks at room turn `T`, rebinds each forked child's
 * `roomParentSessionId` to `forkedRoomSession.id` (preserving Tier 0 node 0 intact), and
 * records the aligned `actorChildSessions` / `actorCheckpointSeqs` mapping on `forkedRoomSession`.
 *
 * @throws {DomainError} `INVALID_FORK_ROOM_TURN` | `ACTOR_CHECKPOINT_OUT_OF_RANGE`
 */
export async function forkMultiActorRoomChildren(
  deps: Readonly<RoomBranchSyncDeps>,
  input: Readonly<ForkMultiActorRoomChildrenInput>,
): Promise<ForkMultiActorRoomChildrenResult> {
  input.signal.throwIfAborted();

  // Ensure any buffered live room events are persisted before reading checkpoints.
  const liveSourceRoom = deps.sessions?.get(input.sourceRoomSessionId);
  if (liveSourceRoom !== undefined && deps.sessions !== undefined) {
    await deps.sessions.flush(liveSourceRoom);
  }
  input.signal.throwIfAborted();

  let checkpoint: RoomBranchCheckpoint;
  const observedRoom = await deps.sessionQuery.observeSession(input.sourceRoomSessionId, {
    signal: input.signal,
  });
  try {
    input.signal.throwIfAborted();
    checkpoint = readRoomCheckpointBeforeTurn(observedRoom.events, input.forkRoomTurn);
  } finally {
    observedRoom[Symbol.dispose]();
  }

  const actorEntries = Object.entries(checkpoint.actorChildSessions).sort(([a], [b]) =>
    compareUtf16(a, b),
  );

  if (actorEntries.length === 0) {
    appendPluginRecord(input.forkedRoomSession, PLUGIN_RECORD_TYPES.roomTurn, {
      roomTurn: checkpoint.checkpointRoomTurn,
      entriesAdded: [],
      actorChildSessions: {},
      lastDeliveredRoomSeq: {},
      actorCheckpointSeqs: {},
    });
    return {
      checkpointRoomTurn: checkpoint.checkpointRoomTurn,
      actorChildSessions: {},
      lastDeliveredRoomSeq: {},
      actorCheckpointSeqs: {},
      forkedFromParentActors: {},
    };
  }

  const forkedActorChildSessions: Record<CharacterId, SessionId> = {};
  const forkedLastDeliveredRoomSeq: Record<CharacterId, number> = {};
  const forkedActorCheckpointSeqs: Record<CharacterId, SessionSeq> = {};
  const forkedFromParentActors: Record<CharacterId, SessionId> = {};

  for (const [rawCharId, parentActorSessionId] of actorEntries) {
    input.signal.throwIfAborted();
    if (parentActorSessionId === undefined) {
      continue;
    }
    const charId = parseCharacterId(rawCharId);

    let forkedData: Awaited<ReturnType<typeof observedRoom.data.fork>>;
    let latestLock: ScenarioLockPayload | undefined;
    const newActorChildId = SessionId(`vt-actor-${charId}-${randomUUID()}`);

    const liveParentActor = deps.sessions?.get(parentActorSessionId);
    if (liveParentActor !== undefined && deps.sessions !== undefined) {
      await deps.sessions.flush(liveParentActor);
    }
    input.signal.throwIfAborted();

    const observedActor = await deps.sessionQuery.observeSession(parentActorSessionId, {
      signal: input.signal,
    });
    try {
      input.signal.throwIfAborted();
      const recordedCheckpoint = checkpoint.actorCheckpointSeqs[charId];
      const checkpointSeq =
        recordedCheckpoint ??
        (observedActor.events.length > 0
          ? SessionSeq(observedActor.events.length - 1)
          : SessionSeq(0));

      if (observedActor.events.length === 0 || checkpointSeq >= observedActor.events.length) {
        throw new DomainError(
          'ACTOR_CHECKPOINT_OUT_OF_RANGE',
          `Actor "${charId}" session "${parentActorSessionId}" has ${observedActor.events.length} events, cannot fork at checkpoint seq ${checkpointSeq}`,
        );
      }

      // Carry forward any post-checkpoint in-place prompt sync lock appended after `checkpointSeq`.
      latestLock = findLatestScenarioLock(observedActor.events);
      const actorCwd = observedActor.header?.cwd;
      forkedData = await observedActor.data.fork(newActorChildId, {
        at: checkpointSeq,
        meta: {
          parentSession: parentActorSessionId,
          origin: 'subagent',
          ...(actorCwd !== undefined ? { cwd: actorCwd } : {}),
        },
      });
    } finally {
      observedActor[Symbol.dispose]();
    }

    if (input.signal.aborted) {
      await forkedData.close();
      input.signal.throwIfAborted();
    }

    const reparentedLock: ScenarioLockPayload | undefined =
      latestLock !== undefined
        ? {
            ...latestLock,
            roomParentSessionId: input.forkedRoomSession.id,
            preserveWorldState: true,
          }
        : undefined;

    let newCheckpointSeq: SessionSeq;
    if (deps.agents !== undefined) {
      const agentOptions = deps.agentDefaultModel?.currentSelection();
      const handle = await deps.agents.createFromData(forkedData, {
        mode: 'create',
        ...(agentOptions !== undefined ? { agentOptions } : {}),
        signal: input.signal,
        setup: (_agentCtx, agent) => {
          // Rebind parent room pointer via non-surface plugin record so node 0 Tier 0 KV prefix stays byte-identical.
          if (reparentedLock !== undefined) {
            appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, reparentedLock);
          }
        },
      });
      newCheckpointSeq =
        handle.agent.session.seq > 0 ? SessionSeq(handle.agent.session.seq - 1) : SessionSeq(0);
      if (deps.sessions !== undefined) {
        await deps.sessions.flush(handle.agent.session);
      }
      if (input.keepChildrenResident !== true) {
        await handle.dispose();
      }
    } else {
      const tempSession = SessionImpl.fromData(forkedData, { mode: 'create' });
      if (reparentedLock !== undefined) {
        appendPluginRecord(tempSession, PLUGIN_RECORD_TYPES.scenarioLock, reparentedLock);
      }
      newCheckpointSeq = tempSession.seq > 0 ? SessionSeq(tempSession.seq - 1) : SessionSeq(0);
      await forkedData.flush();
      await forkedData.close();
    }

    forkedActorChildSessions[charId] = newActorChildId;
    forkedActorCheckpointSeqs[charId] = newCheckpointSeq;
    forkedFromParentActors[charId] = parentActorSessionId;

    const prevDelivered = checkpoint.lastDeliveredRoomSeq[charId];
    if (prevDelivered !== undefined) {
      forkedLastDeliveredRoomSeq[charId] = prevDelivered;
    }
  }

  appendPluginRecord(input.forkedRoomSession, PLUGIN_RECORD_TYPES.roomTurn, {
    roomTurn: checkpoint.checkpointRoomTurn,
    entriesAdded: [],
    actorChildSessions: forkedActorChildSessions,
    lastDeliveredRoomSeq: forkedLastDeliveredRoomSeq,
    actorCheckpointSeqs: forkedActorCheckpointSeqs,
  });
  if (deps.sessions !== undefined) {
    await deps.sessions.flush(input.forkedRoomSession);
  }

  return {
    checkpointRoomTurn: checkpoint.checkpointRoomTurn,
    actorChildSessions: forkedActorChildSessions,
    lastDeliveredRoomSeq: forkedLastDeliveredRoomSeq,
    actorCheckpointSeqs: forkedActorCheckpointSeqs,
    forkedFromParentActors,
  };
}
