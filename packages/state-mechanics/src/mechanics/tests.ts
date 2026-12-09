import { Context } from '@deepseek-ai/cordis';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import {
  type JsonObject,
  PLUGIN_RECORD_TYPES,
  parseScenarioId,
  type StateContractDef,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  DICE_CHECK_MECHANIC_ID,
  type MechanicExecutionContext,
  REVEAL_SECRET_MECHANIC_ID,
  VirtualismMechanicsRegistry,
} from '../mechanics.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';

function makeMinimalSession(id: SessionId): Session {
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

function makeMechanicContext(
  sessionId: string,
  worldState: JsonObject,
  overrides?: Partial<Pick<MechanicExecutionContext, 'turn' | 'step' | 'callIndex'>>,
): MechanicExecutionContext {
  const session = makeMinimalSession(SessionId(sessionId));
  return {
    session,
    stateSession: session,
    turn: overrides?.turn ?? 1,
    step: overrides?.step ?? 1,
    callIndex: overrides?.callIndex ?? 0,
    callId: 'call-1',
    worldState,
    signal: new AbortController().signal,
  };
}

describe('mechanics (dice_check, reveal_secret, registry)', () => {
  it('replays dice_check deterministically for the same session and diverges on forked session ids', async () => {
    const ctx = new Context();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    try {
      const state: JsonObject = { actors: { elena: { perception: 4 } } };
      const params: JsonObject = {
        sides: 20,
        count: 1,
        modifier: 2,
        statPath: 'actors.elena.perception',
        dc: 14,
        mode: 'advantage',
      };

      const run1 = await ctx.virtualismMechanics.invoke(
        DICE_CHECK_MECHANIC_ID,
        params,
        makeMechanicContext('session-alpha', state, { turn: 3, step: 1, callIndex: 0 }),
      );
      const run2 = await ctx.virtualismMechanics.invoke(
        DICE_CHECK_MECHANIC_ID,
        params,
        makeMechanicContext('session-alpha', state, { turn: 3, step: 1, callIndex: 0 }),
      );

      expect(run1).toEqual(run2);
      expect(run1.ok).toBe(true);
      if (run1.ok) {
        expect(run1.data['statBonus']).toBe(4);
        expect(run1.data['modifier']).toBe(2);
        const rolls = run1.data['rolls'];
        const kept = run1.data['keptRolls'];
        expect(Array.isArray(rolls) && rolls.length === 2).toBe(true);
        expect(Array.isArray(kept) && kept.length === 1).toBe(true);
        if (Array.isArray(rolls) && Array.isArray(kept)) {
          const r0 = Number(rolls[0]);
          const r1 = Number(rolls[1]);
          expect(kept[0]).toBe(Math.max(r0, r1));
          expect(run1.data['total']).toBe(Math.max(r0, r1) + 6);
        }
      }

      // Check divergence across forked session IDs over 10 draws
      let anyDiverged = false;
      for (let i = 0; i < 10; i += 1) {
        const a = await ctx.virtualismMechanics.invoke(
          DICE_CHECK_MECHANIC_ID,
          { sides: 100, count: 1 },
          makeMechanicContext('session-alpha', {}, { turn: 1, step: 1, callIndex: i }),
        );
        const b = await ctx.virtualismMechanics.invoke(
          DICE_CHECK_MECHANIC_ID,
          { sides: 100, count: 1 },
          makeMechanicContext('session-fork-beta', {}, { turn: 1, step: 1, callIndex: i }),
        );
        if (a.ok && b.ok && a.data['total'] !== b.data['total']) {
          anyDiverged = true;
          break;
        }
      }
      expect(anyDiverged).toBe(true);
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it('evaluates reveal_secret against full authoritative worldState including secret fields', async () => {
    const ctx = new Context();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    try {
      const fullState: JsonObject = {
        actors: {
          elena: {
            trust: 75,
            secretMotive: 'Recover the stolen chronometer blueprint',
          },
        },
        secretFlag: true,
      };

      const blocked = await ctx.virtualismMechanics.invoke(
        REVEAL_SECRET_MECHANIC_ID,
        {
          secretPath: 'actors.elena.secretMotive',
          conditionExpr: 'state.actors.elena.trust >= 80 && state.secretFlag',
        },
        makeMechanicContext('session-sec', fullState),
      );
      expect(blocked.ok).toBe(true);
      if (blocked.ok) {
        expect(blocked.data).toEqual({
          unlocked: false,
          secretPath: 'actors.elena.secretMotive',
        });
      }

      const unlocked = await ctx.virtualismMechanics.invoke(
        REVEAL_SECRET_MECHANIC_ID,
        {
          secretPath: 'actors.elena.secretMotive',
          conditionExpr: 'state.actors.elena.trust >= 70 && state.secretFlag',
        },
        makeMechanicContext('session-sec', fullState),
      );
      expect(unlocked.ok).toBe(true);
      if (unlocked.ok) {
        expect(unlocked.data).toEqual({
          unlocked: true,
          secretPath: 'actors.elena.secretMotive',
          value: 'Recover the stolen chronometer blueprint',
        });
      }

      // Prototype traversal blocked
      const protoRes = await ctx.virtualismMechanics.invoke(
        REVEAL_SECRET_MECHANIC_ID,
        { secretPath: '__proto__.polluted' },
        makeMechanicContext('session-sec', fullState),
      );
      expect(protoRes.ok).toBe(true);
      if (protoRes.ok) {
        expect(protoRes.data['unlocked']).toBe(false);
        expect(protoRes.data['reason']).toBe('FORBIDDEN_PATH');
      }
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it('supports reversible custom mechanic registration and disposal', async () => {
    const ctx = new Context();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    try {
      const dispose = ctx.virtualismMechanics.register('coin_flip', () => ({ side: 'heads' }));
      expect(ctx.virtualismMechanics.has('coin_flip')).toBe(true);

      const res1 = await ctx.virtualismMechanics.invoke(
        'coin_flip',
        {},
        makeMechanicContext('sess-1', {}),
      );
      expect(res1.ok).toBe(true);
      if (res1.ok) {
        expect(res1.data).toEqual({ side: 'heads' });
      }

      dispose();
      expect(ctx.virtualismMechanics.has('coin_flip')).toBe(false);

      const res2 = await ctx.virtualismMechanics.invoke(
        'coin_flip',
        {},
        makeMechanicContext('sess-1', {}),
      );
      expect(res2.ok).toBe(false);
      if (!res2.ok) {
        expect(res2.code).toBe('UNKNOWN_MECHANIC');
      }
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it('pre-registers only universal built-in primitives (dice_check and reveal_secret)', async () => {
    const ctx = new Context();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    try {
      expect(ctx.virtualismMechanics.listIds()).toEqual([
        DICE_CHECK_MECHANIC_ID,
        REVEAL_SECRET_MECHANIC_ID,
      ]);
    } finally {
      await ctx.fiber.dispose();
    }
  });
});

describe('virtualismWorldState projection', () => {
  it('strips secret fields in wire.view, preserves Object.is across secret-only updates, and handles turn/end pendingSummaries', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();

    const session = makeMinimalSession(SessionId('sess-ws-1'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      const projection = createVirtualismWorldStateProjection();
      const contract: StateContractDef = {
        fields: {
          hp: { kind: 'integer' },
          secretConspiracy: { kind: 'string', visibility: 'secret' },
        },
        initialState: { hp: 20, secretConspiracy: 'phase-1' },
      };

      let state = projection.init(session.header, SessionLogOffset(0));

      // Lock initial state
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, {
        schemaVersion: 1,
        scenarioId: parseScenarioId('case-1'),
        compiledTier0: 'Tier 0',
        characterSnapshots: {},
        mergedStateContract: contract,
        initialWorldState: { hp: 20, secretConspiracy: 'phase-1' },
        mode: 'dm',
        tailPlacement: 'after-user',
      });
      const events1 = await session.readEvents();
      const lockEvt = events1[0];
      expect(lockEvt).toBeDefined();
      if (lockEvt !== undefined) {
        state = projection.apply(state, lockEvt);
      }

      const view1 = projection.wire.view(state);
      expect(view1.worldState).toEqual({ hp: 20 });
      expect(Object.hasOwn(view1.worldState, 'secretConspiracy')).toBe(false);

      // Local action adds pending summary and updates only secret field -> wire.view preserves Object.is!
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.localAction, {
        actionId: 'inspect-panel',
        summaryForNextTurn: 'Player inspected the locked drawer.',
        worldState: { hp: 20, secretConspiracy: 'phase-2-secret-only' },
        a2uiSurfaces: {},
        pendingSummaries: ['Player inspected the locked drawer.'],
      });
      const events2 = await session.readEvents();
      const localEvt = events2[1];
      if (localEvt !== undefined) {
        state = projection.apply(state, localEvt);
      }
      expect(state.pendingSummaries).toEqual(['Player inspected the locked drawer.']);
      const view2 = projection.wire.view(state);
      expect(Object.is(view1, view2)).toBe(true);

      // Aborted turn/end preserves pendingSummaries and exact state reference!
      const abortedEnd: SessionEvent = {
        type: 'turn/end',
        seq: SessionSeq(2),
        time: 200,
        data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } },
      };
      const afterAbort = projection.apply(state, abortedEnd);
      expect(Object.is(afterAbort, state)).toBe(true);
      expect(afterAbort.pendingSummaries).toEqual(['Player inspected the locked drawer.']);

      // Completed turn/end clears pendingSummaries
      const completedEnd: SessionEvent = {
        type: 'turn/end',
        seq: SessionSeq(3),
        time: 201,
        data: { turn: 1, reason: { kind: 'completed' } },
      };
      const afterComplete = projection.apply(afterAbort, completedEnd);
      expect(afterComplete.pendingSummaries).toEqual([]);
      expect(Object.is(projection.wire.view(afterComplete), view1)).toBe(true);

      // Subsequent completed turn/end when pendingSummaries is already empty preserves exact state Object.is!
      const afterSecondComplete = projection.apply(afterComplete, completedEnd);
      expect(Object.is(afterSecondComplete, afterComplete)).toBe(true);
    } finally {
      detach();
      await ctx.fiber.dispose();
    }
  });
});
