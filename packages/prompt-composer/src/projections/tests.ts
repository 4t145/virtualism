import { Context } from '@deepseek-ai/cordis';
import { type Agent, agentEvents, assembleContextFor } from '@deepseek-ai/dsh-agent';
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm';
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
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import {
  PLUGIN_RECORD_TYPES,
  parseLayerId,
  parseScenarioId,
  type ScenarioLockPayload,
  type StudioSessionLockPayload,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import VirtualismPromptsService, {
  parseScenarioLockPayload,
  parseStudioSessionLockPayload,
  virtualismStudioSessionProjection,
} from '../index.ts';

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
      throw new Error('fork unsupported in test shim');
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

function makeFakeAgent(ctx: Context, session: Session): Agent {
  return {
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
}

async function readAssembledSystemText(ctx: Context, agent: Agent): Promise<string> {
  const signal = new AbortController().signal;
  const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent, signal));
  const updates = assembly.systemUpdates(false);
  return updates.map((u) => extractTextContent(u.message.content)).join('\n');
}

describe('virtualismStudioSessionProjection & Studio lifecycle routing', () => {
  it('folds studio-session-lock payloads, preserves Object.is on irrelevant/unchanged events, and exposes wire view', () => {
    const session = createInMemorySession(SessionId('proj-studio-1'));
    const initState = virtualismStudioSessionProjection.init(session.header, SessionLogOffset(0));
    expect(initState).toBeNull();
    expect(virtualismStudioSessionProjection.wire.view(initState)).toBeNull();
    expect(virtualismStudioSessionProjection.wire.viewSchema.parse(null)).toBeNull();

    // Irrelevant user/message preserves exact reference (null)
    const userEvt = session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'hello' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    );
    const afterUser = virtualismStudioSessionProjection.apply(initState, userEvt);
    expect(Object.is(afterUser, initState)).toBe(true);

    // Valid studio-session-lock transitions state
    const lock1: StudioSessionLockPayload = {
      schemaVersion: 1,
      activeProjectId: parseLayerId('starship-chronicle'),
      focusedLayerId: parseLayerId('bridge-rules'),
      createdAtMs: 1_700_000_000_000,
    };
    const lockSeq1 = appendPluginRecord(session, PLUGIN_RECORD_TYPES.studioSessionLock, lock1);
    const lockEvt1 = session.eventAt(lockSeq1);
    expect(lockEvt1).toBeDefined();
    if (lockEvt1 === undefined) {
      throw new Error('Expected appended studio-session-lock event');
    }
    const afterLock1 = virtualismStudioSessionProjection.apply(afterUser, lockEvt1);
    expect(afterLock1).toEqual(lock1);
    expect(virtualismStudioSessionProjection.wire.view(afterLock1)).toBe(afterLock1);
    expect(virtualismStudioSessionProjection.wire.viewSchema.parse(afterLock1)).toEqual(lock1);

    // Identical re-emitted studio-session-lock preserves exact Object.is reference
    const lockSeqDup = appendPluginRecord(session, PLUGIN_RECORD_TYPES.studioSessionLock, {
      ...lock1,
    });
    const lockEvtDup = session.eventAt(lockSeqDup);
    if (lockEvtDup === undefined) {
      throw new Error('Expected duplicated studio-session-lock event');
    }
    const afterDup = virtualismStudioSessionProjection.apply(afterLock1, lockEvtDup);
    expect(Object.is(afterDup, afterLock1)).toBe(true);

    // Irrelevant event after lock preserves exact Object.is reference
    const otherUserEvt = session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'second' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    );
    expect(
      Object.is(virtualismStudioSessionProjection.apply(afterLock1, otherUserEvt), afterLock1),
    ).toBe(true);

    // Context switch updates focusedLayerId and preserves createdAtMs
    const lock2: StudioSessionLockPayload = {
      schemaVersion: 1,
      activeProjectId: parseLayerId('starship-chronicle'),
      createdAtMs: lock1.createdAtMs,
    };
    const lockSeq2 = appendPluginRecord(session, PLUGIN_RECORD_TYPES.studioSessionLock, lock2);
    const lockEvt2 = session.eventAt(lockSeq2);
    if (lockEvt2 === undefined) {
      throw new Error('Expected second studio-session-lock event');
    }
    const afterLock2 = virtualismStudioSessionProjection.apply(afterLock1, lockEvt2);
    expect(afterLock2).toEqual(lock2);
    expect(Object.hasOwn(afterLock2 ?? {}, 'focusedLayerId')).toBe(false);

    // Malformed payloads are rejected cleanly
    expect(parseStudioSessionLockPayload({ schemaVersion: 2 })).toBeUndefined();
    expect(
      parseStudioSessionLockPayload({
        schemaVersion: 1,
        activeProjectId: 'INVALID UPPERCASE ID',
        createdAtMs: 123,
      }),
    ).toBeUndefined();
  });

  it('mounts virtualism:studio-architect without colliding with virtualism:tier0 and runs Studio pre-step hook', async () => {
    const studioCtx = new Context();
    await studioCtx.plugin(SessionStore).await();
    await studioCtx.plugin(SessionProjectionRegistry).await();
    await studioCtx
      .plugin(SystemPrompt, {
        includeHarnessIdentity: false,
        includeRuntimeContext: false,
      })
      .await();
    await studioCtx.plugin(VirtualismPromptsService).await();

    const studioSession = createInMemorySession(SessionId('studio-route-1'));
    const detachStudio = studioCtx.sessions.enter(studioSession);
    studioCtx.sessions.announce(studioSession);

    try {
      // Studio projection is summary-included for remote.session.list() partitioning
      expect(studioCtx.sessionProjections.summaryKeys()).toContain('virtualismStudioSession');

      const seenPreStepTurns: number[] = [];
      const disposeHooks = studioCtx.virtualismPrompts.registerStudioAgentHooks({
        buildSystemPrompt: (session) => {
          const state = studioCtx.virtualismPrompts.studioSessionStateOf(session);
          return `STUDIO_ARCHITECT_PROMPT:${state?.activeProjectId ?? 'none'}`;
        },
        augmentPreStepMessages: async ({ turn, messages }) => {
          seenPreStepTurns.push(turn);
          const extra: UserMessage = createUserMessage({
            content: [{ type: 'text', text: `<studio_context turn="${turn}" />` }],
            source: { kind: 'virtualism:studio-context', turn },
          });
          return [...messages, extra];
        },
      });

      appendPluginRecord(studioSession, PLUGIN_RECORD_TYPES.studioSessionLock, {
        schemaVersion: 1,
        activeProjectId: parseLayerId('atelier-project'),
        createdAtMs: Date.now(),
      });

      expect(studioCtx.virtualismPrompts.isStudioSession(studioSession)).toBe(true);

      const studioAgent = makeFakeAgent(studioCtx, studioSession);
      const studioDispatch = agentEvents(studioCtx, studioAgent);
      await studioDispatch.serial('agent/created', { source: 'startup' });

      expect(await readAssembledSystemText(studioCtx, studioAgent)).toBe(
        'STUDIO_ARCHITECT_PROMPT:atelier-project',
      );

      // Step 1 invokes Studio augmentPreStepMessages without emitting story lore-tick
      const userMsg = createUserMessage({
        content: [{ type: 'text', text: 'Inspect my project' }],
        source: { kind: 'user' },
      });
      const step1Decision = await studioDispatch.waterfall(
        'agent/pre-step',
        {
          messages: [userMsg],
          turn: 1,
          step: 1,
          signal: new AbortController().signal,
          modelSelection: { provider: 'mock', model: 'mock-1' },
        },
        async () => ({ kind: 'enter', messages: [userMsg] }),
      );
      expect(step1Decision.kind).toBe('enter');
      if (step1Decision.kind === 'enter') {
        expect(step1Decision.messages).toHaveLength(2);
        const contextMsg = step1Decision.messages[1];
        expect(contextMsg?.source).toEqual({ kind: 'virtualism:studio-context', turn: 1 });
        expect(extractTextContent(contextMsg?.content ?? [])).toContain(
          '<studio_context turn="1" />',
        );
      }
      expect(seenPreStepTurns).toEqual([1]);

      // Step 2 does NOT re-inject studio context
      const step2Decision = await studioDispatch.waterfall(
        'agent/pre-step',
        {
          messages: [userMsg],
          turn: 1,
          step: 2,
          signal: new AbortController().signal,
          modelSelection: { provider: 'mock', model: 'mock-1' },
        },
        async () => ({ kind: 'enter', messages: [userMsg] }),
      );
      if (step2Decision.kind === 'enter') {
        expect(step2Decision.messages).toHaveLength(1);
      }
      expect(seenPreStepTurns).toEqual([1]);

      // Disposing Studio hooks cleanly unregisters them
      disposeHooks();
      expect(await readAssembledSystemText(studioCtx, studioAgent)).toBe('');
    } finally {
      detachStudio();
      await studioCtx.fiber.dispose();
    }

    // Story Play session remains untouched and mounts virtualism:tier0
    const storyCtx = new Context();
    await storyCtx.plugin(SessionStore).await();
    await storyCtx.plugin(SessionProjectionRegistry).await();
    await storyCtx
      .plugin(SystemPrompt, {
        includeHarnessIdentity: false,
        includeRuntimeContext: false,
      })
      .await();
    await storyCtx.plugin(VirtualismPromptsService).await();

    const storySession = createInMemorySession(SessionId('story-route-1'));
    const detachStory = storyCtx.sessions.enter(storySession);
    storyCtx.sessions.announce(storySession);

    try {
      const storyLock: ScenarioLockPayload = {
        schemaVersion: 1,
        scenarioId: parseScenarioId('clockwork-city'),
        compiledTier0: 'STORY_TIER0_PREFIX',
        characterSnapshots: {},
        initialWorldState: {},
        mode: 'dm',
        tailPlacement: 'after-user',
      };
      appendPluginRecord(storySession, PLUGIN_RECORD_TYPES.scenarioLock, storyLock);

      expect(storyCtx.virtualismPrompts.isStudioSession(storySession)).toBe(false);

      const storyAgent = makeFakeAgent(storyCtx, storySession);
      await agentEvents(storyCtx, storyAgent).serial('agent/created', { source: 'startup' });

      expect(await readAssembledSystemText(storyCtx, storyAgent)).toBe('STORY_TIER0_PREFIX');

      // Mid-session in-place prompt sync: commit Turn 1 system message, then append v2 scenarioLock
      // with preserveWorldState: true and verify dsh-system-prompt automatically emits replaceSystemPrompt!
      const signal = new AbortController().signal;
      const turn1Assembly = await storyCtx.systemPrompt.assemble(
        assembleContextFor(storyAgent, signal),
      );
      for (const update of turn1Assembly.systemUpdates(false)) {
        storySession.append(
          'system/message',
          { turn: 1, step: 1, message: update.message },
          update.intent,
        );
      }

      // Unchanged Turn 2 produces zero system prompt updates (Prefix KV Cache preserved)
      const turn2Assembly = await storyCtx.systemPrompt.assemble(
        assembleContextFor(storyAgent, signal),
      );
      expect(turn2Assembly.systemUpdates(false)).toHaveLength(0);

      // Append updated v2 scenario-lock with preserveWorldState: true
      const storyLockV2: ScenarioLockPayload = {
        ...storyLock,
        compiledTier0: 'STORY_TIER0_V2_PREFIX',
        preserveWorldState: true,
      };
      expect(parseScenarioLockPayload(storyLockV2)?.preserveWorldState).toBe(true);
      expect(
        parseScenarioLockPayload({ ...storyLock, preserveWorldState: 'invalid' }),
      ).toBeUndefined();

      appendPluginRecord(storySession, PLUGIN_RECORD_TYPES.scenarioLock, storyLockV2);
      expect(storyCtx.virtualismPrompts.scenarioStateOf(storySession)?.compiledTier0).toBe(
        'STORY_TIER0_V2_PREFIX',
      );
      expect(storyCtx.virtualismPrompts.scenarioStateOf(storySession)?.preserveWorldState).toBe(
        true,
      );

      // Next turn assembly automatically emits replaceSystemPrompt (reset: true, complete: true)
      // with the updated v2 Tier 0 and supersession notice!
      const turn3Assembly = await storyCtx.systemPrompt.assemble(
        assembleContextFor(storyAgent, signal),
      );
      const v2Updates = turn3Assembly.systemUpdates(false);
      expect(v2Updates).toHaveLength(1);
      const v2Update = v2Updates[0];
      expect(v2Update?.message.source).toMatchObject({
        kind: 'system-prompt',
        reset: true,
        complete: true,
      });
      const v2Text = extractTextContent(v2Update?.message.content ?? []);
      expect(v2Text).toContain('STORY_TIER0_V2_PREFIX');
      expect(v2Text).not.toContain('STORY_TIER0_PREFIX');

      // Once committed, subsequent turns settle back to 0 system updates (KV cache stabilized on v2).
      if (v2Update !== undefined) {
        storySession.append(
          'system/message',
          { turn: 3, step: 1, message: v2Update.message },
          v2Update.intent,
        );
      }
      const turn4Assembly = await storyCtx.systemPrompt.assemble(
        assembleContextFor(storyAgent, signal),
      );
      expect(turn4Assembly.systemUpdates(false)).toHaveLength(0);
    } finally {
      detachStory();
      await storyCtx.fiber.dispose();
    }
  });
});
