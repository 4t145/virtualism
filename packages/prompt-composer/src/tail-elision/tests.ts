import { Context } from '@deepseek-ai/cordis';
import { type Agent, agentEvents, assembleContextFor } from '@deepseek-ai/dsh-agent';
import {
  createAssistantMessage,
  createMessage,
  createUserMessage,
  type LlmCallConfig,
} from '@deepseek-ai/dsh-llm';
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
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  type ScenarioLockPayload,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import VirtualismPromptsService, {
  compileLayerStackLock,
  createElisionSystemMessage,
  createEphemeralTailMessage,
  elideTrackedEphemeralTailsInOpenStep,
  virtualismLoreProjection,
  virtualismScenarioProjection,
  virtualismTailTrackerProjection,
} from '../index.ts';

/**
 * Minimal in-memory `SessionData` shim satisfying `Session.fromData()` for isolated
 * real `Session` + `SessionProjectionRegistry` + `SystemPrompt` integration tests.
 */
function createInMemorySession(id: SessionId): Session {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    isSeeded: false,
  });
  const log: SessionEvent[] = [];
  const stateCache = new Map<object, { seq: number; value: unknown }>();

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
      let entry = stateCache.get(def);
      if (entry === undefined) {
        entry = { seq: 0, value: def.init(header, SessionLogOffset(0)) };
        stateCache.set(def, entry);
      }
      let current = entry.value as S;
      while (entry.seq < log.length) {
        const evt = log[entry.seq];
        if (evt !== undefined) {
          current = def.apply(current, evt);
        }
        entry.seq += 1;
      }
      entry.value = current;
      return current;
    },
    async fork(): Promise<never> {
      throw new Error('fork not supported in bare in-memory shim');
    },
  };

  const writableData = {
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
      // No-op in memory
    },
    async close(): Promise<void> {
      // No-op in memory
    },
    readonlyView() {
      return readonlyView;
    },
  };

  return Session.fromData(writableData, { mode: 'create' });
}

function makeSampleLockPayload(): ScenarioLockPayload {
  const avatar = parseCasAssetUri(
    'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  );
  const elenaId = parseCharacterId('elena');
  const layer: PromptLayerDef = {
    id: parseLayerId('case-1'),
    version: '1.0.0',
    title: 'Case 1',
    sections: {
      'world:law-1': { order: 1, content: 'Gears never sleep.' },
      'persona:elena': { order: 300, actor: elenaId, content: 'Investigator.' },
    },
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      [BUILTIN_CAPABILITY_IDS.cast]: {
        actors: {
          [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
        },
      },
    },
  };
  const compiled = compileLayerStackLock({
    folded: foldLayerStack([layer]),
    primaryScenarioId: parseScenarioId('case-1'),
  });
  if (!compiled.ok) {
    throw new Error(compiled.error.message);
  }
  return compiled.payload;
}

describe('tail-elision and KV prefix stability', () => {
  it('elides prior ephemeral tails without triggering dsh-system-prompt needsRebuild and keeps derived prefix byte-identical', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx
      .plugin(SystemPrompt, {
        includeHarnessIdentity: false,
        includeRuntimeContext: false,
      })
      .await();
    await ctx.plugin(VirtualismPromptsService).await();

    const session = createInMemorySession(SessionId('sess-kv-1'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      const lockPayload = makeSampleLockPayload();
      const lockSeq = appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, lockPayload);
      expect(lockSeq).toBe(0);
      expect(ctx.virtualismPrompts.scenarioStateOf(session)?.compiledTier0).toBe(
        lockPayload.compiledTier0,
      );

      // Register Tier 0 complete section matching production agent/created behavior
      ctx.systemPrompt.section({
        name: 'virtualism:tier0',
        order: 0,
        complete: true,
        interpolate: false,
        text: () => ctx.virtualismPrompts.scenarioStateOf(session)?.compiledTier0 ?? '',
      });

      // Turn 1, Step 1: admit Tier 0 system node (node 0), player message, and ephemeral tail
      session.append('turn/start', { turn: 1 });
      session.append('step/start', { turn: 1, step: 1 });

      const assembly1 = await ctx.systemPrompt.assemble({ session });
      const updates1 = assembly1.systemUpdates(false);
      expect(updates1.length).toBe(1);
      for (const update of updates1) {
        session.append(
          'system/message',
          { turn: 1, step: 1, message: update.message },
          update.intent,
        );
      }

      const user1 = createUserMessage({
        content: [{ type: 'text', text: 'I open the brass door.' }],
        source: { kind: 'user' },
      });
      session.append('user/message', user1, { surfaceOp: 'append' });

      const tail1 = createEphemeralTailMessage(
        1,
        '<ephemeral_context turn="1">\n  <current_state>{"hp":20}</current_state>\n</ephemeral_context>',
      );
      const tail1Event = session.append('user/message', tail1, { surfaceOp: 'append' });

      // Assistant responds in Turn 1
      const assistant1 = createAssistantMessage({
        content: [{ type: 'text', text: '<narration>The door groans open.</narration>' }],
        source: { provider: 'mock', model: 'mock-1' },
      });
      session.append(
        'assistant/message',
        { turn: 1, step: 1, message: assistant1, stream: [] },
        { surfaceOp: 'append' },
      );

      // Guard 1: elide Turn 1 tail inside open Step 1 before closing Turn 1
      const trackerBeforeElide = ctx.virtualismPrompts.tailTrackerStateOf(session);
      expect(trackerBeforeElide.openTurn).toBe(1);
      expect(trackerBeforeElide.openStep).toBe(1);
      expect(trackerBeforeElide.activeTails).toEqual([{ seq: tail1Event.seq, turn: 1 }]);

      const elidedSeqs = ctx.virtualismPrompts.elideEphemeralTailsInOpenStep(session, {
        beforeTurnExclusive: 2,
      });
      expect(elidedSeqs.length).toBe(1);
      expect(ctx.virtualismPrompts.tailTrackerStateOf(session).activeTails).toEqual([]);

      session.append('step/end', { turn: 1, step: 1 });
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

      const derivedAfterTurn1 = session.deriveMessages();
      // Ephemeral tail 1 is completely absent from derived messages!
      expect(derivedAfterTurn1.map((m) => m.role)).toEqual(['system', 'user', 'assistant']);
      const prefixBytesTurn1 = JSON.stringify(derivedAfterTurn1);

      // Verify dsh-system-prompt did NOT mark needsRebuild = true after empty system/message replacement!
      const assembly2 = await ctx.systemPrompt.assemble({ session });
      const updates2 = assembly2.systemUpdates(false);
      expect(updates2).toEqual([]);

      // Turn 2, Step 1: append User 2 + Tail 2; verify prefix [0..2] is byte-for-byte identical!
      session.append('turn/start', { turn: 2 });
      session.append('step/start', { turn: 2, step: 1 });
      session.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'I step inside.' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      const tail2 = createEphemeralTailMessage(
        2,
        '<ephemeral_context turn="2">\n  <current_state>{"hp":19}</current_state>\n</ephemeral_context>',
      );
      session.append('user/message', tail2, { surfaceOp: 'append' });

      const derivedTurn2 = session.deriveMessages();
      expect(derivedTurn2.map((m) => m.role)).toEqual([
        'system',
        'user',
        'assistant',
        'user',
        'user',
      ]);
      expect(JSON.stringify(derivedTurn2.slice(0, 3))).toBe(prefixBytesTurn1);

      // Simulate Turn 2 closing WITHOUT Guard 1 (e.g., pure narrative turn or cancel),
      // then verify Guard 2 elides Turn 2's lingering tail at Turn 3 Step 1!
      session.append(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage({
            content: [{ type: 'text', text: '<narration>Dust swirls.</narration>' }],
            source: { provider: 'mock', model: 'mock-1' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      session.append('step/end', { turn: 2, step: 1 });
      session.append('turn/end', { turn: 2, reason: { kind: 'completed' } });

      session.append('turn/start', { turn: 3 });
      session.append('step/start', { turn: 3, step: 1 });
      const trackerAtTurn3 = ctx.virtualismPrompts.tailTrackerStateOf(session);
      expect(trackerAtTurn3.activeTails.length).toBe(1);

      elideTrackedEphemeralTailsInOpenStep(session, trackerAtTurn3.activeTails, {
        beforeTurnExclusive: 3,
        openTurn: 3,
        openStep: 1,
      });
      expect(ctx.virtualismPrompts.tailTrackerStateOf(session).activeTails).toEqual([]);

      // Still zero Tier 0 rebuild after Guard 2!
      const assembly3 = await ctx.systemPrompt.assemble({ session });
      expect(assembly3.systemUpdates(false)).toEqual([]);

      // Verify empty system message derives to null
      const elisionMsg = createElisionSystemMessage();
      expect(elisionMsg.content).toEqual([]);
      expect(elisionMsg.source).toEqual({ kind: 'system-prompt', sections: [] });
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('preserves exact Object.is references on irrelevant events across all three projections', () => {
    const header: SessionHeader = {
      version: SESSION_FORMAT_VERSION,
      id: SessionId('sess-ref-1'),
      createdAt: 0,
      isSeeded: false,
    };
    const s0 = virtualismScenarioProjection.init(header, SessionLogOffset(0));
    const l0 = virtualismLoreProjection.init(header, SessionLogOffset(0));
    const t0 = virtualismTailTrackerProjection.init(header, SessionLogOffset(0));

    const irrelevantEvent: SessionEvent = {
      type: 'turn/start',
      seq: SessionSeq(0),
      time: 100,
      data: { turn: 1 },
    };

    expect(Object.is(virtualismScenarioProjection.apply(s0, irrelevantEvent), s0)).toBe(true);
    expect(Object.is(virtualismLoreProjection.apply(l0, irrelevantEvent), l0)).toBe(true);
    expect(Object.is(virtualismTailTrackerProjection.apply(t0, irrelevantEvent), t0)).toBe(true);

    // Ordinary system/message append does not alter tail tracker state reference
    const ordinarySysAppend: SessionEvent = {
      type: 'system/message',
      seq: SessionSeq(1),
      time: 101,
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        message: createMessage({
          role: 'system',
          content: [{ type: 'text', text: 'Tier 0' }],
          source: {
            kind: 'system-prompt',
            sections: [{ name: 'virtualism:tier0', state: 'active', order: 0, contentIndex: 0 }],
          },
        }),
      },
    };
    expect(Object.is(virtualismTailTrackerProjection.apply(t0, ordinarySysAppend), t0)).toBe(true);
  });

  it('pre-binds pending child ScenarioLockPayload cleanly via registerPendingChildScenarioLock', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();

    const childId = SessionId('child-actor-elena');
    const lockPayload = makeSampleLockPayload();
    const disposePending = ctx.virtualismPrompts.registerPendingChildScenarioLock(
      childId,
      lockPayload,
    );

    const childSession = createInMemorySession(childId);
    const detach = ctx.sessions.enter(childSession);
    ctx.sessions.announce(childSession);

    try {
      expect(ctx.virtualismPrompts.consumePendingChildScenarioLock(childSession)).toBe(true);
      // Second call is a no-op because it was consumed
      expect(ctx.virtualismPrompts.consumePendingChildScenarioLock(childSession)).toBe(false);
      expect(ctx.virtualismPrompts.scenarioStateOf(childSession)?.scenarioId).toBe(
        lockPayload.scenarioId,
      );
      disposePending();
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('wires agent/created, agent/pre-step (step 1 only + roomParentSessionId), and agent/request Guard 2 end-to-end', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx
      .plugin(SystemPrompt, {
        includeHarnessIdentity: false,
        includeRuntimeContext: false,
      })
      .await();
    await ctx.plugin(VirtualismPromptsService).await();

    const parentRoomId = SessionId('room-parent-e2e');
    const parentRoomSession = createInMemorySession(parentRoomId);
    const detachParent = ctx.sessions.enter(parentRoomSession);
    ctx.sessions.announce(parentRoomSession);

    const childActorId = SessionId('actor-child-e2e');
    const childSession = createInMemorySession(childActorId);
    const detachChild = ctx.sessions.enter(childSession);
    ctx.sessions.announce(childSession);

    try {
      // Populate authoritative state on parent room session (including secret field)
      const avatar = parseCasAssetUri(
        'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      );
      const elenaId = parseCharacterId('elena');
      const multiLayer: PromptLayerDef = {
        id: parseLayerId('multi-case'),
        version: '1.0.0',
        title: 'Multi Case',
        sections: {
          'world:law-1': { order: 1, content: 'Shared gears.' },
          'persona:elena': { order: 300, actor: elenaId, content: 'Investigator.' },
        },
        triggers: {
          'brass-lantern-lore': {
            order: 1,
            content: 'The brass lantern reveals hidden runes.',
            anchors: ['lantern'],
            channel: 'lore',
          },
        },
        state: {
          fieldsPatch: {
            roomTemp: { kind: 'integer' },
            secretPlot: { kind: 'string', visibility: 'secret' },
          },
          initialStateMerge: { roomTemp: 12, secretPlot: 'classified' },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.multiActor]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
            },
          },
        },
      };
      const compiled = compileLayerStackLock({
        folded: foldLayerStack([multiLayer]),
        primaryScenarioId: parseScenarioId('multi-case'),
        actorFilter: elenaId,
        roomParentSessionId: parentRoomId,
      });
      if (!compiled.ok) {
        throw new Error(compiled.error.message);
      }

      // Stage child lock for agent/created consumption and update parent room state
      ctx.virtualismPrompts.registerPendingChildScenarioLock(childActorId, compiled.payload);
      appendPluginRecord(parentRoomSession, PLUGIN_RECORD_TYPES.turnEffects, {
        turn: 1,
        step: 1,
        worldState: { roomTemp: 99, secretPlot: 'classified' },
        a2uiSurfaces: {},
        pendingSummaries: ['Player turned up the boiler.'],
      });

      const fakeAgent: Agent = {
        id: childActorId,
        options: {},
        session: childSession,
        model: {
          current: () => undefined,
          select: () => {
            // no-op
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
        status: 'running',
        ctx,
        cancel: () => {
          // no-op
        },
        whenIdle: async () => {
          // no-op
        },
        runMaintenance: async (task) => task(new AbortController().signal),
        send: () => {
          // no-op
        },
        followup: () => {
          // no-op
        },
        steer: () => {
          // no-op
        },
        inject: () => {
          // no-op
        },
      };

      const dispatch = agentEvents(ctx, fakeAgent);
      await dispatch.serial('agent/created', { source: 'startup' });

      // Pending child lock was committed at seq 0
      expect(ctx.virtualismPrompts.scenarioStateOf(childSession)?.roomParentSessionId).toBe(
        parentRoomId,
      );

      const signal = new AbortController().signal;
      const modelSelection = { provider: 'mock', model: 'mock-1' };

      // Turn 1, Step 1: pre-step injects lore-tick + ephemeral tail AFTER player message
      childSession.append('turn/start', { turn: 1 });
      const user1 = createUserMessage({
        content: [{ type: 'text', text: 'I raise the lantern.' }],
        source: { kind: 'user' },
      });
      const decisionStep1 = await dispatch.waterfall(
        'agent/pre-step',
        { messages: [user1], turn: 1, step: 1, signal, modelSelection },
        async () => ({ kind: 'enter', messages: [user1] }),
      );
      expect(decisionStep1.kind).toBe('enter');
      if (decisionStep1.kind !== 'enter') return;

      expect(decisionStep1.messages.length).toBe(2);
      expect(decisionStep1.messages[0]).toBe(user1);
      expect(decisionStep1.messages[1]?.source).toEqual({
        kind: 'virtualism:ephemeral-tail',
        turn: 1,
      });
      const tailText =
        decisionStep1.messages[1]?.content[0]?.type === 'text'
          ? decisionStep1.messages[1].content[0].text
          : '';
      expect(tailText).toContain('id="brass-lantern-lore"');
      expect(tailText).toContain('Player turned up the boiler.');
      // Reads parent room's authoritative roomTemp=99 while stripping secretPlot!
      expect(tailText).toContain('{"roomTemp":99}');
      expect(tailText).not.toContain('classified');

      // Simulate agent-loop Step 1 writing system(0), user(1), tail(1), assistant(1)
      childSession.append('step/start', { turn: 1, step: 1 });
      const seedConfig: LlmCallConfig = { provider: 'mock', model: 'mock-1' };
      await dispatch.waterfall(
        'agent/request',
        { turn: 1, step: 1, signal },
        async () => seedConfig,
      );

      const asm1 = await ctx.systemPrompt.assemble(assembleContextFor(fakeAgent, signal));
      for (const upd of asm1.systemUpdates(false)) {
        childSession.append(
          'system/message',
          { turn: 1, step: 1, message: upd.message },
          upd.intent,
        );
      }
      for (const msg of decisionStep1.messages) {
        childSession.append('user/message', msg, { surfaceOp: 'append' });
      }

      // Step 2 of same turn must NOT inject a second ephemeral tail!
      const decisionStep2 = await dispatch.waterfall(
        'agent/pre-step',
        { messages: [], turn: 1, step: 2, signal, modelSelection },
        async () => ({ kind: 'enter', messages: [] }),
      );
      expect(decisionStep2.kind).toBe('enter');
      if (decisionStep2.kind === 'enter') {
        expect(decisionStep2.messages).toEqual([]);
      }

      childSession.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [{ type: 'text', text: '<narration>Runes shimmer.</narration>' }],
            source: { provider: 'mock', model: 'mock-1' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      childSession.append('step/end', { turn: 1, step: 1 });
      childSession.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

      // Turn 2, Step 1: Guard 2 in agent/request automatically elides Turn 1's lingering tail!
      expect(ctx.virtualismPrompts.tailTrackerStateOf(childSession).activeTails.length).toBe(1);
      childSession.append('turn/start', { turn: 2 });
      childSession.append('step/start', { turn: 2, step: 1 });
      await dispatch.waterfall(
        'agent/request',
        { turn: 2, step: 1, signal },
        async () => seedConfig,
      );

      expect(ctx.virtualismPrompts.tailTrackerStateOf(childSession).activeTails).toEqual([]);
      const asm2 = await ctx.systemPrompt.assemble(assembleContextFor(fakeAgent, signal));
      expect(asm2.systemUpdates(false)).toEqual([]);
    } finally {
      detachChild();
      detachParent();
      await ctx.fiber.dispose();
    }
  });
});
