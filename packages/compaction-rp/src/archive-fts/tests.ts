import { DatabaseSync } from 'node:sqlite';
import { Context } from '@deepseek-ai/cordis';
import { CompactionId, compactCheckpointSource } from '@deepseek-ai/dsh-compaction';
import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session';
import { Session } from '@deepseek-ai/dsh-session-store';
import type { SqliteDatabaseFace, VirtualismDbServiceFace } from '@virtualism/shared';
import {
  BRANCH_MIGRATION_MODULE_ID,
  BRANCH_MIGRATION_VERSION,
  BRANCH_NODES_MIGRATION_SQL,
  VirtualismMechanicsRegistry,
} from '@virtualism/state-mechanics';
import { describe, expect, it } from 'vitest';
import {
  archiveCompactedRange,
  buildAncestorVisibilityChain,
  buildSafeFts5Query,
  createRecallMemoryMechanic,
  migrateNarrativeArchiveSchema,
  RECALL_MEMORY_MECHANIC_ID,
  recallArchivedMemory,
} from '../archive-fts.ts';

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

function makeInMemorySession(
  id: SessionId,
  initialEvents: readonly SessionEvent[] = [],
  inheritedCount = 0,
  parentSession?: SessionId,
): Session {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 0,
    isSeeded: inheritedCount > 0,
    ...(parentSession !== undefined ? { parentSession } : {}),
  });
  const log: SessionEvent[] = [...initialEvents];
  const readonlyView = {
    header,
    inheritedEventCount: SessionLogOffset(inheritedCount),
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
      let current = def.init(header, SessionLogOffset(inheritedCount));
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
      inheritedEventCount: SessionLogOffset(inheritedCount),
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

describe('branch-isolated SQLite FTS5 narrative archive & recall_memory', () => {
  it('sanitizes punctuation and FTS5 operators safely without syntax errors', () => {
    expect(buildSafeFts5Query(`elena's "clockwork" (key)? NOT OR NEAR * ^ : -foo`)).toBe(
      '"elena" "s" "clockwork" "key" "NOT" "OR" "NEAR" "foo"',
    );
    expect(buildSafeFts5Query('   ??? !!! ---   ')).toBeNull();
  });

  it('recalls 100% of shared pre-fork ancestor turns while guaranteeing 0% leakage between sibling branches B1 and B2 and post-fork root turns', async () => {
    const dbHolder = createTestVirtualismDb();
    try {
      dbHolder.service.migrate(
        BRANCH_MIGRATION_MODULE_ID,
        BRANCH_MIGRATION_VERSION,
        BRANCH_NODES_MIGRATION_SQL,
      );
      migrateNarrativeArchiveSchema(dbHolder.service);

      const rootId = SessionId('sess-root');
      const branchB1Id = SessionId('sess-branch-b1');
      const branchB2Id = SessionId('sess-branch-b2');

      // Root session Turn 1 (shared pre-fork ancestor)
      const rootSession = makeInMemorySession(rootId);
      rootSession.append('turn/start', { turn: 1 });
      rootSession.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'Inspect the brass astrolabe on the pedestal.' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      // Ephemeral tail MUST be skipped by archiveCompactedRange!
      rootSession.append(
        'user/message',
        createUserMessage({
          content: [
            { type: 'text', text: '<ephemeral_context>EPHEMERAL_NOISE_TOKEN</ephemeral_context>' },
          ],
          source: { kind: 'virtualism:ephemeral-tail', turn: 1 },
        }),
        { surfaceOp: 'append' },
      );
      // Prior compaction checkpoint MUST be skipped by archiveCompactedRange!
      rootSession.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'PRIOR_CHECKPOINT_SUMMARY_TOKEN' }],
          source: compactCheckpointSource(CompactionId('comp-prev')),
        }),
        { surfaceOp: 'append' },
      );
      rootSession.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'reasoning', text: 'HIDDEN_REASONING_NEVER_ARCHIVE' },
              {
                type: 'text',
                text: '<narration>Dust motes drift over the gilded gears.</narration><speech char="elena" emotion="calm">Remember the golden clockwork amulet we found together.</speech><speech char="elena">Never lose its sapphire lens.</speech>',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      const forkAnchorSeq = rootSession.append('turn/end', {
        turn: 1,
        reason: { kind: 'completed' },
      }).seq;

      const inheritedEvents = await rootSession.readEvents();

      // Root session ALSO continues after the fork point with Turn 2 (post-fork root-only event!).
      rootSession.append('turn/start', { turn: 2 });
      rootSession.append(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage({
            content: [
              {
                type: 'text',
                text: '<speech char="elena">Root branch only: the emerald crown shattered.</speech>',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      const rootEndSeq = rootSession.append('turn/end', {
        turn: 2,
        reason: { kind: 'completed' },
      }).seq;

      // Record branch_nodes DAG: root -> B1 (forkAnchorSeq), root -> B2 (forkAnchorSeq).
      dbHolder.service.withTransaction((db) => {
        const stmt = db.prepare(
          `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        stmt.run(rootId, rootId, null, 0, 0, 100);
        stmt.run(branchB1Id, rootId, rootId, 2, forkAnchorSeq, 200);
        stmt.run(branchB2Id, rootId, rootId, 2, forkAnchorSeq, 300);
      });

      // Branch B1 forks from root at forkAnchorSeq and writes B1-exclusive secret!
      const b1Session = makeInMemorySession(
        branchB1Id,
        inheritedEvents,
        inheritedEvents.length,
        rootId,
      );
      b1Session.append('turn/start', { turn: 2 });
      b1Session.append(
        'user/message',
        createUserMessage({
          content: [
            { type: 'text', text: 'Hide the crimson obsidian dagger behind the portrait.' },
          ],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      b1Session.append(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage({
            content: [
              {
                type: 'text',
                text: '<speech char="marcus">Branch B1 secret: I sealed the crimson obsidian dagger in wax.</speech>',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      const b1EndSeq = b1Session.append('turn/end', {
        turn: 2,
        reason: { kind: 'completed' },
      }).seq;

      // Branch B2 forks from root at forkAnchorSeq and writes B2-exclusive turn!
      const b2Session = makeInMemorySession(
        branchB2Id,
        inheritedEvents,
        inheritedEvents.length,
        rootId,
      );
      b2Session.append('turn/start', { turn: 2 });
      b2Session.append(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage({
            content: [
              {
                type: 'text',
                text: '<speech char="elena">Branch B2 path: we sailed away on the frost galleon.</speech>',
              },
            ],
            source: { provider: 'mock', model: 'mock' },
          }),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      const b2EndSeq = b2Session.append('turn/end', {
        turn: 2,
        reason: { kind: 'completed' },
      }).seq;

      // Archive all three sessions (including overlapping inherited root range in B1 and B2 -> idempotent deduplication!).
      const rootArchive = await archiveCompactedRange({
        db: dbHolder.service,
        session: rootSession,
        target: { kind: 'range', startSeq: SessionSeq(0), endSeq: rootEndSeq },
      });
      expect(rootArchive.archivedRows).toBeGreaterThan(0);

      const b1Archive = await archiveCompactedRange({
        db: dbHolder.service,
        session: b1Session,
        target: { kind: 'range', startSeq: SessionSeq(0), endSeq: b1EndSeq },
      });
      // Inherited Turn 1 rows from root were deduplicated via UNIQUE constraint!
      expect(b1Archive.skippedDuplicates).toBeGreaterThanOrEqual(3);
      expect(b1Archive.archivedRows).toBe(2);

      const b2Archive = await archiveCompactedRange({
        db: dbHolder.service,
        session: b2Session,
        target: { kind: 'range', startSeq: SessionSeq(0), endSeq: b2EndSeq },
      });
      expect(b2Archive.skippedDuplicates).toBeGreaterThanOrEqual(3);
      expect(b2Archive.archivedRows).toBe(1);

      // Verify ancestor visibility chain for B2.
      const b2Chain = buildAncestorVisibilityChain(dbHolder.service, branchB2Id);
      expect(b2Chain).toEqual([
        { sessionId: branchB2Id, maxEndSeq: Number.MAX_SAFE_INTEGER },
        { sessionId: rootId, maxEndSeq: forkAnchorSeq },
      ]);

      // 1. B2 recalls shared pre-fork ancestor memory (including both joined <speech char="elena"> blocks!).
      const b2SharedHits = recallArchivedMemory(dbHolder.service, branchB2Id, {
        query: 'golden clockwork amulet sapphire lens',
        speaker: 'elena',
      });
      expect(b2SharedHits).toHaveLength(1);
      expect(b2SharedHits[0]?.originSessionId).toBe(rootId);
      expect(b2SharedHits[0]?.speaker).toBe('elena');
      expect(b2SharedHits[0]?.content).toContain('sapphire lens');

      // 2. B2 recalls its own post-fork memory.
      const b2OwnHits = recallArchivedMemory(dbHolder.service, branchB2Id, {
        query: 'frost galleon',
      });
      expect(b2OwnHits).toHaveLength(1);
      expect(b2OwnHits[0]?.originSessionId).toBe(branchB2Id);

      // 3. ZERO cross-branch leakage: B2 CANNOT recall B1's crimson obsidian dagger!
      const b2LeakCheck = recallArchivedMemory(dbHolder.service, branchB2Id, {
        query: 'crimson obsidian dagger',
      });
      expect(b2LeakCheck).toHaveLength(0);

      // 4. ZERO post-fork ancestor leakage: B2 CANNOT recall Root's Turn 2 emerald crown (seq > forkAnchorSeq)!
      const b2PostForkRootLeak = recallArchivedMemory(dbHolder.service, branchB2Id, {
        query: 'emerald crown shattered',
      });
      expect(b2PostForkRootLeak).toHaveLength(0);

      // 5. Meanwhile B1 CAN recall its own crimson obsidian dagger AND shared pre-fork amulet, NOT B2's galleon!
      expect(
        recallArchivedMemory(dbHolder.service, branchB1Id, { query: 'crimson obsidian dagger' }),
      ).toHaveLength(2);
      expect(
        recallArchivedMemory(dbHolder.service, branchB1Id, { query: 'frost galleon' }),
      ).toHaveLength(0);

      // 6. Ephemeral tails, prior checkpoints, and reasoning blocks were NEVER archived!
      expect(
        recallArchivedMemory(dbHolder.service, rootId, { query: 'EPHEMERAL_NOISE_TOKEN' }),
      ).toHaveLength(0);
      expect(
        recallArchivedMemory(dbHolder.service, rootId, { query: 'PRIOR_CHECKPOINT_SUMMARY_TOKEN' }),
      ).toHaveLength(0);
      expect(
        recallArchivedMemory(dbHolder.service, rootId, { query: 'HIDDEN_REASONING_NEVER_ARCHIVE' }),
      ).toHaveLength(0);

      // 7. Register recall_memory on VirtualismMechanicsRegistry and invoke via mechanic contract.
      const ctx = new Context();
      await ctx.plugin(VirtualismMechanicsRegistry).await();
      const disposeMechanic = ctx.virtualismMechanics.register(
        RECALL_MEMORY_MECHANIC_ID,
        createRecallMemoryMechanic(dbHolder.service),
      );
      try {
        const invokeB2 = await ctx.virtualismMechanics.invoke(
          RECALL_MEMORY_MECHANIC_ID,
          { query: 'golden clockwork amulet?', speaker: 'elena', limit: 3 },
          {
            session: b2Session,
            stateSession: b2Session,
            turn: 3,
            step: 1,
            callIndex: 0,
            callId: 'tc-recall-1',
            worldState: {},
            signal: new AbortController().signal,
          },
        );
        expect(invokeB2.ok).toBe(true);
        if (invokeB2.ok) {
          expect(invokeB2.data['totalMatches']).toBe(1);
        }

        const invokeLeak = await ctx.virtualismMechanics.invoke(
          RECALL_MEMORY_MECHANIC_ID,
          { query: 'crimson obsidian dagger' },
          {
            session: b2Session,
            stateSession: b2Session,
            turn: 3,
            step: 1,
            callIndex: 1,
            callId: 'tc-recall-2',
            worldState: {},
            signal: new AbortController().signal,
          },
        );
        expect(invokeLeak.ok).toBe(true);
        if (invokeLeak.ok) {
          expect(invokeLeak.data['totalMatches']).toBe(0);
        }
      } finally {
        disposeMechanic();
      }
    } finally {
      dbHolder.close();
    }
  });

  it('monotonically tightens visibility bounds across 3-level nested earlier-turn forks and syncs FTS5 triggers on update/delete', () => {
    const dbHolder = createTestVirtualismDb();
    try {
      dbHolder.service.migrate(
        BRANCH_MIGRATION_MODULE_ID,
        BRANCH_MIGRATION_VERSION,
        BRANCH_NODES_MIGRATION_SQL,
      );
      migrateNarrativeArchiveSchema(dbHolder.service);

      const rootId = SessionId('sess-nested-root');
      const childId = SessionId('sess-nested-child');
      const grandchildId = SessionId('sess-nested-grandchild');

      // Child forked from Root at seq 10; Grandchild then swiped an EARLIER turn (seq 4) from Child!
      dbHolder.service.withTransaction((db) => {
        const stmt = db.prepare(
          `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        stmt.run(rootId, rootId, null, 0, 0, 100);
        stmt.run(childId, rootId, rootId, 3, 10, 200);
        stmt.run(grandchildId, rootId, childId, 2, 4, 300);

        const archiveStmt = db.prepare(
          `INSERT INTO narrative_archive (origin_session_id, start_seq, end_seq, turn, speaker, content)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        archiveStmt.run(rootId, 2, 2, 1, 'elena', 'Early brass lantern clue visible to grandchild');
        archiveStmt.run(
          rootId,
          8,
          8,
          2,
          'elena',
          'Later root velvet mask secret hidden from earlier swipe',
        );
      });

      const chain = buildAncestorVisibilityChain(dbHolder.service, grandchildId);
      expect(chain).toEqual([
        { sessionId: grandchildId, maxEndSeq: Number.MAX_SAFE_INTEGER },
        { sessionId: childId, maxEndSeq: 4 },
        { sessionId: rootId, maxEndSeq: 4 },
      ]);

      expect(
        recallArchivedMemory(dbHolder.service, grandchildId, { query: 'brass lantern' }),
      ).toHaveLength(1);
      // Root event at seq 8 exceeds tightened bound 4 -> strictly blocked!
      expect(
        recallArchivedMemory(dbHolder.service, grandchildId, { query: 'velvet mask' }),
      ).toHaveLength(0);
      // Child still sees Root event at seq 8 (8 <= 10).
      expect(
        recallArchivedMemory(dbHolder.service, childId, { query: 'velvet mask' }),
      ).toHaveLength(1);

      // Verify AFTER UPDATE and AFTER DELETE FTS5 synchronization triggers.
      dbHolder.service.db
        .prepare(
          `UPDATE narrative_archive SET content = ? WHERE origin_session_id = ? AND start_seq = 2`,
        )
        .run('Updated silver compass clue', rootId);
      expect(
        recallArchivedMemory(dbHolder.service, grandchildId, { query: 'brass lantern' }),
      ).toHaveLength(0);
      expect(
        recallArchivedMemory(dbHolder.service, grandchildId, { query: 'silver compass' }),
      ).toHaveLength(1);

      dbHolder.service.db
        .prepare(`DELETE FROM narrative_archive WHERE origin_session_id = ? AND start_seq = 2`)
        .run(rootId);
      expect(
        recallArchivedMemory(dbHolder.service, grandchildId, { query: 'silver compass' }),
      ).toHaveLength(0);
    } finally {
      dbHolder.close();
    }
  });
});
