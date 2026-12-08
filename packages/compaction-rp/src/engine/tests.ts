import { DatabaseSync } from 'node:sqlite';
import { Context } from '@deepseek-ai/cordis';
import {
  isCompactCheckpointSource,
  type ManualCompactAgentContext,
  ManualCompactionError,
  toolPairingBalancedAfter,
  toolPairingBalancedBefore,
} from '@deepseek-ai/dsh-compaction';
import LlmRuntime, {
  createAssistantMessage,
  createMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  type GenerateOptions,
  LlmAdapter,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
  type ToolCallId,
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
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import TokenMeter from '@deepseek-ai/dsh-token-meter';
import {
  PLUGIN_RECORD_TYPES,
  parseScenarioId,
  type SqliteDatabaseFace,
  type StateContractDef,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';
import {
  createVirtualismWorldStateProjection,
  VirtualismMechanicsRegistry,
} from '@virtualism/state-mechanics';
import { describe, expect, it } from 'vitest';
import { RECALL_MEMORY_MECHANIC_ID } from '../archive-fts.ts';
import {
  formatLiterarySummary,
  frameLiteraryCheckpoint,
  LITERARY_SUMMARY_CLOSE_TAG,
  LITERARY_SUMMARY_OPEN_TAG,
  parseLiterarySummary,
} from '../engine/literary-prompt.ts';
import {
  selectLiteraryCompactionRange,
  validateLiteraryCompactionRegion,
} from '../engine/range-selector.ts';
import { LiteraryCompactionEngine } from '../engine.ts';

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

class MockLiteraryAdapter extends LlmAdapter {
  readonly calls: GenerateOptions[] = [];
  nextText: string;
  shouldFail = false;

  constructor(initialText: string) {
    super();
    this.nextText = initialText;
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'Mock Literary Provider' };
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model,
      context: { contextWindow: 8192 },
      defaultMaxTokens: 1024,
    };
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options);
    if (this.shouldFail) {
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: { message: 'Synthetic summarizer failure', code: 'UPSTREAM_ERROR' },
        },
      };
      return;
    }

    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: this.nextText };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.nextText } };
    yield {
      type: 'usage',
      usage: { inputTokens: 120, outputTokens: 60 },
    };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

function appendClosedRpTurn(
  session: Session,
  turn: number,
  userText: string,
  assistantXml: string,
  options?: {
    readonly withToolCall?: boolean;
    readonly leaveEphemeralTail?: boolean;
  },
): void {
  session.append('turn/start', { turn });
  session.append('step/start', { turn, step: 1 });
  session.append(
    'user/message',
    createUserMessage({ content: [{ type: 'text', text: userText }], source: { kind: 'user' } }),
    { surfaceOp: 'append' },
  );
  if (options?.leaveEphemeralTail === true) {
    session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: `<ephemeral_context turn="${turn}" />` }],
        source: { kind: 'virtualism:ephemeral-tail', turn },
      }),
      { surfaceOp: 'append' },
    );
  }
  if (options?.withToolCall === true) {
    const callId = `tc-turn-${turn}` as ToolCallId;
    session.append(
      'assistant/message',
      {
        turn,
        step: 1,
        message: createAssistantMessage({
          content: [
            { type: 'text', text: assistantXml },
            { type: 'tool-call', id: callId, name: 'commit_turn_effects', arguments: '{}' },
          ],
          source: { provider: 'mock', model: 'mock-rp' },
        }),
        stream: [],
      },
      { surfaceOp: 'append' },
    );
    session.append(
      'tool/result',
      {
        turn,
        step: 1,
        message: createToolResultMessage({
          callId,
          content: [{ type: 'text', text: '{"ok":true}' }],
          isError: false,
        }),
      },
      { surfaceOp: 'append' },
    );
  } else {
    session.append(
      'assistant/message',
      {
        turn,
        step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: assistantXml }],
          source: { provider: 'mock', model: 'mock-rp' },
        }),
        stream: [],
      },
      { surfaceOp: 'append' },
    );
  }
  session.append('step/end', { turn, step: 1 });
  session.append('turn/end', { turn, reason: { kind: 'completed' } });
}

describe('literary-prompt parser and formatter', () => {
  it('parses and canonically formats all 5 literary continuity sections', () => {
    const raw = `
${LITERARY_SUMMARY_OPEN_TAG}
## 1. Timeline & Causality
Arrived at the foggy clocktower and unlocked the cellar grate.

## 2. Emotional & Relational Shifts
Elena warmed slightly toward the player after sharing the lantern.

## 3. Unresolved Foreshadowing & Hooks
The midnight chime rang thirteen times.

## 4. Active Promises & Deals
Promised Marcus to return the ledger before dawn.

## 5. Verbatim Voice Samples
- Elena: "Brass never lies; only watchmakers do."
${LITERARY_SUMMARY_CLOSE_TAG}
`;
    const parsed = parseLiterarySummary(raw);
    expect(parsed.timelineAndCausality).toContain('cellar grate');
    expect(parsed.emotionalAndRelationalShifts).toContain('shared'.replace('shared', 'sharing'));
    expect(parsed.unresolvedForeshadowingAndHooks).toContain('thirteen times');
    expect(parsed.activePromisesAndDeals).toContain('before dawn');
    expect(parsed.verbatimVoiceSamples).toContain('Brass never lies');

    const formatted = formatLiterarySummary(parsed);
    expect(formatted).toContain('## 1. Timeline & Causality');
    expect(formatted).toContain('## 2. Emotional & Relational Shifts');
    expect(formatted).toContain('## 3. Unresolved Foreshadowing & Hooks');
    expect(formatted).toContain('## 4. Active Promises & Deals');
    expect(formatted).toContain('## 5. Verbatim Voice Samples');

    const framed = frameLiteraryCheckpoint([{ type: 'text', text: formatted }]);
    expect(extractTextContent(framed)).toContain(LITERARY_SUMMARY_OPEN_TAG);
    expect(extractTextContent(framed)).toContain(LITERARY_SUMMARY_CLOSE_TAG);
  });
});

describe('range-selector', () => {
  it('protects node 0, skips trailing un-elided ephemeral tails and open turns, preserves keepRecentTurns, and balances tool pairing', async () => {
    const session = makeInMemorySession(SessionId('sess-range-1'));
    const tier0Seq = session.append(
      'system/message',
      {
        turn: 1,
        step: 1,
        message: createSystemMessage('<world_axioms>Immutable Tier 0</world_axioms>'),
      },
      { surfaceOp: 'append' },
    ).seq;

    for (let t = 1; t <= 8; t += 1) {
      appendClosedRpTurn(
        session,
        t,
        `Player move ${t}`,
        `<speech char="elena">Response ${t}</speech>`,
        { withToolCall: t % 2 === 1 },
      );
    }

    // Open Turn 9 with an active un-elided ephemeral tail.
    session.append('turn/start', { turn: 9 });
    session.append('step/start', { turn: 9, step: 1 });
    session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'Open turn 9' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    );
    const tailSeq = session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: '<ephemeral_context turn="9" />' }],
        source: { kind: 'virtualism:ephemeral-tail', turn: 9 },
      }),
      { surfaceOp: 'append' },
    ).seq;

    // Default keepRecentTurns = 6 -> compacts Turns 1..2, preserves Turns 3..8 + open Turn 9 + node 0!
    const range = await selectLiteraryCompactionRange(session);
    expect(range).not.toBeNull();
    if (range === null) {
      throw new Error('Expected compactable range');
    }

    expect(range.startIdx).toBe(1);
    expect(range.shadowedSeqs).not.toContain(tier0Seq);
    expect(range.shadowedSeqs).not.toContain(tailSeq);
    expect(toolPairingBalancedBefore(session, range.start)).toBe(true);
    expect(toolPairingBalancedAfter(session, range.end)).toBe(true);

    // Confirm Turn 3's user message is immediately after range.end.
    const nextNodeSeq = session.surface.nodes[range.endIdx + 1];
    expect(nextNodeSeq).toBeDefined();
    const events = await session.readEvents();
    const nextEvent = events.find((e) => e.seq === nextNodeSeq);
    expect(nextEvent?.type).toBe('user/message');
    if (nextEvent?.type === 'user/message') {
      expect(extractTextContent(nextEvent.data.content)).toBe('Player move 3');
    }

    // validateLiteraryCompactionRegion rejects node 0!
    await expect(validateLiteraryCompactionRegion(session, tier0Seq, range.end)).rejects.toThrow(
      /protected initial system message/i,
    );

    // keepRecentTurns = 8 -> no older closed turns beyond 8 -> returns null.
    expect(await selectLiteraryCompactionRange(session, { keepRecentTurns: 8 })).toBeNull();
  });

  it('preserves Turn T ownership when Guard 2 replaces Turn T ephemeral tail with an empty system/message during Turn T + 1', async () => {
    const session = makeInMemorySession(SessionId('sess-range-guard2'));
    session.append(
      'system/message',
      {
        turn: 1,
        step: 1,
        message: createSystemMessage('<world_axioms>Immutable Tier 0</world_axioms>'),
      },
      { surfaceOp: 'append' },
    );

    // Turn 1 leaves an un-elided ephemeral tail between user1 and assistant1
    session.append('turn/start', { turn: 1 });
    session.append('step/start', { turn: 1, step: 1 });
    session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'Turn 1 user' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    );
    const tail1Seq = session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: '<ephemeral_context turn="1" />' }],
        source: { kind: 'virtualism:ephemeral-tail', turn: 1 },
      }),
      { surfaceOp: 'append' },
    ).seq;
    const asst1Seq = session.append(
      'assistant/message',
      {
        turn: 1,
        step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: '<speech char="elena">Turn 1 reply</speech>' }],
          source: { provider: 'mock', model: 'mock-rp' },
        }),
        stream: [],
      },
      { surfaceOp: 'append' },
    ).seq;
    session.append('step/end', { turn: 1, step: 1 });
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

    // Turn 2 opens and Guard 2 replaces tail1Seq IN PLACE with an empty system/message (logged during Turn 2!)
    session.append('turn/start', { turn: 2 });
    session.append('step/start', { turn: 2, step: 1 });
    session.append(
      'system/message',
      {
        turn: 2,
        step: 1,
        message: createMessage({
          role: 'system',
          content: [],
          source: { kind: 'system-prompt', sections: [] },
        }),
      },
      {
        surfaceOp: { op: 'replace', startSeq: tail1Seq, endSeq: tail1Seq },
        sourceEventSeqs: [tail1Seq],
      },
    );
    const user2Seq = session.append(
      'user/message',
      createUserMessage({
        content: [{ type: 'text', text: 'Turn 2 user' }],
        source: { kind: 'user' },
      }),
      { surfaceOp: 'append' },
    ).seq;
    session.append(
      'assistant/message',
      {
        turn: 2,
        step: 1,
        message: createAssistantMessage({
          content: [{ type: 'text', text: '<speech char="elena">Turn 2 reply</speech>' }],
          source: { provider: 'mock', model: 'mock-rp' },
        }),
        stream: [],
      },
      { surfaceOp: 'append' },
    );
    session.append('step/end', { turn: 2, step: 1 });
    session.append('turn/end', { turn: 2, reason: { kind: 'completed' } });

    // With keepRecentTurns = 1, ALL of Turn 1 (including asst1Seq AFTER the elided tail!) must be selected,
    // while Turn 2 (starting at user2Seq) stays untouched.
    const range = await selectLiteraryCompactionRange(session, { keepRecentTurns: 1 });
    expect(range).not.toBeNull();
    expect(range?.shadowedSeqs).toContain(asst1Seq);
    expect(range?.shadowedSeqs).not.toContain(user2Seq);
  });
});

describe('LiteraryCompactionEngine end-to-end', () => {
  const MOCK_FIVE_PART_SUMMARY = `
## 1. Timeline & Causality
The player and Elena discovered the brass observatory cipher in Turn 1 and traded silver coins for the cellar map in Turn 2.

## 2. Emotional & Relational Shifts
Elena shifted from guarded skepticism to cautious alliance.

## 3. Unresolved Foreshadowing & Hooks
The ticking belltower pendulum paused for exactly three seconds.

## 4. Active Promises & Deals
Elena pledged to open the sealed astronomical vault before moonset.

## 5. Verbatim Voice Samples
- elena: "Keep your lantern low; the watchmen count every flicker."
`.trim();

  async function bootCompactionHarness(config?: {
    readonly keepRecentTurns?: number;
    readonly thresholdTokens?: number;
  }) {
    const ctx = new Context();
    const dbHolder = createTestVirtualismDb();
    ctx.provide('virtualismDb');
    ctx.set('virtualismDb', dbHolder.service);

    await ctx.plugin(SessionStore).await();

    const registerProjection = async <S>(def: {
      readonly init: (header: SessionHeader, inherited: SessionLogOffset) => S;
      readonly apply: (state: S, event: SessionEvent) => S;
    }): Promise<{ readonly stateOf: (session: Session) => S }> => ({
      stateOf(session: Session): S {
        let state = def.init(session.header, session.inheritedEventCount);
        for (const evt of session.snapshotEvents()) {
          state = def.apply(state, evt);
        }
        return state;
      },
    });
    ctx.provide('sessionProjections');
    ctx.set('sessionProjections', {
      register: registerProjection,
    } as unknown as Context['sessionProjections']);

    await ctx.plugin(LlmRuntime).await();
    await ctx.plugin(TokenMeter).await();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    const adapter = new MockLiteraryAdapter(MOCK_FIVE_PART_SUMMARY);
    const disposeAdapter = ctx.llm.registerAdapter(['mock'], adapter);

    const worldStateHandle = await registerProjection(createVirtualismWorldStateProjection());

    await ctx
      .plugin(LiteraryCompactionEngine, {
        keepRecentTurns: config?.keepRecentTurns ?? 3,
        ...(config?.thresholdTokens !== undefined
          ? { thresholdTokens: config.thresholdTokens }
          : {}),
        auto: false,
      })
      .await();

    return {
      ctx,
      dbHolder,
      adapter,
      worldStateHandle,
      cleanup: () => {
        disposeAdapter();
        dbHolder.close();
      },
    };
  }

  it('commits 4-event compaction bracket, preserves node 0 and lossless worldState, and indexes compacted turns for recall_memory', async () => {
    const harness = await bootCompactionHarness({ keepRecentTurns: 3 });

    const session = makeInMemorySession(SessionId('sess-compact-e2e'));
    const detach = harness.ctx.sessions.enter(session);
    harness.ctx.sessions.announce(session);

    try {
      // Confirm recall_memory mechanic was automatically registered on ctx.virtualismMechanics!
      expect(harness.ctx.virtualismMechanics.has(RECALL_MEMORY_MECHANIC_ID)).toBe(true);

      const contract: StateContractDef = {
        fields: {
          hp: { kind: 'integer', min: 0, max: 20 },
          gold: { kind: 'integer', min: 0, max: 500 },
          secretVault: { kind: 'string', visibility: 'secret' },
        },
        initialState: { hp: 20, gold: 50, secretVault: 'ALPHA-9' },
      };

      appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('observatory-case'),
        compiledTier0: '<world_axioms>IMMUTABLE_TIER0_AXIOM</world_axioms>',
        characterSnapshots: {},
        mergedStateContract: contract,
        initialWorldState: { hp: 20, gold: 50, secretVault: 'ALPHA-9' },
        mode: 'dm',
        tailPlacement: 'after-user',
      });

      const tier0NodeSeq = session.append(
        'system/message',
        {
          turn: 1,
          step: 1,
          message: createSystemMessage('<world_axioms>IMMUTABLE_TIER0_AXIOM</world_axioms>'),
        },
        { surfaceOp: 'append' },
      ).seq;

      // Update worldState via plugin:virtualism/turn-effects (must remain 100% lossless across compaction!).
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.turnEffects, {
        turn: 2,
        step: 1,
        worldState: { hp: 17, gold: 42, secretVault: 'ALPHA-9' },
        a2uiSurfaces: {},
        pendingSummaries: [],
      });

      appendClosedRpTurn(
        session,
        1,
        'Examine the brass observatory cipher.',
        '<narration>Moonlight hits the brass gears.</narration><speech char="elena">Keep your lantern low; the watchmen count every flicker. Notice the solstice engraving.</speech>',
        { withToolCall: true },
      );
      appendClosedRpTurn(
        session,
        2,
        'Trade eight coins for the cellar map.',
        '<speech char="elena">Deal struck — I will unlock the astronomical vault before moonset.</speech>',
      );
      for (let t = 3; t <= 6; t += 1) {
        appendClosedRpTurn(
          session,
          t,
          `Recent player action turn ${t}`,
          `<speech char="elena">Recent verbatim reply ${t}</speech>`,
        );
      }

      const tier0Before = JSON.stringify(session.deriveMessages()[0]);

      const manualAgent: ManualCompactAgentContext = {
        session,
        options: { provider: 'mock', model: 'mock-rp' },
        runMaintenance: async (task) => task(new AbortController().signal),
      };

      const signal = new AbortController().signal;
      const result = await harness.ctx.compaction.compactNow(manualAgent, signal);

      expect(result).not.toBeNull();
      if (result === null) {
        throw new Error('Expected compaction result');
      }

      // 1. Verify exact 4-event dsh-compaction bracket in session log!
      const events = await session.readEvents();
      const startEvt = events[result.startSeq];
      const summaryEvt = events[result.summarySeq];
      const checkpointEvt = events[result.summarySeq + 1];
      const endEvt = events[result.endSeq];

      expect(startEvt?.type).toBe('compaction/start');
      expect(summaryEvt?.type).toBe('compaction/summary');
      expect(checkpointEvt?.type).toBe('user/message');
      expect(endEvt?.type).toBe('compaction/end');
      if (checkpointEvt?.type === 'user/message') {
        expect(isCompactCheckpointSource(checkpointEvt.data.source)).toBe(true);
        expect(checkpointEvt.surfaceOp).toEqual({
          op: 'replace',
          startSeq: result.shadowedRange.start,
          endSeq: result.shadowedRange.end,
        });
      }

      // 2. Verify node 0 (virtualism:tier0) is byte-identical after compaction!
      expect(session.surface.nodes[0]).toBe(tier0NodeSeq);
      expect(JSON.stringify(session.deriveMessages()[0])).toBe(tier0Before);

      // 3. Verify 5-part literary summary occupies surface position 1 and recent turns 4..6 remain verbatim!
      const derivedAfter = session.deriveMessages();
      const summaryText = extractTextContent(derivedAfter[1]?.content ?? []);
      expect(summaryText).toContain('## 1. Timeline & Causality');
      expect(summaryText).toContain('## 2. Emotional & Relational Shifts');
      expect(summaryText).toContain('## 3. Unresolved Foreshadowing & Hooks');
      expect(summaryText).toContain('## 4. Active Promises & Deals');
      expect(summaryText).toContain('## 5. Verbatim Voice Samples');
      expect(JSON.stringify(derivedAfter)).toContain('Recent verbatim reply 4');
      expect(JSON.stringify(derivedAfter)).toContain('Recent verbatim reply 6');

      // 4. Verify authoritative worldState projection is 100% lossless!
      const stateAfter = harness.worldStateHandle.stateOf(session);
      expect(stateAfter.worldState).toEqual({ hp: 17, gold: 42, secretVault: 'ALPHA-9' });

      // 5. Verify tokenMeter measures the compacted surface cleanly!
      const postMeasure = harness.ctx.tokenMeter.measure(session);
      expect(postMeasure.nodes.length).toBe(session.surface.nodes.length);

      // 6. Verify compacted Turn 1 verbatim text was archived BEFORE surface replacement and is recallable via recall_memory!
      const recallResult = await harness.ctx.virtualismMechanics.invoke(
        RECALL_MEMORY_MECHANIC_ID,
        { query: 'solstice engraving', speaker: 'elena' },
        {
          session,
          stateSession: session,
          turn: 7,
          step: 1,
          callIndex: 0,
          callId: 'tc-recall-e2e',
          worldState: stateAfter.worldState,
          signal,
        },
      );
      expect(recallResult.ok).toBe(true);
      if (recallResult.ok) {
        expect(recallResult.data['totalMatches']).toBe(1);
      }
    } finally {
      detach();
      harness.cleanup();
    }
  });

  it('supports compactIfNeeded pressure & context-overflow triggers, compactRegion, and releases compaction lock on error', async () => {
    const harness = await bootCompactionHarness({ keepRecentTurns: 2, thresholdTokens: 50 });

    const session = makeInMemorySession(SessionId('sess-compact-triggers'));
    const detach = harness.ctx.sessions.enter(session);
    harness.ctx.sessions.announce(session);

    try {
      session.append(
        'system/message',
        { turn: 1, step: 1, message: createSystemMessage('Tier 0 system axioms') },
        { surfaceOp: 'append' },
      );
      for (let t = 1; t <= 4; t += 1) {
        appendClosedRpTurn(
          session,
          t,
          `Detailed turn ${t} player narration exploring the sunken library archives.`,
          `<speech char="elena">Turn ${t} detailed clue about lantern runes and sunken shelves.</speech>`,
        );
      }

      const agent = { session, options: { provider: 'mock', model: 'mock-rp' } };
      const signal = new AbortController().signal;

      // 1. Summarizer error releases durable compaction lock via compaction/end { error }!
      harness.adapter.shouldFail = true;
      await expect(
        harness.ctx.compaction.compactIfNeeded(agent, 'pressure', signal),
      ).rejects.toThrow(/Synthetic summarizer failure/);

      const eventsAfterFail = await session.readEvents();
      const lastEventAfterFail = eventsAfterFail[eventsAfterFail.length - 1];
      expect(lastEventAfterFail?.type).toBe('compaction/end');
      if (lastEventAfterFail?.type === 'compaction/end') {
        expect(lastEventAfterFail.data.error).toContain('Synthetic summarizer failure');
      }

      // 2. Retry succeeds immediately because the lock was properly closed!
      harness.adapter.shouldFail = false;
      const pressureResult = await harness.ctx.compaction.compactIfNeeded(
        agent,
        'pressure',
        signal,
      );
      expect(pressureResult).not.toBeNull();
      expect(pressureResult?.shadowedSeqs.length).toBeGreaterThan(0);

      // 3. Context-overflow trigger relaxes keepRecentTurns and compacts remaining closed turns safely.
      const overflowResult = await harness.ctx.compaction.compactIfNeeded(
        agent,
        'context-overflow',
        signal,
      );
      expect(overflowResult).not.toBeNull();

      // 4. Busy manual compaction rejects with ManualCompactionError('busy').
      const busyAgent: ManualCompactAgentContext = {
        session,
        options: { provider: 'mock', model: 'mock-rp' },
        runMaintenance: () => {
          throw new Error('agent already active');
        },
      };
      expect(() => harness.ctx.compaction.compactNow(busyAgent, signal)).toThrow(
        ManualCompactionError,
      );
    } finally {
      detach();
      harness.cleanup();
    }
  });

  it('validates explicit compactRegion boundaries, rejects unbalanced tool cuts, handles repeated non-monotonic re-compaction, and skips pressure below threshold', async () => {
    const harness = await bootCompactionHarness({ keepRecentTurns: 1, thresholdTokens: 100_000 });

    const session = makeInMemorySession(SessionId('sess-compact-region'));
    const detach = harness.ctx.sessions.enter(session);
    harness.ctx.sessions.announce(session);

    try {
      const tier0Seq = session.append(
        'system/message',
        { turn: 1, step: 1, message: createSystemMessage('Immutable Tier 0') },
        { surfaceOp: 'append' },
      ).seq;

      appendClosedRpTurn(
        session,
        1,
        'Turn 1 with tool call',
        '<speech char="elena">Unlocking seal one.</speech>',
        { withToolCall: true },
      );
      appendClosedRpTurn(
        session,
        2,
        'Turn 2 follow up',
        '<speech char="elena">Second seal cleared.</speech>',
      );
      appendClosedRpTurn(
        session,
        3,
        'Turn 3 newest',
        '<speech char="elena">Third chamber entered.</speech>',
      );

      const agent = { session, options: { provider: 'mock', model: 'mock-rp' } };
      const signal = new AbortController().signal;

      // Below pressure threshold -> returns null without calling summarizer.
      expect(await harness.ctx.compaction.compactIfNeeded(agent, 'pressure', signal)).toBeNull();
      expect(harness.adapter.calls).toHaveLength(0);

      // Find the assistant/message with tool-call in Turn 1 (unbalanced if cut before its tool/result!).
      const events = await session.readEvents();
      const turn1User = events.find(
        (e) =>
          e.type === 'user/message' &&
          extractTextContent(e.data.content) === 'Turn 1 with tool call',
      );
      const turn1Assistant = events.find(
        (e) => e.type === 'assistant/message' && e.data.turn === 1,
      );
      const turn1ToolResult = events.find((e) => e.type === 'tool/result' && e.data.turn === 1);
      if (
        turn1User === undefined ||
        turn1Assistant === undefined ||
        turn1ToolResult === undefined
      ) {
        throw new Error('Expected Turn 1 events');
      }

      // Splitting assistant tool-call from tool/result MUST throw!
      await expect(
        harness.ctx.compaction.compactRegion(turn1User.seq, turn1Assistant.seq, agent, signal),
      ).rejects.toThrow(/not a balanced boundary/i);

      // Compacting balanced Turn 1 via compactRegion succeeds!
      const firstRegion = await harness.ctx.compaction.compactRegion(
        turn1User.seq,
        turn1ToolResult.seq,
        agent,
        signal,
      );
      expect(session.surface.nodes[0]).toBe(tier0Seq);
      // Surface position 1 now holds a HIGH-seq checkpoint node ahead of Turn 2's LOWER-seq nodes!
      const checkpointSeq = session.surface.nodes[1];
      const turn2StartSeq = session.surface.nodes[2];
      expect(checkpointSeq).toBeDefined();
      expect(turn2StartSeq).toBeDefined();
      if (checkpointSeq === undefined || turn2StartSeq === undefined) {
        throw new Error('Expected non-monotonic surface nodes');
      }
      expect(checkpointSeq).toBeGreaterThan(turn2StartSeq);

      // Re-compacting across the non-monotonic boundary [checkpointSeq .. turn2End] succeeds cleanly!
      const turn2EndSeq = session.surface.nodes[3];
      expect(turn2EndSeq).toBeDefined();
      if (turn2EndSeq === undefined) {
        throw new Error('Expected Turn 2 assistant node');
      }
      const secondRegion = await harness.ctx.compaction.compactRegion(
        checkpointSeq,
        turn2EndSeq,
        agent,
        signal,
      );
      expect(firstRegion.compactionId).not.toBe(secondRegion.compactionId);
      expect(secondRegion.shadowedRange).toEqual({ start: checkpointSeq, end: turn2EndSeq });
      expect(session.surface.nodes[0]).toBe(tier0Seq);
    } finally {
      detach();
      harness.cleanup();
    }
  });
});
