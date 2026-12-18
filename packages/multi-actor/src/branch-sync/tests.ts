import { Context } from '@deepseek-ai/cordis';
import type {
  Agent,
  AgentHandle,
  AgentRegistry,
  CreateAgentFromDataOptions,
} from '@deepseek-ai/dsh-agent';
import {
  createAssistantMessage,
  createSystemMessage,
  createUserMessage,
} from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import VirtualismPromptsService from '@virtualism/prompt-composer';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  type VirtualismRpcRegistryFace,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { forkMultiActorRoomChildren, readRoomCheckpointBeforeTurn } from '../branch-sync.ts';
import VirtualismMultiActorService from '../index.ts';
import { createVirtualismRoomProjection } from '../room-projection.ts';

const AVATAR_URI = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

interface ForkableInMemoryData {
  readonly header: SessionHeader;
  readonly inheritedEventCount: SessionLogOffset;
  readonly seq: SessionLogOffset;
  readonly isEmpty: boolean;
  readEvents(
    fromSeq?: SessionLogOffset,
    toSeqExclusive?: SessionLogOffset,
  ): Promise<readonly SessionEvent[]>;
  eventAt(seq: SessionSeq): SessionEvent | undefined;
  snapshotEvents(
    fromSeq?: SessionLogOffset,
    toSeqExclusive?: SessionLogOffset,
  ): readonly SessionEvent[];
  evaluateState<S>(def: {
    readonly init: (h: SessionHeader, inherited: SessionLogOffset) => S;
    readonly apply: (s: S, e: SessionEvent) => S;
  }): S;
  fork(
    childId: SessionId,
    options: { readonly at: SessionSeq; readonly meta?: { readonly parentSession?: SessionId } },
  ): Promise<ForkableInMemoryData>;
  append(events: readonly SessionEvent[]): void;
  flush(): Promise<void>;
  close(): Promise<void>;
  readonlyView(): ForkableInMemoryData;
}

function createForkableData(
  id: SessionId,
  initialEvents: readonly SessionEvent[] = [],
  inheritedCount = 0,
  parentSession?: SessionId,
): ForkableInMemoryData {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    isSeeded: inheritedCount > 0,
    ...(parentSession !== undefined ? { parentSession } : {}),
  });
  const log: SessionEvent[] = [...initialEvents];

  const data: ForkableInMemoryData = {
    header,
    inheritedEventCount: SessionLogOffset(inheritedCount),
    get seq(): SessionLogOffset {
      return SessionLogOffset(log.length);
    },
    get isEmpty(): boolean {
      return log.length === 0;
    },
    async readEvents(
      fromSeq: SessionLogOffset = SessionLogOffset(0),
      toSeqExclusive: SessionLogOffset = SessionLogOffset(log.length),
    ): Promise<readonly SessionEvent[]> {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    eventAt(seq: SessionSeq): SessionEvent | undefined {
      return log[seq];
    },
    snapshotEvents(
      fromSeq: SessionLogOffset = SessionLogOffset(0),
      toSeqExclusive: SessionLogOffset = SessionLogOffset(log.length),
    ): readonly SessionEvent[] {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    evaluateState<S>(def: {
      readonly init: (h: SessionHeader, inherited: SessionLogOffset) => S;
      readonly apply: (s: S, e: SessionEvent) => S;
    }): S {
      let current = def.init(header, SessionLogOffset(inheritedCount));
      for (const evt of log) {
        current = def.apply(current, evt);
      }
      return current;
    },
    async fork(childId, options) {
      const prefix = log.slice(0, options.at + 1);
      return createForkableData(childId, prefix, prefix.length, options.meta?.parentSession);
    },
    append(events: readonly SessionEvent[]): void {
      log.push(...events);
    },
    async flush(): Promise<void> {
      // no-op
    },
    async close(): Promise<void> {
      // no-op
    },
    readonlyView() {
      return data;
    },
  };

  return data;
}

describe('multi-actor room branch-sync', () => {
  it('forks actor child sessions at turn T - 1 checkpoints, rebinds roomParentSessionId, and preserves Tier 0', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();

    const roomHandle = await ctx.sessionProjections.register(createVirtualismRoomProjection());

    const dataById = new Map<SessionId, ForkableInMemoryData>();
    const detachers: Array<() => void> = [];

    const elenaId = parseCharacterId('elena');
    const marcusId = parseCharacterId('marcus');
    const scenarioId = parseScenarioId('branch-room');

    const elenaLayer: PromptLayerDef = {
      id: parseLayerId('branch-room-elena'),
      version: '1.0.0',
      title: 'Elena',
      sections: {
        'persona:elena': { order: 300, actor: elenaId, content: 'ELENA_TIER0_LOCK' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.multiActor]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [elenaId]: {
              id: elenaId,
              name: 'Elena',
              presentation: { avatar: AVATAR_URI },
            },
          },
        },
      },
    };
    const marcusLayer: PromptLayerDef = {
      id: parseLayerId('branch-room-marcus'),
      version: '1.0.0',
      title: 'Marcus',
      sections: {
        'persona:marcus': { order: 301, actor: marcusId, content: 'MARCUS_TIER0_LOCK' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.multiActor]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [marcusId]: {
              id: marcusId,
              name: 'Marcus',
              presentation: { avatar: AVATAR_URI },
            },
          },
        },
      },
    };

    const parentRoomId = SessionId('room-parent');
    const parentRoomData = createForkableData(parentRoomId);
    dataById.set(parentRoomId, parentRoomData);
    const parentRoomSession = Session.fromData(parentRoomData, { mode: 'create' });
    detachers.push(ctx.sessions.enter(parentRoomSession));
    ctx.sessions.announce(parentRoomSession);

    // Create Elena child session with Turn 1 and Turn 2 events.
    const elenaChildId = SessionId('actor-elena-orig');
    const elenaData = createForkableData(elenaChildId);
    dataById.set(elenaChildId, elenaData);
    const elenaSession = Session.fromData(elenaData, { mode: 'create' });
    detachers.push(ctx.sessions.enter(elenaSession));
    ctx.sessions.announce(elenaSession);

    const elenaLock = ctx.virtualismPrompts.compileLayerStackLock({
      folded: foldLayerStack([elenaLayer]),
      primaryScenarioId: scenarioId,
      actorFilter: elenaId,
      roomParentSessionId: parentRoomId,
    });
    if (!elenaLock.ok) {
      throw new Error(elenaLock.error.message);
    }

    appendPluginRecord(elenaSession, PLUGIN_RECORD_TYPES.scenarioLock, elenaLock.payload);
    elenaSession.append(
      'system/message',
      { turn: 1, step: 1, message: createSystemMessage(elenaLock.payload.compiledTier0) },
      { surfaceOp: 'append' },
    );
    elenaSession.append('turn/start', { turn: 1 });
    elenaSession.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'Room turn 1 prompt' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    );
    elenaSession.append(
      'assistant/message',
      {
        turn: 1,
        step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: '<speech char="elena">Turn 1 memory</speech>' }],
          source: { provider: 'mock', model: 'mock' },
        }),
        stream: [],
      },
      { surfaceOp: 'append' },
    );
    const elenaTurn1Checkpoint = elenaSession.append('turn/end', {
      turn: 1,
      reason: { kind: 'completed' },
    }).seq;

    // Room turn 1 committed with only Elena present.
    appendPluginRecord(parentRoomSession, PLUGIN_RECORD_TYPES.roomTurn, {
      roomTurn: 1,
      entriesAdded: [
        {
          roomSeq: 1,
          roomTurn: 1,
          speakerKind: 'player',
          speakerId: 'player',
          markdown: 'Room turn 1 prompt',
          visibility: 'public',
        },
        {
          roomSeq: 2,
          roomTurn: 1,
          speakerKind: 'actor',
          speakerId: elenaId,
          markdown: '<speech char="elena">Turn 1 memory</speech>',
          visibility: 'public',
        },
      ],
      actorChildSessions: { [elenaId]: elenaChildId },
      lastDeliveredRoomSeq: { [elenaId]: 2 },
      actorCheckpointSeqs: { [elenaId]: elenaTurn1Checkpoint },
    });

    const parentRoomTurn1Anchor = SessionSeq(parentRoomSession.seq - 1);

    // Turn 2: Elena speaks again AND Marcus joins for the first time.
    elenaSession.append('turn/start', { turn: 2 });
    elenaSession.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'Room turn 2 prompt' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    );
    elenaSession.append(
      'assistant/message',
      {
        turn: 2,
        step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: '<speech char="elena">Turn 2 branch A only</speech>' }],
          source: { provider: 'mock', model: 'mock' },
        }),
        stream: [],
      },
      { surfaceOp: 'append' },
    );
    const elenaTurn2Checkpoint = elenaSession.append('turn/end', {
      turn: 2,
      reason: { kind: 'completed' },
    }).seq;

    // Simulate an in-place prompt sync appended after Turn 2 (post Turn-1 checkpoint!):
    // forking at Turn 2 must carry Elena's latest synced prompt onto the forked actor child.
    appendPluginRecord(elenaSession, PLUGIN_RECORD_TYPES.scenarioLock, {
      ...elenaLock.payload,
      compiledTier0: `${elenaLock.payload.compiledTier0}\nELENA_SYNCED_V2_DIRECTIVE`,
      preserveWorldState: true,
    });

    const marcusChildId = SessionId('actor-marcus-orig');
    const marcusData = createForkableData(marcusChildId);
    dataById.set(marcusChildId, marcusData);
    const marcusSession = Session.fromData(marcusData, { mode: 'create' });
    detachers.push(ctx.sessions.enter(marcusSession));
    ctx.sessions.announce(marcusSession);
    const marcusLock = ctx.virtualismPrompts.compileLayerStackLock({
      folded: foldLayerStack([marcusLayer]),
      primaryScenarioId: scenarioId,
      actorFilter: marcusId,
      roomParentSessionId: parentRoomId,
    });
    if (!marcusLock.ok) {
      throw new Error(marcusLock.error.message);
    }
    appendPluginRecord(marcusSession, PLUGIN_RECORD_TYPES.scenarioLock, marcusLock.payload);
    const marcusTurn2Checkpoint = SessionSeq(marcusSession.seq - 1);

    appendPluginRecord(parentRoomSession, PLUGIN_RECORD_TYPES.roomTurn, {
      roomTurn: 2,
      entriesAdded: [
        {
          roomSeq: 3,
          roomTurn: 2,
          speakerKind: 'player',
          speakerId: 'player',
          markdown: 'Room turn 2 prompt',
          visibility: 'public',
        },
        {
          roomSeq: 4,
          roomTurn: 2,
          speakerKind: 'actor',
          speakerId: elenaId,
          markdown: '<speech char="elena">Turn 2 branch A only</speech>',
          visibility: 'public',
        },
      ],
      actorChildSessions: { [elenaId]: elenaChildId, [marcusId]: marcusChildId },
      lastDeliveredRoomSeq: { [elenaId]: 4, [marcusId]: 4 },
      actorCheckpointSeqs: { [elenaId]: elenaTurn2Checkpoint, [marcusId]: marcusTurn2Checkpoint },
    });

    // Fork the parent room at Turn 2 (inheriting up through Turn 1).
    const forkedRoomId = SessionId('room-fork-turn2');
    const forkedRoomData = await parentRoomData.fork(forkedRoomId, {
      at: parentRoomTurn1Anchor,
      meta: { parentSession: parentRoomId },
    });
    dataById.set(forkedRoomId, forkedRoomData);
    const forkedRoomSession = Session.fromData(forkedRoomData, { mode: 'create' });
    detachers.push(ctx.sessions.enter(forkedRoomSession));
    ctx.sessions.announce(forkedRoomSession);

    const fakeSessionQuery = {
      observeSession: async (id: SessionId) => {
        const data = dataById.get(id);
        if (data === undefined) {
          throw new Error(`Missing data for ${id}`);
        }
        return {
          events: data.snapshotEvents(),
          inheritedEventCount: data.inheritedEventCount,
          data,
          [Symbol.dispose]: () => {
            // no-op
          },
        };
      },
    } as unknown as Context['sessionQuery'];

    const fakeAgents = {
      createFromData: async (
        data: ForkableInMemoryData,
        opts: CreateAgentFromDataOptions,
      ): Promise<AgentHandle> => {
        dataById.set(data.header.id, data);
        const childSession = Session.fromData(data, { mode: opts.mode });
        const detach = ctx.sessions.enter(childSession);
        ctx.sessions.announce(childSession);
        detachers.push(detach);
        const agent = { id: childSession.id, session: childSession } as unknown as Agent;
        if (opts.setup !== undefined) {
          await opts.setup(ctx, agent);
        }
        return {
          agent,
          dispose: async () => {
            // keep session queryable in dataById
          },
        };
      },
    } as unknown as AgentRegistry;

    try {
      const signal = new AbortController().signal;
      const syncResult = await forkMultiActorRoomChildren(
        {
          sessionQuery: fakeSessionQuery,
          sessions: ctx.sessions,
          agents: fakeAgents,
        },
        {
          sourceRoomSessionId: parentRoomId,
          forkedRoomSession,
          forkRoomTurn: 2,
          signal,
        },
      );

      expect(syncResult.checkpointRoomTurn).toBe(1);
      expect(Object.keys(syncResult.actorChildSessions)).toEqual([elenaId]);
      expect(syncResult.actorChildSessions[marcusId]).toBeUndefined();
      expect(syncResult.forkedFromParentActors[elenaId]).toBe(elenaChildId);
      expect(syncResult.lastDeliveredRoomSeq[elenaId]).toBe(2);

      const newElenaId = syncResult.actorChildSessions[elenaId];
      expect(newElenaId).toBeDefined();
      expect(newElenaId).not.toBe(elenaChildId);
      if (newElenaId === undefined) {
        throw new Error('Expected forked Elena session ID');
      }

      // Forked room projection now points strictly to the newly forked Elena child session!
      const forkedRoomState = roomHandle.stateOf(forkedRoomSession);
      expect(forkedRoomState.roomTurn).toBe(1);
      expect(forkedRoomState.actorChildSessions[elenaId]).toBe(newElenaId);
      expect(forkedRoomState.actorChildSessions[marcusId]).toBeUndefined();

      // Forked Elena child session has Turn 1 memory, NO Turn 2 branch A memory, intact Tier 0, and rebound roomParentSessionId!
      const forkedElenaSession = ctx.sessions.get(newElenaId);
      expect(forkedElenaSession).toBeDefined();
      if (forkedElenaSession === undefined) {
        throw new Error('Expected forked Elena session');
      }
      const derived = forkedElenaSession.deriveMessages();
      const serialized = JSON.stringify(derived);
      expect(extractTextContent(derived[0]?.content ?? [])).toContain('ELENA_TIER0_LOCK');
      expect(serialized).toContain('Turn 1 memory');
      expect(serialized).not.toContain('Turn 2 branch A only');

      const forkedElenaLock = ctx.virtualismPrompts.scenarioStateOf(forkedElenaSession);
      expect(forkedElenaLock?.roomParentSessionId).toBe(forkedRoomId);
      expect(forkedElenaLock?.preserveWorldState).toBe(true);
      expect(forkedElenaLock?.compiledTier0).toContain('ELENA_SYNCED_V2_DIRECTIVE');

      // Forking at Turn 1 yields empty maps with zero actor forks!
      const turn1Checkpoint = readRoomCheckpointBeforeTurn(parentRoomData.snapshotEvents(), 1);
      expect(turn1Checkpoint.checkpointRoomTurn).toBe(0);
      expect(turn1Checkpoint.actorChildSessions).toEqual({});
      expect(turn1Checkpoint.actorCheckpointSeqs).toEqual({});

      const turn1ForkRoomId = SessionId('room-fork-turn1');
      const turn1ForkRoomData = createForkableData(turn1ForkRoomId);
      dataById.set(turn1ForkRoomId, turn1ForkRoomData);
      const turn1ForkRoomSession = Session.fromData(turn1ForkRoomData, { mode: 'create' });
      detachers.push(ctx.sessions.enter(turn1ForkRoomSession));
      ctx.sessions.announce(turn1ForkRoomSession);

      const turn1Sync = await forkMultiActorRoomChildren(
        { sessionQuery: fakeSessionQuery, sessions: ctx.sessions, agents: fakeAgents },
        {
          sourceRoomSessionId: parentRoomId,
          forkedRoomSession: turn1ForkRoomSession,
          forkRoomTurn: 1,
          signal,
        },
      );
      expect(turn1Sync.checkpointRoomTurn).toBe(0);
      expect(turn1Sync.actorChildSessions).toEqual({});
      expect(turn1Sync.forkedFromParentActors).toEqual({});
    } finally {
      for (const detach of detachers) {
        detach();
      }
    }
  });

  it('boots VirtualismMultiActorService on Cordis, registers rooms/sendTurn RPC, and unwinds cleanly on dispose', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();

    const registeredEndpoints = new Set<string>();
    const fakeRpc: VirtualismRpcRegistryFace = {
      register(endpoint) {
        registeredEndpoints.add(endpoint);
        return () => {
          registeredEndpoints.delete(endpoint);
        };
      },
      async dispatch() {
        return {};
      },
      listEndpoints() {
        return [...registeredEndpoints];
      },
    };

    ctx.provide('agents');
    ctx.set('agents', {} as unknown as AgentRegistry);
    ctx.provide('subagents');
    ctx.set('subagents', {} as unknown as Context['subagents']);
    ctx.provide('sessionQuery');
    ctx.set('sessionQuery', {} as unknown as Context['sessionQuery']);
    ctx.provide('virtualismRpc');
    ctx.set('virtualismRpc', fakeRpc);

    const fiber = ctx.plugin(VirtualismMultiActorService);
    await fiber.await();

    expect(ctx.virtualismMultiActor).toBeInstanceOf(VirtualismMultiActorService);
    expect(registeredEndpoints.has('rooms/sendTurn')).toBe(true);

    await fiber.dispose();
    expect(registeredEndpoints.has('rooms/sendTurn')).toBe(false);
  });
});
