import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Context } from '@deepseek-ai/cordis';
import type {
  Agent,
  AgentHandle,
  AgentRegistry,
  CreateAgentFromDataOptions,
  CreateAgentOptions,
} from '@deepseek-ai/dsh-agent';
import { createAssistantMessage, createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm';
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
  Session as SessionImpl,
} from '@deepseek-ai/dsh-session-store';
import VirtualismPromptsService from '@virtualism/prompt-composer';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  type LayerId,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  type SqliteDatabaseFace,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { VirtualismBranchOrchestrator } from '../branches.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';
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
    resume: async () => {
      throw new Error('not needed');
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
    detachLiveSession: (sessionId: SessionId) => {
      detacherBySessionId.get(sessionId)?.();
      detacherBySessionId.delete(sessionId);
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
        'models/setDefault',
        'sessions/createFromLayers',
        'sessions/delete',
        'sessions/listCatalogMeta',
        'sessions/submitLocalAction',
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

      // 3. Forking via swipeTurn inherits parent's scenario_id and cluster_label automatically
      const storySession = h.ctx.sessions.get(storyCreated.sessionId);
      expect(storySession).toBeDefined();
      if (storySession === undefined) return;
      appendSimulatedTurn(storySession, 1, 'Inspect clock', '<narration>Gears whir.</narration>');

      const forked = await orchestrator.swipeTurn(
        { sessionId: storyCreated.sessionId, turn: 1 },
        signal,
      );
      const forkedList = await orchestrator.listSessionCatalogMeta(
        { sessionIds: [forked.sessionId] },
        signal,
      );
      expect(forkedList.items).toHaveLength(1);
      expect(forkedList.items[0]).toMatchObject({
        sessionId: forked.sessionId,
        pinned: false,
        bookmarked: false,
        archived: false,
        deleted: false,
        scenarioId: 'fog-mystery',
        clusterLabel: 'Main Campaign',
      });

      // Null clears customTitle and clusterLabel cleanly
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
});
