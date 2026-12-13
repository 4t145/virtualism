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
import {
  BUILTIN_CAPABILITY_IDS,
  DomainError,
  formatCasAssetUri,
  type ImageGenGenerateInput,
  isPlainObject,
  PLUGIN_RECORD_TYPES,
  parseCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  type StateContractDef,
  type VirtualismImageGenFace,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createCastVisualHydrator } from '../cast-visual-hydrator.ts';
import { VirtualismMechanicsRegistry } from '../mechanics.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';
import {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
  GENERATE_IMAGE_TOOL_NAME,
  RENDER_A2UI_TOOL_NAME,
  RESOLVE_MECHANIC_TOOL_NAME,
} from '../tools.ts';
import {
  renderA2UIToolXml,
  renderCommitTurnEffectsXml,
  renderGenerateImageToolXml,
  renderResolveMechanicXml,
} from './xml-output.ts';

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
      // Unscoped lookup exposes all four core tools for DSH system-prompt toolOrder validation
      expect(tools.toolRegistry.getAll(undefined).map((t) => t.name)).toEqual([
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        RENDER_A2UI_TOOL_NAME,
        RESOLVE_MECHANIC_TOOL_NAME,
        GENERATE_IMAGE_TOOL_NAME,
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

      // Scoped commit_turn_effects copy preserves orthogonal XML render + lossless presentationMeta
      const step1Payload = {
        ok: true,
        updatedKeys: ['phase', 'dossiers'],
        awaitingNarrative: true,
        instruction:
          'Live UI & public world state updated synchronously. Now write your narrative reply for this turn.',
      };
      const scopedRendered = resolved1?.output.render({ stateMerge: {} }, step1Payload);
      expect(scopedRendered).toEqual([
        {
          type: 'text',
          text: [
            '<state_synced status="ok" updated="phase, dossiers" awaiting_narrative="true">',
            'Live UI &amp; public world state updated synchronously. Now write your narrative reply for this turn.',
            '</state_synced>',
          ].join('\n'),
        },
      ]);
      expect(resolved1?.output.presentationMeta?.({ stateMerge: {} }, step1Payload)).toEqual(
        step1Payload,
      );
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('projects clean zero-JSON-escaping XML via output.render and lossless structured JSON via output.presentationMeta across all 3 in-story tools', async () => {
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

    try {
      // 1. commit_turn_effects: single-step self-closing, reconciled_notes, and Step-1 awaiting_narrative
      const singleStepCommit = { ok: true };
      expect(tools.commitTurnEffectsTool.output.render({}, singleStepCommit)).toEqual([
        { type: 'text', text: '<state_synced status="ok" />' },
      ]);
      expect(tools.commitTurnEffectsTool.output.presentationMeta?.({}, singleStepCommit)).toEqual(
        singleStepCommit,
      );

      const notesCommit = {
        ok: true,
        notes: ['clamped:hp<20', 'ignored_secret:vault&key'],
      };
      expect(tools.commitTurnEffectsTool.output.render({}, notesCommit)).toEqual([
        {
          type: 'text',
          text: [
            '<state_synced status="ok">',
            '<reconciled_notes>clamped:hp&lt;20; ignored_secret:vault&amp;key</reconciled_notes>',
            '</state_synced>',
          ].join('\n'),
        },
      ]);
      expect(tools.commitTurnEffectsTool.output.presentationMeta?.({}, notesCommit)).toEqual(
        notesCommit,
      );

      const step1Commit = {
        ok: true,
        updatedKeys: ['phase', 'dossiers'],
        notes: ['clamped:depth'],
        awaitingNarrative: true,
        instruction: 'Live UI & state synced. Now write narrative prose.',
      };
      expect(tools.commitTurnEffectsTool.output.render({}, step1Commit)).toEqual([
        {
          type: 'text',
          text: [
            '<state_synced status="ok" updated="phase, dossiers" awaiting_narrative="true">',
            '<reconciled_notes>clamped:depth</reconciled_notes>',
            'Live UI &amp; state synced. Now write narrative prose.',
            '</state_synced>',
          ].join('\n'),
        },
      ]);
      expect(tools.commitTurnEffectsTool.output.presentationMeta?.({}, step1Commit)).toEqual(
        step1Commit,
      );
      expect(renderCommitTurnEffectsXml({ ok: false })).toBe('<state_synced status="error" />');

      // 2. render_a2ui: distinct surfaces attribute, self-closing, notes, and awaitingNarrative
      const a2uiArgs = {
        a2ui: [
          { type: 'createSurface', surfaceId: 'door-choice', slot: 'inline' },
          { type: 'updateComponents', surfaceId: 'door-choice', rootId: 'root', components: [] },
          { type: 'createSurface', surfaceId: 'status-hud', slot: 'hud' },
        ],
      };
      expect(tools.renderA2UITool.output.render(a2uiArgs, { ok: true })).toEqual([
        { type: 'text', text: '<a2ui_rendered status="ok" surfaces="door-choice, status-hud" />' },
      ]);
      expect(tools.renderA2UITool.output.presentationMeta?.(a2uiArgs, { ok: true })).toEqual({
        ok: true,
      });

      const a2uiWithNotesAndWait = {
        ok: true,
        notes: ['a2ui_invalid_message:2'],
        awaitingNarrative: true,
        instruction: 'Now continue the scene.',
      };
      expect(tools.renderA2UITool.output.render(a2uiArgs, a2uiWithNotesAndWait)).toEqual([
        {
          type: 'text',
          text: [
            '<a2ui_rendered status="ok" surfaces="door-choice, status-hud" awaiting_narrative="true">',
            '<reconciled_notes>a2ui_invalid_message:2</reconciled_notes>',
            'Now continue the scene.',
            '</a2ui_rendered>',
          ].join('\n'),
        },
      ]);
      expect(
        tools.renderA2UITool.output.presentationMeta?.(a2uiArgs, a2uiWithNotesAndWait),
      ).toEqual(a2uiWithNotesAndWait);
      expect(renderA2UIToolXml({ a2ui: [] }, { ok: true })).toBe('<a2ui_rendered status="ok" />');

      // 3. resolve_mechanic: dice_check (scalar attributes + advantage kept_rolls + custom fields)
      const diceArgs = {
        mechanicId: 'dice_check',
        params: { sides: 20, count: 1, statPath: 'actors.elena.perception', dc: 14 },
      };
      const diceValue = {
        mechanicId: 'dice_check',
        ok: true,
        sides: 20,
        count: 1,
        mode: 'advantage',
        rolls: [17, 8],
        keptRolls: [17],
        statBonus: 4,
        modifier: 2,
        total: 23,
        dc: 14,
        outcome: 'success',
      };
      expect(tools.resolveMechanicTool.output.render(diceArgs, diceValue)).toEqual([
        {
          type: 'text',
          text: '<mechanic_result id="dice_check" status="ok" total="23" rolls="17, 8" modifier="2" dc="14" outcome="success" mode="advantage" stat_path="actors.elena.perception" stat_value="4" kept_rolls="17" sides="20" count="1" />',
        },
      ]);
      expect(tools.resolveMechanicTool.output.presentationMeta?.(diceArgs, diceValue)).toEqual(
        diceValue,
      );

      // Synthetic dice_check with explicit statPath/statValue and custom extra field
      expect(
        renderResolveMechanicXml(
          { mechanicId: 'dice_check', params: {} },
          {
            mechanicId: 'dice_check',
            ok: true,
            total: 18,
            rolls: [14],
            modifier: 4,
            dc: null,
            outcome: 'success',
            mode: 'normal',
            statPath: 'stats.luck',
            statValue: 3,
            customNote: 'Lantern "blessing"',
          },
        ),
      ).toBe(
        [
          '<mechanic_result id="dice_check" status="ok" total="18" rolls="14" modifier="4" outcome="success" mode="normal" stat_path="stats.luck" stat_value="3">',
          '  <field name="customNote">Lantern "blessing"</field>',
          '</mechanic_result>',
        ].join('\n'),
      );

      // 4. resolve_mechanic: reveal_secret (unlocked multi-line text, locked self-closing)
      const secretUnlocked = {
        mechanicId: 'reveal_secret',
        ok: true,
        secretPath: 'secrets.cipherNote',
        unlocked: true,
        value: 'Line 1: "Open the brass lock"\nLine 2: Turn left & wait <3s>.',
      };
      expect(
        tools.resolveMechanicTool.output.render(
          { mechanicId: 'reveal_secret', params: { secretPath: 'secrets.cipherNote' } },
          secretUnlocked,
        ),
      ).toEqual([
        {
          type: 'text',
          text: [
            '<mechanic_result id="reveal_secret" status="ok" path="secrets.cipherNote" unlocked="true">',
            'Line 1: "Open the brass lock"',
            'Line 2: Turn left &amp; wait &lt;3s&gt;.',
            '</mechanic_result>',
          ].join('\n'),
        },
      ]);
      expect(tools.resolveMechanicTool.output.presentationMeta?.({}, secretUnlocked)).toEqual(
        secretUnlocked,
      );

      const secretLocked = {
        mechanicId: 'reveal_secret',
        ok: true,
        secretPath: 'secrets.cipherNote',
        unlocked: false,
      };
      expect(tools.resolveMechanicTool.output.render({}, secretLocked)).toEqual([
        {
          type: 'text',
          text: '<mechanic_result id="reveal_secret" status="ok" path="secrets.cipherNote" unlocked="false" />',
        },
      ]);

      // 5. resolve_mechanic: recall_memory (matches with turn/speaker/score & zero-match self-closing)
      const recallWithHits = {
        mechanicId: 'recall_memory',
        ok: true,
        query: 'brass compass',
        totalMatches: 2,
        matches: [
          {
            turn: 1,
            speaker: 'elena',
            score: 0.95,
            content: 'She whispered, "Guard the brass compass."',
          },
          {
            turn: 3,
            speaker: 'narrator',
            content: 'First line\nSecond line with <angle> & ampersand',
          },
        ],
      };
      expect(tools.resolveMechanicTool.output.render({}, recallWithHits)).toEqual([
        {
          type: 'text',
          text: [
            '<mechanic_result id="recall_memory" status="ok" count="2" query="brass compass">',
            '  <memory turn="1" speaker="elena" score="0.95">She whispered, "Guard the brass compass."</memory>',
            '  <memory turn="3" speaker="narrator">',
            'First line',
            'Second line with &lt;angle&gt; &amp; ampersand',
            '  </memory>',
            '</mechanic_result>',
          ].join('\n'),
        },
      ]);
      expect(tools.resolveMechanicTool.output.presentationMeta?.({}, recallWithHits)).toEqual(
        recallWithHits,
      );

      const recallEmpty = {
        mechanicId: 'recall_memory',
        ok: true,
        matches: [],
      };
      expect(tools.resolveMechanicTool.output.render({}, recallEmpty)).toEqual([
        { type: 'text', text: '<mechanic_result id="recall_memory" status="ok" count="0" />' },
      ]);

      // 6. resolve_mechanic: error results (both errorCode/error and code/message)
      const errResult = {
        mechanicId: 'unknown_rule',
        ok: false,
        errorCode: 'UNKNOWN_MECHANIC',
        error: 'Mechanic "unknown_rule" is not registered & cannot run',
      };
      expect(tools.resolveMechanicTool.output.render({}, errResult)).toEqual([
        {
          type: 'text',
          text: [
            '<mechanic_result id="unknown_rule" status="error" code="UNKNOWN_MECHANIC">',
            'Mechanic "unknown_rule" is not registered &amp; cannot run',
            '</mechanic_result>',
          ].join('\n'),
        },
      ]);
      expect(tools.resolveMechanicTool.output.presentationMeta?.({}, errResult)).toEqual(errResult);

      expect(
        renderResolveMechanicXml(
          { mechanicId: 'script_timeout', params: {} },
          { ok: false, code: 'TIMEOUT', message: 'Script exceeded 100ms' },
        ),
      ).toBe(
        [
          '<mechanic_result id="script_timeout" status="error" code="TIMEOUT">',
          'Script exceeded 100ms',
          '</mechanic_result>',
        ].join('\n'),
      );

      // 7. resolve_mechanic: Tier-1 sandbox script multi-line output (real newlines/quotes, sorted UTF-16 keys)
      const sandboxResult = {
        ok: true,
        mechanicId: 'oracle_reading',
        data: {
          zeta: null,
          prophecy: 'Verse 1: "Count three chimes."\nVerse 2: Fear <rust> & tide.',
          items: ['brass key', { label: 'seal', charges: 2 }],
          alpha: 42,
        },
      };
      const renderedSandbox = tools.resolveMechanicTool.output.render(
        { mechanicId: 'oracle_reading', params: {} },
        sandboxResult,
      );
      expect(renderedSandbox).toEqual([
        {
          type: 'text',
          text: [
            '<mechanic_result id="oracle_reading" status="ok">',
            '  <field name="alpha">42</field>',
            '  <field name="items">',
            '    <item>brass key</item>',
            '    <item>',
            '      <field name="charges">2</field>',
            '      <field name="label">seal</field>',
            '    </item>',
            '  </field>',
            '  <field name="prophecy">',
            'Verse 1: "Count three chimes."',
            'Verse 2: Fear &lt;rust&gt; &amp; tide.',
            '  </field>',
            '  <field name="zeta">null</field>',
            '</mechanic_result>',
          ].join('\n'),
        },
      ]);
      // Verify zero JSON escaping noise in rendered XML while presentationMeta preserves exact lossless JSON
      const xmlText = renderedSandbox[0]?.type === 'text' ? renderedSandbox[0].text : '';
      expect(xmlText).not.toContain('\\"');
      expect(xmlText).not.toContain('\\n');
      expect(tools.resolveMechanicTool.output.presentationMeta?.({}, sandboxResult)).toEqual(
        sandboxResult,
      );
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it('scopes generate_image emergently, applies stylePrompt/quota/defaults, and renders compact XML on success, quota, and errors', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );

    const capturedInputs: ImageGenGenerateInput[] = [];
    const sampleSha = parseCasSha256('a'.repeat(64));
    const sampleUri = formatCasAssetUri(sampleSha);
    let failNext = false;

    const mockImageGen: VirtualismImageGenFace = {
      async getConfig() {
        return { defaultRouteId: 'auto', effectiveRouteId: 'google-gemini', routes: [] };
      },
      async saveRoute() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async deleteRoute() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async setDefaultRoute() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async generate(input) {
        capturedInputs.push(input);
        if (failNext) {
          throw new DomainError('IMAGE_GEN_NOT_CONFIGURED', 'No API key set');
        }
        return {
          asset: {
            sha256: sampleSha,
            uri: sampleUri,
            mimeType: 'image/png',
            sizeBytes: 512,
            label: input.label ?? 'Scene',
            tags: ['ai-generated', 'google-gemini'],
            createdAtMs: 1700000000000,
          },
          routeId: input.routeId ?? 'google-gemini',
          protocol: 'google-gemini',
          model: 'gemini-2.5-flash-image',
          aspectRatio: input.aspectRatio ?? '16:9',
          elapsedMs: 120,
        };
      },
    };

    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
      imageGen: mockImageGen,
    });

    const session = makeInMemorySession(SessionId('sess-image-gen-1'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('illustrated-tale'),
        compiledTier0: 'Illustrated tale',
        characterSnapshots: {},
        initialWorldState: {},
        hasStateTracking: false,
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.imageGen]: {
            stylePrompt: 'sumi-e ink wash',
            defaultAspectRatio: '3:4',
            maxImagesPerTurn: 1,
            routeId: 'google-gemini',
          },
        },
        activeToolNames: [GENERATE_IMAGE_TOOL_NAME],
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      const run1 = makeFakeToolRunContext(ctx, session, 'tc-img-1', GENERATE_IMAGE_TOOL_NAME, {
        prompt: 'A lone lantern in snow',
        label: 'Snow Lantern',
      });
      expect(tools.toolRegistry.getAll(run1.exec.agent).map((t) => t.name)).toEqual([
        GENERATE_IMAGE_TOOL_NAME,
      ]);

      // 1st call succeeds with prepended stylePrompt, capability defaultAspectRatio, and routeId
      const out1 = await tools.generateImageTool.execute(
        { prompt: 'A lone lantern in snow', label: 'Snow Lantern' },
        run1.exec,
      );
      expect(capturedInputs[0]).toMatchObject({
        prompt: 'sumi-e ink wash, A lone lantern in snow',
        aspectRatio: '3:4',
        routeId: 'google-gemini',
        label: 'Snow Lantern',
        projectId: parseLayerId('illustrated-tale'),
      });
      expect(out1).toMatchObject({
        ok: true,
        status: 'ok',
        uri: sampleUri,
        sha256: sampleSha,
        aspectRatio: '3:4',
        embedMarkdown: `![Snow Lantern](${sampleUri})`,
      });
      const flatJsonRecord = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
      const renderedOk = tools.generateImageTool.output.render({}, flatJsonRecord.parse(out1));
      expect(renderedOk).toEqual([
        {
          type: 'text',
          text: `<image_generated status="ok" uri="${sampleUri}" sha256="${sampleSha}" aspect_ratio="3:4" embed_markdown="![Snow Lantern](${sampleUri})" />`,
        },
      ]);

      // 2nd call in the same turn hits maxImagesPerTurn=1 gracefully without throwing
      const run2 = makeFakeToolRunContext(ctx, session, 'tc-img-2', GENERATE_IMAGE_TOOL_NAME, {
        prompt: 'Second illustration',
      });
      const out2 = await tools.generateImageTool.execute(
        { prompt: 'Second illustration' },
        run2.exec,
      );
      expect(out2).toMatchObject({
        ok: false,
        status: 'quota_exceeded',
        usedThisTurn: 1,
        maxPerTurn: 1,
      });
      const renderedQuota = tools.generateImageTool.output.render({}, flatJsonRecord.parse(out2));
      expect(renderedQuota[0]?.type === 'text' ? renderedQuota[0].text : '').toContain(
        'status="quota_exceeded"',
      );

      // Next turn resets quota; provider error degrades gracefully to structured XML
      session.append('step/start', { turn: 2, step: 1 });
      failNext = true;
      const run3 = makeFakeToolRunContext(ctx, session, 'tc-img-3', GENERATE_IMAGE_TOOL_NAME, {
        prompt: 'Turn 2 scene',
      });
      const out3 = await tools.generateImageTool.execute({ prompt: 'Turn 2 scene' }, run3.exec);
      expect(out3).toMatchObject({
        ok: false,
        status: 'error',
        code: 'IMAGE_GEN_NOT_CONFIGURED',
      });
      expect(tools.generateImageTool.output.render({}, flatJsonRecord.parse(out3))).toEqual([
        {
          type: 'text',
          text: '<image_generated status="error" code="IMAGE_GEN_NOT_CONFIGURED" message="No API key set" />',
        },
      ]);
      expect(
        renderGenerateImageToolXml({
          ok: false,
          status: 'error',
          code: 'IMAGE_GEN_NOT_CONFIGURED',
          message: 'No API key set',
        }),
      ).toBe(
        '<image_generated status="error" code="IMAGE_GEN_NOT_CONFIGURED" message="No API key set" />',
      );
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });

  it('auto-attaches cast portraits via generate_image({ actors }) and injects once-per-session multimodal cast visual references for vision-capable LLMs', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();
    await ctx.plugin(VirtualismPromptsService).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const worldStateHandle = await ctx.sessionProjections.register(
      createVirtualismWorldStateProjection(),
    );

    const peiAvatar = parseCasAssetUri(`cas://sha256/${'1'.repeat(64)}`);
    const peiCombat = parseCasAssetUri(`cas://sha256/${'2'.repeat(64)}`);
    const xieAvatar = parseCasAssetUri(`cas://sha256/${'3'.repeat(64)}`);
    const extraProp = parseCasAssetUri(`cas://sha256/${'4'.repeat(64)}`);
    const outSha = parseCasSha256('5'.repeat(64));
    const outUri = parseCasAssetUri(`cas://sha256/${'5'.repeat(64)}`);

    const capturedInputs: ImageGenGenerateInput[] = [];
    const mockImageGen: VirtualismImageGenFace = {
      async getConfig() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async saveRoute() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async deleteRoute() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async setDefaultRoute() {
        return { defaultRouteId: 'auto', routes: [] };
      },
      async generate(input) {
        capturedInputs.push(input);
        return {
          asset: {
            sha256: outSha,
            uri: outUri,
            mimeType: 'image/png',
            sizeBytes: 512,
            label: input.label ?? 'Rain Scene',
            tags: ['ai-generated', 'comfyui'],
            createdAtMs: 1700000000000,
          },
          routeId: 'colab-comfyui',
          protocol: 'comfyui',
          model: 'moss_image_sft_bf16.safetensors',
          aspectRatio: '16:9',
          elapsedMs: 80,
        };
      },
    };

    const tools = createVirtualismTools({
      sessions: ctx.sessions,
      prompts: ctx.virtualismPrompts,
      mechanics: ctx.virtualismMechanics,
      worldStateHandle,
      imageGen: mockImageGen,
    });

    const session = makeInMemorySession(SessionId('sess-actor-refs-1'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      const lockPayload = {
        schemaVersion: 1 as const,
        scenarioId: parseScenarioId('changan-scene'),
        compiledTier0: 'Changan scene',
        characterSnapshots: {
          [parseCharacterId('pei-zhao')]: {
            id: parseCharacterId('pei-zhao'),
            version: '1.0.0',
            name: '裴昭',
            aliases: ['大理寺少卿'],
            persona: { coreIdentity: 'Pei Zhao' },
            presentation: {
              avatar: peiAvatar,
              sprites: { combat: peiCombat },
            },
          },
          [parseCharacterId('xie-yunniang')]: {
            id: parseCharacterId('xie-yunniang'),
            version: '1.0.0',
            name: '谢云娘',
            persona: { coreIdentity: 'Xie Yunniang' },
            presentation: {
              avatar: xieAvatar,
            },
          },
        },
        initialWorldState: {},
        hasStateTracking: false,
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.imageGen]: {
            maxImagesPerTurn: 4,
          },
        },
        activeToolNames: [GENERATE_IMAGE_TOOL_NAME],
        mode: 'dm' as const,
        tailPlacement: 'after-user' as const,
      };
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, lockPayload);

      const run = makeFakeToolRunContext(ctx, session, 'tc-actors-1', GENERATE_IMAGE_TOOL_NAME, {
        prompt: 'Pei Zhao and Xie Yunniang confronting in rain',
      });
      const res = await tools.generateImageTool.execute(
        {
          prompt: 'Pei Zhao and Xie Yunniang confronting in rain',
          actors: ['pei-zhao:combat', '谢云娘', 'unknown-npc'],
          referenceAssets: [extraProp, xieAvatar],
        },
        run.exec,
      );
      expect(isPlainObject(res) && res['ok']).toBe(true);
      expect(capturedInputs[0]?.referenceAssets).toEqual([peiCombat, xieAvatar, extraProp]);

      // Verify narrative vision multimodal hydrator behavior across text-only vs vision-capable models
      const pngHeader = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      const fakeAssets = {
        readCasAsset: async () => ({ bytes: pngHeader, mimeType: 'image/png' }),
      };
      let saveImagesCalls = 0;
      const fakeAttachments = {
        saveImages: async (
          inputs: readonly { readonly name?: string; readonly mediaType: string }[],
        ) => {
          saveImagesCalls += 1;
          return inputs.map((item, idx) => ({
            attachmentId: `att-${saveImagesCalls}-${idx}`,
            mediaType: item.mediaType,
            bytes: 8,
            width: 64,
            height: 64,
          }));
        },
      };
      let currentModalities: readonly string[] = ['text'];
      const fakeLlm = {
        resolveModelInfo: async () => ({ inputModalities: currentModalities }),
      };

      const hydrator = createCastVisualHydrator({
        assets: fakeAssets,
        getAttachments: () => fakeAttachments,
        getLlm: () => fakeLlm,
      });

      const signal = new AbortController().signal;
      // 1) Text-only model -> skips ImageBlock injection
      const textOnlyMsg = await hydrator({
        session,
        agentOptions: { provider: 'deepseek', model: 'deepseek-chat' },
        lock: lockPayload,
        turn: 1,
        committedEvents: [],
        messages: [],
        signal,
      });
      expect(textOnlyMsg).toBeUndefined();
      expect(saveImagesCalls).toBe(0);

      // 2) Vision-capable model on Turn 1 -> injects virtualism:cast-visual-roster with 2 ImageBlocks
      currentModalities = ['text', 'image'];
      const visionMsg = await hydrator({
        session,
        agentOptions: { provider: 'google', model: 'gemini-4-neon' },
        lock: lockPayload,
        turn: 1,
        committedEvents: [],
        messages: [],
        signal,
      });
      expect(visionMsg).toBeDefined();
      expect(visionMsg?.source.kind).toBe('virtualism:cast-visual-roster');
      expect(visionMsg?.content.filter((b) => b.type === 'image')).toHaveLength(2);

      // 3) Once committed in session history -> Turn 2 emits undefined (100% KV-cache prefix stability)
      if (visionMsg !== undefined) {
        session.append('step/start', { turn: 1, step: 1 });
        session.append('user/message', visionMsg, { surfaceOp: 'append' });
      }
      const turn2Msg = await hydrator({
        session,
        agentOptions: { provider: 'google', model: 'gemini-4-neon' },
        lock: lockPayload,
        turn: 2,
        committedEvents: await session.readEvents(),
        messages: [],
        signal,
      });
      expect(turn2Msg).toBeUndefined();
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });
});
