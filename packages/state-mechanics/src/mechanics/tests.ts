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
  createSeededDiceRoller,
  DICE_CHECK_MECHANIC_ID,
  DND_ABILITY_CHECK_MECHANIC_ID,
  DND_ATTACK_ROLL_MECHANIC_ID,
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

  it('resolves dnd_ability_check with worldState auto-lookup, expertise, advantage/disadvantage, and Nat 20/1', async () => {
    const ctx = new Context();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    try {
      expect(ctx.virtualismMechanics.has(DND_ABILITY_CHECK_MECHANIC_ID)).toBe(true);

      const dndState: JsonObject = {
        pc: {
          proficiencyBonus: 2,
          abilities: {
            str: 16,
            dex: 8,
            con: 14,
            int: 17,
            wis: 13,
            cha: 16,
          },
        },
      };

      // WorldState lookup + expertise (INT 17 -> +3, prof 2 * 2 = +4, bonus +1 => +8) + advantage
      const advParams: JsonObject = {
        ability: 'int',
        skill: '奥秘 Arcana',
        proficient: 'expertise',
        bonus: 1,
        dc: 13,
        mode: 'advantage',
      };
      const run1 = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        advParams,
        makeMechanicContext('dnd-sess-1', dndState, { turn: 2, step: 1, callIndex: 0 }),
      );
      const run2 = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        advParams,
        makeMechanicContext('dnd-sess-1', dndState, { turn: 2, step: 1, callIndex: 0 }),
      );
      expect(run1).toEqual(run2);
      expect(run1.ok).toBe(true);
      if (run1.ok) {
        expect(run1.data['valid']).toBe(true);
        expect(run1.data['ability']).toBe('int');
        expect(run1.data['skill']).toBe('奥秘 Arcana');
        expect(run1.data['abilityScore']).toBe(17);
        expect(run1.data['abilityMod']).toBe(3);
        expect(run1.data['proficiency']).toBe('expertise');
        expect(run1.data['appliedProfBonus']).toBe(4);
        expect(run1.data['bonus']).toBe(1);
        const d20Rolls = run1.data['d20Rolls'];
        expect(Array.isArray(d20Rolls) && d20Rolls.length === 2).toBe(true);
        if (Array.isArray(d20Rolls)) {
          const expectedKept = Math.max(Number(d20Rolls[0]), Number(d20Rolls[1]));
          expect(run1.data['keptD20']).toBe(expectedKept);
          expect(run1.data['total']).toBe(expectedKept + 8);
        }
      }

      // Disadvantage keeps min and low DEX 8 produces -1 modifier
      const disRes = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        {
          ability: 'dex',
          skill: '潜行 Stealth',
          proficient: 'none',
          mode: 'disadvantage',
          dc: 12,
        },
        makeMechanicContext('dnd-sess-1', dndState, { turn: 2, step: 1, callIndex: 3 }),
      );
      expect(disRes.ok).toBe(true);
      if (disRes.ok) {
        expect(disRes.data['abilityMod']).toBe(-1);
        expect(disRes.data['appliedProfBonus']).toBe(0);
        const d20Rolls = disRes.data['d20Rolls'];
        expect(Array.isArray(d20Rolls) && d20Rolls.length === 2).toBe(true);
        if (Array.isArray(d20Rolls)) {
          const expectedKept = Math.min(Number(d20Rolls[0]), Number(d20Rolls[1]));
          expect(disRes.data['keptD20']).toBe(expectedKept);
          expect(disRes.data['total']).toBe(expectedKept - 1);
        }
      }

      // Defaults to abilityScore 10 (mod 0) and proficiencyBonus 2 when worldState lacks pc
      const fallbackRes = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        { ability: 'wis', proficient: 'proficient' },
        makeMechanicContext('dnd-sess-empty', {}, { turn: 1, step: 1, callIndex: 0 }),
      );
      expect(fallbackRes.ok).toBe(true);
      if (fallbackRes.ok) {
        expect(fallbackRes.data['abilityScore']).toBe(10);
        expect(fallbackRes.data['abilityMod']).toBe(0);
        expect(fallbackRes.data['appliedProfBonus']).toBe(2);
        expect(Object.hasOwn(fallbackRes.data, 'dc')).toBe(false);
        expect(Object.hasOwn(fallbackRes.data, 'skill')).toBe(false);
      }

      // Locate deterministic callIndex values yielding Nat 20 and Nat 1
      let nat20Idx = -1;
      let nat1Idx = -1;
      for (let i = 0; i < 500 && (nat20Idx < 0 || nat1Idx < 0); i += 1) {
        const roll = createSeededDiceRoller('dnd-crit-seed', 1, 1, i)(20);
        if (roll === 20 && nat20Idx < 0) nat20Idx = i;
        if (roll === 1 && nat1Idx < 0) nat1Idx = i;
      }
      expect(nat20Idx).toBeGreaterThanOrEqual(0);
      expect(nat1Idx).toBeGreaterThanOrEqual(0);

      const nat20Res = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        { ability: 'str', dc: 99 },
        makeMechanicContext('dnd-crit-seed', dndState, { turn: 1, step: 1, callIndex: nat20Idx }),
      );
      expect(nat20Res.ok).toBe(true);
      if (nat20Res.ok) {
        expect(nat20Res.data['keptD20']).toBe(20);
        expect(nat20Res.data['outcome']).toBe('critical_success');
      }

      const nat1Res = await ctx.virtualismMechanics.invoke(
        DND_ABILITY_CHECK_MECHANIC_ID,
        { ability: 'str', proficient: 'expertise', bonus: 20, dc: 5 },
        makeMechanicContext('dnd-crit-seed', dndState, { turn: 1, step: 1, callIndex: nat1Idx }),
      );
      expect(nat1Res.ok).toBe(true);
      if (nat1Res.ok) {
        expect(nat1Res.data['keptD20']).toBe(1);
        expect(nat1Res.data['outcome']).toBe('critical_failure');
      }
    } finally {
      await ctx.fiber.dispose();
    }
  });

  it('resolves dnd_attack_roll with AC hit/miss, Nat 20 doubled damage dice, Nat 1 auto-miss, and deterministic replay', async () => {
    const ctx = new Context();
    await ctx.plugin(VirtualismMechanicsRegistry).await();

    try {
      expect(ctx.virtualismMechanics.has(DND_ATTACK_ROLL_MECHANIC_ID)).toBe(true);

      const dndState: JsonObject = {
        pc: {
          proficiencyBonus: 2,
          abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
        },
      };

      // Locate deterministic callIndex values yielding Nat 20, Nat 1, and a mid roll (10..15)
      let nat20Idx = -1;
      let nat1Idx = -1;
      let midIdx = -1;
      for (let i = 0; i < 500 && (nat20Idx < 0 || nat1Idx < 0 || midIdx < 0); i += 1) {
        const roll = createSeededDiceRoller('dnd-atk-seed', 1, 1, i)(20);
        if (roll === 20 && nat20Idx < 0) nat20Idx = i;
        if (roll === 1 && nat1Idx < 0) nat1Idx = i;
        if (roll >= 10 && roll <= 15 && midIdx < 0) midIdx = i;
      }
      expect(nat20Idx).toBeGreaterThanOrEqual(0);
      expect(nat1Idx).toBeGreaterThanOrEqual(0);
      expect(midIdx).toBeGreaterThanOrEqual(0);

      // 1. Nat 20 auto-hits even AC 99 AND doubles damage dice (2d8+3 -> 4d8+3, flat +3 once!)
      const critParams: JsonObject = {
        attacker: '瓦伦',
        target: '骸骨骑士沃尔加斯',
        weaponOrSpell: '长剑 + 至圣斩',
        ability: 'str',
        proficient: true,
        targetAc: 99,
        damageDice: '2d8+3',
        damageType: '光耀',
      };
      const critRun1 = await ctx.virtualismMechanics.invoke(
        DND_ATTACK_ROLL_MECHANIC_ID,
        critParams,
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: nat20Idx }),
      );
      const critRun2 = await ctx.virtualismMechanics.invoke(
        DND_ATTACK_ROLL_MECHANIC_ID,
        critParams,
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: nat20Idx }),
      );
      expect(critRun1).toEqual(critRun2);
      expect(critRun1.ok).toBe(true);
      if (critRun1.ok) {
        expect(critRun1.data['valid']).toBe(true);
        expect(critRun1.data['attackBonus']).toBe(5);
        expect(critRun1.data['keptD20']).toBe(20);
        expect(critRun1.data['toHitTotal']).toBe(25);
        expect(critRun1.data['hitOutcome']).toBe('critical_hit');
        expect(critRun1.data['damageFormula']).toBe('4d8+3');
        expect(critRun1.data['damageModifier']).toBe(3);
        const dmgRolls = critRun1.data['damageRolls'];
        expect(Array.isArray(dmgRolls) && dmgRolls.length === 4).toBe(true);
        if (Array.isArray(dmgRolls)) {
          const sum = dmgRolls.reduce((acc, v) => acc + Number(v), 0);
          expect(critRun1.data['damageTotal']).toBe(sum + 3);
        }
      }

      // 2. Nat 1 auto-misses even with +50 bonus vs AC 1
      const fumbleRes = await ctx.virtualismMechanics.invoke(
        DND_ATTACK_ROLL_MECHANIC_ID,
        {
          attacker: '瓦伦',
          target: '哥布林伏击者',
          weaponOrSpell: '长剑',
          attackBonus: 50,
          targetAc: 1,
          damageDice: '1d8+3',
          damageType: '挥砍',
        },
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: nat1Idx }),
      );
      expect(fumbleRes.ok).toBe(true);
      if (fumbleRes.ok) {
        expect(fumbleRes.data['hitOutcome']).toBe('critical_miss');
        expect(fumbleRes.data['damageRolls']).toEqual([]);
        expect(fumbleRes.data['damageTotal']).toBe(0);
      }

      // 3. Normal hit vs normal miss around AC boundary
      const hitRes = await ctx.virtualismMechanics.invoke(
        DND_ATTACK_ROLL_MECHANIC_ID,
        {
          attacker: '塞拉芬娜',
          target: '哥布林伏击者',
          weaponOrSpell: '银月长弓',
          attackBonus: 6,
          targetAc: 13,
          damageDice: '1d8+3',
          damageType: '穿刺',
        },
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: midIdx }),
      );
      expect(hitRes.ok).toBe(true);
      if (hitRes.ok) {
        expect(hitRes.data['hitOutcome']).toBe('hit');
        const dmgRolls = hitRes.data['damageRolls'];
        expect(Array.isArray(dmgRolls) && dmgRolls.length === 1).toBe(true);
        expect(Number(hitRes.data['damageTotal'])).toBeGreaterThanOrEqual(4);
      }

      const missRes = await ctx.virtualismMechanics.invoke(
        DND_ATTACK_ROLL_MECHANIC_ID,
        {
          attacker: '哥布林斥候甲',
          target: '瓦伦',
          weaponOrSpell: '短弓',
          attackBonus: 4,
          targetAc: 25,
          damageDice: '1d6+2',
          damageType: '穿刺',
        },
        makeMechanicContext('dnd-atk-seed', dndState, { turn: 1, step: 1, callIndex: midIdx }),
      );
      expect(missRes.ok).toBe(true);
      if (missRes.ok) {
        expect(missRes.data['hitOutcome']).toBe('miss');
        expect(missRes.data['damageRolls']).toEqual([]);
        expect(missRes.data['damageTotal']).toBe(0);
      }

      // 4. Reject invalid damageDice expression cleanly
      const badDice = await ctx.virtualismMechanics.invoke(
        DND_ATTACK_ROLL_MECHANIC_ID,
        {
          attacker: '瓦伦',
          weaponOrSpell: '长剑',
          targetAc: 13,
          damageDice: '99d8+3',
        },
        makeMechanicContext('dnd-atk-seed', dndState),
      );
      expect(badDice.ok).toBe(true);
      if (badDice.ok) {
        expect(badDice.data['valid']).toBe(false);
      }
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
