import { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { createAssistantMessage, createUserMessage, type ToolCallId } from '@deepseek-ai/dsh-llm';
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
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import VirtualismPromptsService, { createEphemeralTailMessage } from '@virtualism/prompt-composer';
import { PLUGIN_RECORD_TYPES, parseScenarioId, type StateContractDef } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { VirtualismMechanicsRegistry } from '../mechanics.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';
import {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
  RENDER_A2UI_TOOL_NAME,
  RESOLVE_MECHANIC_TOOL_NAME,
} from '../tools.ts';

function makeInMemorySession(id: SessionId): Session {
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
    async readEvents(): Promise<readonly SessionEvent[]> {
      return Object.freeze([...log]);
    },
    eventAt(seq: SessionSeq): SessionEvent | undefined {
      return log[seq];
    },
    snapshotEvents(): readonly SessionEvent[] {
      return Object.freeze([...log]);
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
  return Session.fromData(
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
}

function makeFakeToolRunContext(
  ctx: Context,
  session: Session,
  callId: string,
  name: string,
  args: unknown,
): { readonly exec: ToolRunContext; readonly wasConcluded: () => boolean } {
  let concluded = false;
  const fakeAgent: Agent = {
    id: session.id,
    options: {},
    session,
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

  const typedCallId = callId as ToolCallId;
  const token = Symbol('tool-token') as ToolRunContext['token'];
  const exec: ToolRunContext = {
    callId: typedCallId,
    rootCallId: typedCallId,
    token,
    name,
    arguments: args,
    agent: fakeAgent,
    signal: new AbortController().signal,
    deferContext: () => {
      // no-op
    },
    concludeTurn: () => {
      concluded = true;
    },
  };

  return { exec, wasConcluded: () => concluded };
}

describe('commit_turn_effects and resolve_mechanic tools', () => {
  it('concludes turn and runs Guard 1 tail elision when visible prose is present, blocking secret writes', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const session = makeInMemorySession(SessionId('sess-tool-1'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      const contract: StateContractDef = {
        fields: {
          hp: { kind: 'integer', min: 0, max: 20 },
          secretKey: { kind: 'string', visibility: 'secret' },
        },
        initialState: { hp: 15, secretKey: 'do-not-touch' },
      };

      appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('case-1'),
        compiledTier0: 'Tier 0',
        characterSnapshots: {},
        mergedStateContract: contract,
        initialWorldState: { hp: 15, secretKey: 'do-not-touch' },
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      session.append('turn/start', { turn: 1 });
      session.append('step/start', { turn: 1, step: 1 });
      session.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'Heal me' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      session.append(
        'user/message',
        createEphemeralTailMessage(
          1,
          '<ephemeral_context turn="1"><current_state>{}</current_state></ephemeral_context>',
        ),
        { surfaceOp: 'append' },
      );
      session.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'text', text: '<narration>Warm light restores your strength.</narration>' },
              {
                type: 'tool-call',
                id: 'tc-1' as ToolCallId,
                name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                arguments: '{}',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      expect(ctx.virtualismPrompts.tailTrackerStateOf(session).activeTails.length).toBe(1);

      const stateArgs = {
        stateMerge: { hp: { $delta: 10 }, secretKey: 'hacked' },
      };
      const { exec, wasConcluded } = makeFakeToolRunContext(
        ctx,
        session,
        'tc-1',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        stateArgs,
      );
      const result = await tools.commitTurnEffectsTool.execute(stateArgs, exec);

      expect(wasConcluded()).toBe(true);
      expect(result).toMatchObject({ ok: true });
      // Guard 1 elided the current turn's tail immediately
      expect(ctx.virtualismPrompts.tailTrackerStateOf(session).activeTails).toEqual([]);

      // Secret write rejected, hp clamped to 20; renderA2UITool stores A2UI surface independently!
      const a2uiArgs = {
        a2ui: [
          { type: 'createSurface', surfaceId: 'hud-1', slot: 'hud' },
          {
            type: 'updateComponents',
            surfaceId: 'hud-1',
            rootId: 'root',
            components: [{ id: 'root', component: 'Card' }],
          },
        ],
      };
      const a2uiRun = makeFakeToolRunContext(ctx, session, 'tc-2', RENDER_A2UI_TOOL_NAME, a2uiArgs);
      await tools.renderA2UITool.execute(a2uiArgs, a2uiRun.exec);

      const ws = worldStateHandle.stateOf(session);
      expect(ws.worldState).toEqual({ hp: 20, secretKey: 'do-not-touch' });
      expect(Object.keys(ws.a2uiSurfaces)).toEqual(['hud-1']);
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('does NOT conclude turn when sibling resolve_mechanic tool call is present in same assistant message', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const session = makeInMemorySession(SessionId('sess-tool-2'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      session.append('turn/start', { turn: 1 });
      session.append('step/start', { turn: 1, step: 1 });
      session.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'Search' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      session.append(
        'user/message',
        createEphemeralTailMessage(
          1,
          '<ephemeral_context turn="1"><current_state>{}</current_state></ephemeral_context>',
        ),
        { surfaceOp: 'append' },
      );
      session.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'text', text: '<narration>Checking...</narration>' },
              {
                type: 'tool-call',
                id: 'tc-mech' as ToolCallId,
                name: RESOLVE_MECHANIC_TOOL_NAME,
                arguments: '{}',
              },
              {
                type: 'tool-call',
                id: 'tc-commit' as ToolCallId,
                name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                arguments: '{}',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      // Run resolve_mechanic (callIndex 0)
      const mechArgs = { mechanicId: 'dice_check', params: { sides: 20, count: 1, dc: 12 } };
      const mechRun = makeFakeToolRunContext(
        ctx,
        session,
        'tc-mech',
        RESOLVE_MECHANIC_TOOL_NAME,
        mechArgs,
      );
      const mechResult = await tools.resolveMechanicTool.execute(mechArgs, mechRun.exec);
      expect(mechResult).toMatchObject({ mechanicId: 'dice_check', ok: true });

      // Run commit_turn_effects in same step: must NOT concludeTurn and must keep tail for step 2
      const commitArgs = { stateMerge: { searched: true } };
      const commitRun = makeFakeToolRunContext(
        ctx,
        session,
        'tc-commit',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        commitArgs,
      );
      await tools.commitTurnEffectsTool.execute(commitArgs, commitRun.exec);
      expect(commitRun.wasConcluded()).toBe(false);
      expect(ctx.virtualismPrompts.tailTrackerStateOf(session).activeTails.length).toBe(1);
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('triggers awaitingNarrative once on empty-prose commit (ignoring reasoning blocks) and force-concludes on retry cap', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const session = makeInMemorySession(SessionId('sess-tool-3'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      session.append('turn/start', { turn: 1 });
      session.append('step/start', { turn: 1, step: 1 });
      session.append(
        'user/message',
        createUserMessage({ content: [{ type: 'text', text: 'Act' }], source: { kind: 'user' } }),
        { surfaceOp: 'append' },
      );
      session.append(
        'user/message',
        createEphemeralTailMessage(
          1,
          '<ephemeral_context turn="1"><current_state>{}</current_state></ephemeral_context>',
        ),
        { surfaceOp: 'append' },
      );
      // Reasoning block ONLY (no visible TextBlock!) + commit_turn_effects
      session.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'reasoning', text: 'Let me update HP first...' },
              {
                type: 'tool-call',
                id: 'tc-1' as ToolCallId,
                name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                arguments: '{}',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      // Step 1: first empty-prose commit -> awaitingNarrative: true + updatedKeys + instruction, NOT concluded, state preserved
      const run1 = makeFakeToolRunContext(ctx, session, 'tc-1', COMMIT_TURN_EFFECTS_TOOL_NAME, {
        stateMerge: { gold: 10 },
      });
      const res1 = await tools.commitTurnEffectsTool.execute(
        { stateMerge: { gold: 10 } },
        run1.exec,
      );
      expect(run1.wasConcluded()).toBe(false);
      expect(res1).toEqual({
        ok: true,
        updatedKeys: ['gold'],
        awaitingNarrative: true,
        instruction:
          'Live UI & public world state updated synchronously. Now write your narrative reply for this turn (do NOT call commit_turn_effects again unless another state change occurs).',
      });
      expect(worldStateHandle.stateOf(session).worldState).toEqual({ gold: 10 });

      // Step 2: model STILL omits visible text and calls commit_turn_effects again -> cap reached -> concludeTurn + Guard 1!
      session.append('step/end', { turn: 1, step: 1 });
      session.append('step/start', { turn: 1, step: 2 });
      session.append(
        'assistant/message',
        {
          turn: 1,
          step: 2,
          message: createAssistantMessage({
            content: [
              {
                type: 'tool-call',
                id: 'tc-2' as ToolCallId,
                name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                arguments: '{}',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      const run2 = makeFakeToolRunContext(ctx, session, 'tc-2', COMMIT_TURN_EFFECTS_TOOL_NAME, {
        stateMerge: { gold: { $delta: 5 } },
      });
      const res2 = await tools.commitTurnEffectsTool.execute(
        { stateMerge: { gold: { $delta: 5 } } },
        run2.exec,
      );
      expect(run2.wasConcluded()).toBe(true);
      expect(res2).toEqual({ ok: true });
      expect(worldStateHandle.stateOf(session).worldState).toEqual({ gold: 15 });
      expect(ctx.virtualismPrompts.tailTrackerStateOf(session).activeTails).toEqual([]);
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('routes multi-agent child commit_turn_effects state merges to roomParentSessionId while eliding child tail', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const parentSession = makeInMemorySession(SessionId('room-parent-tool'));
    const childSession = makeInMemorySession(SessionId('actor-child-tool'));
    const detachParent = ctx.sessions.enter(parentSession);
    ctx.sessions.announce(parentSession);
    const detachChild = ctx.sessions.enter(childSession);
    ctx.sessions.announce(childSession);

    try {
      appendPluginRecord(parentSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('room-1'),
        compiledTier0: 'Room Tier 0',
        characterSnapshots: {},
        initialWorldState: { doorUnlocked: false },
        mode: 'multi-agent',
        tailPlacement: 'after-user',
      });
      appendPluginRecord(childSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('room-1'),
        compiledTier0: 'Child Tier 0',
        characterSnapshots: {},
        initialWorldState: { doorUnlocked: false },
        roomParentSessionId: parentSession.id,
        mode: 'multi-agent',
        tailPlacement: 'after-user',
      });

      childSession.append('turn/start', { turn: 1 });
      childSession.append('step/start', { turn: 1, step: 1 });
      childSession.append(
        'user/message',
        createEphemeralTailMessage(
          1,
          '<ephemeral_context turn="1"><current_state>{}</current_state></ephemeral_context>',
        ),
        { surfaceOp: 'append' },
      );
      childSession.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'text', text: '<speech char="elena">I unlocked it.</speech>' },
              {
                type: 'tool-call',
                id: 'tc-room' as ToolCallId,
                name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                arguments: '{}',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      const args = { stateMerge: { doorUnlocked: true } };
      const run = makeFakeToolRunContext(
        ctx,
        childSession,
        'tc-room',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        args,
      );
      await tools.commitTurnEffectsTool.execute(args, run.exec);

      expect(run.wasConcluded()).toBe(true);
      // Authoritative state updated on parent room session
      expect(worldStateHandle.stateOf(parentSession).worldState).toEqual({ doorUnlocked: true });
      // Child actor's own ephemeral tail was elided
      expect(ctx.virtualismPrompts.tailTrackerStateOf(childSession).activeTails).toEqual([]);
    } finally {
      detachChild();
      detachParent();
      await ctx.fiber.dispose();
    }
  });

  it('enforces all-or-nothing A2UI tool schema exposure per session and auto-anchors inline surfaces to openTurn', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const plainSession = makeInMemorySession(SessionId('sess-no-a2ui'));
    const richSession = makeInMemorySession(SessionId('sess-with-a2ui'));
    const detachPlain = ctx.sessions.enter(plainSession);
    ctx.sessions.announce(plainSession);
    const detachRich = ctx.sessions.enter(richSession);
    ctx.sessions.announce(richSession);

    try {
      appendPluginRecord(plainSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('plain-case'),
        compiledTier0: 'Plain Tier 0',
        characterSnapshots: {},
        initialWorldState: {},
        mode: 'dm',
        tailPlacement: 'after-user',
      });
      appendPluginRecord(richSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('rich-case'),
        compiledTier0: 'Rich Tier 0\n<a2ui_catalog></a2ui_catalog>',
        characterSnapshots: {},
        initialWorldState: {},
        enableGenerativeA2UI: true,
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      const plainRun = makeFakeToolRunContext(
        ctx,
        plainSession,
        'tc-plain',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        {},
      );
      const richRun = makeFakeToolRunContext(
        ctx,
        richSession,
        'tc-rich',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        {},
      );

      const plainCommitTool = tools.toolRegistry.get(
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        plainRun.exec.agent,
      );
      const plainRenderTool = tools.toolRegistry.get(RENDER_A2UI_TOOL_NAME, plainRun.exec.agent);
      const richCommitTool = tools.toolRegistry.get(
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        richRun.exec.agent,
      );
      const richRenderTool = tools.toolRegistry.get(RENDER_A2UI_TOOL_NAME, richRun.exec.agent);

      expect(plainCommitTool).toBe(tools.commitTurnEffectsTool);
      expect(plainRenderTool).toBeUndefined();
      expect(richCommitTool).toBe(tools.commitTurnEffectsTool);
      expect(richRenderTool).toBe(tools.renderA2UITool);

      expect(plainCommitTool?.description.toLowerCase()).not.toContain('a2ui');
      const plainProps = plainCommitTool?.parameters['properties'];
      const renderProps = richRenderTool?.parameters['properties'];
      expect(
        Object.keys(typeof plainProps === 'object' && plainProps !== null ? plainProps : {}),
      ).toEqual(['stateMerge']);
      expect(
        Object.keys(typeof renderProps === 'object' && renderProps !== null ? renderProps : {}),
      ).toEqual(['a2ui']);

      // Auto-anchor inline surface to openTurn = 2 when anchorTurn is omitted by model
      richSession.append('turn/start', { turn: 2 });
      richSession.append('step/start', { turn: 2, step: 1 });
      richSession.append(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'text', text: '<narration>Knocking at the door.</narration>' },
              {
                type: 'tool-call',
                id: 'tc-rich' as ToolCallId,
                name: RENDER_A2UI_TOOL_NAME,
                arguments: '{}',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );

      await tools.renderA2UITool.execute(
        {
          a2ui: [
            { type: 'createSurface', surfaceId: 'door-choice', slot: 'inline' },
            {
              type: 'updateComponents',
              surfaceId: 'door-choice',
              rootId: 'root',
              components: [
                {
                  id: 'root',
                  component: 'Card',
                  props: { title: 'Choice' },
                  children: ['btn-1'],
                },
                {
                  id: 'btn-1',
                  component: 'Button',
                  props: {
                    label: 'Open door',
                    action: {
                      mode: 'turn',
                      actionId: 'open',
                      playerPrompt: 'I open the door.',
                    },
                  },
                },
              ],
            },
          ],
        },
        richRun.exec,
      );

      const snapshot = worldStateHandle.stateOf(richSession).a2uiSurfaces['door-choice'];
      expect(snapshot?.slot).toBe('inline');
      expect(snapshot?.anchorTurn).toBe(2);
      expect(snapshot?.rootId).toBe('root');
    } finally {
      detachRich();
      detachPlain();
      await ctx.fiber.dispose();
    }
  });

  it('scopes toolRegistry emergently from activeToolNames while preserving unscoped knownNames', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const companionSession = makeInMemorySession(SessionId('sess-companion-zero-tools'));
    const stateOnlySession = makeInMemorySession(SessionId('sess-state-only-tool'));
    const detachCompanion = ctx.sessions.enter(companionSession);
    ctx.sessions.announce(companionSession);
    const detachStateOnly = ctx.sessions.enter(stateOnlySession);
    ctx.sessions.announce(stateOnlySession);

    try {
      // Unscoped lookup exposes all three core tools for DSH system-prompt toolOrder validation
      expect(tools.toolRegistry.getAll(undefined).map((t) => t.name)).toEqual([
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        RENDER_A2UI_TOOL_NAME,
        RESOLVE_MECHANIC_TOOL_NAME,
      ]);

      appendPluginRecord(companionSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('lin-wan-companion'),
        compiledTier0: 'Warm companion persona',
        characterSnapshots: {},
        initialWorldState: {},
        hasStateTracking: false,
        activeToolNames: [],
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      appendPluginRecord(stateOnlySession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('state-only'),
        compiledTier0: 'State tracking without mechanics',
        characterSnapshots: {},
        initialWorldState: { hp: 10 },
        hasStateTracking: true,
        activeToolNames: ['commit_turn_effects'],
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      const companionRun = makeFakeToolRunContext(
        ctx,
        companionSession,
        'tc-comp',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        {},
      );
      const stateOnlyRun = makeFakeToolRunContext(
        ctx,
        stateOnlySession,
        'tc-state',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        {},
      );

      // Pure 1v1 Companion gets ZERO tools!
      expect(tools.toolRegistry.getAll(companionRun.exec.agent)).toEqual([]);
      expect(
        tools.toolRegistry.get(COMMIT_TURN_EFFECTS_TOOL_NAME, companionRun.exec.agent),
      ).toBeUndefined();
      expect(
        tools.toolRegistry.get(RESOLVE_MECHANIC_TOOL_NAME, companionRun.exec.agent),
      ).toBeUndefined();

      // State-only layer gets ONLY commit_turn_effects (pure stateMerge, no render_a2ui or resolve_mechanic)
      expect(tools.toolRegistry.getAll(stateOnlyRun.exec.agent).map((t) => t.name)).toEqual([
        COMMIT_TURN_EFFECTS_TOOL_NAME,
      ]);
      expect(
        tools.toolRegistry.get(RENDER_A2UI_TOOL_NAME, stateOnlyRun.exec.agent),
      ).toBeUndefined();
      expect(
        tools.toolRegistry.get(RESOLVE_MECHANIC_TOOL_NAME, stateOnlyRun.exec.agent),
      ).toBeUndefined();

      // Zero-state Companion + `a2ui` capability gets ONLY `render_a2ui` (no `commit_turn_effects` world state tool!)
      const a2uiCompanionSession = makeInMemorySession(SessionId('sess-companion-a2ui-only'));
      const detachA2uiCompanion = ctx.sessions.enter(a2uiCompanionSession);
      ctx.sessions.announce(a2uiCompanionSession);
      try {
        appendPluginRecord(a2uiCompanionSession, PLUGIN_RECORD_TYPES.scenarioLock, {
          schemaVersion: 1,
          scenarioId: parseScenarioId('lin-wan-a2ui'),
          compiledTier0: 'Warm companion with A2UI cards',
          characterSnapshots: {},
          initialWorldState: {},
          hasStateTracking: false,
          capabilities: { a2ui: true },
          activeToolNames: ['render_a2ui'],
          mode: 'dm',
          tailPlacement: 'after-user',
        });
        const a2uiCompRun = makeFakeToolRunContext(
          ctx,
          a2uiCompanionSession,
          'tc-a2ui',
          RENDER_A2UI_TOOL_NAME,
          {},
        );
        expect(tools.toolRegistry.getAll(a2uiCompRun.exec.agent).map((t) => t.name)).toEqual([
          RENDER_A2UI_TOOL_NAME,
        ]);
        expect(
          tools.toolRegistry.get(COMMIT_TURN_EFFECTS_TOOL_NAME, a2uiCompRun.exec.agent),
        ).toBeUndefined();
      } finally {
        detachA2uiCompanion();
      }
    } finally {
      detachStateOnly();
      detachCompanion();
      await ctx.fiber.dispose();
    }
  });

  it('caches per-session schema-enriched commit_turn_effects ToolDefinition with collection itemFields while hiding secret fields', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );
    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
    });

    const contractSession = makeInMemorySession(SessionId('sess-contract-enriched'));
    const detach = ctx.sessions.enter(contractSession);
    ctx.sessions.announce(contractSession);

    try {
      const contract: StateContractDef = {
        fields: {
          phase: {
            kind: 'string',
            enumValues: ['intro', 'active'],
            description: 'Current UI view phase',
          },
          dossiers: {
            kind: 'collection',
            description: 'Live UI character cards',
            itemFields: {
              name: { kind: 'string', description: 'Character display name' },
              depth: { kind: 'integer', min: 0, max: 100, description: 'Bond depth' },
              secretMotive: { kind: 'string', visibility: 'secret', description: 'HIDDEN_MOTIVE' },
            },
          },
          secretPlot: { kind: 'string', visibility: 'secret', description: 'HIDDEN_PLOT' },
        },
        initialState: {
          phase: 'intro',
          dossiers: {},
          secretPlot: 'vault-key',
        },
      };

      appendPluginRecord(contractSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('live-ui-contract'),
        compiledTier0: 'Tier 0',
        characterSnapshots: {},
        mergedStateContract: contract,
        initialWorldState: contract.initialState,
        hasStateTracking: true,
        activeToolNames: [COMMIT_TURN_EFFECTS_TOOL_NAME],
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      const run = makeFakeToolRunContext(
        ctx,
        contractSession,
        'tc-schema',
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        {},
      );

      const resolved1 = tools.toolRegistry.get(COMMIT_TURN_EFFECTS_TOOL_NAME, run.exec.agent);
      const resolved2 = tools.toolRegistry.get(COMMIT_TURN_EFFECTS_TOOL_NAME, run.exec.agent);
      const fromGetAll = tools.toolRegistry.getAll(run.exec.agent);

      // Strict ToolDefinition object identity must remain stable across repeated lookups
      expect(resolved1).toBeDefined();
      expect(resolved1).not.toBe(tools.commitTurnEffectsTool);
      expect(resolved2).toBe(resolved1);
      expect(fromGetAll).toHaveLength(1);
      expect(fromGetAll[0]).toBe(resolved1);

      // Base tool description uses Tool-First live UI synchronization wording
      expect(resolved1?.description).toContain('call this tool FIRST');

      // stateMerge.description dynamically exposes empty collection itemFields & strips secrets
      const paramsObj = resolved1?.parameters['properties'];
      const stateMergeProp: unknown =
        typeof paramsObj === 'object' && paramsObj !== null
          ? Reflect.get(paramsObj, 'stateMerge')
          : undefined;
      const rawStateMergeDesc: unknown =
        typeof stateMergeProp === 'object' && stateMergeProp !== null
          ? Reflect.get(stateMergeProp, 'description')
          : undefined;
      const stateMergeDesc = typeof rawStateMergeDesc === 'string' ? rawStateMergeDesc : '';

      expect(stateMergeDesc).toContain('Active public state schema for this session:');
      expect(stateMergeDesc).toContain(
        'dossiers: collection<entryId, { depth: integer [0..100] (Bond depth), name: string (Character display name) }> (Live UI character cards)',
      );
      expect(stateMergeDesc).toContain(
        'phase: string ("intro" | "active") (Current UI view phase)',
      );
      expect(stateMergeDesc).not.toContain('secretMotive');
      expect(stateMergeDesc).not.toContain('HIDDEN_MOTIVE');
      expect(stateMergeDesc).not.toContain('secretPlot');
      expect(stateMergeDesc).not.toContain('HIDDEN_PLOT');
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });
});
