import { Context } from '@deepseek-ai/cordis';
import type { Agent, AgentHandle, AgentRegistry, ModelSelection } from '@deepseek-ai/dsh-agent';
import {
  type ContentBlock,
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  ReasoningEffortId,
  type ToolCallId,
  type UserMessage,
} from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  type SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import type {
  SubagentActivation,
  SubagentActivationSpec,
  SubagentResult,
  SubagentRuntime,
} from '@deepseek-ai/dsh-subagent';
import VirtualismPromptsService, {
  buildEphemeralContextXml,
  createEphemeralTailMessage,
} from '@virtualism/prompt-composer';
import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  type CharacterId,
  foldLayerStack,
  type LayerId,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  type StateContractPatchDef,
} from '@virtualism/shared';
import {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
  createVirtualismWorldStateProjection,
  VirtualismMechanicsRegistry,
} from '@virtualism/state-mechanics';
import { describe, expect, it } from 'vitest';
import {
  buildSingleActorScenarioLock,
  filterTranscriptForActor,
  formatRoomTranscriptXml,
  sanitizeSubagentActorName,
  selectRoomSpeakers,
  VirtualismRoomCoordinator,
} from '../coordinator.ts';
import { createVirtualismRoomProjection } from '../room-projection.ts';

const AVATAR_URI = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

function makeInMemorySession(id: SessionId): {
  readonly session: Session;
  readonly log: SessionEvent[];
} {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 0,
    isSeeded: false,
  });
  const log: SessionEvent[] = [];
  const readonlyView = {
    header,
    inheritedEventCount: SessionLogOffset(0),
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
      let current = def.init(header, SessionLogOffset(0));
      for (const evt of log) {
        current = def.apply(current, evt);
      }
      return current;
    },
    async fork(): Promise<never> {
      throw new Error('unsupported');
    },
  };
  const session = Session.fromData(
    {
      header,
      inheritedEventCount: SessionLogOffset(0),
      get seq(): SessionLogOffset {
        return SessionLogOffset(log.length);
      },
      get isEmpty(): boolean {
        return log.length === 0;
      },
      readEvents: readonlyView.readEvents,
      eventAt: readonlyView.eventAt,
      snapshotEvents: readonlyView.snapshotEvents,
      evaluateState: readonlyView.evaluateState,
      fork: readonlyView.fork,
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
        return readonlyView;
      },
    },
    { mode: 'create' },
  );
  return { session, log };
}

function makeCharacter(
  id: CharacterId,
  name: string,
  coreIdentity: string,
  aliases?: readonly string[],
): CharacterDef {
  return {
    id,
    version: '1.0.0',
    name,
    ...(aliases !== undefined ? { aliases } : {}),
    persona: { coreIdentity },
    presentation: { avatar: AVATAR_URI },
  };
}

interface SimulatedActorTurn {
  readonly reasoning?: string;
  readonly text: string;
  readonly stateMerge?: Record<string, unknown>;
  readonly beforeReply?: () => Promise<void>;
}

describe('speaker-selector', () => {
  const elenaId = parseCharacterId('elena');
  const marcusId = parseCharacterId('marcus');
  const irisId = parseCharacterId('iris');
  const danteId = parseCharacterId('dante');
  const roster = [elenaId, marcusId, irisId, danteId] as const;

  const characters: Record<CharacterId, CharacterDef> = {
    [elenaId]: makeCharacter(elenaId, 'Elena Vance', 'Clockmaker', ['Vance', '艾琳娜']),
    [marcusId]: makeCharacter(marcusId, 'Marcus Vale', 'Archivist', ['Vale']),
    [irisId]: makeCharacter(irisId, 'Iris Thorn', 'Alchemist'),
    [danteId]: makeCharacter(danteId, 'Dante Grey', 'Watchman'),
  };

  it('strictly selects whisper target and propagates whisper reply visibility even when others are mentioned', () => {
    const result = selectRoomSpeakers({
      characterIds: roster,
      characters,
      prompt: '@marcus please ignore this, only telling Elena the password',
      visibility: { whisperTo: elenaId },
    });

    expect(result.reason).toBe('whisper');
    expect(result.speakers).toEqual([elenaId]);
    expect(result.replyVisibility).toEqual({ whisperTo: elenaId });
  });

  it('throws DomainError WHISPER_TARGET_NOT_IN_ROOM when whisper targets an unknown actor', () => {
    const outsiderId = parseCharacterId('outsider');
    expect(() =>
      selectRoomSpeakers({
        characterIds: roster,
        characters,
        prompt: 'psst',
        visibility: { whisperTo: outsiderId },
      }),
    ).toThrow(/not in this room/i);
  });

  it('selects explicitly @mentioned actors by id, name, or alias in mention order, deduplicated and capped', () => {
    const result = selectRoomSpeakers({
      characterIds: roster,
      characters,
      prompt:
        'Ignore mail@elena.com; @iris check the flask, @艾琳娜 and @Iris Thorn verify @marcus!',
      visibility: 'public',
      maxActorsPerPlayerTurn: 2,
    });

    expect(result.reason).toBe('mention');
    expect(result.speakers).toEqual([irisId, elenaId]);
    expect(result.replyVisibility).toBe('public');
  });

  it('rotates round-robin in declaration order and clamps maxActorsPerPlayerTurn to 1..6', () => {
    const turn1 = selectRoomSpeakers({
      characterIds: roster,
      characters,
      prompt: 'What does everyone think?',
      visibility: 'public',
      maxActorsPerPlayerTurn: 2,
      roomTurn: 1,
    });
    const turn2 = selectRoomSpeakers({
      characterIds: roster,
      characters,
      prompt: 'And now?',
      visibility: 'public',
      maxActorsPerPlayerTurn: 2,
      roomTurn: 2,
    });
    const turn3 = selectRoomSpeakers({
      characterIds: roster,
      characters,
      prompt: 'Cycle back',
      visibility: 'public',
      maxActorsPerPlayerTurn: 2,
      roomTurn: 3,
    });

    expect(turn1.speakers).toEqual([elenaId, marcusId]);
    expect(turn2.speakers).toEqual([irisId, danteId]);
    expect(turn3.speakers).toEqual([elenaId, marcusId]);

    const clampedLow = selectRoomSpeakers({
      characterIds: roster,
      prompt: 'hi',
      visibility: 'public',
      maxActorsPerPlayerTurn: 0,
      roomTurn: 1,
    });
    expect(clampedLow.speakers).toEqual([elenaId]);

    const eightActors = Array.from({ length: 8 }, (_, idx) => parseCharacterId(`actor-${idx + 1}`));
    const clampedHigh = selectRoomSpeakers({
      characterIds: eightActors,
      prompt: 'everyone speak',
      visibility: 'public',
      maxActorsPerPlayerTurn: 99,
      roomTurn: 1,
    });
    expect(clampedHigh.speakers).toHaveLength(6);
  });

  it('sanitizes subagent actor names safely', () => {
    expect(sanitizeSubagentActorName(parseCharacterId('elena'))).toBe('elena');
    expect(sanitizeSubagentActorName(parseCharacterId('lead'))).toBe('actor-lead');
    expect(sanitizeSubagentActorName(parseCharacterId('01_clock.bot'))).toBe('actor-01-clock-bot');
  });
});

describe('VirtualismRoomCoordinator integration', () => {
  async function createMultiActorHarness(
    scriptForActor: (
      charId: CharacterId,
      turnIndex: number,
      promptText: string,
      ephemeralXml: string,
    ) => SimulatedActorTurn,
    options?: { readonly maxActorsPerPlayerTurn?: number },
  ) {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const roomHandle = await ctx.sessionProjections.register(createVirtualismRoomProjection());
    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    ctx.virtualismPrompts.registerWorldStateReader((session) => {
      const state = worldStateHandle.stateOf(session);
      return { worldState: state.worldState, pendingSummaries: state.pendingSummaries };
    });

    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const worldLayerId = parseLayerId('clocktower');
    const elenaLayerId = parseLayerId('elena');
    const marcusLayerId = parseLayerId('marcus');
    const roomLayerId = parseLayerId('tower-council');
    const elenaId = parseCharacterId('elena');
    const marcusId = parseCharacterId('marcus');
    const scenarioId = parseScenarioId('tower-council');

    const statePatch: StateContractPatchDef = {
      fieldsPatch: {
        doorUnlocked: { kind: 'boolean', visibility: 'public' },
        coins: { kind: 'integer', visibility: 'public', min: 0, max: 100 },
        vaultCode: { kind: 'string', visibility: 'secret' },
      },
      initialStateMerge: {
        doorUnlocked: false,
        coins: 20,
        vaultCode: 'TOP-SECRET-7741',
      },
    };

    const clocktowerLayer: PromptLayerDef = {
      id: worldLayerId,
      version: '1.0.0',
      title: 'Grand Clocktower',
      archetype: 'lore',
      playable: false,
      sections: {
        'world:axiom-1': { order: 1, content: 'Gears turn strictly clockwise.' },
      },
      state: statePatch,
    };

    const elenaLayer: PromptLayerDef = {
      id: elenaLayerId,
      version: '1.0.0',
      title: 'Elena Vance',
      archetype: 'persona',
      playable: false,
      sections: {
        'persona:elena': {
          order: 300,
          actor: elenaId,
          content: 'ELENA_EXCLUSIVE_PERSONA: Master horologist who trusts only brass gears.',
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [elenaId]: {
              id: elenaId,
              name: 'Elena Vance',
              presentation: { avatar: AVATAR_URI },
            },
          },
        },
      },
    };

    const marcusLayer: PromptLayerDef = {
      id: marcusLayerId,
      version: '1.0.0',
      title: 'Marcus Vale',
      archetype: 'persona',
      playable: false,
      sections: {
        'persona:marcus': {
          order: 301,
          actor: marcusId,
          content: 'MARCUS_EXCLUSIVE_PERSONA: Blind archivist who memorizes ledger ink.',
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [marcusId]: {
              id: marcusId,
              name: 'Marcus Vale',
              presentation: { avatar: AVATAR_URI },
            },
          },
        },
      },
    };

    const roomRecipeLayer: PromptLayerDef = {
      id: roomLayerId,
      version: '1.0.0',
      title: 'Council of Gears',
      archetype: 'recipe',
      playable: true,
      includes: [worldLayerId, elenaLayerId, marcusLayerId],
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
        [BUILTIN_CAPABILITY_IDS.multiActor]:
          options?.maxActorsPerPlayerTurn !== undefined
            ? { maxActorsPerTurn: options.maxActorsPerPlayerTurn }
            : true,
      },
    };

    const layersById = new Map<LayerId, PromptLayerDef>([
      [worldLayerId, clocktowerLayer],
      [elenaLayerId, elenaLayer],
      [marcusLayerId, marcusLayer],
      [roomLayerId, roomRecipeLayer],
    ]);

    const foldedRoom = foldLayerStack([clocktowerLayer, elenaLayer, marcusLayer, roomRecipeLayer]);
    const compiledRoomLock = ctx.virtualismPrompts.compileLayerStackLock({
      folded: foldedRoom,
      primaryScenarioId: scenarioId,
    });
    if (!compiledRoomLock.ok) {
      throw new Error(compiledRoomLock.error.message);
    }

    const sessionsById = new Map<SessionId, { session: Session; log: SessionEvent[] }>();
    const agentsById = new Map<SessionId, Agent>();
    const resumeCalls: Array<{
      readonly resumeSessionId: SessionId;
      readonly hasSetup: boolean;
      readonly setupInstalledListener: boolean;
    }> = [];
    const observedActivationOptions: Array<Record<string, unknown> | undefined> = [];
    const detachers: Array<() => void> = [];
    const actorTurnCounts = new Map<CharacterId, number>();
    const observedEphemeralByActor = new Map<CharacterId, string[]>();

    function makeAgentStub(
      session: Session,
      onFollowup?: (msg: UserMessage) => Promise<void>,
      initialModel?: Readonly<ModelSelection>,
    ): Agent {
      let currentIdle: Promise<void> = Promise.resolve();
      let currentStatus: 'idle' | 'running' = 'idle';
      let currentModel: Readonly<ModelSelection> | undefined = initialModel;

      const agent: Agent = {
        id: session.id,
        options: {},
        session,
        model: {
          current: () => currentModel,
          select: (next) => {
            currentModel = next;
          },
        },
        inbox: {
          nextTurn: [],
          nextStep: [],
          clear: () => {
            // no-op
          },
          append: () => {
            // no-op
          },
          prepend: () => {
            // no-op
          },
          replace: () => false,
          remove: () => false,
          splice: () => [],
        },
        get status() {
          return currentStatus;
        },
        ctx,
        cancel: () => {
          // no-op
        },
        whenIdle: async () => {
          await currentIdle;
        },
        runMaintenance: async (task) => task(new AbortController().signal),
        send: () => {
          // no-op
        },
        followup: (msg) => {
          if (onFollowup === undefined) {
            return;
          }
          currentStatus = 'running';
          currentIdle = (async () => {
            try {
              await onFollowup(msg);
            } finally {
              currentStatus = 'idle';
            }
          })();
        },
        steer: () => {
          // no-op
        },
        inject: () => {
          // no-op
        },
      };
      return agent;
    }

    async function executeSimulatedChildTurn(
      charId: CharacterId,
      childAgent: Agent,
      userMsg: UserMessage,
    ): Promise<readonly ContentBlock[]> {
      const childSession = childAgent.session;
      const turnNumber = (actorTurnCounts.get(charId) ?? 0) + 1;
      actorTurnCounts.set(charId, turnNumber);

      // On first turn, mount node 0 system prompt using locked compiledTier0 (mirrors dsh-system-prompt).
      if (childSession.surface.nodes.length === 0) {
        const childLock = ctx.virtualismPrompts.scenarioStateOf(childSession);
        childSession.append(
          'system/message',
          {
            turn: turnNumber,
            step: 1,
            message: createSystemMessage(childLock?.compiledTier0 ?? ''),
          },
          { surfaceOp: 'append' },
        );
      }

      // Build ephemeral context from authoritative parent room state (mirrors agent/pre-step).
      const childLock = ctx.virtualismPrompts.scenarioStateOf(childSession);
      const stateSession = ctx.virtualismPrompts.resolveStateSession(childSession, childLock);
      const authState = await ctx.virtualismPrompts.readAuthoritativeWorldState(stateSession);
      const ephemeralXml = buildEphemeralContextXml({
        turn: turnNumber,
        activeLoreEntries: [],
        activeRules: [],
        pendingSummaries: authState.pendingSummaries,
        fullWorldState: authState.worldState,
        ...(childLock?.mergedStateContract !== undefined
          ? { stateContract: childLock.mergedStateContract }
          : {}),
      });
      const recordedList = observedEphemeralByActor.get(charId) ?? [];
      recordedList.push(ephemeralXml);
      observedEphemeralByActor.set(charId, recordedList);

      childSession.append('turn/start', { turn: turnNumber });
      childSession.append('step/start', { turn: turnNumber, step: 1 });
      childSession.append('user/message', userMsg, { surfaceOp: 'append' });
      childSession.append('user/message', createEphemeralTailMessage(turnNumber, ephemeralXml), {
        surfaceOp: 'append',
      });

      const promptText = extractTextContent(userMsg.content, { separator: '\n' });
      const scripted = scriptForActor(charId, turnNumber, promptText, ephemeralXml);
      if (scripted.beforeReply !== undefined) {
        await scripted.beforeReply();
      }

      const contentBlocks: ContentBlock[] = [];
      if (scripted.reasoning !== undefined) {
        contentBlocks.push({ type: 'reasoning', text: scripted.reasoning });
      }
      contentBlocks.push({ type: 'text', text: scripted.text });

      const callId = `tc-${charId}-${turnNumber}` as ToolCallId;
      if (scripted.stateMerge !== undefined) {
        contentBlocks.push({
          type: 'tool-call',
          id: callId,
          name: COMMIT_TURN_EFFECTS_TOOL_NAME,
          arguments: JSON.stringify({ stateMerge: scripted.stateMerge }),
        });
      }

      childSession.append(
        'assistant/message',
        {
          turn: turnNumber,
          step: 1,
          message: createAssistantMessage({
            content: contentBlocks,
            source: { provider: 'mock', model: 'mock-rp' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      if (scripted.stateMerge !== undefined) {
        type CommitExecContext = Parameters<typeof tools.commitTurnEffectsTool.execute>[1];
        const exec: CommitExecContext = {
          callId,
          rootCallId: callId,
          token: Symbol('tool') as CommitExecContext['token'],
          name: COMMIT_TURN_EFFECTS_TOOL_NAME,
          arguments: { stateMerge: scripted.stateMerge },
          agent: childAgent,
          signal: new AbortController().signal,
          deferContext: () => {
            // no-op
          },
          concludeTurn: () => {
            // no-op
          },
        };
        const toolResult = await tools.commitTurnEffectsTool.execute(
          { stateMerge: scripted.stateMerge },
          exec,
        );
        childSession.append(
          'tool/result',
          {
            turn: turnNumber,
            step: 1,
            message: createToolResultMessage({
              callId,
              content: [{ type: 'text', text: JSON.stringify(toolResult) }],
              isError: false,
            }),
          },
          { surfaceOp: 'append' },
        );
      }

      childSession.append('step/end', { turn: turnNumber, step: 1 });
      childSession.append('turn/end', { turn: turnNumber, reason: { kind: 'completed' } });
      return contentBlocks;
    }

    const roomSessionId = SessionId('room-main-1');
    const roomHolder = makeInMemorySession(roomSessionId);
    sessionsById.set(roomSessionId, roomHolder);
    detachers.push(ctx.sessions.enter(roomHolder.session));
    ctx.sessions.announce(roomHolder.session);
    appendPluginRecord(
      roomHolder.session,
      PLUGIN_RECORD_TYPES.scenarioLock,
      compiledRoomLock.payload,
    );

    const parentRoomAgent = makeAgentStub(roomHolder.session);
    agentsById.set(roomSessionId, parentRoomAgent);

    const fakeAgents = {
      get: (id: SessionId) => agentsById.get(id),
      resume: async ({
        resumeSessionId,
        setup,
      }: {
        readonly resumeSessionId: SessionId;
        readonly setup?: (agentCtx: Context) => void | Promise<void>;
      }): Promise<AgentHandle> => {
        const holder = sessionsById.get(resumeSessionId);
        if (holder === undefined) {
          throw new Error(`Session ${resumeSessionId} not found`);
        }
        let setupInstalledListener = false;
        if (setup !== undefined) {
          const scopeCtx = new Context();
          const originalOn = scopeCtx.on.bind(scopeCtx);
          scopeCtx.on = ((...args: Parameters<typeof scopeCtx.on>) => {
            setupInstalledListener = true;
            return originalOn(...args);
          }) as typeof scopeCtx.on;
          await setup(scopeCtx);
          await scopeCtx.fiber.dispose();
        }
        resumeCalls.push({
          resumeSessionId,
          hasSetup: setup !== undefined,
          setupInstalledListener,
        });
        const existing = agentsById.get(resumeSessionId);
        if (existing !== undefined) {
          return {
            agent: existing,
            dispose: async () => {
              // keep in test map
            },
          };
        }
        // Replay durable `model/selection` events into resumed agent's model accessor.
        let replayedModel: Readonly<ModelSelection> | undefined;
        for (const evt of holder.log) {
          if (evt.type === 'model/selection') {
            replayedModel = evt.data;
          }
        }
        const childLock = ctx.virtualismPrompts.scenarioStateOf(holder.session);
        const charIds = Object.keys(childLock?.characterSnapshots ?? {});
        const charId = parseCharacterId(charIds[0] ?? 'elena');
        const resumedAgent = makeAgentStub(
          holder.session,
          async (msg) => {
            await executeSimulatedChildTurn(charId, resumedAgent, msg);
          },
          replayedModel,
        );
        agentsById.set(resumeSessionId, resumedAgent);
        return {
          agent: resumedAgent,
          dispose: async () => {
            agentsById.delete(resumeSessionId);
          },
        };
      },
    } as unknown as AgentRegistry;

    const fakeSubagents = {
      startActivation: async (
        spec: SubagentActivationSpec & { readonly childId: SessionId },
      ): Promise<SubagentActivation> => {
        observedActivationOptions.push(
          spec.agentOptions as unknown as Record<string, unknown> | undefined,
        );
        const childId = spec.childId;
        const holder = makeInMemorySession(childId);
        sessionsById.set(childId, holder);
        detachers.push(ctx.sessions.enter(holder.session));
        ctx.sessions.announce(holder.session);

        // Mirrors agent/created hook in VirtualismPromptsService consuming staged lock at seq 0!
        const consumed = ctx.virtualismPrompts.consumePendingChildScenarioLock(holder.session);
        expect(consumed).toBe(true);

        const charId = parseCharacterId(spec.name ?? 'elena');
        const childAgent = makeAgentStub(holder.session, async (msg) => {
          await executeSimulatedChildTurn(charId, childAgent, msg);
        });
        agentsById.set(childId, childAgent);

        const initialMsg = createUserMessage({
          content: [...spec.prompt],
          source: { kind: 'user' },
        });
        const outputPromise: Promise<SubagentResult> = executeSimulatedChildTurn(
          charId,
          childAgent,
          initialMsg,
        ).then((output) => {
          // Simulate dsh-subagent natural settlement unloading resident handle while session persists.
          agentsById.delete(childId);
          return {
            output,
            stopReason: 'completed',
          };
        });

        return {
          childId,
          name: spec.name ?? charId,
          result: outputPromise,
          dispose: async () => {
            agentsById.delete(childId);
          },
        };
      },
    } as unknown as SubagentRuntime;

    const fakeSessionQuery = {
      observeSession: async (id: SessionId) => {
        const holder = sessionsById.get(id);
        if (holder === undefined) {
          throw new Error(`Missing session ${id}`);
        }
        return {
          events: [...holder.log],
          inheritedEventCount: SessionLogOffset(0),
          data: holder.session,
          [Symbol.dispose]: () => {
            // no-op
          },
        };
      },
    } as unknown as Context['sessionQuery'];

    const coordinator = new VirtualismRoomCoordinator({
      sessions: ctx.sessions,
      agents: fakeAgents,
      subagents: fakeSubagents,
      sessionQuery: fakeSessionQuery,
      prompts: ctx.virtualismPrompts,
      roomHandle,
      assets: {
        getLayer: (id: LayerId) => layersById.get(id),
      } as unknown as NonNullable<
        ConstructorParameters<typeof VirtualismRoomCoordinator>[0]['assets']
      >,
    });

    return {
      ctx,
      coordinator,
      roomSessionId,
      roomSession: roomHolder.session,
      roomHandle,
      worldStateHandle,
      sessionsById,
      agentsById,
      resumeCalls,
      observedActivationOptions,
      observedEphemeralByActor,
      elenaId,
      marcusId,
      cleanup: () => {
        for (const detach of detachers) {
          detach();
        }
      },
    };
  }

  it('enforces exclusive Tier 0 per actor, physical whisper/reasoning isolation, and shared parent worldState across consecutive actors', async () => {
    const harness = await createMultiActorHarness((charId, turnIndex) => {
      if (charId === parseCharacterId('elena') && turnIndex === 1) {
        return {
          reasoning: 'ELENA_PRIVATE_THOUGHT: I hid the duplicate master key inside my sleeve.',
          text: '<speech char="elena">Whisper received — the key is hidden under the loose tile.</speech>',
        };
      }
      if (charId === parseCharacterId('elena') && turnIndex === 2) {
        return {
          reasoning: 'ELENA_PRIVATE_THOUGHT_2: Unlocking the door now without mentioning the code.',
          text: '<speech char="elena">I turn the brass handle and unbolt the door.</speech>',
          stateMerge: { doorUnlocked: true, coins: { $delta: -5 } },
        };
      }
      return {
        reasoning: 'MARCUS_PRIVATE_THOUGHT: Listening to the hinges creak.',
        text: '<speech char="marcus">I heard the bolt slide open. Let us proceed.</speech>',
      };
    });

    try {
      const signal = new AbortController().signal;

      // Turn 1: Whisper strictly to Elena.
      const turn1Res = await harness.coordinator.sendRoomTurn(
        {
          sessionId: harness.roomSessionId,
          prompt: 'WHISPER_SECRET_PASSCODE: Meet me at midnight by the bell.',
          visibility: { whisperTo: harness.elenaId },
        },
        signal,
      );

      expect(turn1Res.roomTurn).toBe(1);
      expect(turn1Res.entriesAdded).toHaveLength(2);
      expect(turn1Res.entriesAdded[0]?.visibility).toEqual({ whisperTo: harness.elenaId });
      expect(turn1Res.entriesAdded[1]?.visibility).toEqual({ whisperTo: harness.elenaId });
      expect(Object.keys(turn1Res.actorChildSessions)).toEqual([harness.elenaId]);

      const elenaIdTurn1 = turn1Res.actorChildSessions[harness.elenaId];
      expect(elenaIdTurn1).toBeDefined();
      const elenaTier0Turn1 =
        elenaIdTurn1 !== undefined
          ? JSON.stringify(harness.sessionsById.get(elenaIdTurn1)?.session.deriveMessages()[0])
          : '';

      // Turn 2: Public turn wakes Elena first (commits state change), then Marcus immediately sees it!
      const turn2Res = await harness.coordinator.sendRoomTurn(
        {
          sessionId: harness.roomSessionId,
          prompt: 'Let us open the heavy clocktower door together.',
        },
        signal,
      );

      expect(turn2Res.roomTurn).toBe(2);
      expect(turn2Res.entriesAdded.map((e) => e.speakerId)).toEqual([
        'player',
        harness.elenaId,
        harness.marcusId,
      ]);

      const elenaSessionId = turn2Res.actorChildSessions[harness.elenaId];
      const marcusSessionId = turn2Res.actorChildSessions[harness.marcusId];
      expect(elenaSessionId).toBeDefined();
      expect(marcusSessionId).toBeDefined();
      if (elenaSessionId === undefined || marcusSessionId === undefined) {
        throw new Error('Expected both actor child session IDs');
      }

      const elenaSession = harness.sessionsById.get(elenaSessionId)?.session;
      const marcusSession = harness.sessionsById.get(marcusSessionId)?.session;
      expect(elenaSession).toBeDefined();
      expect(marcusSession).toBeDefined();
      if (elenaSession === undefined || marcusSession === undefined) {
        throw new Error('Expected both actor sessions');
      }

      // 1. Verify exclusive Tier 0 per actor (node 0 contains ONLY world axioms + own persona) AND byte-identical stability across Turn 1 -> Turn 2!
      const elenaDerived = elenaSession.deriveMessages();
      const marcusDerived = marcusSession.deriveMessages();
      expect(JSON.stringify(elenaDerived[0])).toBe(elenaTier0Turn1);

      const elenaTier0 = extractTextContent(elenaDerived[0]?.content ?? []);
      const marcusTier0 = extractTextContent(marcusDerived[0]?.content ?? []);

      expect(elenaTier0).toContain('Gears turn strictly clockwise.');
      expect(elenaTier0).toContain('ELENA_EXCLUSIVE_PERSONA');
      expect(elenaTier0).not.toContain('MARCUS_EXCLUSIVE_PERSONA');

      expect(marcusTier0).toContain('Gears turn strictly clockwise.');
      expect(marcusTier0).toContain('MARCUS_EXCLUSIVE_PERSONA');
      expect(marcusTier0).not.toContain('ELENA_EXCLUSIVE_PERSONA');

      // 2. Verify PHYSICAL whisper and reasoning isolation in Marcus's derived messages and raw log!
      const marcusSerializedDerived = JSON.stringify(marcusDerived);
      expect(marcusSerializedDerived).not.toContain('WHISPER_SECRET_PASSCODE');
      expect(marcusSerializedDerived).not.toContain('loose tile');
      expect(marcusSerializedDerived).not.toContain('ELENA_PRIVATE_THOUGHT');
      // Marcus DID receive the public player message and Elena's public speech from Turn 2.
      expect(marcusSerializedDerived).toContain('Let us open the heavy clocktower door together.');
      expect(marcusSerializedDerived).toContain('I turn the brass handle and unbolt the door.');

      // 3. Verify shared parent room worldState updated by Elena is immediately visible to Marcus in Turn 2!
      const parentWorldState = harness.worldStateHandle.stateOf(harness.roomSession).worldState;
      expect(parentWorldState['doorUnlocked']).toBe(true);
      expect(parentWorldState['coins']).toBe(15);

      const marcusEphemeral = harness.observedEphemeralByActor.get(harness.marcusId)?.[0] ?? '';
      expect(marcusEphemeral).toContain('"doorUnlocked":true');
      expect(marcusEphemeral).toContain('"coins":15');
      // Secret field MUST remain scrubbed from actor ephemeral context!
      expect(marcusEphemeral).not.toContain('TOP-SECRET-7741');

      // 4. Verify room projection recorded checkpoints and player sees full transcript including own whisper.
      const roomState = harness.roomHandle.stateOf(harness.roomSession);
      expect(roomState.roomTurn).toBe(2);
      expect(roomState.transcript).toHaveLength(5);
      expect(roomState.actorCheckpointSeqs[harness.elenaId]).toBeGreaterThan(0);
      expect(roomState.actorCheckpointSeqs[harness.marcusId]).toBeGreaterThan(0);

      // Pure helpers check
      expect(filterTranscriptForActor(roomState.transcript, harness.marcusId, 0)).toHaveLength(3);
      expect(formatRoomTranscriptXml(2, [])).toContain('<room_transcript room_turn="2">');
      const roomLock = harness.ctx.virtualismPrompts.scenarioStateOf(harness.roomSession);
      expect(roomLock).not.toBeNull();
      if (roomLock === null) {
        throw new Error('Expected parent room scenario lock');
      }
      expect(
        buildSingleActorScenarioLock({
          parentLock: roomLock,
          parentRoomSessionId: harness.roomSessionId,
          character: makeCharacter(harness.elenaId, 'Elena', 'Test'),
          prompts: harness.ctx.virtualismPrompts,
        }).roomParentSessionId,
      ).toBe(harness.roomSessionId);
    } finally {
      harness.cleanup();
    }
  });

  it('serializes concurrent room turns through a single-owner per-room async queue without interleaving', async () => {
    const executionOrder: string[] = [];
    const gate = Promise.withResolvers<void>();

    const harness = await createMultiActorHarness(
      (charId, turnIndex) => {
        if (charId === parseCharacterId('elena') && turnIndex === 1) {
          return {
            text: '<speech char="elena">Turn 1 reply</speech>',
            beforeReply: async () => {
              executionOrder.push('turn1:elena:start');
              await gate.promise;
              executionOrder.push('turn1:elena:end');
            },
          };
        }
        return {
          text: `<speech char="${charId}">Turn ${turnIndex} reply</speech>`,
          beforeReply: async () => {
            executionOrder.push(`turn${turnIndex}:${charId}`);
          },
        };
      },
      { maxActorsPerPlayerTurn: 1 },
    );

    try {
      const signal = new AbortController().signal;

      const p1 = harness.coordinator.sendRoomTurn(
        {
          sessionId: harness.roomSessionId,
          prompt: '@elena First turn',
        },
        signal,
      );
      const p2 = harness.coordinator.sendRoomTurn(
        {
          sessionId: harness.roomSessionId,
          prompt: '@elena Second turn',
        },
        signal,
      );

      // Yield microtasks so p1 reaches the barrier while p2 is queued behind it.
      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(executionOrder).toEqual(['turn1:elena:start']);

      gate.resolve();
      const [res1, res2] = await Promise.all([p1, p2]);

      expect(res1.roomTurn).toBe(1);
      expect(res2.roomTurn).toBe(2);
      expect(executionOrder).toEqual(['turn1:elena:start', 'turn1:elena:end', 'turn2:elena']);

      const roomState = harness.roomHandle.stateOf(harness.roomSession);
      expect(roomState.transcript.map((e) => e.roomSeq)).toEqual([1, 2, 3, 4]);
    } finally {
      harness.cleanup();
    }
  });

  it('preserves Phase 5 layer capabilities, activeToolNames, hasStateTracking, and actor-filtered triggersSnapshot in buildSingleActorScenarioLock', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();

    try {
      const elenaId = parseCharacterId('elena');
      const marcusId = parseCharacterId('marcus');
      const roomLayer: PromptLayerDef = {
        id: parseLayerId('council-layer'),
        version: '1.0.0',
        title: 'Council Layer',
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.multiActor]: { maxActorsPerTurn: 2 },
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: {
                id: elenaId,
                name: 'Elena Vance',
                presentation: { avatar: AVATAR_URI },
              },
              [marcusId]: {
                id: marcusId,
                name: 'Marcus Vale',
                presentation: { avatar: AVATAR_URI },
              },
            },
          },
        },
        sections: {
          'world:shared': { order: 100, content: 'Shared council chamber.' },
          'persona:elena': { order: 300, actor: elenaId, content: 'Elena-only persona.' },
          'persona:marcus': { order: 301, actor: marcusId, content: 'Marcus-only persona.' },
        },
        triggers: {
          'trig:shared': { order: 10, cue: 'chamber', content: 'Shared lore.', channel: 'lore' },
          'trig:elena': {
            order: 20,
            actor: elenaId,
            cue: 'watch',
            content: 'Elena private memory.',
            channel: 'lore',
          },
          'trig:marcus': {
            order: 30,
            actor: marcusId,
            cue: 'seal',
            content: 'Marcus private memory.',
            channel: 'lore',
          },
        },
      };

      const folded = foldLayerStack([roomLayer]);
      const parentCompiled = ctx.virtualismPrompts.compileLayerStackLock({
        folded,
        primaryScenarioId: parseScenarioId('council-layer'),
      });
      expect(parentCompiled.ok).toBe(true);
      if (!parentCompiled.ok) return;

      const elenaChar = parentCompiled.payload.characterSnapshots[elenaId];
      expect(elenaChar).toBeDefined();
      if (elenaChar === undefined) return;

      const childLock = buildSingleActorScenarioLock({
        parentLock: parentCompiled.payload,
        parentRoomSessionId: SessionId('room-layer-parent'),
        character: elenaChar,
        foldedLayer: folded,
        prompts: ctx.virtualismPrompts,
      });

      expect(childLock.compiledTier0).toContain('Shared council chamber.');
      expect(childLock.compiledTier0).toContain('Elena-only persona.');
      expect(childLock.compiledTier0).not.toContain('Marcus-only persona.');
      expect(childLock.compiledTier0).not.toContain('<narrative_protocol>');
      expect(childLock.triggersSnapshot?.map((t) => t.id)).toEqual(['trig:shared', 'trig:elena']);
      expect(childLock.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor]).toEqual({
        maxActorsPerTurn: 2,
      });
      expect(childLock.hasStateTracking).toBe(false);
      expect(childLock.activeToolNames).toEqual([]);
      expect(childLock.layerOrder).toEqual([parseLayerId('council-layer')]);
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it('installs model selection on cold-resumed parent room agents and propagates selected model + reasoningEffort to child actors', async () => {
    const harness = await createMultiActorHarness(() => ({
      text: '<speech char="elena">Ready on the resumed route.</speech>',
    }));

    try {
      // Simulate cold resume: evict live parent room agent after persisting a durable `model/selection` event.
      harness.agentsById.delete(harness.roomSessionId);
      harness.roomSession.append('model/selection', {
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: ReasoningEffortId('high'),
      });

      const res = await harness.coordinator.sendRoomTurn(
        {
          sessionId: harness.roomSessionId,
          prompt: '@elena Check the tower pendulum.',
        },
        new AbortController().signal,
      );

      expect(res.roomTurn).toBe(1);
      const parentResume = harness.resumeCalls.find(
        (entry) => entry.resumeSessionId === harness.roomSessionId,
      );
      expect(parentResume).toEqual({
        resumeSessionId: harness.roomSessionId,
        hasSetup: true,
        setupInstalledListener: true,
      });
      expect(harness.observedActivationOptions[0]).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
      });
    } finally {
      harness.cleanup();
    }
  });
});
