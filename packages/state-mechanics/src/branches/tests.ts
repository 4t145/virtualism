import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Context } from '@deepseek-ai/cordis';
import {
  type Agent,
  type AgentHandle,
  type AgentRegistry,
  agentEvents,
  type CreateAgentFromDataOptions,
  type CreateAgentOptions,
} from '@deepseek-ai/dsh-agent';
import {
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage,
  type LlmCallConfig,
  ReasoningEffortId,
  ToolCallId,
  type UserMessage,
} from '@deepseek-ai/dsh-llm';
import {
  SESSION_FORMAT_VERSION,
  type Session,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import '@deepseek-ai/dsh-session-query-sqlite';
import SessionStore, {
  appendPluginRecord,
  pluginRecordOf,
  Session as SessionImpl,
} from '@deepseek-ai/dsh-session-store';
import VirtualismPromptsService from '@virtualism/prompt-composer';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  formatCasAssetUri,
  type ImageGenGenerateInput,
  type LayerId,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseAssetUri,
  parseCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  type SqliteDatabaseFace,
  storyImageRegenPayloadSchema,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
  type VirtualismImageGenFace,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { VirtualismBranchOrchestrator } from '../branches.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';
import { installGenerationParamsMiddleware } from '../request-params.ts';
import { registerStateMechanicsRpcHandlers } from '../rpc-handlers.ts';

function createTestVirtualismDb(): {
  readonly service: VirtualismDbServiceFace;
  readonly close: () => void;
} {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      module_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      applied_at_ms INTEGER NOT NULL,
      PRIMARY KEY (module_id, version)
    );
  `);

  const dbFace: SqliteDatabaseFace = {
    exec(sql: string): void {
      sqlite.exec(sql);
    },
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      return {
        run: (...params: unknown[]) => stmt.run(...(params as Parameters<typeof stmt.run>)),
        get: (...params: unknown[]) =>
          stmt.get(...(params as Parameters<typeof stmt.get>)) as
            | Record<string, unknown>
            | undefined,
        all: (...params: unknown[]) =>
          stmt.all(...(params as Parameters<typeof stmt.all>)) as Record<string, unknown>[],
      };
    },
  };

  return {
    service: {
      dbPath: ':memory:',
      db: dbFace,
      migrate(moduleId: string, version: number, sql: string): void {
        const existing = sqlite
          .prepare('SELECT 1 FROM schema_migrations WHERE module_id = ? AND version = ?')
          .get(moduleId, version);
        if (existing !== undefined) {
          return;
        }
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          sqlite.exec(sql);
          sqlite
            .prepare(
              'INSERT INTO schema_migrations (module_id, version, applied_at_ms) VALUES (?, ?, ?)',
            )
            .run(moduleId, version, Date.now());
          sqlite.exec('COMMIT');
        } catch (err: unknown) {
          if (sqlite.isTransaction) {
            sqlite.exec('ROLLBACK');
          }
          throw err;
        }
      },
      withTransaction<T>(fn: (db: SqliteDatabaseFace) => T): T {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const result = fn(dbFace);
          sqlite.exec('COMMIT');
          return result;
        } catch (err: unknown) {
          if (sqlite.isTransaction) {
            sqlite.exec('ROLLBACK');
          }
          throw err;
        }
      },
    },
    close: () => sqlite.close(),
  };
}

interface InMemorySessionDataLike {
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
    options: {
      readonly at: SessionSeq;
      readonly meta?: { readonly parentSession?: SessionId; readonly cwd?: string };
    },
  ): Promise<InMemorySessionDataLike>;
  append(events: readonly SessionEvent[]): void;
  flush(): Promise<void>;
  close(): Promise<void>;
  readonlyView(): InMemorySessionDataLike;
}

function createForkableSessionData(
  id: SessionId,
  initialEvents: readonly SessionEvent[] = [],
  inheritedCount = 0,
  parentSession?: SessionId,
  cwd?: string,
): InMemorySessionDataLike {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    isSeeded: inheritedCount > 0,
    ...(parentSession !== undefined ? { parentSession } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
  });
  const log: SessionEvent[] = [...initialEvents];

  const data: InMemorySessionDataLike = {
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
      return createForkableSessionData(
        childId,
        prefix,
        prefix.length,
        options.meta?.parentSession,
        options.meta?.cwd ?? header.cwd,
      );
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

async function makeTestHarness(sessionsRoot?: string) {
  const ctx = new Context();
  await ctx.plugin(SessionStore).await();
  await ctx.plugin(SessionProjectionRegistry).await();
  await ctx.plugin(VirtualismPromptsService).await();

  const dbHolder = createTestVirtualismDb();
  const dataBySessionId = new Map<SessionId, InMemorySessionDataLike>();
  const agentsBySessionId = new Map<
    SessionId,
    { agent: Agent; followups: UserMessage[]; cancelled: boolean; status: 'idle' | 'running' }
  >();
  const detachers: Array<() => void> = [];
  const detacherBySessionId = new Map<SessionId, () => void>();
  const resumedSessionIds: SessionId[] = [];
  let latestTier0TextFn: (() => string) | undefined;

  ctx.provide('systemPrompt', {
    section: (spec: { readonly name?: string; readonly text?: () => string }) => {
      if (spec.name === 'virtualism:tier0' && typeof spec.text === 'function') {
        latestTier0TextFn = spec.text;
      }
      return () => undefined;
    },
  } as unknown as Context['systemPrompt']);

  const clockworkId = parseLayerId('clockwork');
  const elenaLayerId = parseLayerId('elena');
  const scenarioLayerId = parseLayerId('fog-mystery');
  const elenaId = parseCharacterId('elena');
  const avatar = parseCasAssetUri(
    'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  );

  const clockworkLayer: PromptLayerDef = {
    id: clockworkId,
    version: '1.0.0',
    title: 'Clockwork',
    archetype: 'lore',
    playable: false,
    sections: {
      'world:law-1': { order: 1, content: 'Steam rules.' },
    },
    state: {
      fieldsPatch: {
        hp: { kind: 'integer', min: 0, max: 20 },
        secretKey: { kind: 'string', visibility: 'secret' },
      },
      initialStateMerge: { hp: 10, secretKey: 'hidden' },
    },
  };

  const elenaLayer: PromptLayerDef = {
    id: elenaLayerId,
    version: '1.0.0',
    title: 'Elena',
    archetype: 'persona',
    playable: false,
    sections: {
      'persona:elena': { order: 200, actor: elenaId, content: 'Detective.' },
    },
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        actors: {
          [elenaId]: {
            id: elenaId,
            name: 'Elena',
            presentation: { avatar },
          },
        },
      },
    },
  };

  const scenarioLayer: PromptLayerDef = {
    id: scenarioLayerId,
    version: '1.0.0',
    title: 'Fog Mystery',
    archetype: 'recipe',
    playable: true,
    includes: [clockworkId, elenaLayerId],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      [BUILTIN_CAPABILITY_IDS.mechanics]: true,
    },
  };

  const layersById = new Map<LayerId, PromptLayerDef>([
    [clockworkId, clockworkLayer],
    [elenaLayerId, elenaLayer],
    [scenarioLayerId, scenarioLayer],
  ]);

  const assets: VirtualismAssetsServiceFace = {
    listAssets: () => ({
      packages: [],
      layers: [...layersById.values()],
      pendingCodeTrust: [],
    }),
    getLayer: (id) => layersById.get(id),
    listLayers: () => [...layersById.values()],
    saveLayer: (layer) => {
      layersById.set(layer.id, layer);
      return layer;
    },
    deleteLayer: (id) => layersById.delete(id),
    readCasAsset: async () => undefined,
    approveCodeTrust: async (stagingId) => ({ stagingId, status: 'rejected' }),
    exportBundle: async () => {
      throw new Error('not used');
    },
  };

  function makeLiveAgent(session: Session): AgentHandle {
    const entry = {
      followups: [] as UserMessage[],
      cancelled: false,
      status: 'idle' as 'idle' | 'running',
      agent: null as unknown as Agent,
    };
    const agent: Agent = {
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
      get status() {
        return entry.status;
      },
      ctx,
      cancel: () => {
        entry.cancelled = true;
        entry.status = 'idle';
      },
      whenIdle: async () => {
        // immediate idle after cancel
      },
      runMaintenance: async (task) => task(new AbortController().signal),
      send: () => {
        // no-op
      },
      followup: (msg) => {
        entry.followups.push(msg);
      },
      steer: () => {
        // no-op
      },
      inject: () => {
        // no-op
      },
    };
    entry.agent = agent;
    agentsBySessionId.set(session.id, entry);
    return {
      agent,
      dispose: async () => {
        agentsBySessionId.delete(session.id);
      },
    };
  }

  const fakeAgents = {
    get: (id: SessionId) => agentsBySessionId.get(id)?.agent,
    create: async (options: CreateAgentOptions): Promise<AgentHandle> => {
      const data = createForkableSessionData(
        options.sessionId,
        [],
        0,
        options.meta?.parentSession,
        options.meta?.cwd,
      );
      dataBySessionId.set(options.sessionId, data);
      const session = SessionImpl.fromData(data, { mode: 'create' });
      const detach = ctx.sessions.enter(session);
      detachers.push(detach);
      detacherBySessionId.set(options.sessionId, detach);
      ctx.sessions.announce(session);
      const handle = makeLiveAgent(session);
      if (options.setup !== undefined) {
        await options.setup(ctx, handle.agent);
      }
      return handle;
    },
    createFromData: async (
      rawData: InMemorySessionDataLike,
      options: CreateAgentFromDataOptions,
    ): Promise<AgentHandle> => {
      dataBySessionId.set(rawData.header.id, rawData);
      const session = SessionImpl.fromData(rawData, { mode: options.mode });
      detachers.push(ctx.sessions.enter(session));
      ctx.sessions.announce(session);
      return makeLiveAgent(session);
    },
    resume: async (options: {
      readonly resumeSessionId: SessionId;
      readonly setup?: (agentCtx: Context, agent: Agent) => Promise<void> | void;
    }): Promise<AgentHandle> => {
      resumedSessionIds.push(options.resumeSessionId);
      const data = dataBySessionId.get(options.resumeSessionId);
      if (data === undefined) {
        throw new Error(`Cannot resume missing session ${options.resumeSessionId}`);
      }
      const existingLive = ctx.sessions.get(options.resumeSessionId);
      const session = existingLive ?? SessionImpl.fromData(data, { mode: 'restore' });
      if (existingLive === undefined) {
        const detach = ctx.sessions.enter(session);
        detachers.push(detach);
        detacherBySessionId.set(options.resumeSessionId, detach);
        ctx.sessions.announce(session);
      }
      const handle = makeLiveAgent(session);
      if (options.setup !== undefined) {
        await options.setup(ctx, handle.agent);
      }
      return {
        agent: handle.agent,
        dispose: async () => {
          await handle.dispose();
          if (existingLive === undefined) {
            detacherBySessionId.get(options.resumeSessionId)?.();
            detacherBySessionId.delete(options.resumeSessionId);
          }
        },
      };
    },
  } as unknown as AgentRegistry;

  const fakeSessionQuery = {
    observeSession: async (sessionId: SessionId) => {
      const data = dataBySessionId.get(sessionId);
      if (data === undefined) {
        throw new Error(`Session ${sessionId} not found`);
      }
      const events = data.snapshotEvents();
      return {
        source: 'live' as const,
        header: data.header,
        inheritedEventCount: data.inheritedEventCount,
        events,
        cursor: events.length > 0 ? SessionSeq(events.length - 1) : -1,
        data,
        retain() {
          return this;
        },
        [Symbol.dispose]() {
          // no-op
        },
      };
    },
  } as unknown as Context['sessionQuery'];

  return {
    ctx,
    dbHolder,
    assets,
    fakeAgents,
    fakeSessionQuery,
    agentsBySessionId,
    resumedSessionIds,
    readLatestTier0Text: () => latestTier0TextFn?.(),
    detachLiveSession: (sessionId: SessionId) => {
      detacherBySessionId.get(sessionId)?.();
      detacherBySessionId.delete(sessionId);
      agentsBySessionId.delete(sessionId);
    },
    scenarioLayerId,
    sessionsRoot,
    cleanup: async () => {
      for (const detach of detachers) {
        detach();
      }
      dbHolder.close();
      await ctx.fiber.dispose();
    },
  };
}

function appendSimulatedTurn(
  session: Session,
  turn: number,
  userText: string,
  assistantText: string,
): void {
  session.append('turn/start', { turn });
  session.append('step/start', { turn, step: 1 });
  session.append(
    'user/message',
    createUserMessage({ content: [{ type: 'text', text: userText }], source: { kind: 'user' } }),
    { surfaceOp: 'append' },
  );
  session.append(
    'assistant/message',
    {
      turn,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text: assistantText }],
        source: { provider: 'deepseek', model: 'deepseek-chat' },
      }),
      usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: turn > 1 ? 80 : 0 },
      stream: [],
    },
    { surfaceOp: 'append' },
  );
  session.append('step/end', { turn, step: 1 });
  session.append('turn/end', { turn, reason: { kind: 'completed' } });
}

describe('branches DAG, nested swipes, local actions, and turn cache diagnostics', () => {
  it('groups siblings accurately across multi-level nested swipes and editAndForkTurn', async () => {
    const h = await makeTestHarness();

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const signal = new AbortController().signal;
      const created = await orchestrator.createFromLayers(
        { entryLayerIds: [h.scenarioLayerId] },
        signal,
      );
      const rootId = created.sessionId;
      const rootSession = h.ctx.sessions.get(rootId);
      expect(rootSession).toBeDefined();
      if (rootSession === undefined) return;

      // Play Turn 1 & Turn 2 on root
      appendSimulatedTurn(
        rootSession,
        1,
        'Hello Elena',
        '<speech char="elena">Greetings.</speech>',
      );
      appendSimulatedTurn(rootSession, 2, 'Inspect the clock', '<narration>Tick tock.</narration>');

      // Swipe Turn 2 from root -> C1
      const c1 = await orchestrator.swipeTurn({ sessionId: rootId, turn: 2 }, signal);
      expect(c1.lineageRootId).toBe(rootId);
      expect(c1.parentSessionId).toBe(rootId);
      expect(c1.forkTurn).toBe(2);
      const c1Entry = h.agentsBySessionId.get(c1.sessionId);
      expect(c1Entry?.followups.length).toBe(1);
      expect(c1Entry?.followups[0]?.content).toEqual([{ type: 'text', text: 'Inspect the clock' }]);

      // Simulate Turn 2 completing on C1, then swipe Turn 2 AGAIN from C1 -> C2 (nested swipe!)
      const c1Session = h.ctx.sessions.get(c1.sessionId);
      expect(c1Session).toBeDefined();
      if (c1Session === undefined) return;
      appendSimulatedTurn(
        c1Session,
        2,
        'Inspect the clock',
        '<narration>Alternate tick.</narration>',
      );

      const c2 = await orchestrator.editAndForkTurn(
        { sessionId: c1.sessionId, turn: 2, editedPrompt: 'Break the clock instead' },
        signal,
      );
      expect(c2.lineageRootId).toBe(rootId);
      expect(c2.parentSessionId).toBe(c1.sessionId);
      expect(c2.forkAnchorSeq).toBe(c1.forkAnchorSeq);
      const c2Entry = h.agentsBySessionId.get(c2.sessionId);
      expect(c2Entry?.followups[0]?.content).toEqual([
        { type: 'text', text: 'Break the clock instead' },
      ]);

      // All three branches [root, C1, C2] must appear in listSiblings at Turn 2 from ANY sibling!
      const sibsFromRoot = await orchestrator.listSiblings({ sessionId: rootId, turn: 2 }, signal);
      expect(sibsFromRoot.siblings.map((s) => s.sessionId)).toEqual([
        rootId,
        c1.sessionId,
        c2.sessionId,
      ]);
      expect(sibsFromRoot.activeIndex).toBe(0);

      const sibsFromC1 = await orchestrator.listSiblings(
        { sessionId: c1.sessionId, turn: 2 },
        signal,
      );
      expect(sibsFromC1.siblings.map((s) => s.sessionId)).toEqual([
        rootId,
        c1.sessionId,
        c2.sessionId,
      ]);
      expect(sibsFromC1.activeIndex).toBe(1);

      const sibsFromC2 = await orchestrator.listSiblings(
        { sessionId: c2.sessionId, turn: 2 },
        signal,
      );
      expect(sibsFromC2.siblings.map((s) => s.sessionId)).toEqual([
        rootId,
        c1.sessionId,
        c2.sessionId,
      ]);
      expect(sibsFromC2.activeIndex).toBe(2);

      // Now play Turn 3 on C1 and swipe Turn 3 -> D1 (child of C1 at Turn 3)
      appendSimulatedTurn(c1Session, 3, 'Look upstairs', '<narration>Stairs creak.</narration>');
      const d1 = await orchestrator.swipeTurn({ sessionId: c1.sessionId, turn: 3 }, signal);

      // D1's Turn 3 siblings are [C1, D1]
      const sibsD1Turn3 = await orchestrator.listSiblings(
        { sessionId: d1.sessionId, turn: 3 },
        signal,
      );
      expect(sibsD1Turn3.siblings.map((s) => s.sessionId)).toEqual([c1.sessionId, d1.sessionId]);
      expect(sibsD1Turn3.activeIndex).toBe(1);

      // D1 querying Turn 2 still sees [root, C1, C2] with activeIndex = 1 (its ancestor C1)!
      const sibsD1Turn2 = await orchestrator.listSiblings(
        { sessionId: d1.sessionId, turn: 2 },
        signal,
      );
      expect(sibsD1Turn2.siblings.map((s) => s.sessionId)).toEqual([
        rootId,
        c1.sessionId,
        c2.sessionId,
      ]);
      expect(sibsD1Turn2.activeIndex).toBe(1);

      // submitLocalAction updates public state, rejects secret writes, and enqueues pendingSummaries
      const localRes = await orchestrator.submitLocalAction(
        {
          sessionId: rootId,
          surfaceId: 'inv-panel',
          actionId: 'drink-tonic',
          stateMerge: { hp: { $delta: 5 }, secretKey: 'tamper' },
          summaryForNextTurn: 'Player drank a Brass Tonic.',
        },
        signal,
      );
      expect(localRes.ok).toBe(true);
      expect(localRes.publicWorldState).toEqual({ hp: 15 });
      expect(localRes.reconciledNotes).toContain('secret_field_protected:secretKey');
      expect(localRes.pendingSummaries).toEqual(['Player drank a Brass Tonic.']);
    } finally {
      await h.cleanup();
    }
  });

  it('queries sessions.sqlite read-only, coalesces NULL tokens to 0, and classifies missAttribution priorities', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'vt-diag-test-'));
    const segmentsDir = join(tempRoot, '.segments');
    mkdirSync(segmentsDir, { recursive: true });
    const sqlitePath = join(segmentsDir, 'sessions.sqlite');

    const setupDb = new DatabaseSync(sqlitePath);
    setupDb.exec(`
      CREATE TABLE session_summary (
        session_id TEXT PRIMARY KEY,
        inherited_count INTEGER NOT NULL
      );
      CREATE TABLE session_llm_calls (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        turn INTEGER,
        step INTEGER,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        output_tokens INTEGER,
        reasoning_tokens INTEGER
      );
      CREATE TABLE session_compactions (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL
      );
    `);

    const rootSessId = SessionId('diag-root-1');
    const forkSessId = SessionId('diag-fork-2');

    // Root session: turn 1 step 1 (cold-start, NULL cache tokens), turn 2 step 1 (normal-incremental),
    // compaction at seq 15, turn 3 step 1 at seq 20 (compaction-rebaseline)
    setupDb.prepare('INSERT INTO session_summary VALUES (?, ?)').run(rootSessId, 0);
    const insertCall = setupDb.prepare(
      'INSERT INTO session_llm_calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertCall.run(rootSessId, 5, 1, 1, 'deepseek', 'deepseek-chat', 500, null, null, 120, null);
    insertCall.run(rootSessId, 12, 2, 1, 'deepseek', 'deepseek-chat', 80, 520, 0, 110, 40);
    setupDb.prepare('INSERT INTO session_compactions VALUES (?, ?)').run(rootSessId, 15);
    insertCall.run(rootSessId, 20, 3, 1, 'deepseek', 'deepseek-chat', 300, 150, 0, 90, 0);

    // Forked session: inherited_count = 10, inherited call at seq 5, first own call at seq 14 -> branch-fork!
    setupDb.prepare('INSERT INTO session_summary VALUES (?, ?)').run(forkSessId, 10);
    insertCall.run(forkSessId, 5, 1, 1, 'deepseek', 'deepseek-chat', 500, null, null, 120, null);
    insertCall.run(forkSessId, 14, 2, 1, 'deepseek', 'deepseek-chat', 95, 500, null, 130, null);
    insertCall.run(forkSessId, 22, 3, 1, 'deepseek', 'deepseek-chat', 60, 620, null, 100, null);
    setupDb.close();

    const h = await makeTestHarness(tempRoot);

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      // Seed lore-tick records on rootSessId via in-memory session store so activatedLoreIds merge in!
      const handle = await h.fakeAgents.create({ sessionId: rootSessId });
      appendPluginRecord(handle.agent.session, PLUGIN_RECORD_TYPES.loreTick, {
        turn: 2,
        activeLoreIds: ['rusty-key'],
        activeRuleIds: ['low-sanity'],
        stickyTimers: {},
      });

      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
        sessionsRoot: tempRoot,
      });

      const signal = new AbortController().signal;
      const rootDiag = await orchestrator.diagnosticsTurnCache({ sessionId: rootSessId }, signal);
      expect(rootDiag.diagnostics).toHaveLength(3);
      expect(rootDiag.diagnostics[0]).toEqual({
        turn: 1,
        step: 1,
        provider: 'deepseek',
        model: 'deepseek-chat',
        inputTokens: 500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 120,
        reasoningTokens: 0,
        missAttribution: 'cold-start',
        activatedLoreIds: [],
        activatedRuleIds: [],
      });
      expect(rootDiag.diagnostics[1]?.missAttribution).toBe('normal-incremental');
      expect(rootDiag.diagnostics[1]?.activatedLoreIds).toEqual(['rusty-key']);
      expect(rootDiag.diagnostics[1]?.activatedRuleIds).toEqual(['low-sanity']);
      expect(rootDiag.diagnostics[2]?.missAttribution).toBe('compaction-rebaseline');

      const forkDiag = await orchestrator.diagnosticsTurnCache({ sessionId: forkSessId }, signal);
      expect(forkDiag.diagnostics).toHaveLength(3);
      expect(forkDiag.diagnostics[0]?.missAttribution).toBe('normal-incremental');
      expect(forkDiag.diagnostics[1]?.missAttribution).toBe('branch-fork');
      expect(forkDiag.diagnostics[2]?.missAttribution).toBe('normal-incremental');
    } finally {
      await h.cleanup();
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('cancels an active running agent before forking and registers/disposes all 6 /virtualism RPC endpoints', async () => {
    const h = await makeTestHarness();

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const registered = new Map<
        string,
        (payload: unknown, signal: AbortSignal) => Promise<unknown> | unknown
      >();
      const rpcRegistry = {
        register<Req, Res>(
          endpoint: string,
          reqSchema: { parse(v: unknown): Req },
          resSchema: { parse(v: unknown): Res },
          handler: (req: Req, signal: AbortSignal) => Promise<Res> | Res,
        ): () => void {
          registered.set(endpoint, async (payload, signal) => {
            const parsedReq = reqSchema.parse(payload);
            const res = await handler(parsedReq, signal);
            return resSchema.parse(res);
          });
          return () => {
            registered.delete(endpoint);
          };
        },
        async dispatch(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown> {
          const fn = registered.get(endpoint);
          if (fn === undefined) {
            throw new Error(`Unknown endpoint ${endpoint}`);
          }
          return fn(payload, signal);
        },
        listEndpoints(): readonly string[] {
          return [...registered.keys()];
        },
      };

      const disposeRpc = registerStateMechanicsRpcHandlers(rpcRegistry, orchestrator);
      expect([...rpcRegistry.listEndpoints()].sort()).toEqual([
        'branches/editAndForkTurn',
        'branches/listSiblings',
        'branches/swipeTurn',
        'diagnostics/turnCache',
        'layers/previewStack',
        'models/getGenerationParams',
        'models/setDefault',
        'models/setGenerationParams',
        'sessions/createFromLayers',
        'sessions/delete',
        'sessions/getScenarioSyncStatus',
        'sessions/listCatalogMeta',
        'sessions/regenerateStoryImage',
        'sessions/submitLocalAction',
        'sessions/syncScenarioPrompt',
        'sessions/updateCatalogMeta',
        'triggers/probe',
      ]);

      // Verify layers/previewStack, triggers/probe, and sessions/createFromLayers end-to-end via RPC
      const preview = await orchestrator.previewLayerStack(
        {
          entryLayerIds: [h.scenarioLayerId],
          draftTopLayer: {
            id: parseLayerId('draft-tweak'),
            version: '1.0.0',
            title: 'Draft Tweak',
            archetype: 'tweak',
            sections: {
              'custom:note': { order: 450, content: 'Write brisk noir prose.' },
            },
          },
        },
        new AbortController().signal,
      );
      expect(preview.linearizedLayers.map((l) => l.id)).toEqual([
        parseLayerId('clockwork'),
        parseLayerId('elena'),
        parseLayerId('fog-mystery'),
        parseLayerId('draft-tweak'),
      ]);
      expect(preview.compiledTier0).toContain('Write brisk noir prose.');
      expect(preview.estimatedPrefixTokens).toBeGreaterThan(0);

      const probeRes = await orchestrator.probeTriggers(
        {
          triggers: [
            {
              id: 'mem:rain',
              order: 10,
              cue: 'rainstorm bus stop umbrella',
              content: 'Waiting under the awning in heavy rain.',
              anchors: [],
              channel: 'lore',
            },
          ],
          queryText: 'Holding an umbrella at the bus stop during a rainstorm.',
        },
        new AbortController().signal,
      );
      expect(probeRes.activeScorerIds).toEqual(['builtin:bm25']);
      expect(probeRes.items.find((i) => i.id === 'mem:rain')?.selected).toBe(true);

      const fromLayers = await orchestrator.createFromLayers(
        { entryLayerIds: [h.scenarioLayerId] },
        new AbortController().signal,
      );
      expect(fromLayers.primaryLayerId).toBe(h.scenarioLayerId);
      expect(fromLayers.layerOrder).toEqual([
        parseLayerId('clockwork'),
        parseLayerId('elena'),
        parseLayerId('fog-mystery'),
      ]);
      expect(fromLayers.mode).toBe('dm');
      expect(fromLayers.activeToolNames).toEqual(['commit_turn_effects', 'resolve_mechanic']);

      // Monoid identity `Id` (`entryLayerIds: []`): zero layers -> 0 tools, empty Tier 0, pure native LLM chat
      const identitySession = await orchestrator.createFromLayers(
        { entryLayerIds: [] },
        new AbortController().signal,
      );
      expect(identitySession.primaryLayerId).toBe(parseLayerId('identity'));
      expect(identitySession.layerOrder).toEqual([]);
      expect(identitySession.activeToolNames).toEqual([]);

      // Unsaved inline `draftTopLayer` stacked atop existing layers launches faithfully without requiring prior save
      const withDraftTop = await orchestrator.createFromLayers(
        {
          entryLayerIds: [h.scenarioLayerId],
          draftTopLayer: {
            id: parseLayerId('canvas-draft-tweak'),
            version: '1.0.0',
            title: 'Canvas Draft',
            archetype: 'tweak',
            sections: {
              'custom:live-tweak': { order: 460, content: 'Unsaved live composer tweak prose.' },
            },
            capabilities: {
              a2ui: true,
            },
          },
        },
        new AbortController().signal,
      );
      expect(withDraftTop.primaryLayerId).toBe(h.scenarioLayerId);
      expect(withDraftTop.layerOrder).toEqual([
        parseLayerId('clockwork'),
        parseLayerId('elena'),
        parseLayerId('fog-mystery'),
        parseLayerId('canvas-draft-tweak'),
      ]);
      expect(withDraftTop.activeToolNames).toEqual([
        'commit_turn_effects',
        'render_a2ui',
        'resolve_mechanic',
      ]);
      const draftSession = h.ctx.sessions.get(withDraftTop.sessionId);
      expect(draftSession).toBeDefined();
      if (draftSession !== undefined) {
        const lock = h.ctx.virtualismPrompts.scenarioStateOf(draftSession);
        expect(lock?.compiledTier0).toContain('Unsaved live composer tweak prose.');
      }

      // Standalone `draftTopLayer` on 0-layer Identity (`entryLayerIds: []`)
      const scratchDraftSession = await orchestrator.createFromLayers(
        {
          entryLayerIds: [],
          draftTopLayer: {
            id: parseLayerId('scratch-draft'),
            version: '1.0.0',
            title: 'Scratch Draft',
            archetype: 'tweak',
            sections: {
              'persona:scratch': { order: 100, content: 'You are a nocturnal radio host.' },
            },
          },
        },
        new AbortController().signal,
      );
      expect(scratchDraftSession.primaryLayerId).toBe(parseLayerId('scratch-draft'));
      expect(scratchDraftSession.layerOrder).toEqual([parseLayerId('scratch-draft')]);
      expect(scratchDraftSession.activeToolNames).toEqual([]);

      const signal = new AbortController().signal;
      const defaultModelRes = await rpcRegistry.dispatch(
        'models/setDefault',
        { provider: 'google', model: 'gemini-2.5-pro' },
        signal,
      );
      expect(defaultModelRes).toEqual({ provider: 'google', model: 'gemini-2.5-pro' });
      const createdRaw = await rpcRegistry.dispatch(
        'sessions/createFromLayers',
        { entryLayerIds: [h.scenarioLayerId] },
        signal,
      );
      expect(createdRaw).toMatchObject({ primaryLayerId: h.scenarioLayerId, mode: 'dm' });
      const createdId = (createdRaw as { sessionId: SessionId }).sessionId;
      const rootSession = h.ctx.sessions.get(createdId);
      expect(rootSession).toBeDefined();
      if (rootSession === undefined) return;
      expect(rootSession.header.cwd).toBeDefined();
      expect(rootSession.header.cwd?.startsWith('/')).toBe(true);

      appendSimulatedTurn(rootSession, 1, 'Open door', '<narration>Door opens.</narration>');

      // Simulate active running agent before swipeTurn -> must cancel + wait before fork
      const entry = h.agentsBySessionId.get(createdId);
      expect(entry).toBeDefined();
      if (entry !== undefined) {
        entry.status = 'running';
      }
      await rpcRegistry.dispatch('branches/swipeTurn', { sessionId: createdId, turn: 1 }, signal);
      expect(entry?.cancelled).toBe(true);

      // Reversibility: disposing removes all 6 endpoints cleanly
      disposeRpc();
      expect(rpcRegistry.listEndpoints()).toEqual([]);
    } finally {
      await h.cleanup();
    }
  });

  it('invokes reversible multi-actor room fork hook on room-turn swipes and fails fast when unregistered', async () => {
    const h = await makeTestHarness();

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const signal = new AbortController().signal;
      const created = await orchestrator.createFromLayers(
        { entryLayerIds: [h.scenarioLayerId] },
        signal,
      );
      const roomId = created.sessionId;
      const roomSession = h.ctx.sessions.get(roomId);
      expect(roomSession).toBeDefined();
      if (roomSession === undefined) return;

      const elenaId = parseCharacterId('elena');
      appendPluginRecord(roomSession, PLUGIN_RECORD_TYPES.roomTurn, {
        roomTurn: 1,
        entriesAdded: [
          {
            roomSeq: 1,
            roomTurn: 1,
            speakerKind: 'player',
            speakerId: 'player',
            markdown: 'Whisper to Elena',
            visibility: { whisperTo: elenaId },
          },
        ],
        actorChildSessions: {},
        lastDeliveredRoomSeq: {},
        actorCheckpointSeqs: {},
      });
      const turn1Seq = SessionSeq(roomSession.seq - 1);

      appendPluginRecord(roomSession, PLUGIN_RECORD_TYPES.roomTurn, {
        roomTurn: 2,
        entriesAdded: [
          {
            roomSeq: 2,
            roomTurn: 2,
            speakerKind: 'player',
            speakerId: 'player',
            markdown: 'Open the brass door',
            visibility: 'public',
          },
        ],
        actorChildSessions: {},
        lastDeliveredRoomSeq: {},
        actorCheckpointSeqs: {},
      });

      // Fails fast when no multi-actor fork hook is registered
      await expect(orchestrator.swipeTurn({ sessionId: roomId, turn: 2 }, signal)).rejects.toThrow(
        /multi-actor hook/i,
      );

      const hookCalls: Array<{
        readonly sourceRoomSessionId: SessionId;
        readonly forkedRoomSessionId: SessionId;
        readonly forkTurn: number;
        readonly prompt: string;
        readonly isRoomTurnDispatch: boolean;
      }> = [];
      const disposeHook = orchestrator.registerMultiActorRoomForkHook((ctx) => {
        hookCalls.push({
          sourceRoomSessionId: ctx.sourceRoomSessionId,
          forkedRoomSessionId: ctx.forkedRoomSession.id,
          forkTurn: ctx.forkTurn,
          prompt: ctx.prompt,
          isRoomTurnDispatch: ctx.isRoomTurnDispatch,
        });
      });

      const swiped = await orchestrator.swipeTurn({ sessionId: roomId, turn: 2 }, signal);
      expect(swiped.forkAnchorSeq).toBe(turn1Seq);
      expect(hookCalls).toEqual([
        {
          sourceRoomSessionId: roomId,
          forkedRoomSessionId: swiped.sessionId,
          forkTurn: 2,
          prompt: 'Open the brass door',
          isRoomTurnDispatch: true,
        },
      ]);

      // Reversibility: disposing hook restores fail-fast behavior
      disposeHook();
      await expect(orchestrator.swipeTurn({ sessionId: roomId, turn: 2 }, signal)).rejects.toThrow(
        /multi-actor hook/i,
      );
    } finally {
      await h.cleanup();
    }
  });

  it('persists session catalog metadata, inherits scenario/cluster on swipeTurn, backfills scenarioLock lazily, and deletes sessions atomically', async () => {
    const h = await makeTestHarness();
    const observeCalls: SessionId[] = [];
    const countingSessionQuery = {
      observeSession: async (sessionId: SessionId, opts?: { readonly signal?: AbortSignal }) => {
        observeCalls.push(sessionId);
        return h.fakeSessionQuery.observeSession(sessionId, opts);
      },
    } as unknown as Context['sessionQuery'];

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: countingSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const signal = new AbortController().signal;

      // 1. createFromLayers records scenario_id for both story projects and pure native chat ('identity')
      const storyCreated = await orchestrator.createFromLayers(
        { entryLayerIds: [h.scenarioLayerId] },
        signal,
      );
      const pureChatCreated = await orchestrator.createFromLayers({ entryLayerIds: [] }, signal);

      const initialMeta = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [storyCreated.sessionId, pureChatCreated.sessionId] },
        signal,
      );
      const storyMeta0 = initialMeta.items.find((m) => m.sessionId === storyCreated.sessionId);
      const pureMeta0 = initialMeta.items.find((m) => m.sessionId === pureChatCreated.sessionId);
      expect(storyMeta0).toMatchObject({
        sessionId: storyCreated.sessionId,
        pinned: false,
        bookmarked: false,
        archived: false,
        deleted: false,
        scenarioId: 'fog-mystery',
      });
      expect(pureMeta0).toMatchObject({
        sessionId: pureChatCreated.sessionId,
        scenarioId: 'identity',
      });

      // 2. updateCatalogMeta updates specified fields, leaves unspecified unchanged, and clears with null
      const updated1 = await orchestrator.updateSessionCatalogMeta(
        {
          sessionId: storyCreated.sessionId,
          pinned: true,
          bookmarked: true,
          customTitle: 'Midnight Clockwork Run',
          clusterLabel: 'Main Campaign',
        },
        signal,
      );
      expect(updated1.meta).toMatchObject({
        sessionId: storyCreated.sessionId,
        pinned: true,
        bookmarked: true,
        archived: false,
        deleted: false,
        customTitle: 'Midnight Clockwork Run',
        clusterLabel: 'Main Campaign',
        scenarioId: 'fog-mystery',
      });

      // Partial update preserves existing pinned/bookmarked/customTitle/clusterLabel
      const updated2 = await orchestrator.updateSessionCatalogMeta(
        {
          sessionId: storyCreated.sessionId,
          archived: true,
        },
        signal,
      );
      expect(updated2.meta).toMatchObject({
        pinned: true,
        bookmarked: true,
        archived: true,
        customTitle: 'Midnight Clockwork Run',
        clusterLabel: 'Main Campaign',
      });

      // 3. Forking via swipeTurn inherits parent's full catalog metadata + exposes branch lineage
      const storySession = h.ctx.sessions.get(storyCreated.sessionId);
      expect(storySession).toBeDefined();
      if (storySession === undefined) return;
      appendSimulatedTurn(storySession, 1, 'Inspect clock', '<narration>Gears whir.</narration>');

      const forked = await orchestrator.swipeTurn(
        { sessionId: storyCreated.sessionId, turn: 1 },
        signal,
      );
      const forkedList = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [storyCreated.sessionId, forked.sessionId] },
        signal,
      );
      expect(forkedList.items).toHaveLength(2);
      const rootListed = forkedList.items.find((m) => m.sessionId === storyCreated.sessionId);
      const childListed = forkedList.items.find((m) => m.sessionId === forked.sessionId);
      expect(rootListed).toMatchObject({
        sessionId: storyCreated.sessionId,
        lineageRootId: storyCreated.sessionId,
      });
      expect(Object.hasOwn(rootListed ?? {}, 'parentSessionId')).toBe(false);
      expect(childListed).toMatchObject({
        sessionId: forked.sessionId,
        pinned: true,
        bookmarked: true,
        archived: true,
        deleted: false,
        customTitle: 'Midnight Clockwork Run',
        scenarioId: 'fog-mystery',
        clusterLabel: 'Main Campaign',
        lineageRootId: storyCreated.sessionId,
        parentSessionId: storyCreated.sessionId,
      });

      // Null clears customTitle and clusterLabel cleanly and propagates across the entire lineage
      const cleared = await orchestrator.updateSessionCatalogMeta(
        {
          sessionId: storyCreated.sessionId,
          archived: false,
          customTitle: null,
          clusterLabel: null,
        },
        signal,
      );
      expect(cleared.meta.customTitle).toBeUndefined();
      expect(cleared.meta.clusterLabel).toBeUndefined();
      expect(cleared.meta.archived).toBe(false);
      expect(cleared.meta.pinned).toBe(true);
      expect(cleared.meta.lineageRootId).toBe(storyCreated.sessionId);

      const childAfterClear = (
        await orchestrator.listSessionCatalogMeta({ sessionIds: [forked.sessionId] }, signal)
      ).items[0];
      expect(childAfterClear).toMatchObject({
        sessionId: forked.sessionId,
        pinned: true,
        bookmarked: true,
        archived: false,
        lineageRootId: storyCreated.sessionId,
        parentSessionId: storyCreated.sessionId,
      });
      expect(childAfterClear?.customTitle).toBeUndefined();
      expect(childAfterClear?.clusterLabel).toBeUndefined();

      // 4. Lazy backfill for pre-existing session without a session_catalog_meta row
      const legacyId = SessionId('vt-legacy-preexisting');
      const legacyHandle = await h.fakeAgents.create({ sessionId: legacyId });
      const legacyCompiled = h.ctx.virtualismPrompts.compileLayerStackLock({
        folded: foldLayerStack([]),
        primaryScenarioId: parseScenarioId('fog-mystery'),
      });
      expect(legacyCompiled.ok).toBe(true);
      if (legacyCompiled.ok) {
        appendPluginRecord(
          legacyHandle.agent.session,
          PLUGIN_RECORD_TYPES.scenarioLock,
          legacyCompiled.payload,
        );
      }

      // Create a cold session: detach from live SessionStore so backfill must read via sessionQuery.observeSession
      const coldLegacyId = SessionId('vt-cold-legacy');
      const coldHandle = await h.fakeAgents.create({ sessionId: coldLegacyId });
      if (legacyCompiled.ok) {
        appendPluginRecord(
          coldHandle.agent.session,
          PLUGIN_RECORD_TYPES.scenarioLock,
          legacyCompiled.payload,
        );
      }
      h.detachLiveSession(coldLegacyId);
      expect(h.ctx.sessions.get(coldLegacyId)).toBeUndefined();

      const missingId = SessionId('vt-missing-external');
      observeCalls.length = 0;

      const backfilled1 = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [legacyId, coldLegacyId, missingId] },
        signal,
      );
      expect(backfilled1.items.find((m) => m.sessionId === legacyId)?.scenarioId).toBe(
        'fog-mystery',
      );
      expect(backfilled1.items.find((m) => m.sessionId === coldLegacyId)?.scenarioId).toBe(
        'fog-mystery',
      );
      expect(backfilled1.items.find((m) => m.sessionId === missingId)).toBeUndefined();
      // Cold legacy + missing were observed; live legacy resolved directly from prompts.scenarioStateOf
      expect(observeCalls).toEqual([coldLegacyId, missingId]);

      // Second call hits SQLite O(1) without calling observeSession for already-backfilled sessions!
      observeCalls.length = 0;
      const backfilled2 = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [legacyId, coldLegacyId] },
        signal,
      );
      expect(observeCalls).toEqual([]);
      expect(backfilled2.items).toHaveLength(2);

      // 5. deleteSessions cancels running agent, marks deleted=1, and cleans up branch_nodes & branch_fork_anchors
      const runningEntry = h.agentsBySessionId.get(forked.sessionId);
      expect(runningEntry).toBeDefined();
      if (runningEntry !== undefined) {
        runningEntry.status = 'running';
      }

      const deleteRes = await orchestrator.deleteSessions(
        { sessionIds: [forked.sessionId, pureChatCreated.sessionId] },
        signal,
      );
      expect(deleteRes.deletedIds).toEqual([forked.sessionId, pureChatCreated.sessionId]);
      expect(runningEntry?.cancelled).toBe(true);

      // listSessionCatalogMeta returns deleted: true so clients filter them out of remote.session.list()
      const afterDelete = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [forked.sessionId, pureChatCreated.sessionId] },
        signal,
      );
      expect(afterDelete.items.find((m) => m.sessionId === forked.sessionId)?.deleted).toBe(true);
      expect(
        afterDelete.items.find((m) => m.sessionId === pureChatCreated.sessionId)?.deleted,
      ).toBe(true);

      // branch_nodes and branch_fork_anchors rows for deleted sessions are removed
      const remainingNode = h.dbHolder.service.db
        .prepare('SELECT session_id FROM branch_nodes WHERE session_id = ?')
        .get(forked.sessionId);
      const remainingAnchor = h.dbHolder.service.db
        .prepare('SELECT session_id FROM branch_fork_anchors WHERE session_id = ?')
        .get(forked.sessionId);
      expect(remainingNode).toBeUndefined();
      expect(remainingAnchor).toBeUndefined();
    } finally {
      await h.cleanup();
    }
  });

  it('merges un-flushed live memory calls over lagging SQLite, tracks max-tokens/tool-calls/request-header params, and synthesizes 0-token failed turns', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'vt-diag-lag-test-'));
    const segmentsDir = join(tempRoot, '.segments');
    mkdirSync(segmentsDir, { recursive: true });
    const sqlitePath = join(segmentsDir, 'sessions.sqlite');

    const setupDb = new DatabaseSync(sqlitePath);
    setupDb.exec(`
      CREATE TABLE session_summary (
        session_id TEXT PRIMARY KEY,
        inherited_count INTEGER NOT NULL
      );
      CREATE TABLE session_llm_calls (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        turn INTEGER,
        step INTEGER,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        output_tokens INTEGER,
        reasoning_tokens INTEGER
      );
    `);

    const sessId = SessionId('diag-lag-sess-1');
    // Simulate SQLite lag: session_summary exists immediately, and Turn 1 was flushed
    // (at seq 4), while Turn 2 (max-tokens empty) and Turn 3 (pre-LLM API error) have NOT
    // been flushed into session_llm_calls yet!
    setupDb.prepare('INSERT INTO session_summary VALUES (?, ?)').run(sessId, 0);
    setupDb.close();

    const h = await makeTestHarness(tempRoot);
    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const handle = await h.fakeAgents.create({ sessionId: sessId });
      const session = handle.agent.session;

      // Turn 1: request/header with params + 1 tool call + visible prose -> completed
      session.append('turn/start', { turn: 1 });
      session.append('step/start', { turn: 1, step: 1 });
      session.append('request/header', {
        header: {
          config: {
            provider: 'google',
            model: 'gemini-4-hydrogen',
            reasoningEffort: ReasoningEffortId('high'),
            temperature: 0.8,
            maxTokens: 16384,
          },
        },
        reason: 'initial',
      });
      session.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [{ type: 'text', text: '<narration>Rain falls.</narration>' }],
            source: { provider: 'google', model: 'gemini-4-hydrogen' },
          }),
          usage: { inputTokens: 1200, outputTokens: 150, reasoningTokens: 80 },
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      const turn1AssistantSeq = SessionSeq(session.seq - 1);
      session.append('tool/call', {
        turn: 1,
        step: 1,
        callId: ToolCallId('call-1'),
        name: 'commit_turn_effects',
        arguments: '{"stateMerge":{"hp":10}}',
      });
      session.append('step/end', { turn: 1, step: 1 });
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

      // Persist ONLY Turn 1 into SQLite (with slightly distinct cache_read_tokens=400 to prove
      // SQLite row is preferred for persisted seqs while newer live seqs are unioned!)
      const writeDb = new DatabaseSync(sqlitePath);
      writeDb
        .prepare('INSERT INTO session_llm_calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(sessId, turn1AssistantSeq, 1, 1, 'google', 'gemini-4-hydrogen', 800, 400, 0, 150, 80);
      writeDb.close();

      // Turn 2 (NOT yet flushed to SQLite!): hits max-tokens burning 65543 reasoning tokens and 0 visible text!
      session.append('turn/start', { turn: 2 });
      session.append('step/start', { turn: 2, step: 1 });
      session.append('request/header', {
        header: {
          config: {
            provider: 'google',
            model: 'gemini-4-hydrogen',
            reasoningEffort: ReasoningEffortId('high'),
            temperature: 0.9,
            maxTokens: 65536,
          },
        },
        reason: 'change',
      });
      session.append(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage({
            content: [{ type: 'reasoning', text: 'Long reasoning chain...' }],
            source: { provider: 'google', model: 'gemini-4-hydrogen' },
          }),
          usage: { inputTokens: 1600, outputTokens: 65543, reasoningTokens: 65543 },
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      session.append('step/end', { turn: 2, step: 1 });
      session.append('turn/end', { turn: 2, reason: { kind: 'max-tokens' } });

      // Turn 3: pre-LLM API error (turn/start + turn/end: error, ZERO assistant/message!)
      session.append('model/selection', {
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: ReasoningEffortId('medium'),
      });
      session.append('turn/start', { turn: 3 });
      session.append('turn/end', {
        turn: 3,
        reason: {
          kind: 'error',
          error: {
            code: 'RATE_LIMIT',
            message: '429 Too Many Requests',
          },
        },
      });

      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
        sessionsRoot: tempRoot,
      });

      const res = await orchestrator.diagnosticsTurnCache(
        { sessionId: sessId },
        new AbortController().signal,
      );

      expect(res.diagnostics).toHaveLength(3);

      // Turn 1: merged SQLite counters (800 uncached + 400 cached) + live request/header + toolCallCount + completed
      expect(res.diagnostics[0]).toMatchObject({
        turn: 1,
        step: 1,
        provider: 'google',
        model: 'gemini-4-hydrogen',
        inputTokens: 800,
        cacheReadTokens: 400,
        outputTokens: 150,
        reasoningTokens: 80,
        turnOutcome: 'completed',
        toolCallCount: 1,
        temperature: 0.8,
        maxTokens: 16384,
        reasoningEffort: 'high',
      });
      expect(res.diagnostics[0]?.emptyVisibleOutput).toBeUndefined();

      // Turn 2: preserved from live memory despite SQLite lag, flagged as max-tokens + emptyVisibleOutput!
      expect(res.diagnostics[1]).toMatchObject({
        turn: 2,
        step: 1,
        provider: 'google',
        model: 'gemini-4-hydrogen',
        inputTokens: 1600,
        outputTokens: 65543,
        reasoningTokens: 65543,
        turnOutcome: 'max-tokens',
        emptyVisibleOutput: true,
        temperature: 0.9,
        maxTokens: 65536,
        reasoningEffort: 'high',
      });

      // Turn 3: synthesized 0-token row for non-LLM failed turn with latest model/selection route + errorMessage!
      expect(res.diagnostics[2]).toMatchObject({
        turn: 3,
        step: 1,
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        inputTokens: 0,
        outputTokens: 0,
        turnOutcome: 'error',
        errorMessage: '429 Too Many Requests',
        reasoningEffort: 'medium',
      });
      expect(res.diagnostics[2]?.emptyVisibleOutput).toBeUndefined();
    } finally {
      await h.cleanup();
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('persists generation params, inherits overrides on branch fork, enforces agent/request with DeepSeek-only stop, clears reset params, and isolates Studio sessions', async () => {
    const h = await makeTestHarness();
    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const disposeMiddleware = installGenerationParamsMiddleware({
        ctx: h.ctx,
        prompts: h.ctx.virtualismPrompts,
        sessions: h.ctx.sessions,
        store: orchestrator.generationParams,
      });

      const signal = new AbortController().signal;

      // 1. Default snapshot starts empty
      const initial = orchestrator.getGenerationParams({}, signal);
      expect(initial).toEqual({ globalDefaults: {}, effective: {} });

      // 2. Set global defaults and verify persistence & effective resolution
      const globalSet = orchestrator.setGenerationParams(
        {
          scope: 'global',
          params: { temperature: 0.75, maxTokens: 8192, stopSequences: ['</end>', '---'] },
        },
        signal,
      );
      expect(globalSet).toEqual({
        globalDefaults: { temperature: 0.75, maxTokens: 8192, stopSequences: ['</end>', '---'] },
        effective: { temperature: 0.75, maxTokens: 8192, stopSequences: ['</end>', '---'] },
      });

      // Create a story session and set per-session override
      const story = await orchestrator.createFromLayers(
        { entryLayerIds: [h.scenarioLayerId] },
        signal,
      );
      const storySession = h.ctx.sessions.get(story.sessionId);
      const storyAgent = h.agentsBySessionId.get(story.sessionId)?.agent;
      expect(storySession).toBeDefined();
      expect(storyAgent).toBeDefined();
      if (storySession === undefined || storyAgent === undefined) return;

      const sessionSet = orchestrator.setGenerationParams(
        {
          scope: 'session',
          sessionId: story.sessionId,
          params: { temperature: 1.15, maxTokens: 4096 },
        },
        signal,
      );
      // Session overrides temperature & maxTokens while inheriting global stopSequences!
      expect(sessionSet).toEqual({
        globalDefaults: { temperature: 0.75, maxTokens: 8192, stopSequences: ['</end>', '---'] },
        sessionOverrides: { temperature: 1.15, maxTokens: 4096 },
        effective: { temperature: 1.15, maxTokens: 4096, stopSequences: ['</end>', '---'] },
      });

      // 3. Forking via swipeTurn copies parent's sessionOverrides to child session before dispatch!
      appendSimulatedTurn(storySession, 1, 'Look around', '<narration>Mist curls.</narration>');
      const forked = await orchestrator.swipeTurn({ sessionId: story.sessionId, turn: 1 }, signal);
      const forkedParams = orchestrator.getGenerationParams(
        { sessionId: forked.sessionId },
        signal,
      );
      expect(forkedParams.sessionOverrides).toEqual({ temperature: 1.15, maxTokens: 4096 });
      expect(forkedParams.effective).toEqual({
        temperature: 1.15,
        maxTokens: 4096,
        stopSequences: ['</end>', '---'],
      });

      // 4. Mount agent/created and verify agent/request waterfall on native DeepSeek vs pi-ai routes
      const storyDispatch = agentEvents(h.ctx, storyAgent);
      await storyDispatch.serial('agent/created', { source: 'startup' });

      const deepseekSeed: LlmCallConfig = {
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: ReasoningEffortId('high'),
      };
      const deepseekResult = await storyDispatch.waterfall(
        'agent/request',
        { turn: 2, step: 1, signal },
        async () => deepseekSeed,
      );
      expect(deepseekResult).toEqual({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
        temperature: 1.15,
        maxTokens: 4096,
        stop: ['</end>', '---'],
      });

      // pi-ai route (e.g. google / anthropic / openai): forwards temperature & maxTokens, MUST OMIT stop!
      const geminiSeed: LlmCallConfig = {
        provider: 'google',
        model: 'gemini-4-hydrogen',
        reasoningEffort: ReasoningEffortId('medium'),
      };
      const geminiResult = await storyDispatch.waterfall(
        'agent/request',
        { turn: 2, step: 2, signal },
        async () => geminiSeed,
      );
      expect(geminiResult).toEqual({
        provider: 'google',
        model: 'gemini-4-hydrogen',
        reasoningEffort: 'medium',
        temperature: 1.15,
        maxTokens: 4096,
      });
      expect(Object.hasOwn(geminiResult, 'stop')).toBe(false);

      // 5. Mid-session reset to undefined clears previously logged requestHeader controls!
      orchestrator.setGenerationParams(
        { scope: 'session', sessionId: story.sessionId, params: null },
        signal,
      );
      orchestrator.setGenerationParams({ scope: 'global', params: null }, signal);
      const staleHeaderSeed: LlmCallConfig = {
        provider: 'deepseek',
        model: 'deepseek-chat',
        temperature: 1.15,
        maxTokens: 4096,
        stop: ['</end>'],
      };
      const clearedResult = await storyDispatch.waterfall(
        'agent/request',
        { turn: 3, step: 1, signal },
        async () => staleHeaderSeed,
      );
      expect(clearedResult).toEqual({
        provider: 'deepseek',
        model: 'deepseek-chat',
      });
      expect(Object.hasOwn(clearedResult, 'temperature')).toBe(false);
      expect(Object.hasOwn(clearedResult, 'maxTokens')).toBe(false);
      expect(Object.hasOwn(clearedResult, 'stop')).toBe(false);

      // 6. Multi-actor child session inherits its parent room session's sessionOverrides!
      orchestrator.setGenerationParams(
        {
          scope: 'session',
          sessionId: story.sessionId,
          params: { temperature: 0.65, maxTokens: 2048 },
        },
        signal,
      );
      const childActorId = SessionId('vt-actor-child-1');
      const childActorHandle = await h.fakeAgents.create({
        sessionId: childActorId,
        setup: (_ctx, agent) => {
          appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, {
            schemaVersion: 1,
            scenarioId: parseScenarioId('fog-mystery'),
            compiledTier0: 'Actor prompt',
            characterSnapshots: {},
            initialWorldState: {},
            roomParentSessionId: story.sessionId,
            mode: 'multi-agent',
            tailPlacement: 'after-user',
          });
        },
      });
      const childDispatch = agentEvents(h.ctx, childActorHandle.agent);
      await childDispatch.serial('agent/created', { source: 'startup' });
      const childResult = await childDispatch.waterfall(
        'agent/request',
        { turn: 1, step: 1, signal },
        async () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }),
      );
      expect(childResult).toEqual({
        provider: 'deepseek-official',
        model: 'deepseek-chat',
        temperature: 0.65,
        maxTokens: 2048,
      });

      // 7. Studio session isolation: global/session story params MUST NOT touch Studio Architect agents!
      orchestrator.setGenerationParams(
        { scope: 'global', params: { temperature: 1.4, maxTokens: 1024 } },
        signal,
      );
      const studioId = SessionId('vt-studio-isolated-1');
      const studioHandle = await h.fakeAgents.create({
        sessionId: studioId,
        setup: (_ctx, agent) => {
          appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.studioSessionLock, {
            schemaVersion: 1,
            createdAtMs: Date.now(),
          });
        },
      });
      expect(h.ctx.virtualismPrompts.isStudioSession(studioHandle.agent.session)).toBe(true);
      const studioDispatch = agentEvents(h.ctx, studioHandle.agent);
      await studioDispatch.serial('agent/created', { source: 'startup' });
      const studioSeed: LlmCallConfig = {
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        temperature: 0.2,
        maxTokens: 32768,
      };
      const studioResult = await studioDispatch.waterfall(
        'agent/request',
        { turn: 1, step: 1, signal },
        async () => studioSeed,
      );
      expect(studioResult).toEqual(studioSeed);

      disposeMiddleware();
    } finally {
      await h.cleanup();
    }
  });

  it('detects drift and syncs existing sessions to updated prompt/state/UI/include versions while preserving playthrough worldState, A2UI surfaces, pending summaries, and multi-actor child locks', async () => {
    const h = await makeTestHarness();
    const signal = new AbortController().signal;
    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const projectId = parseLayerId('sync-chronicle');
      const extraLoreId = parseLayerId('extra-harbor-lore');
      const elenaId = parseCharacterId('elena');
      const avatar = parseCasAssetUri(
        'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      );

      // v1 project with opening, state contract (points, inventory collection, secret), trigger, and HUD
      h.assets.saveLayer({
        id: projectId,
        version: '1.0.0',
        title: 'Sync Chronicle',
        kind: 'vrecipe',
        sections: {
          'world:premise': { content: 'Version 1 world rules: silent clocktower.' },
        },
        triggers: {
          'lore:bell': { content: 'The bell rings once.', anchors: ['bell'], channel: 'lore' },
        },
        state: {
          fieldsPatch: {
            points: { kind: 'integer', min: 0, max: 100 },
            inventory: {
              kind: 'collection',
              itemFields: {
                qty: { kind: 'integer', min: 0 },
              },
            },
            secretPlan: { kind: 'string', visibility: 'secret' },
          },
          initialStateMerge: {
            points: 100,
            inventory: {
              ration: { qty: 1 },
              lantern: { qty: 1 },
            },
            secretPlan: 'v1-secret',
          },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
            },
          },
          [BUILTIN_CAPABILITY_IDS.openings]: {
            items: {
              'opening-v1': {
                id: 'opening-v1',
                title: 'Opening V1',
                segments: [
                  { kind: 'narration', id: 'seg-0', markdown: 'V1 opening scene.', closed: true },
                ],
              },
            },
          },
        },
        sandboxUi: { title: 'Stage V1', mode: 'hud', html: '<main>v1</main>' },
      });

      const created = await orchestrator.createFromLayers(
        { entryLayerIds: [projectId], openingId: 'opening-v1' },
        signal,
      );
      const session = h.ctx.sessions.get(created.sessionId);
      const agentEntry = h.agentsBySessionId.get(created.sessionId);
      expect(session).toBeDefined();
      expect(agentEntry).toBeDefined();
      if (session === undefined || agentEntry === undefined) return;

      // Mount virtualism:tier0 on agent/created so we can inspect dynamic system prompt resolution.
      await agentEvents(h.ctx, agentEntry.agent).serial('agent/created', { source: 'startup' });
      expect(h.readLatestTier0Text()).toContain('Version 1 world rules');

      // Initially up to date
      const initialStatus = await orchestrator.getScenarioSyncStatus(
        { sessionId: created.sessionId },
        signal,
      );
      expect(initialStatus.canSync).toBe(true);
      expect(initialStatus.isOutdated).toBe(false);
      expect(initialStatus.lockedFingerprint).toBe(initialStatus.latestFingerprint);

      // Play Turn 1: mutate points -> 80, consume ration, add brass_key, set onboardingDone, mutate secret, add A2UI surface + pending local action
      appendSimulatedTurn(
        session,
        1,
        'Search the tower',
        '<narration>Found a brass key.</narration>',
      );
      const hudSurface = {
        surfaceId: 'tower-hud',
        slot: 'hud' as const,
        rootId: 'root',
        components: {
          root: { id: 'root', component: 'Text', props: { content: 'Tower Active' } },
        },
        dataModel: {},
      };
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.turnEffects, {
        turn: 1,
        step: 1,
        worldState: {
          points: 80,
          onboardingDone: true,
          inventory: {
            lantern: { qty: 2 },
            brass_key: { qty: 1 },
          },
          secretPlan: 'player-discovered-secret',
        },
        a2uiSurfaces: { 'tower-hud': hudSurface },
        pendingSummaries: ['Player switched lantern mode'],
      });

      // Edit project to v2: update prompt, trigger, add new `reputation` field & `durability` itemField default,
      // rename opening-v1 -> opening-v2, update sandboxUi, and include a new shared module layer!
      h.assets.saveLayer({
        id: extraLoreId,
        version: '1.0.0',
        title: 'Harbor Lore',
        kind: 'vlayer',
        sections: {
          'world:harbor': { content: 'Extra harbor docks lore included in v2.' },
        },
      });
      h.assets.saveLayer({
        id: projectId,
        version: '2.0.0',
        title: 'Sync Chronicle',
        kind: 'vrecipe',
        includes: [extraLoreId],
        sections: {
          'world:premise': { content: 'Version 2 world rules: storm over clocktower.' },
        },
        triggers: {
          'lore:bell': {
            content: 'The bell rings three times in v2.',
            anchors: ['bell', 'storm'],
            channel: 'lore',
          },
        },
        state: {
          fieldsPatch: {
            points: { kind: 'integer', min: 0, max: 100 },
            reputation: { kind: 'integer', min: 0, max: 100 },
            inventory: {
              kind: 'collection',
              itemFields: {
                qty: { kind: 'integer', min: 0 },
                durability: { kind: 'integer', min: 0, max: 100 },
              },
            },
            secretPlan: { kind: 'string', visibility: 'secret' },
          },
          initialStateMerge: {
            points: 100,
            reputation: 45,
            inventory: {
              ration: { qty: 1, durability: 50 },
              lantern: { qty: 1, durability: 90 },
            },
            secretPlan: 'v2-default-secret',
          },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena v2', presentation: { avatar } },
            },
          },
          [BUILTIN_CAPABILITY_IDS.openings]: {
            items: {
              'opening-v2': {
                id: 'opening-v2',
                title: 'Opening V2',
                segments: [
                  { kind: 'narration', id: 'seg-0', markdown: 'V2 opening scene.', closed: true },
                ],
              },
            },
          },
        },
        sandboxUi: { title: 'Stage V2', mode: 'stage', html: '<main>v2</main>' },
      });

      // Cold status check (detach live session first) detects drift WITHOUT waking/resuming the session!
      h.detachLiveSession(created.sessionId);
      const coldStatus = await orchestrator.getScenarioSyncStatus(
        { sessionId: created.sessionId },
        signal,
      );
      expect(coldStatus.canSync).toBe(true);
      expect(coldStatus.isOutdated).toBe(true);
      expect(coldStatus.layerOrder).toEqual([extraLoreId, projectId]);
      expect(h.resumedSessionIds).toEqual([]);

      // Resume live session & verify running guard rejects mid-stream sync
      const liveAfterSync = await orchestrator.syncScenarioPrompt(
        { sessionId: created.sessionId },
        signal,
      );
      expect(h.resumedSessionIds).toEqual([created.sessionId]);
      expect(liveAfterSync.updated).toBe(true);
      expect(liveAfterSync.scenarioId).toBe(projectId);
      expect(liveAfterSync.layerOrder).toEqual([extraLoreId, projectId]);
      expect(liveAfterSync.activeToolNames).toEqual(['commit_turn_effects']);

      const syncedSession = h.ctx.sessions.get(created.sessionId);
      expect(syncedSession).toBeDefined();
      if (syncedSession === undefined) return;

      // Idempotent second sync returns updated: false and getScenarioSyncStatus reports isOutdated: false
      const statusAfterSync = await orchestrator.getScenarioSyncStatus(
        { sessionId: created.sessionId },
        signal,
      );
      expect(statusAfterSync.canSync).toBe(true);
      expect(statusAfterSync.isOutdated).toBe(false);
      expect(statusAfterSync.lockedFingerprint).toBe(liveAfterSync.fingerprint);

      const secondSync = await orchestrator.syncScenarioPrompt(
        { sessionId: created.sessionId },
        signal,
      );
      expect(secondSync.updated).toBe(false);

      // Verify scenarioStateOf and dynamic virtualism:tier0 section reflect v2!
      const lockAfter = h.ctx.virtualismPrompts.scenarioStateOf(syncedSession);
      expect(lockAfter?.preserveWorldState).toBe(true);
      expect(lockAfter?.compiledTier0).toContain('Version 2 world rules: storm over clocktower.');
      expect(lockAfter?.compiledTier0).toContain('Extra harbor docks lore included in v2.');
      expect(lockAfter?.triggersSnapshot?.[0]?.content).toBe('The bell rings three times in v2.');
      expect(lockAfter?.sandboxUiSnapshot?.title).toBe('Stage V2');
      expect(h.readLatestTier0Text()).toContain('Version 2 world rules: storm over clocktower.');

      // CRITICAL INVARIANT: 100% of Turn 1 player mutations + secret + A2UI surfaces + pendingSummaries survived,
      // consumed `ration` was NOT resurrected, and new v2 defaults (`reputation: 45`, `lantern.durability: 90`) were backfilled!
      const wsAfter = worldStateHandle.stateOf(syncedSession);
      expect(wsAfter.worldState).toEqual({
        points: 80,
        reputation: 45,
        onboardingDone: true,
        inventory: {
          lantern: { qty: 2, durability: 90 },
          brass_key: { qty: 1 },
        },
        secretPlan: 'player-discovered-secret',
      });
      expect(wsAfter.a2uiSurfaces).toEqual({ 'tower-hud': hudSurface });
      expect(wsAfter.pendingSummaries).toEqual(['Player switched lantern mode']);
      expect(wsAfter.contract?.fields['reputation']).toEqual({
        kind: 'integer',
        min: 0,
        max: 100,
      });

      // Updating project to v3 while a turn is actively running commits the updated
      // scenarioLock (preserveWorldState: true) orthogonally in place WITHOUT calling
      // agent.cancel() or interrupting the active turn!
      h.assets.saveLayer({
        id: projectId,
        version: '3.0.0',
        title: 'Clocktower Mystery',
        kind: 'vrecipe',
        includes: [extraLoreId],
        sections: {
          'world:rules': { content: 'Version 3 world rules: aurora above clocktower.' },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena v3', presentation: { avatar } },
            },
          },
        },
      });
      const liveEntry = h.agentsBySessionId.get(created.sessionId);
      expect(liveEntry).toBeDefined();
      if (liveEntry !== undefined) {
        liveEntry.status = 'running';
        liveEntry.cancelled = false;
        const midStreamSync = await orchestrator.syncScenarioPrompt(
          { sessionId: created.sessionId },
          signal,
        );
        expect(midStreamSync.updated).toBe(true);
        expect(liveEntry.cancelled).toBe(false);
        expect(liveEntry.status).toBe('running');
        const lockV3 = h.ctx.virtualismPrompts.scenarioStateOf(syncedSession);
        expect(lockV3?.preserveWorldState).toBe(true);
        expect(lockV3?.compiledTier0).toContain('Version 3 world rules: aurora above clocktower.');
      }

      // Pure native chat session (identity + empty layerOrder) reports canSync: false
      const pureChat = await orchestrator.createFromLayers({ entryLayerIds: [] }, signal);
      expect(
        await orchestrator.getScenarioSyncStatus({ sessionId: pureChat.sessionId }, signal),
      ).toEqual({
        sessionId: pureChat.sessionId,
        canSync: false,
        isOutdated: false,
      });

      // Deleted backing layer reports missingLayerIds cleanly without throwing
      h.assets.deleteLayer(extraLoreId);
      const missingStatus = await orchestrator.getScenarioSyncStatus(
        { sessionId: created.sessionId },
        signal,
      );
      expect(missingStatus.canSync).toBe(false);
      expect(missingStatus.isOutdated).toBe(false);
      expect(missingStatus.missingLayerIds).toEqual([extraLoreId]);

      // Multi-actor room session sync updates both parent room AND existing actor child sessions in lockstep
      const marcusId = parseCharacterId('marcus');
      const roomProjectId = parseLayerId('tavern-room');
      h.assets.saveLayer({
        id: roomProjectId,
        version: '1.0.0',
        title: 'Tavern Room',
        kind: 'vrecipe',
        sections: {
          'world:room': { content: 'Room v1 rules.' },
          'persona:elena': { actor: elenaId, content: 'Elena v1 secret persona.' },
          'persona:marcus': { actor: marcusId, content: 'Marcus v1 secret persona.' },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.multiActor]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
              [marcusId]: { id: marcusId, name: 'Marcus', presentation: { avatar } },
            },
          },
        },
      });
      const roomCreated = await orchestrator.createFromLayers(
        { entryLayerIds: [roomProjectId] },
        signal,
      );
      const roomSession = h.ctx.sessions.get(roomCreated.sessionId);
      expect(roomSession).toBeDefined();
      if (roomSession === undefined) return;

      const elenaChildId = SessionId('vt-actor-elena-sync-1');
      await h.fakeAgents.create({
        sessionId: elenaChildId,
        setup: (_ctx, agent) => {
          appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, {
            schemaVersion: 1,
            scenarioId: parseScenarioId(roomProjectId),
            compiledTier0: 'Elena v1 secret persona.',
            characterSnapshots: {},
            initialWorldState: {},
            roomParentSessionId: roomCreated.sessionId,
            mode: 'multi-agent',
            tailPlacement: 'after-user',
          });
        },
      });
      // Detach Elena's child session so sync must resume, update, flush, and dispose it;
      // keep Marcus's child session live AND running so sync commits in place without cancelling it!
      h.detachLiveSession(elenaChildId);
      const marcusChildId = SessionId('vt-actor-marcus-sync-1');
      await h.fakeAgents.create({
        sessionId: marcusChildId,
        setup: (_ctx, agent) => {
          appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, {
            schemaVersion: 1,
            scenarioId: parseScenarioId(roomProjectId),
            compiledTier0: 'Marcus v1 secret persona.',
            characterSnapshots: {},
            initialWorldState: {},
            roomParentSessionId: roomCreated.sessionId,
            mode: 'multi-agent',
            tailPlacement: 'after-user',
          });
        },
      });
      const marcusAgentEntry = h.agentsBySessionId.get(marcusChildId);
      expect(marcusAgentEntry).toBeDefined();
      if (marcusAgentEntry !== undefined) {
        marcusAgentEntry.status = 'running';
        marcusAgentEntry.cancelled = false;
      }

      appendPluginRecord(roomSession, PLUGIN_RECORD_TYPES.roomTurn, {
        roomTurn: 1,
        entriesAdded: [],
        actorChildSessions: { [elenaId]: elenaChildId, [marcusId]: marcusChildId },
        lastDeliveredRoomSeq: { [elenaId]: 1, [marcusId]: 1 },
        actorCheckpointSeqs: { [elenaId]: SessionSeq(0), [marcusId]: SessionSeq(0) },
      });

      // Upgrade room project to v2
      h.assets.saveLayer({
        id: roomProjectId,
        version: '2.0.0',
        title: 'Tavern Room',
        kind: 'vrecipe',
        sections: {
          'world:room': { content: 'Room v2 rules.' },
          'persona:elena': { actor: elenaId, content: 'Elena v2 upgraded persona.' },
          'persona:marcus': { actor: marcusId, content: 'Marcus v2 upgraded persona.' },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.multiActor]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
              [marcusId]: { id: marcusId, name: 'Marcus', presentation: { avatar } },
            },
          },
        },
      });

      const roomSynced = await orchestrator.syncScenarioPrompt(
        { sessionId: roomCreated.sessionId },
        signal,
      );
      expect(roomSynced.updated).toBe(true);
      expect(marcusAgentEntry?.cancelled).toBe(false);
      expect(marcusAgentEntry?.status).toBe('running');
      expect(h.ctx.virtualismPrompts.scenarioStateOf(roomSession)?.compiledTier0).toContain(
        'Room v2 rules.',
      );

      // Observe cold child session and verify its latest scenarioLock has Elena's v2 prompt (and excludes Marcus!)
      const observedChild = await h.fakeSessionQuery.observeSession(elenaChildId, { signal });
      const latestChildLockEvent = observedChild.events[observedChild.events.length - 1];
      expect(latestChildLockEvent?.type).toBe(PLUGIN_RECORD_TYPES.scenarioLock);
      const childLockData = latestChildLockEvent?.data as {
        readonly compiledTier0?: string;
        readonly roomParentSessionId?: SessionId;
        readonly preserveWorldState?: boolean;
      };
      expect(childLockData.compiledTier0).toContain('Room v2 rules.');
      expect(childLockData.compiledTier0).toContain('Elena v2 upgraded persona.');
      expect(childLockData.compiledTier0).not.toContain('Marcus v2 upgraded persona.');
      expect(childLockData.roomParentSessionId).toBe(roomCreated.sessionId);
      expect(childLockData.preserveWorldState).toBe(true);
      observedChild[Symbol.dispose]();
    } finally {
      await h.cleanup();
    }
  });

  it('regenerates story images in place via sessions/regenerateStoryImage, preserves rootUri across chained edits, avoids double stylePrompt prefixing, and keeps deriveMessages() byte-identical', async () => {
    const h = await makeTestHarness();
    const signal = new AbortController().signal;

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );

      const originalSha = parseCasSha256('1'.repeat(64));
      const regen1Sha = parseCasSha256('2'.repeat(64));
      const regen2Sha = parseCasSha256('3'.repeat(64));
      const regen3Sha = parseCasSha256('4'.repeat(64));
      const originalUri = formatCasAssetUri(originalSha);
      const regen1Uri = formatCasAssetUri(regen1Sha);
      const regen2Uri = formatCasAssetUri(regen2Sha);
      const regen3Uri = formatCasAssetUri(regen3Sha);

      const generateInputs: ImageGenGenerateInput[] = [];
      let imageGenAvailable = false;
      const generatedShas = [regen1Sha, regen2Sha, regen3Sha];
      let genCallIdx = 0;

      const fakeImageGen: VirtualismImageGenFace = {
        async getConfig() {
          return { defaultRouteId: 'local-comfyui', routes: [] };
        },
        async saveRoute() {
          return { defaultRouteId: 'local-comfyui', routes: [] };
        },
        async deleteRoute() {
          return { defaultRouteId: 'local-comfyui', routes: [] };
        },
        async setDefaultRoute() {
          return { defaultRouteId: 'local-comfyui', routes: [] };
        },
        async generate(input) {
          generateInputs.push(input);
          const nextSha = generatedShas[genCallIdx] ?? regen3Sha;
          genCallIdx += 1;
          return {
            asset: {
              sha256: nextSha,
              uri: formatCasAssetUri(nextSha),
              mimeType: 'image/png',
              sizeBytes: 512,
              label: input.label ?? 'generated.png',
              tags: [...(input.tags ?? [])],
              createdAtMs: 1700000000000 + genCallIdx,
            },
            routeId: input.routeId ?? 'local-comfyui',
            protocol: 'comfyui',
            model: 'flux-dev',
            aspectRatio: input.aspectRatio ?? '16:9',
            elapsedMs: 120,
          };
        },
      };

      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
        getImageGen: () => (imageGenAvailable ? fakeImageGen : undefined),
      });

      const imgProjectId = parseLayerId('harbor-cg-story');
      h.assets.saveLayer({
        id: imgProjectId,
        version: '1.0.0',
        title: 'Harbor CG Story',
        kind: 'vrecipe',
        sections: {
          'world:base': { content: 'A rain-swept harbor bathed in amber lantern light.' },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.imageGen]: {
            stylePrompt: 'watercolor anime',
            defaultAspectRatio: '4:3',
            routeId: 'local-comfyui',
          },
        },
      });

      const created = await orchestrator.createFromLayers(
        { entryLayerIds: [imgProjectId] },
        signal,
      );
      const session = h.ctx.sessions.get(created.sessionId);
      expect(session).toBeDefined();
      if (session === undefined) return;

      // Seed a completed turn with an embedded generated CAS image in prose
      appendSimulatedTurn(
        session,
        1,
        'Look out across the foggy dock.',
        `<narration>Mist curls over the lantern pier.\n![Harbor Pier](${originalUri})</narration>`,
      );
      const derivedBefore = JSON.stringify(session.deriveMessages());

      // Throws IMAGE_GEN_UNAVAILABLE when imageGen service is missing
      await expect(
        orchestrator.regenerateStoryImage(
          {
            sessionId: created.sessionId,
            turn: 1,
            targetUri: originalUri,
            prompt: 'Foggy harbor pier at dusk',
          },
          signal,
        ),
      ).rejects.toMatchObject({ code: 'IMAGE_GEN_UNAVAILABLE' });

      imageGenAvailable = true;

      // 1st regeneration: applies stylePrompt once, inherits defaultAspectRatio (4:3), omits projectId
      const firstRegen = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: originalUri,
          prompt: 'Foggy harbor pier at dusk',
          label: 'Harbor Pier',
        },
        signal,
      );
      expect(firstRegen).toEqual({
        sessionId: created.sessionId,
        rootUri: originalUri,
        previousUri: originalUri,
        uri: regen1Uri,
        prompt: 'Foggy harbor pier at dusk',
        aspectRatio: '4:3',
        label: 'Harbor Pier',
        routeId: 'local-comfyui',
        model: 'flux-dev',
      });
      expect(generateInputs[0]).toEqual({
        prompt: 'watercolor anime, Foggy harbor pier at dusk',
        aspectRatio: '4:3',
        routeId: 'local-comfyui',
        label: 'Harbor Pier',
        tags: ['story-cg', 'story-cg-regen'],
      });
      expect(Object.hasOwn(generateInputs[0] ?? {}, 'projectId')).toBe(false);

      // 2nd chained regeneration targeting regen1Uri with edited prompt, negativePrompt, and 16:9 aspectRatio
      // Preserves rootUri === originalUri and records cleanPrompt (never double-prefixing stylePrompt)
      const secondRegen = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen1Uri,
          prompt: 'Stormy harbor lighthouse glowing amber',
          negativePrompt: 'blurry, lowres',
          aspectRatio: '16:9',
        },
        signal,
      );
      expect(secondRegen).toEqual({
        sessionId: created.sessionId,
        rootUri: originalUri,
        previousUri: regen1Uri,
        uri: regen2Uri,
        prompt: 'Stormy harbor lighthouse glowing amber',
        negativePrompt: 'blurry, lowres',
        aspectRatio: '16:9',
        routeId: 'local-comfyui',
        model: 'flux-dev',
      });
      expect(generateInputs[1]).toEqual({
        prompt: 'watercolor anime, Stormy harbor lighthouse glowing amber',
        negativePrompt: 'blurry, lowres',
        aspectRatio: '16:9',
        routeId: 'local-comfyui',
        tags: ['story-cg', 'story-cg-regen'],
      });

      // 3rd regeneration where user explicitly includes stylePrompt prefix -> NEVER double-prefixed!
      const thirdRegen = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen2Uri,
          prompt: 'watercolor anime, moonlit harbor ships',
          aspectRatio: '3:4',
        },
        signal,
      );
      expect(thirdRegen.rootUri).toBe(originalUri);
      expect(thirdRegen.previousUri).toBe(regen2Uri);
      expect(thirdRegen.uri).toBe(regen3Uri);
      expect(generateInputs[2]?.prompt).toBe('watercolor anime, moonlit harbor ships');

      // Durable plugin:virtualism/image-regen records validate cleanly via schema
      const allEvents = await session.readEvents();
      const regenRecords = allEvents
        .map((evt) => pluginRecordOf(evt))
        .filter((rec) => rec !== undefined && rec.type === PLUGIN_RECORD_TYPES.imageRegen);
      expect(regenRecords).toHaveLength(3);
      expect(storyImageRegenPayloadSchema.parse(regenRecords[1]?.data)).toMatchObject({
        schemaVersion: 1,
        rootUri: originalUri,
        previousUri: regen1Uri,
        uri: regen2Uri,
        prompt: 'Stormy harbor lighthouse glowing amber',
        negativePrompt: 'blurry, lowres',
        aspectRatio: '16:9',
        turn: 1,
      });

      // CRITICAL INVARIANT: plugin:virtualism/image-regen is 100% invisible to deriveMessages() (zero KV-Cache drift!)
      expect(JSON.stringify(session.deriveMessages())).toBe(derivedBefore);
    } finally {
      await h.cleanup();
    }
  });

  it('recovers actors and explicit referenceAssets from generate_image tool calls during regenerateStoryImage, picks up synced portraits, and persists actor overrides and explicit clears across chained regens', async () => {
    const h = await makeTestHarness();
    const signal = new AbortController().signal;

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );

      const elenaId = parseCharacterId('elena');
      const marcusId = parseCharacterId('marcus');
      const elenaPortraitV1 = formatCasAssetUri(parseCasSha256('a'.repeat(64)));
      const elenaPortraitV2 = formatCasAssetUri(parseCasSha256('b'.repeat(64)));
      const marcusPortrait = formatCasAssetUri(parseCasSha256('c'.repeat(64)));
      const manualStyleRef = parseAssetUri(
        'vt-asset://project/qwen-story/assets/refs/school-hall.png',
      );

      const originalUri = formatCasAssetUri(parseCasSha256('1'.repeat(64)));
      const regenShas = [
        parseCasSha256('2'.repeat(64)),
        parseCasSha256('3'.repeat(64)),
        parseCasSha256('4'.repeat(64)),
        parseCasSha256('5'.repeat(64)),
        parseCasSha256('6'.repeat(64)),
        parseCasSha256('7'.repeat(64)),
      ];
      let genIdx = 0;
      const generateInputs: ImageGenGenerateInput[] = [];

      const fakeImageGen: VirtualismImageGenFace = {
        async getConfig() {
          return { defaultRouteId: 'comfyui-qwen-21', routes: [] };
        },
        async saveRoute() {
          return { defaultRouteId: 'comfyui-qwen-21', routes: [] };
        },
        async deleteRoute() {
          return { defaultRouteId: 'comfyui-qwen-21', routes: [] };
        },
        async setDefaultRoute() {
          return { defaultRouteId: 'comfyui-qwen-21', routes: [] };
        },
        async generate(input) {
          generateInputs.push(input);
          const nextSha = regenShas[genIdx] ?? parseCasSha256('9'.repeat(64));
          genIdx += 1;
          return {
            asset: {
              sha256: nextSha,
              uri: formatCasAssetUri(nextSha),
              mimeType: 'image/png',
              sizeBytes: 1024,
              label: input.label ?? 'story-cg.png',
              tags: [...(input.tags ?? [])],
              createdAtMs: 1700000000000 + genIdx,
            },
            routeId: input.routeId ?? 'comfyui-qwen-21',
            protocol: 'comfyui',
            model: 'qwen-image-2.1',
            aspectRatio: input.aspectRatio ?? '16:9',
            elapsedMs: 250,
          };
        },
      };

      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
        getImageGen: () => fakeImageGen,
      });

      const projectId = parseLayerId('qwen-story');
      const saveProjectWithElenaPortrait = (portraitUri: typeof elenaPortraitV1): void => {
        h.assets.saveLayer({
          id: projectId,
          version: '1.0.0',
          title: 'Qwen Multi-Ref Story',
          kind: 'vrecipe',
          sections: {
            'world:base': { content: 'A sunlit classroom overlooking a quiet campus courtyard.' },
          },
          capabilities: {
            [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
            [BUILTIN_CAPABILITY_IDS.cast]: {
              actors: {
                [elenaId]: {
                  id: elenaId,
                  name: 'Elena',
                  aliases: ['艾琳娜'],
                  presentation: { avatar: portraitUri },
                },
                [marcusId]: {
                  id: marcusId,
                  name: 'Marcus',
                  presentation: { avatar: marcusPortrait },
                },
              },
            },
            [BUILTIN_CAPABILITY_IDS.imageGen]: {
              defaultAspectRatio: '16:9',
              routeId: 'comfyui-qwen-21',
            },
          },
        });
      };

      saveProjectWithElenaPortrait(elenaPortraitV1);

      const created = await orchestrator.createFromLayers({ entryLayerIds: [projectId] }, signal);
      const session = h.ctx.sessions.get(created.sessionId);
      expect(session).toBeDefined();
      if (session === undefined) return;

      // Simulate Turn 1 where the LLM called generate_image with actors: ['elena'] + explicit referenceAssets
      const callId = ToolCallId('call-gen-img-1');
      session.append('turn/start', { turn: 1 });
      session.append('step/start', { turn: 1, step: 1 });
      session.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'Look over at Elena by the window.' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      session.append('tool/call', {
        turn: 1,
        step: 1,
        callId,
        name: 'generate_image',
        arguments: JSON.stringify({
          prompt: 'Keep the exact same young East Asian woman from image 1 by the window.',
          actors: ['elena'],
          referenceAssets: [manualStyleRef],
          aspectRatio: '16:9',
          label: 'Window Portrait',
        }),
      });
      session.append(
        'tool/result',
        {
          turn: 1,
          step: 1,
          message: createToolResultMessage({
            callId,
            content: [
              {
                type: 'text',
                text: `<image_generated status="ok" uri="${originalUri}" aspect_ratio="16:9" />`,
              },
            ],
            isError: false,
          }),
          meta: {
            ok: true,
            status: 'ok',
            uri: originalUri,
            aspectRatio: '16:9',
            label: 'Window Portrait',
            routeId: 'comfyui-qwen-21',
            model: 'qwen-image-2.1',
          },
        },
        { surfaceOp: 'append' },
      );
      session.append(
        'assistant/message',
        {
          turn: 1,
          step: 2,
          message: createAssistantMessage({
            content: [
              {
                type: 'text',
                text: `<narration>Sunlight spills over the desk.\n![Window Portrait](${originalUri})</narration>`,
              },
            ],
            source: { provider: 'mock', model: 'mock-model' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      session.append('step/end', { turn: 1, step: 1 });
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });
      const derivedBefore = JSON.stringify(session.deriveMessages());

      // 1. Same-prompt regen (actors & referenceAssets omitted) -> recovers ['elena'] + [manualStyleRef]
      //    and resolves elena against currentLock.characterSnapshots (elenaPortraitV1)
      const regen1 = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: originalUri,
          prompt: 'Keep the exact same young East Asian woman from image 1 by the window.',
          label: 'Window Portrait',
        },
        signal,
      );
      expect(regen1.actors).toEqual(['elena']);
      expect(regen1.referenceAssets).toEqual([manualStyleRef]);
      expect(generateInputs[0]?.referenceAssets).toEqual([elenaPortraitV1, manualStyleRef]);

      // 2. Update Elena's character portrait in the authored project & run syncScenarioPrompt ->
      //    chained same-prompt regen resolves against updated currentLock (elenaPortraitV2, NOT stale v1!)
      saveProjectWithElenaPortrait(elenaPortraitV2);
      const synced = await orchestrator.syncScenarioPrompt(
        { sessionId: created.sessionId },
        signal,
      );
      expect(synced.updated).toBe(true);

      const regen2 = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen1.uri,
          prompt: 'Keep the exact same young East Asian woman from image 1 smiling softly.',
        },
        signal,
      );
      expect(regen2.rootUri).toBe(originalUri);
      expect(regen2.actors).toEqual(['elena']);
      expect(regen2.referenceAssets).toEqual([manualStyleRef]);
      expect(generateInputs[1]?.referenceAssets).toEqual([elenaPortraitV2, manualStyleRef]);

      // 3. Override actors to ['elena', 'marcus'] -> attaches both character portraits + inherited manualStyleRef
      const regen3 = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen2.uri,
          prompt: 'Two classmates from image 1 and image 2 talking in the hallway.',
          actors: ['elena', 'marcus'],
        },
        signal,
      );
      expect(regen3.actors).toEqual(['elena', 'marcus']);
      expect(regen3.referenceAssets).toEqual([manualStyleRef]);
      expect(generateInputs[2]?.referenceAssets).toEqual([
        elenaPortraitV2,
        marcusPortrait,
        manualStyleRef,
      ]);

      // 4. Subsequent same-prompt regen (actors omitted) preserves ['elena', 'marcus'] override
      const regen4 = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen3.uri,
          prompt: 'Two classmates from image 1 and image 2 laughing in the hallway.',
        },
        signal,
      );
      expect(regen4.actors).toEqual(['elena', 'marcus']);
      expect(regen4.referenceAssets).toEqual([manualStyleRef]);
      expect(generateInputs[3]?.referenceAssets).toEqual([
        elenaPortraitV2,
        marcusPortrait,
        manualStyleRef,
      ]);

      // 5. Explicitly clear both actors (`[]`) and referenceAssets (`[]`) -> sends NO referenceAssets
      const regen5 = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen4.uri,
          prompt: 'Empty sunlit hallway with dust motes.',
          actors: [],
          referenceAssets: [],
        },
        signal,
      );
      expect(Object.hasOwn(regen5, 'actors')).toBe(false);
      expect(Object.hasOwn(regen5, 'referenceAssets')).toBe(false);
      expect(Object.hasOwn(generateInputs[4] ?? {}, 'referenceAssets')).toBe(false);

      // 6. Chained same-prompt regen after explicit clear keeps zero refs (never falls back to original tool/call!)
      const regen6 = await orchestrator.regenerateStoryImage(
        {
          sessionId: created.sessionId,
          turn: 1,
          targetUri: regen5.uri,
          prompt: 'Empty twilight hallway with warm amber light.',
        },
        signal,
      );
      expect(Object.hasOwn(regen6, 'actors')).toBe(false);
      expect(Object.hasOwn(regen6, 'referenceAssets')).toBe(false);
      expect(Object.hasOwn(generateInputs[5] ?? {}, 'referenceAssets')).toBe(false);

      // Verify durable image-regen record 5 explicitly persisted empty arrays so replay honors the clear
      const allEvents = await session.readEvents();
      const regenRecords = allEvents
        .map((evt) => pluginRecordOf(evt))
        .filter(
          (rec): rec is NonNullable<typeof rec> =>
            rec !== undefined && rec.type === PLUGIN_RECORD_TYPES.imageRegen,
        )
        .map((rec) => storyImageRegenPayloadSchema.parse(rec.data));
      expect(regenRecords).toHaveLength(6);
      expect(regenRecords[0]?.actors).toEqual(['elena']);
      expect(regenRecords[2]?.actors).toEqual(['elena', 'marcus']);
      expect(regenRecords[4]?.actors).toEqual([]);
      expect(regenRecords[4]?.referenceAssets).toEqual([]);
      expect(regenRecords[5]?.actors).toEqual([]);
      expect(regenRecords[5]?.referenceAssets).toEqual([]);

      // CRITICAL INVARIANT: deriveMessages() remains byte-identical
      expect(JSON.stringify(session.deriveMessages())).toBe(derivedBefore);
    } finally {
      await h.cleanup();
    }
  });

  it('carries forward synced scenarioLock, earlier-turn imageRegen, and trailing post-turn localAction merges across swipeTurn without leaking rolled-back turnEffects or breaking sibling grouping', async () => {
    const h = await makeTestHarness();
    const signal = new AbortController().signal;

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: h.fakeSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const projectId = parseLayerId('sync-regen-story');
      const elenaId = parseCharacterId('elena');
      const avatar = parseCasAssetUri(
        'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      );

      // 1. Start session with Prompt v1
      h.assets.saveLayer({
        id: projectId,
        version: '1.0.0',
        title: 'Sync Regen Story',
        kind: 'vrecipe',
        sections: {
          'world:premise': { content: 'Prompt v1 directive: misty lantern alley.' },
        },
        state: {
          fieldsPatch: {
            hp: { kind: 'integer', min: 0, max: 100 },
            artStyle: { kind: 'string' },
            secretKey: { kind: 'string', visibility: 'secret' },
          },
          initialStateMerge: {
            hp: 100,
            artStyle: 'ink',
            secretKey: 'v1-secret',
          },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
            },
          },
        },
        sandboxUi: { title: 'Stage V1', mode: 'hud', html: '<main>v1</main>' },
      });

      const created = await orchestrator.createFromLayers({ entryLayerIds: [projectId] }, signal);
      const rootSession = h.ctx.sessions.get(created.sessionId);
      expect(rootSession).toBeDefined();
      if (rootSession === undefined) return;

      // 2. Complete Turn 1 with turnEffects mutating hp -> 40 and adding an A2UI surface
      const turn1Hud = {
        surfaceId: 'turn1-hud',
        slot: 'hud' as const,
        rootId: 'root',
        components: {
          root: { id: 'root', component: 'Text', props: { content: 'Turn 1 Wound' } },
        },
        dataModel: {},
      };
      rootSession.append('turn/start', { turn: 1 });
      rootSession.append('step/start', { turn: 1, step: 1 });
      rootSession.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'Enter the lantern alley.' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      appendPluginRecord(rootSession, PLUGIN_RECORD_TYPES.turnEffects, {
        turn: 1,
        step: 1,
        worldState: {
          hp: 40,
          artStyle: 'ink',
          secretKey: 'v1-secret',
        },
        a2uiSurfaces: { 'turn1-hud': turn1Hud },
        pendingSummaries: [],
      });
      rootSession.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [{ type: 'text', text: '<narration>Turn 1 ambush.</narration>' }],
            source: { provider: 'deepseek', model: 'deepseek-chat' },
          }),
          usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0 },
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      rootSession.append('step/end', { turn: 1, step: 1 });
      rootSession.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

      // 3. Update layer to Prompt v2 (new prompt, new `reputation` default, updated sandboxUi) and sync in place
      h.assets.saveLayer({
        id: projectId,
        version: '2.0.0',
        title: 'Sync Regen Story',
        kind: 'vrecipe',
        sections: {
          'world:premise': { content: 'Prompt v2 directive: crimson moon over lantern alley.' },
        },
        state: {
          fieldsPatch: {
            hp: { kind: 'integer', min: 0, max: 100 },
            reputation: { kind: 'integer', min: 0, max: 100 },
            artStyle: { kind: 'string' },
            secretKey: { kind: 'string', visibility: 'secret' },
          },
          initialStateMerge: {
            hp: 100,
            reputation: 45,
            artStyle: 'ink',
            secretKey: 'v1-secret',
          },
        },
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              [elenaId]: { id: elenaId, name: 'Elena', presentation: { avatar } },
            },
          },
        },
        sandboxUi: { title: 'Stage V2', mode: 'stage', html: '<main>v2</main>' },
      });

      const syncRes = await orchestrator.syncScenarioPrompt(
        { sessionId: created.sessionId },
        signal,
      );
      expect(syncRes.updated).toBe(true);
      const statusBeforeSwipe = await orchestrator.getScenarioSyncStatus(
        { sessionId: created.sessionId },
        signal,
      );
      expect(statusBeforeSwipe.isOutdated).toBe(false);

      // 4. After Turn 1 ended: submit a localAction UI toggle AND append an earlier-turn (Turn 0)
      //    plus a current-turn (Turn 1) image-regen record.
      const localRes = await orchestrator.submitLocalAction(
        {
          sessionId: created.sessionId,
          surfaceId: 'style-panel',
          actionId: 'switch-art-style',
          stateMerge: { artStyle: 'watercolor', secretKey: 'tampered-secret' },
          summaryForNextTurn: 'Player switched art style to watercolor.',
        },
        signal,
      );
      expect(localRes.publicWorldState).toEqual({
        hp: 40,
        reputation: 45,
        artStyle: 'watercolor',
      });

      const turn0ImgRoot = formatCasAssetUri(parseCasSha256('a'.repeat(64)));
      const turn0ImgNext = formatCasAssetUri(parseCasSha256('b'.repeat(64)));
      const turn1ImgRoot = formatCasAssetUri(parseCasSha256('c'.repeat(64)));
      const turn1ImgNext = formatCasAssetUri(parseCasSha256('d'.repeat(64)));

      appendPluginRecord(rootSession, PLUGIN_RECORD_TYPES.imageRegen, {
        schemaVersion: 1,
        rootUri: turn0ImgRoot,
        previousUri: turn0ImgRoot,
        uri: turn0ImgNext,
        prompt: 'Opening alley vista',
        aspectRatio: '16:9',
        routeId: 'local',
        model: 'flux',
        turn: 0,
        createdAtMs: 1_700_000_000_001,
      });
      appendPluginRecord(rootSession, PLUGIN_RECORD_TYPES.imageRegen, {
        schemaVersion: 1,
        rootUri: turn1ImgRoot,
        previousUri: turn1ImgRoot,
        uri: turn1ImgNext,
        prompt: 'Turn 1 ambush CG',
        aspectRatio: '16:9',
        routeId: 'local',
        model: 'flux',
        turn: 1,
        createdAtMs: 1_700_000_000_002,
      });

      // 5. Regenerate Turn 1 via swipeTurn -> forked child session MUST retain Prompt v2,
      //    earlier-turn (Turn 0) imageRegen, and trailing post-Turn-1 localAction stateMerge
      //    without leaking Turn 1's rolled-back turnEffects (`hp: 40` / `turn1-hud`)!
      const swiped1 = await orchestrator.swipeTurn(
        { sessionId: created.sessionId, turn: 1 },
        signal,
      );
      const child1Session = h.ctx.sessions.get(swiped1.sessionId);
      expect(child1Session).toBeDefined();
      if (child1Session === undefined) return;

      const child1Status = await orchestrator.getScenarioSyncStatus(
        { sessionId: swiped1.sessionId },
        signal,
      );
      expect(child1Status.canSync).toBe(true);
      expect(child1Status.isOutdated).toBe(false);
      expect(child1Status.lockedFingerprint).toBe(syncRes.fingerprint);

      const child1Lock = h.ctx.virtualismPrompts.scenarioStateOf(child1Session);
      expect(child1Lock?.preserveWorldState).toBe(true);
      expect(child1Lock?.compiledTier0).toContain(
        'Prompt v2 directive: crimson moon over lantern alley.',
      );
      expect(child1Lock?.sandboxUiSnapshot?.title).toBe('Stage V2');

      const child1WorldState = worldStateHandle.stateOf(child1Session);
      expect(child1WorldState.worldState).toEqual({
        hp: 100,
        reputation: 45,
        artStyle: 'watercolor',
        secretKey: 'v1-secret',
      });
      expect(child1WorldState.a2uiSurfaces).toEqual({});
      expect(child1WorldState.pendingSummaries).toEqual([
        'Player switched art style to watercolor.',
      ]);

      const child1Events = await child1Session.readEvents();
      const child1ImageRegens = child1Events
        .map((evt) => pluginRecordOf(evt))
        .filter((rec) => rec !== undefined && rec.type === PLUGIN_RECORD_TYPES.imageRegen)
        .map((rec) => storyImageRegenPayloadSchema.parse(rec?.data));
      expect(child1ImageRegens).toHaveLength(1);
      expect(child1ImageRegens[0]?.turn).toBe(0);
      expect(child1ImageRegens[0]?.uri).toBe(turn0ImgNext);

      // 6. Nested swipe on Turn 1 from child1 -> child2 stays in the exact same sibling group [root, child1, child2]
      //    and keeps Prompt v2 synced!
      appendSimulatedTurn(
        child1Session,
        1,
        'Enter the lantern alley.',
        '<narration>Turn 1 alternate branch.</narration>',
      );
      const swiped2 = await orchestrator.swipeTurn(
        { sessionId: swiped1.sessionId, turn: 1 },
        signal,
      );
      expect(swiped2.forkAnchorSeq).toBe(swiped1.forkAnchorSeq);

      const child2Status = await orchestrator.getScenarioSyncStatus(
        { sessionId: swiped2.sessionId },
        signal,
      );
      expect(child2Status.canSync).toBe(true);
      expect(child2Status.isOutdated).toBe(false);

      const sibsFromChild2 = await orchestrator.listSiblings(
        { sessionId: swiped2.sessionId, turn: 1 },
        signal,
      );
      expect(sibsFromChild2.siblings.map((s) => s.sessionId)).toEqual([
        created.sessionId,
        swiped1.sessionId,
        swiped2.sessionId,
      ]);
      expect(sibsFromChild2.activeIndex).toBe(2);

      // 7. Rewinding to an earlier turn (Turn 1 when Turn 2 is latest) retains Prompt v2
      //    but does NOT leak post-Turn-2 trailing localActions back into Turn 1!
      appendSimulatedTurn(
        child1Session,
        2,
        'Climb the tower.',
        '<narration>Wind howls above.</narration>',
      );
      await orchestrator.submitLocalAction(
        {
          sessionId: swiped1.sessionId,
          surfaceId: 'style-panel',
          actionId: 'switch-art-style-turn2',
          stateMerge: { artStyle: 'oil-painting' },
          summaryForNextTurn: 'Player switched art style after Turn 2.',
        },
        signal,
      );
      const rewindTurn1 = await orchestrator.swipeTurn(
        { sessionId: swiped1.sessionId, turn: 1 },
        signal,
      );
      const rewindSession = h.ctx.sessions.get(rewindTurn1.sessionId);
      expect(rewindSession).toBeDefined();
      if (rewindSession === undefined) return;
      expect(
        (await orchestrator.getScenarioSyncStatus({ sessionId: rewindTurn1.sessionId }, signal))
          .isOutdated,
      ).toBe(false);
      // Keeps pre-Turn-1 `watercolor` toggle inherited from child1, NOT post-Turn-2 `oil-painting`!
      expect(worldStateHandle.stateOf(rewindSession).worldState['artStyle']).toBe('watercolor');
    } finally {
      await h.cleanup();
    }
  });

  it('propagates catalog updates across multi-branch lineages, avoids redundant cold observeSession reads per lineage, and synthesizes branch_nodes-only catalog entries', async () => {
    const h = await makeTestHarness();
    const observeCalls: SessionId[] = [];
    const countingSessionQuery = {
      observeSession: async (sessionId: SessionId, opts?: { readonly signal?: AbortSignal }) => {
        observeCalls.push(sessionId);
        return h.fakeSessionQuery.observeSession(sessionId, opts);
      },
    } as unknown as Context['sessionQuery'];

    try {
      const worldStateHandle = await h.ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const orchestrator = new VirtualismBranchOrchestrator({
        db: h.dbHolder.service,
        assets: h.assets,
        agents: h.fakeAgents,
        sessions: h.ctx.sessions,
        sessionQuery: countingSessionQuery,
        prompts: h.ctx.virtualismPrompts,
        worldStateHandle,
      });

      const signal = new AbortController().signal;

      // 1. Build a 3-node lineage (root -> child1 -> grandchild) plus a deleted sibling
      const root = await orchestrator.createFromLayers(
        { entryLayerIds: [h.scenarioLayerId] },
        signal,
      );
      const rootSession = h.ctx.sessions.get(root.sessionId);
      expect(rootSession).toBeDefined();
      if (rootSession === undefined) return;
      appendSimulatedTurn(rootSession, 1, 'Open the door', '<narration>Creaks open.</narration>');

      const child1 = await orchestrator.swipeTurn({ sessionId: root.sessionId, turn: 1 }, signal);
      const child1Session = h.ctx.sessions.get(child1.sessionId);
      expect(child1Session).toBeDefined();
      if (child1Session === undefined) return;
      appendSimulatedTurn(
        child1Session,
        1,
        'Open the door',
        '<narration>Silent hinge.</narration>',
      );

      const grandchild = await orchestrator.swipeTurn(
        { sessionId: child1.sessionId, turn: 1 },
        signal,
      );
      const deletedSibling = await orchestrator.swipeTurn(
        { sessionId: root.sessionId, turn: 1 },
        signal,
      );
      await orchestrator.deleteSessions({ sessionIds: [deletedSibling.sessionId] }, signal);

      // Updating metadata on grandchild propagates atomically to root & child1 without resurrecting deletedSibling
      const updatedGrandchild = await orchestrator.updateSessionCatalogMeta(
        {
          sessionId: grandchild.sessionId,
          pinned: true,
          archived: true,
          customTitle: 'Clockwork Lineage',
          clusterLabel: 'Mystery Arc',
        },
        signal,
      );
      expect(updatedGrandchild.meta).toMatchObject({
        sessionId: grandchild.sessionId,
        pinned: true,
        archived: true,
        customTitle: 'Clockwork Lineage',
        clusterLabel: 'Mystery Arc',
        lineageRootId: root.sessionId,
        parentSessionId: child1.sessionId,
      });

      const lineageList = await orchestrator.listSessionCatalogMeta(
        {
          sessionIds: [
            root.sessionId,
            child1.sessionId,
            grandchild.sessionId,
            deletedSibling.sessionId,
          ],
        },
        signal,
      );
      for (const id of [root.sessionId, child1.sessionId, grandchild.sessionId]) {
        const entry = lineageList.items.find((item) => item.sessionId === id);
        expect(entry).toMatchObject({
          pinned: true,
          archived: true,
          customTitle: 'Clockwork Lineage',
          clusterLabel: 'Mystery Arc',
          lineageRootId: root.sessionId,
        });
      }
      const deletedEntry = lineageList.items.find(
        (item) => item.sessionId === deletedSibling.sessionId,
      );
      expect(deletedEntry?.deleted).toBe(true);
      expect(deletedEntry?.archived).toBe(false);

      // 2. Cold-discovery deduplication: pre-existing branch_nodes lacking session_catalog_meta rows
      //    inherit scenario_id from their lineage root with ZERO observeSession calls!
      const coldFork1 = SessionId('vt-cold-fork-1');
      const coldFork2 = SessionId('vt-cold-fork-2');
      const coldFork3 = SessionId('vt-cold-fork-3');
      const nowMs = Date.now();
      h.dbHolder.service.withTransaction((db) => {
        const insertNode = db.prepare(
          `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
           VALUES (?, ?, ?, 1, 1, ?)`,
        );
        insertNode.run(coldFork1, root.sessionId, root.sessionId, nowMs);
        insertNode.run(coldFork2, root.sessionId, coldFork1, nowMs + 1);
        insertNode.run(coldFork3, root.sessionId, coldFork2, nowMs + 2);
      });

      observeCalls.length = 0;
      const coldForkMeta = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [coldFork1, coldFork2, coldFork3] },
        signal,
      );
      expect(observeCalls).toEqual([]);
      expect(coldForkMeta.items).toHaveLength(3);
      for (const id of [coldFork1, coldFork2, coldFork3]) {
        const entry = coldForkMeta.items.find((item) => item.sessionId === id);
        expect(entry).toMatchObject({
          sessionId: id,
          scenarioId: 'fog-mystery',
          lineageRootId: root.sessionId,
        });
      }
      expect(coldForkMeta.items.find((item) => item.sessionId === coldFork2)?.parentSessionId).toBe(
        coldFork1,
      );

      // 3. Unobservable branch_nodes-only sessions still synthesize default SessionCatalogMeta with lineage
      const orphanRoot = SessionId('vt-orphan-root');
      const orphanChild = SessionId('vt-orphan-child');
      h.dbHolder.service.withTransaction((db) => {
        const insertNode = db.prepare(
          `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
           VALUES (?, ?, ?, ?, 0, ?)`,
        );
        insertNode.run(orphanRoot, orphanRoot, null, 0, nowMs);
        insertNode.run(orphanChild, orphanRoot, orphanRoot, 1, nowMs + 1);
      });

      const orphanFiltered = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [orphanRoot, orphanChild] },
        signal,
      );
      expect(orphanFiltered.items).toHaveLength(2);
      expect(orphanFiltered.items.find((item) => item.sessionId === orphanRoot)).toMatchObject({
        sessionId: orphanRoot,
        pinned: false,
        bookmarked: false,
        archived: false,
        deleted: false,
        lineageRootId: orphanRoot,
      });
      expect(orphanFiltered.items.find((item) => item.sessionId === orphanChild)).toMatchObject({
        sessionId: orphanChild,
        lineageRootId: orphanRoot,
        parentSessionId: orphanRoot,
      });

      // Full unfiltered listSessionCatalogMeta() also includes synthesized branch_nodes-only entries
      const allCatalog = await orchestrator.listSessionCatalogMeta({}, signal);
      expect(allCatalog.items.find((item) => item.sessionId === orphanChild)).toMatchObject({
        sessionId: orphanChild,
        lineageRootId: orphanRoot,
        parentSessionId: orphanRoot,
      });
    } finally {
      await h.cleanup();
    }
  });
});
